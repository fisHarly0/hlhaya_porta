import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { allowTeamWrite, assertTeamClean, CapabilityBus, teamConflicts } from '@hlhaya-porta/capability-bus';

const slot = (writablePaths = [], writableGlobs = [], requestedPaths = []) => ({
  writablePaths,
  writableGlobs,
  requestedPaths,
});
const pair = (engineering, ui) => ({ engineering, ui });
const owner = (path, ownerRole) => ({ path, ownerRole });
const overlaps = (path) => [{ path, roles: ['engineering', 'ui'] }];

test('两个工作树的逻辑目录按 Windows 大小写和段边界仲裁', () => {
  const slots = pair(slot(['packages/contracts/src']), slot(['PACKAGES/contracts/src', 'apps/web/src']));
  assert.deepEqual(
    teamConflicts(slots, []).map((x) => x.path.toLowerCase()),
    ['packages/contracts/src'],
  );
  assert.equal(allowTeamWrite(slots, [], 'ui', 'apps/web/src/view.tsx'), false);
  const owners = [owner('Packages/Contracts/Src', 'engineering')];
  assert.deepEqual(teamConflicts(slots, owners), []);
  assert.equal(allowTeamWrite(slots, owners, 'engineering', 'packages/contracts/SRC/relay.ts'), true);
  assert.equal(allowTeamWrite(slots, owners, 'ui', 'packages/contracts/SRC/relay.ts'), false);
  assert.equal(allowTeamWrite(slots, owners, 'ui', 'apps/web/src/view.tsx'), true);
  assert.equal(allowTeamWrite(slots, owners, 'ui', 'apps/web/src-extra/view.tsx'), false);
  assert.deepEqual(teamConflicts(pair(slot(['src']), slot(['src2'])), []), []);
});

test('较窄的文件负责人不能代替整个交集授权，互相矛盾的负责人不能解锁', () => {
  const slots = pair(slot(['src']), slot(['src/editor']));
  const narrow = [owner('src/editor/one.ts', 'ui')];
  assert.deepEqual(teamConflicts(slots, narrow), overlaps('src/editor'));
  assert.equal(allowTeamWrite(slots, narrow, 'ui', 'src/editor/one.ts'), false);
  const conflicting = [owner('src/editor', 'engineering'), ...narrow];
  assert.deepEqual(teamConflicts(slots, conflicting), overlaps('src/editor'));
  assert.equal(allowTeamWrite(slots, conflicting, 'engineering', 'src/editor/two.ts'), false);
  const covered = [owner('src/editor', 'ui')];
  assert.deepEqual(teamConflicts(slots, covered), []);
  assert.equal(allowTeamWrite(slots, covered, 'ui', 'src/other.ts'), false);
  assert.equal(allowTeamWrite(slots, covered, 'engineering', 'src/other.ts'), true);
});

test('目录树、单层 glob 及精确文件只按实际交集预检', () => {
  const claims = (a, b) => teamConflicts(pair(slot([], a), slot([], b)), []);
  assert.deepEqual(claims(['src/*.ts'], ['src/*.tsx']), []);
  assert.deepEqual(claims(['src/*.ts'], ['src/*.test.ts']), overlaps('src/*.test.ts'));
  assert.deepEqual(claims(['src/*.ts'], ['src/view/**']), []);
  assert.deepEqual(claims(['src/*.ts'], ['src/view/item.ts']), []);
  assert.deepEqual(claims(['src/**'], ['src']), []);
  assert.deepEqual(claims(['src/**'], ['src/editor.ts']), overlaps('src/editor.ts'));
  assert.deepEqual(claims(['*.ts'], ['index.ts']), overlaps('index.ts'));
  const slots = pair(slot(['src']), slot([], ['src/*.ts']));
  assert.deepEqual(teamConflicts(slots, [owner('src/card.ts', 'ui')]), overlaps('src/*.ts'));
  assert.deepEqual(teamConflicts(slots, [owner('src', 'engineering')]), []);
  assert.equal(allowTeamWrite(slots, [owner('src', 'engineering')], 'ui', 'src/card.ts'), false);
});

test('预计修改目标不能扩大授权，写入时要求精确命中本次请求', () => {
  const slots = pair(slot(['工程'], [], ['工程/审查.ts']), slot([], ['views/*.tsx'], ['views/Button.tsx']));
  assert.deepEqual(teamConflicts(slots, []), []);
  assert.equal(allowTeamWrite(slots, [], 'engineering', '工程/审查.ts'), true);
  assert.equal(allowTeamWrite(slots, [], 'engineering', '工程/其他.ts'), false);
  assert.equal(allowTeamWrite(slots, [], 'ui', 'views/BUTTON.tsx'), true);
  assert.equal(allowTeamWrite(slots, [], 'ui', 'views/button.tsx/other.tsx'), false);
  const outside = pair(slot(['src']), slot(['views'], [], ['src/relay.ts']));
  assert.throws(() => teamConflicts(outside, []), { code: 'TEAM_REQUEST_OUT_OF_SCOPE' });
  assert.equal(allowTeamWrite(outside, [owner('src/relay.ts', 'ui')], 'ui', 'src/relay.ts'), false);
  const separateClaims = pair(slot(['src'], [], ['src/a.ts']), slot(['src'], [], ['src/b.ts']));
  assert.deepEqual(teamConflicts(separateClaims, []), overlaps('src'));
});

