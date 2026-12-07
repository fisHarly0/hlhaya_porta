import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fsPromises, * as fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { CapabilityBus } from '@hlhaya-porta/capability-bus';

const signal = new AbortController().signal;
const hash = (data) => createHash('sha256').update(data).digest('hex');
async function setup(t) {
  const base =
    process.env.HLHAYA_PORTA_TEST_ROOT ??
    (process.platform === 'win32' ? 'F:/dev/cache/hlhaya_porta/tests' : tmpdir());
  await fs.mkdir(base, { recursive: true });
  const dir = await fs.mkdtemp(path.join(base, 'files-'));
  const root = path.join(dir, 'repo'),
    blobs = path.join(dir, 'blobs');
  await fs.mkdir(root);
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  const bus = await CapabilityBus.open(root, blobs, [
    {
      id: 'diagnostic',
      label: '诊断',
      program: process.execPath,
      args: ['-e', "console.error('src/relay.ts(2,4): error TS2322'); process.exitCode=2"],
    },
  ]);
  const put = (file, bytes) => fs.writeFile(path.join(root, file), bytes);
  return { root, dir, blobs, bus, ws: bus.workspace, put };
}

test('directory pages bind the authorized root, folder, and listing revision', async (t) => {
  const { ws, root, dir, put, blobs } = await setup(t);
  await fs.mkdir(path.join(root, 'nested'));
  await put('nested/child', 'inner');
  await Promise.all(['z.txt', 'b.txt', '.env'].map((file) => put(file, 'x')));
  await fs.symlink(dir, path.join(root, 'outside'), 'junction');
  const first = await ws.listDirectory('', undefined, 2);
  assert.deepEqual(
    first.entries.map((e) => e.name),
    ['nested', 'b.txt'],
  );
  assert.deepEqual(
    (await ws.listDirectory('', first.nextCursor, 2)).entries.map((e) => e.name),
    ['z.txt'],
  );
  assert.equal(ws.identity, (await CapabilityBus.open(root, blobs)).workspace.identity);
  await assert.rejects(ws.listDirectory('nested', first.nextCursor), { code: 'STALE_CURSOR' });
  await put('a.txt', 'x');
  await assert.rejects(ws.listDirectory('', first.nextCursor), { code: 'STALE_CURSOR' });
  await assert.rejects(ws.listDirectory('outside'), { code: 'REDIRECTED_PATH' });
});

test('complete UTF-8 BOM bytes, exact selection, limits and read-only files', async (t) => {
  const { ws, put, root } = await setup(t);
  const initial = '\uFEFFkeep\r\npick ❤️\r\nlast';
  await put('f.txt', initial);
  const doc = await ws.readText('f.txt');
  assert.deepEqual(
    [doc.bom, doc.newline, doc.sha256, doc.byteLength, doc.text],
    [true, 'crlf', hash(initial), Buffer.byteLength(initial), initial.slice(1)],
  );
  assert.equal(await ws.selection('f.txt', 2, 2, doc.sha256), 'pick ❤️');
  assert.equal(await ws.selection('f.txt', 2, 3, doc.sha256), 'pick ❤️\r\nlast');
  for (const range of [
    [0, 1],
    [2, 4],
    [2, 1],
  ])
    await assert.rejects(ws.selection('f.txt', ...range, doc.sha256), { code: 'INVALID_RANGE' });
  const updated = await ws.saveText('f.txt', doc.sha256, 'keep\nchanged\nlast');
  assert.deepEqual(await fs.readFile(path.join(root, 'f.txt')), Buffer.from('\uFEFFkeep\r\nchanged\r\nlast'));
  assert.equal(updated.afterSha256, hash('\uFEFFkeep\r\nchanged\r\nlast'));
  await assert.rejects(ws.selection('f.txt', 2, 2, doc.sha256), { code: 'PREIMAGE_CONFLICT' });
  await put('f.txt', 'one\r\ntwo\n');
  const mixed = await ws.readText('f.txt');
  assert.equal(mixed.editable, false);
  await assert.rejects(ws.saveText('f.txt', mixed.sha256, 'edited'), { code: 'MIXED_LINE_ENDINGS' });
  for (const [bytes, code] of [
    [Buffer.from([0, 2]), 'BINARY_FILE'],
    [Buffer.from([255, 254, 97, 0]), 'UNSUPPORTED_ENCODING'],
    [Buffer.from([195]), 'UNSUPPORTED_ENCODING'],
    ['x'.repeat(1024 * 1024 + 1), 'FILE_TOO_LARGE'],
  ]) {
    await put('f.txt', bytes);
    await assert.rejects(ws.readText('f.txt'), { code });
  }
  await put('f.txt', 'x'.repeat(1024 * 1024));
  assert.equal((await ws.readText('f.txt')).text.length, 1024 * 1024);
});

