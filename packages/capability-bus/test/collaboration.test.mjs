import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import os from 'node:os';
import * as fs from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';

import {
  CapabilityBus,
  deliverySnapshot,
  reviewMaterial,
  writeScopedFile,
  assertDeliveryPath,
  commitDelivery,
  ManagedExecutors,
  runCheck,
} from '@hlhaya-porta/capability-bus';

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const signal = new AbortController().signal;
async function setup(t) {
  const cache =
    process.env.HLHAYA_PORTA_TEST_ROOT ??
    (process.platform === 'win32' ? 'F:/dev/cache/hlhaya_porta/tests' : os.tmpdir());
  await fs.mkdir(cache, { recursive: true });
  const dir = await fs.mkdtemp(path.join(cache, '005-cap-')),
    root = path.join(dir, 'repo'),
    blobs = path.join(dir, 'blobs');
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }));
  await fs.mkdir(path.join(root, 'src'), { recursive: true });
  const put = (f, bytes) => fs.writeFile(path.join(root, f), bytes);
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.autocrlf=false', ...args], {
      cwd: root,
      encoding: 'utf8',
      windowsHide: true,
    }).trimEnd();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.test');
  git('config', 'core.autocrlf', 'false');
  await put('contract.ts', 'contract\n');
  await put('src/main.ts', 'before\n');
  await put('unrelated.ts', 'untouched\n');
  git('add', '--all');
  git('commit', '-qm', 'base');
  const profiles = [
    {
      id: 'check',
      label: 'fixed check',
      program: process.execPath,
      args: ['-e', 'process.stdout.write("fixture check");process.exitCode=3;'],
    },
  ];
  const bus = await CapabilityBus.open(root, blobs, profiles);
  return { root, dir, blobs, bus, put, git, base: git('rev-parse', 'HEAD') };
}

test('快照绑定真实基准、HEAD、契约、暂存、暂存外与非忽略二进制原始字节', async (t) => {
  const { bus, put, git, base, root } = await setup(t);
  const snap = () => deliverySnapshot(bus, base, ['contract.ts']);
  const original = await snap();
  await put('src/main.ts', 'edit\n');
  const unstaged = await snap();
  assert.notEqual(original.worktreeHash, unstaged.worktreeHash);
  git('add', 'src/main.ts');
  const staged = await snap();
  assert.notEqual(staged.worktreeHash, unstaged.worktreeHash);
  await put('asset.bin', Buffer.from([0, 255, 4]));
  const binary = await snap();
  await put('asset.bin', Buffer.from([0, 255, 5]));
  assert.notEqual(binary.worktreeHash, (await snap()).worktreeHash);
  await put('contract.ts', 'new contract\n');
  assert.notEqual(original.contractHash, (await snap()).contractHash);
  git('commit', '-qm', 'delivery');
  const next = await snap();
  assert.equal(next.baseCommit, base);
  assert.notEqual(next.deliveryCommit, base);
  await fs.writeFile(path.join(root, '.git/info/exclude'), 'ignored.bin\n');
  await put('ignored.bin', Buffer.from([9, 8, 7]));
  assert.deepEqual(await snap(), next);
  await put('too-big.bin', Buffer.alloc(4 * 1024 * 1024 + 1));
  await assert.rejects(snap(), { code: 'FILE_TOO_LARGE' });
});

test('目录写入重新核权，只将匹配前后像和逐文件授权的 Diff 出站', async (t) => {
  const { bus, root, base, put, git } = await setup(t);
  const f = 'src/main.ts',
    write = { directories: ['src'], relativePath: f, expectedSha256: sha('before\n'), text: 'after\n' };
  await assert.rejects(
    writeScopedFile(bus, write, signal, async () => {
      throw new Error('revoked');
    }),
    /revoked/,
  );
  assert.equal(await fs.readFile(path.join(root, f), 'utf8'), 'before\n');
  assert.throws(() => writeScopedFile(bus, { ...write, relativePath: 'src2/note' }, signal, () => {}), {
    code: 'WRITE_SCOPE_DENIED',
  });
  const rc = await writeScopedFile(bus, write, signal, () => {});
  assert.equal(rc.afterSha256, sha('after\n'));
  await put('private-note', 'other_material_MUST_STAY_LOCAL');
  const policy = {
    baseCommit: base,
    contractPaths: ['contract.ts'],
    allowedPaths: [f],
    includeDiff: true,
    expectedFiles: [rc],
  };
  const out = await reviewMaterial(bus, policy);
  assert.match(out.diff, /\+after/);
  assert.doesNotMatch(JSON.stringify(out), /MUST_STAY_LOCAL/);
  await assert.rejects(reviewMaterial(bus, { ...policy, allowedPaths: [] }), { code: 'DIFF_NOT_AUTHORIZED' });
  await put(f, 'later edit\n');
  await assert.rejects(reviewMaterial(bus, policy), { code: 'DIFF_PREIMAGE_MISMATCH' });
  await assert.rejects(
    commitDelivery(bus, {
      baseCommit: base,
      files: [{ relativePath: f, expectedSha256: rc.afterSha256 }],
      message: 'delivery',
    }),
    { code: 'PREIMAGE_CONFLICT' },
  );
  assert.equal(git('rev-parse', 'HEAD'), base);
});

