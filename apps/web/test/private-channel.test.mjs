import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { once } from 'node:events';
import { createServer as httpServer } from 'node:http';
import { createServer } from 'vite';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';

test('私有渠道客户端只经窄桥传密钥，解绑严格使用已确认的组', async (t) => {
  const root =
    process.env.HLHAYA_PORTA_TEST_ROOT ??
    (process.platform === 'win32' ? 'F:/dev/cache/hlhaya_porta/tests' : tmpdir());
  await mkdir(root, { recursive: true });
  const dir = await mkdtemp(path.join(root, '013-web-'));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 }));
  const vite = await createServer({
    configFile: false,
    cacheDir: path.join(dir, 'vite'),
    resolve: { alias: { '@hlhaya-porta/contracts': path.resolve('../../packages/contracts/src/index.ts') } },
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());
  const { switchboardClient } = await vite.ssrLoadModule('/src/shared/switchboard-client.ts');
  const { parseMapping, endpointOrigin } = await vite.ssrLoadModule(
    '/src/zones/relay-hub/switchboard/CustomChannelForm.tsx',
  );
  assert.deepEqual(parseMapping('public = real\nanother=engine'), { public: 'real', another: 'engine' });
  assert.throws(() => parseMapping('chat=one\nchat=two'));
  assert.throws(() => parseMapping('broken'));
  assert.equal(parseMapping('  '), undefined);
  assert.equal(endpointOrigin('https://example.test/v1'), 'https://example.test');
  assert.equal(endpointOrigin('http://127.0.0.1:3425/v1'), 'http://127.0.0.1:3425');
  for (const url of [
    'http://example.test',
    'https://user:password@example.test',
    'https://example.test/?key=token',
    'file:///config',
  ]) {
    assert.equal(endpointOrigin(url), '');
  }

  const seen = [],
    id = 'fixture-channel',
    secret = 'test-credential-never-http';
  const input = {
    id,
    name: 'Fixture',
    protocol: 'openai-chat',
    baseUrl: 'http://127.0.0.1:18789/v1',
    models: ['public'],
    modelMapping: { public: 'real' },
    mode: 'create',
  };
  const groups = ['group/fixture'];
  const probe = {
    checkedAt: new Date().toISOString(),
    connectivity: 'ok',
    ttftMs: 0,
    tools: 'unsupported',
    reasoning: 'unknown',
    diagnostic: 'fixture-only',
  };
  const server = httpServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    seen.push({ url: req.url, method: req.method, body });
    const data = req.url.endsWith('/delete')
      ? { deleted: !!body.detachGroups, groups }
      : req.url.endsWith('/probe')
        ? probe
        : { channelId: id };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, data }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const cfg = {
    mode: 'live',
    baseUrl: 'http://127.0.0.1:' + server.address().port,
    bootToken: 'fixture-local',
  };
  const web = switchboardClient(cfg);
  assert.throws(() => web.saveCustom(input, secret), /桌面端/);
  assert.equal(seen.length, 0);
  await web.saveCustom({ ...input, key: secret, credentialRef: 'private-fixture-reference' });
  await web.saveCustom({ ...input, mode: 'edit' });
  await web.enableCustom(id, false);
  assert.deepEqual(await web.probeCustom(id), probe);
  assert.deepEqual(await web.deleteCustom(id), { deleted: false, groups });
  assert.deepEqual(await web.deleteCustom(id, groups), { deleted: true, groups });
  assert.deepEqual(
    seen.map((r) => r.url.replace('/api/switchboard/', '')),
    [
      'channels',
      'channels/' + id + '/edit',
      'channels/' + id + '/enabled',
      'channels/' + id + '/probe',
      'channels/' + id + '/delete',
      'channels/' + id + '/delete',
    ],
  );
  assert.ok(seen.every((r) => r.method === 'POST'));
  assert.deepEqual(
    seen.map((r) => r.body),
    [input, { ...input, mode: 'edit' }, { enabled: false }, {}, {}, { detachGroups: groups }],
  );
  assert.equal(JSON.stringify(seen).includes(secret), false);

  const calls = [];
  const prev = globalThis.window;
  globalThis.window = {
    porta: {
      customChannelSave: async (...args) => {
        calls.push(['save', ...args]);
        return { channelId: id };
      },
      customChannelEnabled: async (...args) => {
        calls.push(['enabled', ...args]);
        return { channelId: id };
      },
      customChannelProbe: async (...args) => {
        calls.push(['probe', ...args]);
        return probe;
      },
      customChannelDelete: async (...args) => {
        calls.push(['delete', ...args]);
        return { deleted: true, groups };
      },
    },
  };
  t.after(() => {
    if (prev === undefined) delete globalThis.window;
    else globalThis.window = prev;
  });
  const desktop = switchboardClient({ ...cfg, mode: 'desktop' });
  await desktop.saveCustom(input, secret);
  await desktop.enableCustom(id, true);
  await desktop.probeCustom(id);
  await desktop.deleteCustom(id, groups);
  assert.deepEqual(calls, [
    ['save', input, secret],
    ['enabled', id, true],
    ['probe', id],
    ['delete', id, groups],
  ]);
  assert.equal(seen.length, 6);
});
