import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, symlink, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { setup, operation } from './mcp-fixture.mjs';

test('official SDK runs ten tools against Core with workspace, scope, file and secret boundaries', async (t) => {
  const f = await setup(t);
  const trusted = await f.connect(f.personal),
    client = await f.connect(f.customer),
    global = await f.connect();
  const names = [
    'apply_profile',
    'canvas_apply',
    'canvas_read',
    'file_ledger',
    'git_saves',
    'list_profiles',
    'memory_search',
    'memory_write',
    'overview',
    'schedules_pending',
    'session_summaries',
    'workspace_aoci',
  ];
  const list = (await trusted.client.listTools()).tools;
  assert.deepEqual(
    list.map((e) => e.name).sort(),
    names.map((n) => 'porta_' + n),
  );
  assert.ok(
    list.every((i) => i.inputSchema.type === 'object' && i.inputSchema.additionalProperties === false),
  );
  assert.deepEqual((await global.client.listTools()).tools.map((i) => i.name).sort(), [
    'porta_apply_profile',
    'porta_list_profiles',
    'porta_overview',
  ]);
  assert.ok((await global.invoke('memory_search')).error);
  assert.ok((await trusted.invoke('overview', { workspace: f.customer })).error);
  assert.equal((await trusted.invoke('overview')).sqlite, 'ready');
  assert.ok(Array.isArray((await global.invoke('list_profiles')).profiles));

  const cmd = { ...operation(), scope: 'global-user', content: 'personal-global-marker' };
  assert.equal((await trusted.invoke('memory_write', cmd)).recorded, true);
  assert.equal((await trusted.invoke('memory_write', cmd)).recorded, true);
  assert.equal((await trusted.invoke('memory_search', { query: 'personal-global-marker' })).items.length, 1);
  assert.ok((await trusted.invoke('memory_write', { ...cmd, content: 'conflicting operation' })).error);
  const hidden = await client.invoke('memory_search', {
    includeGlobalUser: true,
    query: 'personal-global-marker',
  });
  assert.equal(hidden.clientProjectIsolated, true);
  assert.deepEqual(hidden.items, []);
  assert.ok((await client.invoke('memory_write', { ...cmd, operationId: randomUUID() })).error);
  assert.ok((await client.invoke('memory_search', { sessionId: f.one })).error);
  assert.ok(
    (
      await client.invoke('memory_write', {
        ...operation(),
        scope: 'session',
        sessionId: f.one,
        content: 'foreign',
      })
    ).error,
  );
  assert.equal(
    (
      await trusted.invoke('memory_write', {
        ...operation(),
        scope: 'session',
        sessionId: f.one,
        content: 'private-session-item',
      })
    ).recorded,
    true,
  );
  assert.deepEqual((await trusted.invoke('memory_search', { query: 'private-session-item' })).items, []);
  assert.equal(
    (await trusted.invoke('memory_search', { sessionId: f.one, query: 'private-session-item' })).items.length,
    1,
  );
  const sensitive = 'pass-fixture-1',
    tail = 'sample phrase tail',
    mockKey = 'test-channel-1';
  const entry =
    'fixture memory password="' +
    sensitive +
    ' ' +
    tail +
    '" api_key=' +
    mockKey +
    ' ' +
    f.token +
    ' ' +
    f.personal;
  assert.equal(
    (await client.invoke('memory_write', { ...operation(), scope: 'repo', content: entry })).recorded,
    true,
  );
  const recovered = await client.invoke('memory_search', { query: 'fixture memory' });
  assert.equal(recovered.items.length, 1);
  for (const secret of [f.token, f.personal, sensitive, tail, mockKey])
    assert.ok(!JSON.stringify(recovered).includes(secret), 'sensitive memory text escaped');
  assert.deepEqual((await trusted.invoke('memory_search', { query: 'fixture memory' })).items, []);
  const summaries = await trusted.invoke('session_summaries', { query: 'Personal', limit: 1 });
  assert.deepEqual(
    summaries.sessions.map((s) => s.id),
    [f.one],
  );
  assert.ok(!JSON.stringify(summaries).includes('sample title phrase'));
  assert.deepEqual((await client.invoke('session_summaries', { query: 'Personal' })).sessions, []);
  assert.ok((await trusted.invoke('session_summaries', { limit: 51 })).error);
  const commits = await trusted.invoke('git_saves', { limit: 1 });
  assert.equal(commits.nodes.length, 1);
  assert.ok(commits.nextCursor);
  const next = await trusted.invoke('git_saves', { limit: 1, cursor: commits.nextCursor });
  assert.notEqual(next.nodes[0].sha, commits.nodes[0].sha);
  assert.equal(next.nodes[0].subject, 'save 1');
  const ws = (await f.call('/api/workspaces')).find((w) => w.rootPath === f.personal).workspaceId;
  const doc = await f.call('/api/workspaces/' + ws + '/readText', { relativePath: 'note.txt' });
  await f.call('/api/workspaces/' + ws + '/saveText', {
    relativePath: 'note.txt',
    text: 'saved text',
    expectedSha256: doc.sha256,
    operationId: randomUUID(),
  });
  const ledger = await trusted.invoke('file_ledger', { relativePath: 'note.txt', limit: 1 });
  assert.equal(ledger.changes[0].actor, 'manual-save');
  assert.ok(!JSON.stringify(ledger.changes).includes('saved text'));
  assert.deepEqual((await client.invoke('file_ledger')).changes, []);
  assert.ok((await trusted.invoke('file_ledger', { relativePath: '../note.txt' })).error);
  assert.ok((await trusted.invoke('workspace_aoci')).status);
  const rule = await f.call('/api/schedules', {
    sessionId: f.two,
    kind: 'proposal',
    requestId: randomUUID(),
    title: 'customer review',
    intervalMinutes: 15,
  });
  await f.call('/api/schedules/' + rule.id + '/actions', {
    sessionId: f.two,
    action: 'run',
    requestId: randomUUID(),
  });
  assert.equal((await client.invoke('schedules_pending', { limit: 1 })).proposals[0].sessionId, f.two);
  assert.deepEqual((await trusted.invoke('schedules_pending')).proposals, []);
  const outsider = path.join(f.root, 'unregistered');
  await mkdir(outsider);
  await assert.rejects(f.connect(outsider), /WORKSPACE_NOT_AUTHORIZED/);
  const original = path.join(f.root, 'personal-original');
  await rename(f.personal, original);
  try {
    await symlink(f.customer, f.personal, process.platform === 'win32' ? 'junction' : 'dir');
    assert.ok((await trusted.invoke('git_saves')).error);
    assert.ok((await trusted.invoke('memory_search')).error);
  } finally {
    await unlink(f.personal).catch((e) => {
      if (e.code !== 'ENOENT') throw e;
    });
    await rename(original, f.personal);
  }
  assert.equal(f.up.requests.length, 0);
  for (const c of [trusted, client, global]) {
    assert.equal(c.stderr(), '');
    assert.deepEqual(c.errors, []);
  }
  t.diagnostic('SDK processes ' + [trusted.pid, client.pid, global.pid].join(', ') + '; paid requests 0');
});

