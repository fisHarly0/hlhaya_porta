import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import * as fs from 'node:fs/promises';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { runTestElectron } from './run-test-electron.mjs';
import { makeFileRepo, fixtureUpstream, baseLines } from './file-fixture.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';
test(
  '正式 Electron 共享文件面板：两根草稿、真实选区、审批、命令、撤回和存档回退',
  { skip: process.platform !== 'win32', timeout: 360000 },
  async (t) => {
    const base = resolveTestRoot("tests");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'files-004-'));
    t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }));
    const { a, b, head, tsc } = await makeFileRepo(dir);
    const evidence = { actions: [], tools: [], selections: [], failures: [] };
    const server = createServer(fixtureUpstream(a, evidence));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    });
    await fs.mkdir(path.join(dir, 'electron-user'));
    await fs.writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        trustedRoots: [a, b],
        checkProfiles: [
          {
            id: 'typecheck',
            label: 'TypeScript 类型检查',
            program: process.execPath,
            args: [tsc, '--noEmit', '--pretty', 'false'],
          },
        ],
        channels: [
          {
            id: 'local',
            name: 'fixture',
            protocol: 'openai-chat',
            baseUrl: 'http://127.0.0.1:' + server.address().port,
            credentialRef: 'files-ref',
            enabled: true,
            priority: 1,
          },
        ],
        policy: {
          mode: 'failover',
          primaryChannelId: 'local',
          failoverQueue: ['local'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 2, cooldownMs: 100, halfOpenMaxCalls: 1 },
        },
      }),
    );
    const { output, pids } = await runTestElectron(dir, 'files', 'FILE_E2E_OK');
    assert.deepEqual(evidence.failures, []);
    assert.deepEqual(evidence.selections.length, 1);
    assert.ok(evidence.selections[0].includes(baseLines[2]) && evidence.selections[0].includes(baseLines[3]));
    assert.doesNotMatch(evidence.selections[0], /DO_NOT_SEND_BEFORE|DO_NOT_SEND_AFTER/);
    assert.ok(
      !evidence.actions.includes('STALE_SELECTION') && !evidence.actions.includes('CROSS_ROOT_SELECTION'),
    );
    const result = (id) => JSON.parse(evidence.tools.find((t) => t.call === id).content);
    assert.equal(result('OLD_PROPOSAL').content, 'PREIMAGE_CONFLICT');
    assert.equal(result('CHECK_VALID').summary, '检查退出码 0');
    assert.equal(result('CHECK_INVALID').summary, '检查退出码 2');
    assert.equal(result('CHECK_INVALID').isError, true);
    assert.match(result('CHECK_INVALID').content, /TS2322/);
    assert.match(result('CHECK_INVALID').content, /src[\\/]relay\.ts\(4,3\)/);
    for (const id of ['OLD_PROPOSAL', 'NEW_PROPOSAL', 'CREATE_PROPOSAL', 'CHECK_VALID', 'CHECK_INVALID'])
      assert.equal(evidence.tools.filter((t) => t.call === id).length, 1);
    t.diagnostic('本次已退出的 PID ' + pids.join(', '));
    for (const line of output.split(/\r?\n/)) if (line.startsWith('FILES_EVIDENCE ')) t.diagnostic(line);
    t.diagnostic('实际引用内容 ' + JSON.stringify(evidence.selections[0]) + '；仓库 HEAD ' + head);
    t.diagnostic('tsc 真实工具结果 ' + JSON.stringify([result('CHECK_VALID'), result('CHECK_INVALID')]));
  },
);