test('writes share preimages and hooks; undo checks the true after-image including new files', async (t) => {
  const { ws, root, put, blobs, bus } = await setup(t);
  const file = 'f.txt',
    target = path.join(root, file);
  await put(file, 'old');
  const proposal = await ws.propose(file, 'model', hash('old'), 'msg');
  const phases = [];
  const hooks = {
    beforeWrite(change) {
      phases.push(['before', readFileSync(target, 'utf8'), change]);
    },
    afterWrite(change) {
      phases.push(['after', readFileSync(target, 'utf8'), change]);
    },
  };
  const saved = await ws.saveText(file, hash('old'), 'manual', hooks);
  assert.deepEqual(phases, [
    ['before', 'old', saved],
    ['after', 'manual', saved],
  ]);
  assert.equal(readFileSync(path.join(blobs, hash('old')), 'utf8'), 'old');
  await assert.rejects(ws.apply(proposal, signal), { code: 'PREIMAGE_CONFLICT' });
  await ws.restoreBlob(file, saved.afterSha256, saved.beforeSha256);
  await bus.apply(proposal, signal, hooks);
  await assert.rejects(ws.saveText(file, hash('old'), 'stale'), { code: 'PREIMAGE_CONFLICT' });
  const created = await ws.saveText('new', null, 'first');
  await put('new', 'external');
  await assert.rejects(ws.restoreBlob('new', created.afterSha256, null), { code: 'PREIMAGE_CONFLICT' });
  await put('new', 'first');
  const removed = await ws.restoreBlob('new', created.afterSha256, null);
  assert.equal(await ws.currentHash('new'), null);
  await ws.restoreBlob('new', null, removed.beforeSha256);
  await assert.rejects(ws.saveText('new', hash('first'), 'first'), { code: 'NO_CHANGE' });
  await assert.rejects(
    ws.saveText('new', hash('first'), 'unwritten', {
      beforeWrite() {
        throw Error('ledger unavailable');
      },
    }),
    /ledger unavailable/,
  );
  assert.equal(await ws.currentHash('new'), hash('first'));
  await assert.rejects(
    ws.saveText('new', hash('first'), 'recoverable', {
      afterWrite() {
        throw Error('receipt unavailable');
      },
    }),
    /receipt unavailable/,
  );
  assert.equal(await ws.currentHash('new'), hash('recoverable'));
  const second = (await CapabilityBus.open(root, blobs)).workspace;
  const writes = await Promise.allSettled([
    ws.saveText('new', hash('recoverable'), 'one'),
    second.saveText('new', hash('recoverable'), 'two'),
  ]);
  assert.equal(writes.filter((x) => x.status === 'fulfilled').length, 1);
  assert.ok(
    ['WRITE_BUSY', 'PREIMAGE_CONFLICT'].includes(writes.find((x) => x.status === 'rejected').reason.code),
  );
});

