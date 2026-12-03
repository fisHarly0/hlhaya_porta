import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createServer as httpServer } from 'node:http';
import { createServer } from 'vite';
import { fixture, folder, remove } from '../../../packages/core/test/util.mjs';
test('浏览器正式记忆客户端能在个人仓找回全局记忆，切换客户工作区后显式 includeGlobalUser 也不串仓', async (t) => {
  const dir = await folder();
  t.after(() => remove(dir));
  const roots = [path.join(dir, 'personal'), path.join(dir, 'client')];
  for (const root of roots) {
    await mkdir(root);
    const git = (...args) =>
      execFileSync(
        'git',
        [
          '-c',
          'user.name=Fixture',
          '-c',
          'user.email=fixture@example.invalid',
          '-c',
          'commit.gpgsign=false',
          ...args,
        ],
        { cwd: root, windowsHide: true, stdio: 'pipe' },
      );
    git('init', '-b', 'main');
    await writeFile(path.join(root, 'file'), 'x');
    git('add', 'file');
    git('commit', '-m', 'seed');
  }
  const vite = await createServer({
    configFile: false,
    cacheDir: path.join(dir, 'vite'),
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());
  const f = await fixture(t, () => assert.fail('local reads must not dispatch'), {
    trustedRoots: roots,
    workspacePolicies: [{ root: roots[1], clientProjectIsolated: true }],
  });
  const cfg = { mode: 'live', baseUrl: f.daemon.url, bootToken: f.token };
  const { insightsClient } = await vite.ssrLoadModule('/src/shared/insights-client.ts');
  const { portaClient } = await vite.ssrLoadModule('/src/shared/daemon-client.ts');
  const api = insightsClient(cfg);
  const [personal, client] = await Promise.all(
    roots.map((workspacePath) => portaClient.createSession(cfg, { title: 'fixture', workspacePath })),
  );
  const content = 'NebulaPrivateChip';
  const { prepareCreate, finishCreate } = await vite.ssrLoadModule('/src/zones/extensions/memory-create.ts');
  const entry = { action: 'create', scope: 'global-user', category: 'preference', content };
  const first = await prepareCreate(personal.id, entry);
  const transport = globalThis.fetch;
  let dropped = false;
  try {
    globalThis.fetch = async (...args) => {
      const response = await transport(...args);
      if (args[1]?.method === 'POST' && new URL(args[0]).pathname === '/api/insights/memory') {
        await response.arrayBuffer();
        assert.equal(response.status, 200);
        dropped = true;
        throw new TypeError('fixture dropped acknowledgement');
      }
      return response;
    };
    await assert.rejects(api.changeMemory(personal.id, first), /fixture dropped acknowledgement/);
  } finally {
    globalThis.fetch = transport;
  }
  assert.ok(dropped);
  const repeated = await prepareCreate(personal.id, entry);
  assert.equal(repeated.operationId, first.operationId);
  await api.changeMemory(personal.id, repeated);
  assert.equal(
    (await api.memory(personal.id, content, true)).items.filter((m) => m.content === content).length,
    1,
  );
  finishCreate(personal.id, first.operationId);
  assert.notEqual((await prepareCreate(personal.id, entry)).operationId, first.operationId);
  const locked = await api.memory(client.id, content, true);
  assert.equal(locked.clientProjectIsolated, true);
  assert.equal(locked.workspaceId, client.workspaceId);
  assert.deepEqual(locked.items, []);
  assert.equal(locked.fileSha256.globalUser, undefined);
  await assert.rejects(
    api.changeMemory(client.id, {
      action: 'create',
      scope: 'global-user',
      category: 'preference',
      content: 'forbidden',
    }),
  );
  assert.equal((await api.extensions(client.id)).workspaceId, client.workspaceId);
  assert.equal((await api.aoci(client.id)).workspaceId, client.workspaceId);
  assert.equal(f.up.requests.length, 0);
});
