import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import * as fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { switchCipher } from '../dist/switch-private.js';
import { openSwitchCli } from '../dist/switch-cli.js';

const base =
  process.platform === 'win32'
    ? 'F:/dev/cache/hlhaya_porta/cli-state-tests'
    : path.join(os.tmpdir(), 'porta-cli-state-tests');
const endpoint = 'http://127.0.0.1:18791';
let root;
before(async () => {
  await fs.mkdir(base, { recursive: true });
  root = await fs.mkdtemp(path.join(base, 'run-'));
  for (const [key, suffix] of Object.entries({
    HOME: 'home',
    USERPROFILE: 'home',
    APPDATA: 'roam',
    LOCALAPPDATA: 'local',
    CODEX_HOME: 'codex',
    XDG_CONFIG_HOME: 'xdg',
    TEMP: 'tmp',
    TMP: 'tmp',
  })) {
    const dest = path.join(root, suffix);
    await fs.mkdir(dest, { recursive: true });
    process.env[key] = dest;
  }
});
after(async () => {
  if (root && path.dirname(root).toLowerCase() === path.resolve(base).toLowerCase())
    await fs.rm(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});
async function fixture(t) {
  const dir = await fs.mkdtemp(path.join(root, 'case-')),
    home = path.join(dir, 'home'),
    data = path.join(dir, 'data');
  await fs.mkdir(home);
  await fs.mkdir(data);
  const db = new DatabaseSync(path.join(data, 'state.sqlite'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
  t.after(() => db.close());
  async function open() {
    const s = await openSwitchCli(db, data, home);
    s.origin(endpoint);
    return s;
  }
  return { db, data, home, open };
}
test('opening an actual four-client sealed database migrates state while its old snapshot leaves both newer clients untouched', async (t) => {
  const f = await fixture(t),
    initial = await f.open(),
    token = initial.token();
  const cipher = await switchCipher(f.data, true);
  const packed = f.db.prepare('SELECT sealed FROM cli_switch_state').get().sealed;
  const previous = cipher.open('state', packed);
  previous.settings = previous.settings.filter((c) => !['continue', 'aider'].includes(c.client));
  assert.equal(previous.settings.length, 4);
  const profileKey = cipher.lookup('profile', 'Legacy four');
  f.db.prepare('UPDATE cli_switch_state SET sealed=?').run(cipher.seal('state', previous));
  f.db
    .prepare('INSERT INTO cli_switch_profiles VALUES(?,?)')
    .run(
      profileKey,
      cipher.seal('profile/' + profileKey, { name: 'Legacy four', changes: previous.settings }),
    );
  const migrated = await f.open();
  assert.equal(migrated.token(), token);
  assert.equal(migrated.clients().length, 6);
  const raw = cipher.open('state', f.db.prepare('SELECT sealed FROM cli_switch_state').get().sealed);
  assert.equal(raw.settings.length, 6);
  assert.equal(raw.rev, previous.rev);
  const select = await migrated.preview([{ client: 'aider', mode: 'gateway', model: 'test' }]);
  await migrated.apply(select.previewId);
  const before = await fs.readFile(path.join(f.home, '.aider.conf.yml'));
  const restored = await migrated.previewProfile('Legacy four');
  assert.ok(!restored.files.some((f) => f.client === 'aider' || f.client === 'continue'));
  await migrated.apply(restored.previewId);
  assert.deepEqual(await fs.readFile(path.join(f.home, '.aider.conf.yml')), before);
});
async function crash(f, stage, verb = 'apply') {
  const child = spawn(
    process.execPath,
    [fileURLToPath(new URL('./switch-cli-crash-fixture.mjs', import.meta.url)), f.data, f.home, stage, verb],
    { env: process.env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
  );
  let err = '';
  child.stderr.on('data', (s) => {
    err += s;
  });
  const result = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', resolve);
  });
  assert.equal(result, 73, err.replace(/porta-gw-[0-9a-f]+/gi, '[redacted]'));
}
test('sealed SQLite stash, explicit approval, named profile, restart and rotation invalidate prior previews', async (t) => {
  const f = await fixture(t),
    s = await f.open(),
    key = s.token();
  assert.match(key, /^porta-gw-[a-f0-9]{64}$/);
  assert.equal(s.clients().length, 6);
  const dir = path.join(f.home, '.claude'),
    file = path.join(dir, 'settings.json');
  const original = '{ "env": {"ANTHROPIC_AUTH_TOKEN":"fixture-native-key-726753"}, "model":"orig" }\n';
  await fs.mkdir(dir);
  await fs.writeFile(file, original);
  const p = await s.preview([{ client: 'claude', mode: 'gateway', model: 'group/qa', effort: 'max' }]);
  assert.equal(await fs.readFile(file, 'utf8'), original);
  assert.ok(!JSON.stringify(p).includes(key) && !JSON.stringify(p).includes('fixture-native-key-726753'));
  await s.apply(p.previewId);
  await s.apply(p.previewId);
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).env.ANTHROPIC_AUTH_TOKEN, key);
  assert.deepEqual(await s.saveProfile('工作'), ['工作']);
  const old = await s.preview([{ client: 'claude', mode: 'native' }]);
  const result = await s.rotate();
  assert.equal(result.rotated, true);
  const rotated = s.token();
  assert.notEqual(rotated, key);
  assert.ok(!JSON.stringify(result).includes(rotated));
  await assert.rejects(s.apply(old.previewId), /CLI_PREVIEW_EXPIRED/);
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).env.ANTHROPIC_AUTH_TOKEN, rotated);
  const reopened = await f.open();
  assert.equal(reopened.token(), rotated);
  assert.deepEqual(reopened.profiles(), ['工作']);
  const n = await reopened.preview([{ client: 'claude', mode: 'native' }]);
  await reopened.apply(n.previewId);
  assert.equal(await fs.readFile(file, 'utf8'), original);
  const restored = await reopened.previewProfile('工作');
  await reopened.apply(restored.previewId);
  assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).env.ANTHROPIC_AUTH_TOKEN, rotated);
  for (const name of ['state.sqlite', 'state.sqlite-wal']) {
    const bytes = await fs.readFile(path.join(f.data, name));
    for (const v of [rotated, key, 'fixture-native-key-726753'])
      assert.equal(bytes.includes(Buffer.from(v)), false, name);
  }
  const row = f.db.prepare("SELECT sealed FROM cli_config_stash WHERE client='claude'").get();
  assert.ok(row.sealed instanceof Uint8Array);
  await fs.link(path.join(f.data, 'switchboard.key'), path.join(f.data, 'other-key'));
  await assert.rejects(f.open(), /SWITCH_PRIVATE_KEY_UNSAFE/);
});
test('authenticated ciphertext integrity and missing master fail closed without changing config or rekeying', async (t) => {
  const f = await fixture(t),
    s = await f.open(),
    initial = s.token();
  const p = await s.preview([{ client: 'claude', mode: 'gateway', model: 'group/qa' }]);
  await s.apply(p.previewId);
  const file = path.join(f.home, '.claude', 'settings.json'),
    old = await fs.readFile(file);
  const row = f.db.prepare('SELECT sealed FROM cli_switch_state').get(),
    broken = Buffer.from(row.sealed);
  broken[broken.length - 1] ^= 1;
  f.db.prepare('UPDATE cli_switch_state SET sealed=?').run(broken);
  const bad = await f.open().catch((e) => e);
  if (bad instanceof Error) assert.match(bad.message, /SWITCH_PRIVATE_STORE_INVALID/);
  else assert.throws(() => bad.token(), /SWITCH_PRIVATE_STORE_INVALID/);
  assert.deepEqual(await fs.readFile(file), old);
  f.db.prepare('UPDATE cli_switch_state SET sealed=?').run(row.sealed);
  assert.equal((await f.open()).token(), initial);
  await fs.rename(path.join(f.data, 'switchboard.key'), path.join(f.data, 'held-test-key'));
  await assert.rejects(f.open(), /SWITCH_PRIVATE_KEY_MISSING/);
  await assert.rejects(fs.stat(path.join(f.data, 'switchboard.key')), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(file), old);
});
for (const stage of ['before', 'partial', 'after'])
  test(
    'restart reconciles a durable approval at ' + stage + ' without another native takeover',
    async (t) => {
      const f = await fixture(t),
        s = await f.open(),
        originalToken = s.token();
      await crash(f, stage);
      assert.equal(f.db.prepare('SELECT count(*) n FROM cli_switch_intent').get().n, 1);
      const recovered = await f.open();
      assert.equal(recovered.token(), originalToken);
      assert.equal(recovered.clients().find((c) => c.client === 'gemini').mode, 'gateway');
      assert.equal(f.db.prepare('SELECT count(*) n FROM cli_switch_intent').get().n, 0);
      assert.match(
        await fs.readFile(path.join(f.home, '.gemini', '.env'), 'utf8'),
        /GEMINI_API_KEY=porta-gw-/,
      );
      const n = await recovered.preview([{ client: 'gemini', mode: 'native' }]);
      await recovered.apply(n.previewId);
      await assert.rejects(fs.stat(path.join(f.home, '.gemini', 'settings.json')), { code: 'ENOENT' });
      await assert.rejects(fs.stat(path.join(f.home, '.gemini', '.env')), { code: 'ENOENT' });
    },
  );
