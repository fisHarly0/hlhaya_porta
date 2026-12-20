import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { insightsFixture, officialIndexHashes } from './insights-fixture.mjs';
import { probes } from './insights-model.mjs';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { verifyExited } from './process-check.mjs';
import { runTestElectron } from './run-test-electron.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

test(
  '008 正式工作台：跨仓记忆硬隔离、真实 MCP 授权与净室、AOCI 单处漂移和未知用量',
  { skip: process.platform !== 'win32', timeout: 360000 },
  async (t) => {
    const base = resolveTestRoot("tests");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'insights-008-'));
    const child = fork(new URL('./insights-server.mjs', import.meta.url), [dir], {
      execArgv: [],
      env: Object.fromEntries(
        Object.entries(process.env).filter(([k]) =>
          ['systemroot', 'temp', 'tmp', 'path'].includes(k.toLowerCase()),
        ),
      ),
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      windowsHide: true,
    });
    const closed = once(child, 'close');
    let stopping = false;
    async function stop() {
      if (!stopping && child.connected) {
        stopping = true;
        child.send('stop');
      }
      const [code] = await closed;
      assert.equal(code, 0);
    }
    t.after(async () => {
      try {
        await stop();
      } finally {
        await fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
      }
    });
    const [ready] = await Promise.race([
      once(child, 'message'),
      closed.then(() => {
        throw Error('回环模型未就绪就退出');
      }),
    ]);
    const fixture = await insightsFixture(dir, ready.root);
    const { output, pids } = await runTestElectron(dir, 'ext-insights', 'INSIGHTS_WINDOW_OK');
    await stop();
    await verifyExited('PROCESS_IDS ' + JSON.stringify([...pids, child.pid]));
    const model = JSON.parse(await fs.readFile(path.join(dir, 'fixture-report.json'), 'utf8'));
    t.diagnostic('已退出独立模拟上游 PID ' + child.pid);
    assert.deepEqual(model.errors, []);
    assert.equal(model.requests.filter((r) => r.label === probes.personal).length, 1);
    assert.equal(model.requests.filter((r) => r.label === probes.customer).length, 1);
    assert.equal(model.requests.filter((r) => r.label === probes.tool).length, 4);
    assert.ok(model.requests.filter((r) => r.label === probes.safe).length >= 2);
    const records = (await fs.readFile(fixture.pidLog, 'utf8'))
      .trim()
      .split(/\r?\n/)
      .map((s) => JSON.parse(s));
    for (const start of records.filter((x) => x.event === 'started')) assert.ok(pids.includes(start.pid));
    assert.deepEqual(
      records.filter((x) => x.event === 'call').map((x) => x.name),
      ['env_probe', 'save_card'],
    );
    assert.deepEqual(await officialIndexHashes(fixture.engineering), fixture.before);
    assert.deepEqual(await officialIndexHashes(fixture.customer), fixture.before);
    t.diagnostic('只读 AOCI 项目索引 ' + fixture.snapshot + ' · 退出 PID ' + pids.join(', '));
    for (const line of output.split(/\r?\n/)) if (line.startsWith('INSIGHTS_RUNTIME ')) t.diagnostic(line);
  },
);
