import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createServer as httpServer } from 'node:http';
import { createServer } from 'vite';
import { fixture, frame, end } from '../../../packages/core/test/util.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

test('浏览器 HTTP 客户端读取新建会话详情，审批重发只执行一次', async (t) => {
  const base = resolveTestRoot("tests");
  await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, 'web-live-'));
  t.after(() => rm(root, { force: true, recursive: true }));
  const vite = await createServer({
    configFile: false,
    cacheDir: path.join(root, 'vite'),
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());
  const { portaClient: api } = await vite.ssrLoadModule('/src/shared/daemon-client.ts');
  const { daemon, token, up } = await fixture(
    t,
    (res, _, n) => {
      res.writeHead(200);
      if (n === 1) {
        res.write(
          frame({
            tool_calls: [
              {
                id: 'one',
                index: 0,
                function: {
                  name: 'propose_file',
                  arguments: JSON.stringify({ file: 'approved.txt', expectedHash: null, replacement: 'ok' }),
                },
              },
            ],
          }),
        );
        res.end('data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\ndata: [DONE]\n\n');
      } else {
        res.write(frame({ content: 'done' }));
        end(res);
      }
    },
    { trustedRoots: [root], useDefaultRelayTimeouts: true },
  );
  const cfg = { mode: 'live', baseUrl: daemon.url, bootToken: token };
  const s = await api.createSession(cfg, { title: '首次渲染', workspacePath: root });
  assert.equal(s.title, '首次渲染');
  assert.deepEqual(s.messages, []);
  assert.deepEqual(s.pendingApprovals, []);
  const turn = await api.createTurn(cfg, s.id, { text: 'check', clientTurnId: randomUUID() });
  async function sessionAt(expected) {
    const { snapshot, run } = await t.waitFor(async () => {
      const snapshot = await api.fetchSession(cfg, s.id);
      const run = snapshot.runs.find((r) => r.runId === turn.run.runId);
      assert.ok(run);
      if (run.status !== expected && ['running', 'waiting_approval'].includes(run.status))
        throw new Error(`Still ${run.status}, waiting for ${expected}`);
      return { snapshot, run };
    }, { timeout: 45_000 });
    assert.equal(run.status, expected, run.errorCode);
    return snapshot;
  }
  const { pendingApprovals } = await sessionAt('waiting_approval');
  assert.equal(pendingApprovals.length, 1);
  const [approval] = pendingApprovals;
  const answers = await Promise.all([
    api.decideApproval(cfg, approval.id, true),
    api.decideApproval(cfg, approval.id, true),
  ]);
  for (const a of answers) {
    assert.equal(a.id, approval.id);
    assert.equal(a.approval, undefined);
  }
  await sessionAt('completed');
  assert.equal((await api.getRun(cfg, turn.run.runId)).status, 'completed');
  assert.equal(await readFile(path.join(root, 'approved.txt'), 'utf8'), 'ok');
  assert.equal(up.requests.length, 2);
  let start, terminal;
  await api.subscribeRunEvents(
    cfg,
    turn.run.runId,
    (e) => {
      terminal = e;
    },
    new AbortController().signal,
    (n) => {
      start = n;
    },
  );
  assert.equal(terminal.type, 'run_finished');
  assert.equal(terminal.sequence, start);
});
