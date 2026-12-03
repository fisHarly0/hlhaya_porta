import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createServer } from 'vite';
import { createServer as httpServer } from 'node:http';
import { folder, remove, fixture } from '../../../packages/core/test/util.mjs';

test('浏览器正式 HTTP 客户端枚举、创建、重读及撤权，重复起草保持同一任务', async (t) => {
  const root = await folder(),
    cache = await folder();
  t.after(() => remove(root));
  t.after(() => remove(cache));
  const vite = await createServer({
    configFile: false,
    cacheDir: cache,
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());
  const { collaborationClient } = await vite.ssrLoadModule('/src/shared/collaboration-client.ts');
  const { portaClient } = await vite.ssrLoadModule('/src/shared/daemon-client.ts');
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=local@example.invalid',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: root, windowsHide: true },
    );
  git('init', '-b', 'main');
  await writeFile(path.join(root, 'contract.txt'), 'v1');
  git('add', '.');
  git('commit', '-m', 'Fixture contract');
  const mediaChannels = [
    {
      id: 'A',
      name: 'A',
      kind: 'image',
      enabled: true,
      driver: 'local-mock',
      endpointUrl: 'http://127.0.0.1:1/A',
      supportedModels: ['image-model'],
    },
  ];
  const f = await fixture(t, () => assert.fail('草稿与撤权不应出网'), { trustedRoots: [root], mediaChannels });
  const cfg = { mode: 'live', baseUrl: f.daemon.url, bootToken: f.token },
    client = collaborationClient(cfg);
  const session = await portaClient.createSession(cfg, { title: '核验协作 HTTP', workspacePath: root });
  const choices = await client.catalog(session.id);
  assert.ok(choices.targets.some((t) => t.channelId === 'A' && t.model === 'image-model'));
  const spec = {
    requestId: randomUUID(),
    sessionId: session.id,
    instruction: '仅查看授权草稿',
    writableDirs: [],
    checks: [],
    contractPaths: [],
    maxCalls: 1,
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    steps: [
      {
        id: 'image',
        capability: 'image',
        targets: [{ channelId: 'A', model: 'image-model' }],
        materials: [],
        maxCalls: 1,
        width: 2,
        height: 2,
      },
    ],
  };
  const task = await client.create(spec);
  assert.equal(task.status, 'ready');
  assert.equal((await client.create(spec)).id, task.id);
  assert.deepEqual(
    (await client.list(session.id)).map((t) => t.id),
    [task.id],
  );
  assert.deepEqual((await client.get(task.id)).spec, spec);
  assert.equal((await client.act(task.id, { kind: 'revoke', specRev: 1 })).status, 'revoked');
  await assert.rejects(client.act(task.id, { kind: 'start', specRev: 1 }));
  assert.equal(f.up.requests.length, 0);
});