test('Windows 越界、别名、设备名与不可验证的 glob 一律拒绝', () => {
  const slots = pair(slot(['src']), slot(['views']));
  for (const target of [
    'src/../views/card.ts',
    'src/./card.ts',
    'D:/repo/src/card.ts',
    'src/card.ts:meta',
    'src//a.ts',
    'src/CON.ts',
    'src/FOO.',
    'src\\card.ts',
    'src/.git/config',
    'src/stra\u00dfe.ts',
    'src/e\u0301.ts',
  ]) {
    assert.equal(allowTeamWrite(slots, [], 'engineering', target), false, target);
  }
  for (const pattern of [
    'src/**/thing.ts',
    'src/[ab].ts',
    'src/*foo.ts',
    'src/?oo.ts',
    '**',
    '/src/*.ts',
    'src/../views/**',
  ]) {
    const invalid = pair(slot([], [pattern]), slot(['views']));
    assert.throws(() => teamConflicts(invalid, []), undefined, pattern);
    assert.equal(allowTeamWrite(invalid, [], 'engineering', 'src/a.ts'), false, pattern);
  }
  assert.equal(allowTeamWrite(slots, [], 'unknown', 'src/a.ts'), false);
});

test('同仓两棵真实工作树逐棵验证暂存区、磁盘和非忽略文件，保留文件与 index', async (t) => {
  const cache =
    process.env.HLHAYA_PORTA_TEST_ROOT ??
    (process.platform === 'win32' ? 'F:/dev/cache/hlhaya_porta/tests' : os.tmpdir());
  await fs.mkdir(cache, { recursive: true });
  const sandbox = await fs.mkdtemp(path.join(cache, '006-team-paths-'));
  t.after(() => fs.rm(sandbox, { recursive: true, force: true, maxRetries: 5 }));
  const eng = path.join(sandbox, 'engineering'),
    ui = path.join(sandbox, 'ui');
  await fs.mkdir(eng);
  const git = (cwd, ...args) =>
    execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  git(eng, 'init', '-q', '-b', 'main');
  git(eng, 'config', 'user.name', 'Fixture');
  git(eng, 'config', 'user.email', 'fixture@example.test');
  await fs.writeFile(path.join(eng, '.gitignore'), 'ignored.bin\n');
  await fs.writeFile(path.join(eng, 'contract.ts'), 'v1\n');
  git(eng, 'add', '.');
  git(eng, 'commit', '-qm', 'base');
  git(eng, 'worktree', 'add', '-qb', 'ui-work', ui);
  const engBus = await CapabilityBus.open(eng, path.join(sandbox, 'eng-blobs'), []);
  const uiBus = await CapabilityBus.open(ui, path.join(sandbox, 'ui-blobs'), []);
  assert.equal(await assertTeamClean(engBus), true);
  assert.equal(await assertTeamClean(uiBus), true);
  await fs.writeFile(path.join(eng, 'contract.ts'), 'v2\n');
  assert.equal(await assertTeamClean(engBus), false);
  assert.equal(await assertTeamClean(uiBus), true);
  git(eng, 'add', 'contract.ts');
  const staged = git(eng, 'rev-parse', ':contract.ts');
  assert.equal(await assertTeamClean(engBus), false);
  assert.equal(git(eng, 'rev-parse', ':contract.ts'), staged);
  assert.equal(await fs.readFile(path.join(eng, 'contract.ts'), 'utf8'), 'v2\n');
  await fs.writeFile(path.join(ui, 'ignored.bin'), 'x');
  assert.equal(await assertTeamClean(uiBus), true);
  await fs.writeFile(path.join(ui, 'new.txt'), 'new');
  assert.equal(await assertTeamClean(uiBus), false);
  await fs.unlink(path.join(ui, 'new.txt'));
  git(ui, 'update-index', '--assume-unchanged', 'contract.ts');
  assert.equal(await assertTeamClean(uiBus), false);
  assert.match(git(ui, 'ls-files', '-v', 'contract.ts'), /^h /);
  git(ui, 'update-index', '--no-assume-unchanged', 'contract.ts');
  assert.equal(await assertTeamClean(uiBus), true);
});
