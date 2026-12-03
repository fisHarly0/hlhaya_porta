import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { once } from 'node:events';
import { createServer as httpServer } from 'node:http';
import { createServer } from 'vite';
import { folder, remove } from '../../../packages/core/test/util.mjs';

test('重新打开 Web 客户端后计费授权和引导目标仍是首次请求的值', async (t) => {
  const dir = await folder();
  t.after(() => remove(dir));
  const vite = await createServer({
    configFile: false,
    cacheDir: path.join(dir, 'vite'),
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());
  const { submissionStore } = await vite.ssrLoadModule('/src/zones/chat/hooks/pending-submissions.ts');
  const session = crypto.randomUUID(),
    run = crypto.randomUUID();
  const seen = { turns: [], queue: [] };
  const server = httpServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const route = req.url.split('/').at(-1),
      p = JSON.parse(Buffer.concat(chunks).toString());
    seen[route].push(p);
    if (seen[route].length === 1) {
      res.destroy();
      return;
    }
    const data =
      route === 'turns'
        ? { run: { runId: run, engine: 'codex-app-server' } }
        : { id: crypto.randomUUID(), state: 'queued', held: true, text: p.text };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, data }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const conn = {
    mode: 'live',
    baseUrl: 'http://127.0.0.1:' + server.address().port,
    bootToken: 'fixture-local',
  };
  const mem = new Map(),
    storage = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => mem.set(k, v),
      removeItem: (k) => mem.delete(k),
    };
  const requests = [
    {
      kind: 'turn',
      payload: { text: 'one', engine: 'codex-app-server', billingFingerprint: 'fixture-billing-v1' },
    },
    { kind: 'queue', payload: { text: 'two', sendNow: true, expectedRunId: run } },
  ];
  for (const r of requests) {
    await assert.rejects(submissionStore(storage).submit(conn, session, r));
    const fresh = submissionStore(storage);
    await fresh.submit(conn, session);
    const [first, second] = seen[r.kind === 'turn' ? 'turns' : 'queue'];
    assert.deepEqual(first, second);
    for (const [key, val] of Object.entries(r.payload)) assert.equal(second[key], val);
    assert.equal(fresh.get(conn, session), undefined);
  }
});