test('one-file Git deltas and explicit restoration preserve unrelated edits and empty-file deletion', async (t) => {
  const { ws, root, put, bus } = await setup(t);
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
        '-c',
        'core.autocrlf=false',
        ...args,
      ],
      { cwd: root, windowsHide: true, stdio: 'pipe', encoding: 'utf8' },
    ).trim();
  git('init', '-b', 'main');
  await put('keep', 'base\n');
  await put('f', 'line\none\n');
  git('add', '.');
  git('commit', '-m', 'start');
  const start = git('rev-parse', 'HEAD');
  await put('keep', 'untouched local edit');
  await put('f', 'line\nstaged\n');
  git('add', '--', 'f');
  await put('f', 'line\nwork\n');
  await put('new', 'tail');
  const d = await bus.git.workingDiff('f');
  assert.deepEqual(d.staged.hunks[0].lines, [' line', '-one', '+staged']);
  assert.deepEqual(d.unstaged.hunks[0].lines, [' line', '-staged', '+work']);
  assert.equal(d.untracked.kind, 'empty');
  const u = await bus.git.workingDiff('new');
  assert.equal(u.untracked.hunks[0].newStart, 1);
  assert.ok(u.untracked.hunks[0].lines.includes('+tail'));
  const plan = await bus.git.previewRestore('f', start);
  assert.match(plan.diff, /-work\n\+one/);
  assert.equal(plan.sourceSha256, hash('line\none\n'));
  await assert.rejects(bus.git.restoreFile('f', start, hash('old')), { code: 'PREIMAGE_CONFLICT' });
  await bus.git.restoreFile('f', start, plan.expectedSha256);
  assert.equal(await ws.currentHash('f'), plan.sourceSha256);
  assert.equal((await ws.readText('keep')).text, 'untouched local edit');
  await assert.rejects(bus.git.previewRestore('f', start), { code: 'NO_CHANGE' });
  await put('new', '');
  const deletion = await bus.git.previewRestore('new', start);
  assert.match(deletion.diff, /\+\+\+ \/dev\/null/);
  assert.equal(deletion.sourceSha256, null);
  await bus.git.restoreFile('new', start, deletion.expectedSha256);
  assert.equal(await ws.currentHash('new'), null);
});

test('failed registered checks preserve diagnostics and the actual exit code', async (t) => {
  const { bus } = await setup(t);
  const { proposal } = await bus.execute(
    'propose_check',
    { profileId: 'diagnostic' },
    'msg',
    new Set(),
    signal,
  );
  const result = await bus.apply(proposal, signal);
  assert.equal(result.isError, true);
  assert.match(result.summary, /2/);
  assert.match(result.content, /src\/relay.ts\(2,4\).*TS2322/);
});
test('crash reconciliation finishes only a journalled exclusive creation with two matching names', async (t) => {
  const { ws, root, put } = await setup(t);
  const target = path.join(root, 'created');
  const key = process.platform === 'win32' ? target.toLowerCase() : target;
  const result = hash('after'),
    reserved = '.porta-tmp-' + hash(key + '\0' + result) + '-fixture';
  await put(reserved, 'after');
  await fs.link(path.join(root, reserved), target);
  await assert.rejects(ws.readText('created'), { code: 'UNSUPPORTED_FILE' });
  assert.equal(await ws.recoverHash('created', null, result), result);
  assert.equal((await fs.stat(target)).nlink, 1);
  await assert.rejects(fs.stat(path.join(root, reserved)), { code: 'ENOENT' });
  await fs.link(target, path.join(root, 'ordinary-link'));
  await assert.rejects(ws.recoverHash('created', null, result), { code: 'UNSUPPORTED_FILE' });
  assert.equal((await fs.stat(target)).nlink, 2);
});
test('working diff respects checkout line endings and flags custom filters', async (t) => {
  const { bus, root, put } = await setup(t);
  const git = (...args) =>
    execFileSync('git', args, { cwd: root, windowsHide: true, stdio: 'pipe', encoding: 'utf8' });
  git('init', '-b', 'main');
  git('config', 'core.autocrlf', 'true');
  await put('file.txt', 'one\r\ntwo\r\n');
  git('add', '--', 'file.txt');
  assert.equal((await bus.git.workingDiff('file.txt')).unstaged.kind, 'empty');
  await put('file.txt', 'one\r\nthree\r\n');
  assert.deepEqual((await bus.git.workingDiff('file.txt')).unstaged.hunks[0].lines, [
    ' one',
    '-two',
    '+three',
  ]);
  await put('.gitattributes', 'file.txt filter=custom\n');
  assert.equal((await bus.git.workingDiff('file.txt')).unstaged.kind, 'restricted');
});