test('限文件交付提交使用实际原始字节并保留无关暂存及工作区修改', async (t) => {
  const { bus, put, git, base, root } = await setup(t);
  await put('unrelated.ts', 'staged-private\n');
  git('add', 'unrelated.ts');
  await put('unrelated.ts', 'newer-private\n');
  await put('src/main.ts', 'delivered\r\n');
  const request = {
    baseCommit: base,
    files: [{ relativePath: 'src/main.ts', expectedSha256: sha('delivered\r\n') }],
    message: 'approved delivery',
  };
  const id = await commitDelivery(bus, request);
  assert.notEqual(id, base);
  assert.equal(git('rev-parse', 'HEAD'), id);
  assert.equal(git('log', '-1', '--format=%P'), base);
  assert.equal(git('diff-tree', '--no-commit-id', '--name-only', '-r', id), 'src/main.ts');
  assert.equal(git('show', ':unrelated.ts'), 'staged-private');
  assert.equal(git('show', 'HEAD:unrelated.ts'), 'untouched');
  assert.equal(await fs.readFile(path.join(root, 'unrelated.ts'), 'utf8'), 'newer-private\n');
  const blob = execFileSync('git', ['cat-file', 'blob', id + ':src/main.ts'], {
    cwd: root,
    windowsHide: true,
  });
  assert.equal(sha(blob), request.files[0].expectedSha256);
  await assert.rejects(commitDelivery(bus, request), { code: 'BASE_COMMIT_MISMATCH' });
});

test('受管 IPC 先落身份后准许一次动作；登记检查运行独立 PID 并保留退出码', async (t) => {
  const { bus } = await setup(t),
    pool = new ManagedExecutors();
  t.after(() => pool.close());
  const ready = [],
    acted = [];
  const ticket = {
    workspace: bus.workspace,
    signal,
    instanceId: randomUUID(),
    attemptId: randomUUID(),
    async onReady(o) {
      assert.ok(pool.owns(o));
      assert.ok(!pool.owns({ ...o, startedAt: 'mismatch' }));
      ready.push(o);
    },
    async authorize(o) {
      assert.equal(o.pid, ready[0].pid);
      assert.equal(o.parentPid, process.pid);
      acted.push(o);
      return 19;
    },
  };
  assert.equal(await pool.run(ticket), 19);
  assert.equal(ready.length, 1);
  assert.equal(acted.length, 1);
  assert.equal(pool.owns(ready[0]), false);
  assert.throws(() => process.kill(ready[0].pid, 0));
  await assert.rejects(
    pool.run({
      ...ticket,
      instanceId: randomUUID(),
      onReady: async () => {
        throw new Error('db unavailable');
      },
    }),
    /db unavailable/,
  );
  assert.equal(acted.length, 1);
  assert.deepEqual(bus.checkProfiles(), [{ id: 'check', label: 'fixed check' }]);
  const checked = await runCheck(bus, 'check', signal);
  assert.equal(checked.exitCode, 3);
  assert.match(checked.summary, /fixed check · 退出码 3/);
  assert.doesNotMatch(checked.summary, /fixture check/);
  assert.notEqual(checked.pid, process.pid);
  assert.throws(() => process.kill(checked.pid, 0));
  await assert.rejects(runCheck(bus, 'not-registered', signal), { code: 'UNKNOWN_PROFILE' });
});

