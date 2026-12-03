import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tmpdir } from 'node:os';
import * as fs from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { CapabilityBus } from '@hlhaya-porta/capability-bus';
const signal = new AbortController().signal;
async function setup(t) {
  const base =
    process.env.HLHAYA_PORTA_TEST_ROOT ??
    (process.platform === 'win32' ? 'F:/dev/cache/hlhaya_porta/tests' : tmpdir());
  await fs.mkdir(base, { recursive: true });
  const dir = await fs.mkdtemp(path.join(base, 'bus-')),
    root = path.join(dir, 'repo'),
    blobs = path.join(dir, 'blobs');
  await fs.mkdir(root);
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const bus = await CapabilityBus.open(root, blobs, [
    { id: 'version', label: 'Node version', program: process.execPath, args: ['--version'] },
  ]);
  return {
    bus,
    root,
    dir,
    blobs,
    call: (name, args, loaded = []) => bus.execute(name, args, 'message', new Set(loaded), signal),
  };
}
test('bounded workspace reads and approved diff recheck current bytes', async (t) => {
  const { bus, root, blobs, call } = await setup(t),
    target = path.join(root, 'note.txt');
  await fs.writeFile(target, 'hello\r\n');
  const { output } = await call('read_file', { file: 'note.txt' });
  assert.ok(output.content.startsWith('1\thello'));
  assert.equal(output.truncation.totalLines, 2);
  const { proposal } = await call('propose_file', {
    file: 'note.txt',
    replacement: 'new\n',
    expectedHash: output.sha256,
  });
  assert.match(proposal.diff, /\+new/);
  assert.equal(await fs.readFile(target, 'utf8'), 'hello\r\n');
  assert.equal(await fs.readFile(path.join(blobs, proposal.snapshot.beforeSha256), 'utf8'), 'hello\r\n');
  await fs.writeFile(target, 'external');
  await assert.rejects(bus.apply(proposal, signal), { code: 'PREIMAGE_CONFLICT' });
  assert.equal(await fs.readFile(target, 'utf8'), 'external');
  await fs.writeFile(target, 'hello\r\n');
  await bus.apply(proposal, signal);
  assert.equal(await fs.readFile(target, 'utf8'), 'new\r\n');
  const create = (await call('propose_file', { file: 'created.txt', replacement: 'one', expectedHash: null }))
    .proposal;
  await bus.apply(create, signal);
  await assert.rejects(bus.apply(create, signal), { code: 'PREIMAGE_CONFLICT' });
});
test('path guard and redirected directories', async (t) => {
  const { call, root, dir } = await setup(t);
  await fs.mkdir(path.join(dir, 'other'));
  await fs.symlink(path.join(dir, 'other'), path.join(root, 'redirect'), 'junction');
  for (const file of ['../note', 'D:note', '.git/config', '.env', 'redirect/note'])
    await assert.rejects(call('read_file', { file }));
});
test('trusted check profiles and lazy skill discovery', async (t) => {
  const { bus, root, call } = await setup(t);
  assert.ok(!bus.tools(new Set()).some((t) => t.name === 'read_skill'));
  const dir = path.join(root, '.agents/skills/check-format');
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'SKILL.md'), '---\ndescription: Format notes\n---\n# Guide\n');
  await assert.rejects(call('read_skill', { name: 'check-format' }), { code: 'TOOL_NOT_LOADED' });
  const search = await call('search_capabilities', { query: 'format' });
  assert.ok(search.loaded.includes('read_skill'));
  assert.match((await call('read_skill', { name: 'check-format' }, search.loaded)).output.content, /Guide/);
  await assert.rejects(call('propose_check', { profileId: 'absent' }), { code: 'UNKNOWN_PROFILE' });
  const p = (await call('propose_check', { profileId: 'version' })).proposal;
  assert.equal((await bus.apply(p, signal)).content.trim(), process.version);
  await assert.rejects(bus.apply({ ...p, profile: { ...p.profile, args: [] } }, signal), {
    code: 'PROFILE_CHANGED',
  });
});
test('Git adapter reads real commits, detail, dirty guard and revision-bound pages', async (t) => {
  const { bus, root } = await setup(t);
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.invalid',
        '-c',
        'commit.gpgSign=false',
        ...args,
      ],
      { cwd: root, windowsHide: true, stdio: 'pipe' },
    );
  git('init', '-b', 'main');
  assert.equal((await bus.git.history()).nodes.length, 0);
  await fs.writeFile(path.join(root, 'a.txt'), 'one\n');
  git('add', '--', 'a.txt');
  git('commit', '-m', 'first');
  await fs.appendFile(path.join(root, 'a.txt'), 'two\n');
  git('add', '--', 'a.txt');
  git('commit', '-m', 'second');
  const page = await bus.git.history(1);
  assert.equal(page.nodes[0].subject, 'second');
  assert.ok(page.hasMore);
  assert.ok(page.guard.isClean);
  assert.equal((await bus.git.history(1, page.nextCursor)).nodes[0].subject, 'first');
  const detail = await bus.git.detail(page.nodes[0].sha);
  assert.deepEqual(detail.files, [{ path: 'a.txt', status: 'modified', additions: 1, deletions: 0 }]);
  await fs.writeFile(path.join(root, 'b.txt'), 'new');
  assert.equal((await bus.git.history()).guard.untrackedCount, 1);
  git('branch', 'experiment');
  await assert.rejects(bus.git.history(1, page.nextCursor), { code: 'STALE_CURSOR' });
});
