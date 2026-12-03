import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createServer } from 'vite';
import { createServer as httpServer } from 'node:http';
import { channel, folder, policy, remove, fixture, upstream } from '../../../packages/core/test/util.mjs';
import { RelayGateway } from '../../../packages/relay-gateway/dist/index.js';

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
  const f = await fixture(t, () => assert.fail('草稿与撤权不应出网'), {
    trustedRoots: [root],
    mediaChannels,
  });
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

test('双树 Web 客户端按真实工作区和包含查询分隔符的标题回查，重派冲突留在本地', async (t) => {
  const root = await folder(),
    cache = await folder(),
    second = path.join(cache, 'ui');
  t.after(() => remove(root));
  t.after(() => remove(cache));
  const vite = await createServer({
    configFile: false,
    cacheDir: path.join(cache, 'vite'),
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());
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
  await writeFile(path.join(root, 'contract.txt'), 'v1');
  git('add', 'contract.txt');
  git('commit', '-m', 'seed');
  git('worktree', 'add', '-b', 'ui', second, 'HEAD');
  const remote = await upstream((res) => {
    res.writeHead(500);
    res.end();
  });
  t.after(() => remote.close());
  const gateway = new RelayGateway(
    [{ ...channel('a', remote.url), supportedModels: ['fixture'] }],
    policy,
    async () => 'fixture',
  );
  const f = await fixture(t, () => assert.fail(), {
    trustedRoots: [root, second],
    gateway,
    checkProfiles: [{ id: 'check', label: 'check', program: process.execPath, args: ['--version'] }],
  });
  const { collaborationClient } = await vite.ssrLoadModule('/src/shared/collaboration-client.ts');
  const { portaClient } = await vite.ssrLoadModule('/src/shared/daemon-client.ts');
  const cfg = { mode: 'live', baseUrl: f.daemon.url, bootToken: f.token },
    api = collaborationClient(cfg);
  const sessions = await Promise.all(
    [root, second].map((workspacePath) => portaClient.createSession(cfg, { title: 'team', workspacePath })),
  );
  const slot = (session) => ({
    sessionId: session.id,
    writablePaths: ['src'],
    writableGlobs: [],
    requestedPaths: ['src/file'],
    checks: ['check'],
    writer: { channelId: 'a', model: 'fixture' },
    reviewer: { channelId: 'a', model: 'fixture' },
  });
  const spec = {
    requestId: randomUUID(),
    sessionId: sessions[0].id,
    title: '共用 & ? # +',
    instruction: '草拟',
    contractPaths: ['contract.txt'],
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    maxCalls: 5,
    slots: { engineering: slot(sessions[0]), ui: slot(sessions[1]) },
    owners: [],
  };
  const task = await api.teamCreate(spec);
  assert.equal((await api.teamCreate(spec)).id, task.id);
  assert.ok((await api.team(task.id)).conflicts.some((c) => c.path === 'src'));
  await assert.rejects(api.teamAct(task.id, { kind: 'start', specRev: 1 }), /TEAM_PATH_CONFLICT/);
  const filter = { query: spec.title, status: 'active', workspaceId: sessions[1].workspaceId };
  assert.deepEqual(
    (await api.overview(filter)).map((r) => [r.id, r.kind]),
    [[task.id, 'team']],
  );
  assert.deepEqual(await api.overview({ ...filter, status: 'completed' }), []);
  assert.deepEqual(await api.overview({ ...filter, workspaceId: 'f'.repeat(64) }), []);
  const realFetch = globalThis.fetch,
    reads = [];
  const spy = t.mock.method(globalThis, 'fetch', (input, init) => {
    reads.push(new URL(input));
    return realFetch(input, init);
  });
  try {
    const oldSha = 'a'.repeat(40),
      runId = randomUUID();
    await assert.rejects(api.teamDelivery(task.id, runId, oldSha), /RUN_NOT_OWNED/);
    assert.equal(reads.length, 1);
    assert.equal(reads[0].pathname, '/api/collaboration/teams/' + task.id + '/delivery/' + runId);
    assert.equal(reads[0].searchParams.get('sha'), oldSha);
  } finally {
    spy.mock.restore();
  }
  assert.equal((await api.teamAct(task.id, { kind: 'revoke', specRev: 1 })).status, 'revoked');
  assert.deepEqual(
    (await api.overview({ ...filter, status: 'revoked' })).map((r) => r.id),
    [task.id],
  );
  await assert.rejects(api.teamAct(task.id, { kind: 'start', specRev: 1 }));
  assert.equal(remote.requests.length, 0);
});

test('普通重新执行不携旧文件；显式批准包含目的地、SHA、依据；已撤权未核销仍可见', async (t) => {
  const cache = await folder();
  t.after(() => remove(cache));
  const vite = await createServer({
    configFile: false,
    cacheDir: cache,
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    esbuild: { jsx: 'automatic' },
  });
  t.after(() => vite.close());
  const { RoleExecution, SettlementForm } = await vite.ssrLoadModule(
    '/src/zones/chat/collaboration/TeamRunControls.tsx',
  );
  const calls = [],
    props = {
      role: 'ui',
      rev: 2,
      disabled: false,
      act: (a) => calls.push(a),
      run: {
        id: 'run',
        state: 'needs_rework',
        boundSpecRev: 2,
        feedback: {
          attemptId: 'prior',
          files: [{ relativePath: 'src/result.ts', sha256: 'a'.repeat(64) }],
          targets: [{ channelId: 'relay', model: 'review' }],
          reason: 'missing example',
        },
      },
    };
  const view = RoleExecution(props);
  const rendered = renderToStaticMarkup(view);
  for (const text of ['relay / review', 'missing example', 'src/result.ts', 'a'.repeat(64)])
    assert.ok(rendered.includes(text), text);
  const buttons = [];
  function walk(node) {
    if (!React.isValidElement(node)) return;
    if (node.props.onClick) buttons.push(node);
    React.Children.forEach(node.props.children, walk);
  }
  walk(view);
  assert.equal(buttons.length, 2);
  assert.deepEqual(calls, []);
  for (const b of buttons) b.props.onClick();
  assert.deepEqual(calls, [
    { kind: 'run', specRev: 2, role: 'ui' },
    { kind: 'run', role: 'ui', specRev: 2, feedbackAttemptId: 'prior' },
  ]);
  assert.equal(renderToStaticMarkup(RoleExecution({ ...props, rev: 3 })).includes('批准发送上述材料'), false);
  const form = (state) =>
    renderToStaticMarkup(
      React.createElement(SettlementForm, {
        run: { id: 'run', state: 'revoked', pendingSettlement: state },
        rev: 2,
        act() {},
        busy: false,
      }),
    );
  assert.match(form(true), /核销该次未知调用/);
  assert.equal(form(false), '');
});