test('profile preview is private to the requesting MCP process, retains preimage, and confirms once', async (t) => {
  const f = await setup(t);
  const donor = await f.connect(f.personal),
    other = await f.connect(f.personal);
  const file = path.join(f.home, '.claude/settings.json'),
    original = '{"model":"native"}\n';
  await mkdir(path.dirname(file));
  await writeFile(file, original);
  await f.call('/api/switchboard/add', {
    presetId: 'ollama',
    channelId: 'local-profile',
    models: ['profile-fixture'],
  });
  async function apply(change) {
    const p = await f.call('/api/switchboard/preview-cli', { changes: [change] });
    await f.call('/api/switchboard/apply-cli', { previewId: p.previewId });
  }
  await apply({ client: 'claude', mode: 'gateway', model: 'profile-fixture' });
  await f.call('/api/switchboard/save-profile', { name: 'From SDK' });
  await apply({ client: 'claude', mode: 'native' });
  assert.deepEqual((await donor.invoke('list_profiles')).profiles, ['From SDK']);
  const payload = { name: 'From SDK' };
  const first = await donor.invoke('apply_profile', payload);
  assert.ok(first.previewId);
  assert.ok(first.files.every((f) => Object.keys(f).sort().join(',') === 'client,editCount'));
  assert.equal(await readFile(file, 'utf8'), original);
  assert.ok((await other.invoke('apply_profile', { ...payload, previewId: first.previewId })).error);
  await writeFile(file, '{"model":"edited"}\n');
  assert.ok((await donor.invoke('apply_profile', { ...payload, previewId: first.previewId })).error);
  assert.equal(JSON.parse(await readFile(file, 'utf8')).model, 'edited');
  const fresh = await donor.invoke('apply_profile', payload),
    confirm = { ...payload, previewId: fresh.previewId };
  assert.deepEqual(await donor.invoke('apply_profile', confirm), { applied: true, name: 'From SDK' });
  const accepted = await readFile(file, 'utf8');
  assert.equal(JSON.parse(accepted).model, 'profile-fixture');
  assert.ok((await donor.invoke('apply_profile', confirm)).error);
  assert.equal(await readFile(file, 'utf8'), accepted);
  const changedProfile = await donor.invoke('apply_profile', payload);
  await f.call('/api/switchboard/save-profile', payload);
  assert.ok((await donor.invoke('apply_profile', { ...payload, previewId: changedProfile.previewId })).error);
  assert.equal(await readFile(file, 'utf8'), accepted);
  assert.equal(f.up.requests.length, 0);
  t.diagnostic('profile SDK processes ' + [donor.pid, other.pid].join(', '));
});