test('登记写入意图期间外部进程改写，发布前保留磁盘新版', async (t) => {
  const { ws, root, put } = await setup(t);
  const file = 'after-intent.txt';
  const target = path.join(root, file);
  await put(file, 'before');
  let prepares = 0;
  await assert.rejects(
    ws.saveText(file, hash('before'), 'porta', {
      beforeWrite() {
        prepares++;
        execFileSync(
          process.execPath,
          ['-e', "require('node:fs').writeFileSync(process.argv[1], 'external')", target],
          {
            windowsHide: true,
          },
        );
      },
    }),
    { code: 'PREIMAGE_CONFLICT' },
  );
  assert.equal(prepares, 1);
  assert.equal(await fs.readFile(target, 'utf8'), 'external');
});

// Request explicit Windows sharing flags. The file can be read or written by others while this reader is
// open, but Windows must reject a rename that would remove the open destination name.
async function holdReplacement(t, target) {
  const script = [
    "$ErrorActionPreference='Stop'",
    '$f=[IO.File]::Open($env:PORTA_FIXTURE_SHARE,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite)',
    "try {[Console]::WriteLine('held');[Console]::Out.Flush();$null=[Console]::ReadLine()} finally {$f.Dispose()}",
  ].join(';');
  const reader = spawn(
    path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script],
    {
      windowsHide: true,
      env: { ...process.env, PORTA_FIXTURE_SHARE: target },
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  const closed = once(reader, 'close');
  const release = async () => {
    if (!reader.stdin.writableEnded) reader.stdin.end('\n');
    await closed;
  };
  t.after(release);
  const acquired = await Promise.race([
    once(reader.stdout, 'data').then(([data]) => data.toString().trim()),
    closed.then(([code]) => 'exit ' + code),
  ]);
  assert.equal(acquired, 'held');
  return release;
}
for (const externalWrite of ['after-publication', 'before-retry']) {
  test(
    'Windows 原子替换首次真实共享冲突，外部写入顺序 ' + externalWrite,
    { skip: process.platform !== 'win32' },
    async (t) => {
      const { ws, root, put } = await setup(t);
      const file = 'share.txt',
        target = path.join(root, file);
      await put(file, 'before');
      const original = await ws.currentHash(file);
      const release = await holdReplacement(t, target);
      const realRename = fsPromises.rename;
      let attempts = 0,
        sharingFailures = 0,
        prepares = 0;
      // Intercept only this test file's rename. Observe the actual syscall error before letting the
      // independent writer finish. The next comparison cannot run until this promise rejects.
      const spy = t.mock.method(fsPromises, 'rename', async (source, destination) => {
        if (destination !== target) return realRename(source, destination);
        attempts++;
        try {
          return await realRename(source, destination);
        } catch (error) {
          assert.ok(['EPERM', 'EBUSY', 'EACCES'].includes(error.code), String(error));
          sharingFailures++;
          await release();
          if (externalWrite === 'before-retry') await put(file, 'external');
          throw error;
        }
      });
      syncBuiltinESMExports();
      try {
        const save = ws.saveText(file, original, 'after', {
          beforeWrite() {
            prepares++;
          },
        });
        if (externalWrite === 'before-retry') {
          await assert.rejects(save, { code: 'PREIMAGE_CONFLICT' });
          assert.equal(attempts, 1);
          assert.equal(await fs.readFile(target, 'utf8'), 'external');
        } else {
          const changed = await save;
          assert.equal(changed.afterSha256, hash('after'));
          assert.equal(await fs.readFile(target, 'utf8'), 'after');
          assert.equal(attempts, 2);
          await put(file, 'later');
          assert.equal(await fs.readFile(target, 'utf8'), 'later');
        }
        assert.equal(sharingFailures, 1);
        assert.equal(prepares, 1);
      } finally {
        spy.mock.restore();
        syncBuiltinESMExports();
        await release();
      }
    },
  );
}