test('interrupted rotation plus a foreign edit freezes the old preview and retires the old token', async (t) => {
  const f = await fixture(t),
    s = await f.open();
  const initial = await s.preview([{ client: 'gemini', mode: 'gateway', model: 'group/qa' }]);
  await s.apply(initial.previewId);
  const before = s.token(),
    old = await s.preview([{ client: 'gemini', mode: 'native' }]);
  // This mutation changes two independent credential files, unlike Gemini's single secret-bearing file.
  const c = await s.preview([{ client: 'claude', mode: 'gateway', model: 'group/qa' }]);
  await s.apply(c.previewId);
  await crash(f, 'partial', 'rotate');
  const file = path.join(f.home, '.gemini', '.env'),
    prior = await fs.readFile(file, 'utf8');
  await fs.writeFile(file, 'USER_EDIT=keep\n');
  const blocked = await f.open();
  assert.notEqual(blocked.token(), before);
  assert.equal(s.token(), blocked.token());
  assert.ok(blocked.clients().every((c) => c.recovery === 'conflict'));
  await assert.rejects(blocked.apply(old.previewId), /CLI_RECOVERY_CONFLICT/);
  assert.equal(await fs.readFile(file, 'utf8'), 'USER_EDIT=keep\n');
  assert.equal(f.db.prepare('SELECT count(*) n FROM cli_switch_intent').get().n, 1);
  await fs.writeFile(file, prior);
  await blocked.preview([{ client: 'claude', mode: 'native' }]);
  assert.equal(f.db.prepare('SELECT count(*) n FROM cli_switch_intent').get().n, 0);
  assert.ok(!blocked.clients().some((c) => c.recovery));
  assert.equal(
    JSON.parse(await fs.readFile(path.join(f.home, '.claude', 'settings.json'), 'utf8')).env
      .ANTHROPIC_AUTH_TOKEN,
    blocked.token(),
  );
  assert.ok((await fs.readFile(file, 'utf8')).includes(blocked.token()));
});