test('主动关闭时释放仍在等待落库的执行实例，迟到回执不能开启动作', async (t) => {
  const { bus } = await setup(t),
    pool = new ManagedExecutors();
  let started,
    finish,
    called = false;
  const ready = new Promise((r) => {
    started = r;
  });
  const result = pool.run({
    workspace: bus.workspace,
    signal,
    instanceId: randomUUID(),
    attemptId: randomUUID(),
    async onReady(owner) {
      started(owner);
      await new Promise((r) => {
        finish = r;
      });
    },
    async authorize() {
      called = true;
    },
  });
  const failed = assert.rejects(result, { code: 'CANCELLED' });
  const owner = await ready;
  await pool.close();
  await failed;
  finish();
  assert.equal(called, false);
  assert.equal(pool.owns(owner), false);
  assert.throws(() => process.kill(owner.pid, 0));
});

test('限文件写入先检查目标暂存与基准，发布前记录前后像；记录失败不动盘', async (t) => {
  const { bus, root, git, put, base } = await setup(t);
  const relativePath = 'src/main.ts',
    file = path.join(root, relativePath);
  const input = { directories: ['src'], relativePath, expectedSha256: sha('before\n'), text: 'after\n' };
  await put(relativePath, 'staged\n');
  git('add', relativePath);
  await put(relativePath, 'before\n');
  let prepared;
  async function apply(record) {
    await assertDeliveryPath(bus, base, relativePath, signal);
    return writeScopedFile(bus, input, signal, () => {}, record);
  }
  await assert.rejects(
    apply((ch) => {
      prepared = ch;
    }),
    { code: 'FILE_ALREADY_STAGED' },
  );
  assert.equal(prepared, undefined);
  assert.equal(await fs.readFile(file, 'utf8'), 'before\n');
  assert.equal(git('show', ':' + relativePath), 'staged');
  git('restore', '--staged', '--', relativePath);
  await assert.rejects(
    apply((ch) => {
      prepared = ch;
      throw new Error('receipt unavailable');
    }),
    /receipt unavailable/,
  );
  assert.deepEqual(prepared, {
    relativePath,
    beforeSha256: input.expectedSha256,
    afterSha256: sha(input.text),
  });
  assert.equal(await fs.readFile(file, 'utf8'), 'before\n');
});

test('只为四个固定 Git 跟踪元数据生成指纹，继续拒绝取正文、Diff与越链', async (t) => {
  const { bus, put, git, root } = await setup(t);
  await fs.mkdir(path.join(root, '.aoci'));
  const fixed = ['.env.example', '.aoci/.gitignore', '.aoci/config.json', '.aoci/baseline.json'];
  for (const file of fixed) await put(file, 'PUBLIC_SAMPLE_DO_NOT_TRANSMIT\n');
  git('add', '--force', '--', ...fixed);
  git('commit', '-qm', 'metadata');
  const base = git('rev-parse', 'HEAD');
  const snap = () => deliverySnapshot(bus, base, ['contract.ts']);
  const first = await snap();
  await put('.aoci/config.json', 'public updated\n');
  assert.notEqual((await snap()).worktreeHash, first.worktreeHash);
  assert.doesNotMatch(JSON.stringify(first), /PUBLIC_SAMPLE|\.aoci|\.env/);
  for (const file of fixed) {
    await assert.rejects(bus.workspace.readText(file), { code: 'PATH_DENIED' });
    await assert.rejects(bus.workspace.saveText(file, null, 'x'), { code: 'PATH_DENIED' });
  }
  await assert.rejects(
    reviewMaterial(bus, {
      baseCommit: base,
      contractPaths: ['contract.ts'],
      includeDiff: true,
      allowedPaths: ['.env.example'],
      expectedFiles: [{ relativePath: '.env.example', beforeSha256: null, afterSha256: null }],
    }),
    { code: 'PATH_DENIED' },
  );
  await assert.rejects(deliverySnapshot(bus, base, ['.aoci/config.json']), { code: 'PATH_DENIED' });
  const alias = path.join(root, 'extra-link');
  await fs.link(path.join(root, '.aoci/config.json'), alias);
  await assert.rejects(snap(), { code: 'UNSUPPORTED_FILE' });
  await fs.unlink(alias);
  git('rm', '--cached', '--', '.env.example');
  await assert.rejects(snap(), { code: 'PATH_DENIED' });
  git('add', '--force', '--', '.env.example');
  await put('.aoci/private.json', 'private');
  await assert.rejects(snap(), { code: 'PATH_DENIED' });
  await fs.unlink(path.join(root, '.aoci/private.json'));
  await put('.env', 'private');
  git('add', '--force', '--', '.env');
  await assert.rejects(snap(), { code: 'PATH_DENIED' });
});
