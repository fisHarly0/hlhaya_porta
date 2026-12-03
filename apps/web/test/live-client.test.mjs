import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { createServer as httpServer } from 'node:http';
import { createServer } from 'vite';
import { fixture, frame, end, until } from '../../../packages/core/test/util.mjs';

test('浏览器 HTTP 客户端读取新建会话详情，审批重发只执行一次', async (t) => {
  const base = process.env.HLHAYA_PORTA_TEST_ROOT ?? 'F:/dev/cache/hlhaya_porta/tests';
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
    { trustedRoots: [root] },
  );
  const cfg = { mode: 'live', baseUrl: daemon.url, bootToken: token };
  const s = await api.createSession(cfg, { title: '首次渲染', workspacePath: root });
  assert.equal(s.title, '首次渲染');
  assert.deepEqual(s.messages, []);
  assert.deepEqual(s.pendingApprovals, []);
  const turn = await api.createTurn(cfg, s.id, { text: 'check', clientTurnId: randomUUID() });
  const approval = await until(async () => (await api.fetchSession(cfg, s.id)).pendingApprovals[0]);
  const answers = await Promise.all([
    api.decideApproval(cfg, approval.id, true),
    api.decideApproval(cfg, approval.id, true),
  ]);
  for (const a of answers) {
    assert.equal(a.id, approval.id);
    assert.equal(a.approval, undefined);
  }
  await until(async () => (await api.getRun(cfg, turn.run.runId)).status === 'completed');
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
