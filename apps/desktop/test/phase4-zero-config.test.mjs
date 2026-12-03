import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as fs from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { fixtureEngine } from './phase3-engine-shim.mjs';
import { phase3WindowFixture } from './phase3-window-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';

const options = { skip: process.platform !== 'win32', timeout: 240000 };
function envForTest(t, add) {
  const previous = new Map(Object.keys(add).map((k) => [k, process.env[k]]));
  Object.assign(process.env, add);
  t.after(() => {
    for (const [k, v] of previous)
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
  });
}
const run = (dir, which) => runTestElectron(dir, 'phase4-013-' + which, 'ZERO_CONFIG_WINDOW_PASS');

test('013 无宿主配置，原生发现/选择/恢复、费用门与文件审批；显式配置优先', options, async (t) => {
  const { dir, workspace, config } = await phase3WindowFixture(t, '013-engine');
  const engine = await fixtureEngine(
    dir,
    fileURLToPath(new URL('../../../packages/core/test/engine-fixture.mjs', import.meta.url)),
  );
  const installed = path.join(process.env.LOCALAPPDATA, 'Programs', 'PortaEngineFixture');
  const manual = path.join(dir, 'manual');
  for (const target of [installed, manual]) {
    await fs.mkdir(target, { recursive: true });
    await fs.copyFile(engine, path.join(target, 'codex.exe'));
  }
  // Only this artificial installation and Windows system software may participate in discovery.
  envForTest(t, { PATH: [installed, path.join(process.env.SystemRoot, 'System32')].join(path.delimiter) });
  const first = await run(dir, 'engine');
  const reopened = await run(dir, 'engine-reopen');
  await config({ codexEngine: { executable: engine, model: 'immutable-model' } });
  const explicit = await run(dir, 'explicit');
  const log = await fs.readFile(path.join(workspace, '.engine-test-log'), 'utf8');
  assert.equal((log.match(/^start$/gm) ?? []).length, 1);
  assert.equal((log.match(/^decision accept$/gm) ?? []).length, 1);
  const pids = [...log.matchAll(/^pid (\d+)$/gm)].map((m) => +m[1]);
  pids.push(
    ...(await fs.readFile(path.join(workspace, '.engine-shim-pids'), 'utf8')).trim().split(/\s+/).map(Number),
  );
  for (const pid of pids) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
  t.diagnostic(
    '无配置与显式优先共 3 次启动，单次批准，已回收 ' +
      new Set([...first.pids, ...reopened.pids, ...explicit.pids, ...pids]).size +
      ' 个本次 PID。',
  );
});

async function upstream(t, key, full) {
  const received = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    const authorized = req.headers.authorization === 'Bearer ' + key;
    const kind =
      body.messages?.at(-1)?.role === 'tool'
        ? 'returned'
        : /PORTA_PROBE_TOOL/.test(JSON.stringify(body.messages))
          ? 'tool'
          : /PORTA_PROBE_REASONING/.test(JSON.stringify(body.messages))
            ? 'reasoning'
            : 'text';
    received.push({
      path: req.url,
      authorized,
      wrongKey: req.headers.authorization !== undefined && !authorized,
      hadOldKey: req.headers.authorization === 'Bearer ' + process.env.PORTA_PROBE_KEY_A,
      model: body.model,
      kind,
      maxTokens: body.max_tokens ?? body.max_completion_tokens,
      returned: kind === 'returned' ? body.messages.at(-1).content : null,
    });
    if (!authorized) {
      res.writeHead(401);
      res.end('{}');
      return;
    }
    if (!req.url.endsWith('/chat/completions')) {
      res.writeHead(404);
      res.end('{}');
      return;
    }
    const calling = full && kind === 'tool';
    const delta = calling
      ? {
          tool_calls: [
            {
              index: 0,
              id: 'probe-013-call',
              type: 'function',
              function: { name: 'porta_probe_echo', arguments: '{}' },
            },
          ],
        }
      : full && kind === 'reasoning'
        ? { reasoning_content: '1 + 2', content: '3' }
        : { content: 'OK' };
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(
      'data: ' +
        JSON.stringify({
          choices: [{ delta, finish_reason: calling ? 'tool_calls' : 'stop' }],
          usage: { prompt_tokens: 8, completion_tokens: 3 },
        }) +
        '\n\ndata: [DONE]\n\n',
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  });
  return { url: 'http://127.0.0.1:' + server.address().port + '/v1', received };
}
test('013 私有渠道真实页面、两处回环鉴权、组引用、DPAPI 故障恢复与四维徽标', options, async (t) => {
  const { dir } = await phase3WindowFixture(t, '013-channel');
  const ka = randomBytes(24).toString('hex'),
    kb = randomBytes(24).toString('hex');
  const a = await upstream(t, ka, true),
    b = await upstream(t, kb, false);
  envForTest(t, { PORTA_PROBE_KEY_A: ka, PORTA_PROBE_KEY_B: kb, PORTA_PROBE_A: a.url, PORTA_PROBE_B: b.url });
  const first = await run(dir, 'channels');
  const data = path.join(dir, 'hlhaya_porta');
  const before = new DatabaseSync(path.join(data, 'credentials.sqlite'), { readOnly: true });
  try {
    assert.ok(before.prepare('SELECT 1 FROM vault WHERE ref=?').get('switchboard/recover-013'));
  } finally {
    before.close();
  }
  const second = await run(dir, 'channel-recovery');
  assert.deepEqual(
    a.received.map((r) => r.kind),
    ['text', 'tool', 'returned', 'reasoning'],
  );
  assert.deepEqual(JSON.parse(a.received[2].returned), { ok: true });
  assert.ok(a.received.every((r) => r.authorized && r.model === 'wire-013' && r.maxTokens === 48));
  assert.equal(
    b.received.some((r) => r.hadOldKey),
    false,
  );
  assert.deepEqual(
    b.received.filter((r) => r.authorized).map((r) => r.kind),
    ['text', 'tool', 'reasoning'],
  );
  assert.equal(b.received.filter((r) => r.wrongKey).length, 1);
  for (const name of await fs.readdir(data)) {
    if (!/\.sqlite(?:-wal|-shm)?$/.test(name)) continue;
    const bytes = await fs.readFile(path.join(data, name));
    for (const secret of [ka, kb])
      assert.equal(bytes.includes(Buffer.from(secret)), false, '测试密钥出现在数据库');
  }
  for (const result of [first, second])
    for (const secret of [ka, kb]) assert.equal(result.output.includes(secret), false);
  t.diagnostic(
    'A 端 4 次含本机固定工具回传，B 端 ' +
      b.received.length +
      ' 次，旧域密钥到 B 为 0。强制 SQLite 写冲突后重启清除，已回收 ' +
      [...first.pids, ...second.pids].length +
      ' 个本次 PID。',
  );
});
