import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer as httpServer } from 'node:http';
import { createServer } from 'vite';
import { fixture, folder, remove, post } from '../../../packages/core/test/util.mjs';

test('巡检创建、试跑和停启丢回执后使用原 ID，迟到的恢复不会撤销后来的暂停', async (t) => {
  const root = await folder();
  t.after(() => remove(root));
  const vite = await createServer({
    configFile: false,
    cacheDir: path.join(root, 'vite'),
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());
  const { scheduleClient } = await vite.ssrLoadModule('/src/shared/schedule-client.ts');
  const f = await fixture(t, () => assert.fail('local schedule must not dispatch upstream'), {
    trustedRoots: [root],
  });
  const s = await f.api('/api/sessions', post({ title: 'schedule-test', workspacePath: root }));
  assert.ok(s.ok);
  const sid = s.data.id,
    cfg = { mode: 'live', baseUrl: f.daemon.url, bootToken: f.token };
  const transport = globalThis.fetch;
  async function dropFirst(fn, between, targetAction) {
    const ids = [];
    try {
      globalThis.fetch = async (...args) => {
        const r = await transport(...args);
        if (args[1]?.method === 'POST' && (!targetAction || JSON.parse(args[1].body).action === targetAction)) {
          ids.push(JSON.parse(args[1].body).requestId);
          if (ids.length === 1 && r.ok) {
            await r.arrayBuffer();
            throw TypeError('receipt dropped after acceptance');
          }
        }
        return r;
      };
      await assert.rejects(fn(), /receipt dropped/);
      await between?.();
      const receipt = await fn();
      assert.match(ids[0], /^[a-f0-9-]{36}$/);
      assert.deepEqual(ids, [ids[0], ids[0]]);
      return receipt;
    } finally {
      globalThis.fetch = transport;
    }
  }
  const rule = await dropFirst(() =>
    scheduleClient(cfg).create({
      sessionId: sid,
      kind: 'proposal',
      title: '人工处理检查',
      intervalMinutes: 15,
    }),
  );
  await dropFirst(() => scheduleClient(cfg).action(sid, rule.id, 'run'));
  const list = await scheduleClient(cfg).list(sid);
  assert.equal(list.rules.length, 1);
  assert.equal(list.proposals.length, 1);
  assert.equal(list.proposals[0].status, 'pending');
  const seen = await scheduleClient(cfg).decide(sid, list.proposals[0].id, 'acknowledge');
  assert.equal(seen.status, 'acknowledged');
  const act = (action) => scheduleClient(cfg).action(sid, rule.id, action);
  const paused = await dropFirst(() => act('pause'));
  assert.equal(paused.paused, true);
  const replay = await dropFirst(() => act('resume'), async () => {
    assert.equal((await scheduleClient(cfg).list(sid)).rules[0].paused, false);
    assert.equal((await act('pause')).paused, true);
  }, 'resume');
  assert.equal(replay.paused, true);
  assert.equal((await scheduleClient(cfg).list(sid)).rules[0].paused, true);
  assert.equal(f.up.requests.length, 0);
});
