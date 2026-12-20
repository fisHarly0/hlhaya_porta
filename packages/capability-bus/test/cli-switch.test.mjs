import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import * as fs from 'node:fs/promises';
import { promises as fsApi } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { prepareCliSwitch } from '../dist/cli-switch/index.js';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

const win = process.platform === 'win32';
const base = win
  ? resolveTestRoot("cli-switch-tests")
  : path.join(os.tmpdir(), 'porta-cli-switch-tests');
let fixture;
const token = 'porta-gw-' + '832e'.repeat(16);
const endpoint = 'http://127.0.0.1:18791';
const cli = ['codex', 'claude', 'gemini', 'opencode'];
const changes = (mode, model = 'group/review', effort = 'high') =>
  cli.map((client) => ({ client, mode, model, effort, supportedReasoningLevels: ['low', 'high', 'max'] }));
const parseJsonc = (text) =>
  JSON.parse(
    text
      .replace(/"(?:\\.|[^"\\])*"|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g, (m) => (m.startsWith('/') ? ' ' : m))
      .replace(/,\s*}/g, '}')
      .replace(/^\ufeff/, ''),
  );
const codex = '.codex/config.toml',
  catalog = '.codex/porta-models.json',
  claude = '.claude/settings.json';
const gemini = '.gemini/settings.json',
  env = '.gemini/.env',
  opencode = '.config/opencode/opencode.jsonc';
async function put(home, rel, text) {
  const file = path.join(home, rel);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, text);
}
const read = (home, rel) => fs.readFile(path.join(home, rel), 'utf8');
async function home(t) {
  const dir = await fs.mkdtemp(path.join(fixture, 'client-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 }));
  return dir;
}
const plan = (home, changes, stashes) => prepareCliSwitch({ home, endpoint, token, changes, stashes });
before(async () => {
  await fs.mkdir(base, { recursive: true });
  fixture = await fs.mkdtemp(path.join(base, 'run-'));
  for (const [key, suffix] of Object.entries({
    HOME: 'home',
    USERPROFILE: 'home',
    APPDATA: 'appdata',
    LOCALAPPDATA: 'local',
    CODEX_HOME: 'codex',
    XDG_CONFIG_HOME: 'xdg',
    TEMP: 'tmp',
    TMP: 'tmp',
  })) {
    const target = path.join(fixture, suffix);
    await fs.mkdir(target, { recursive: true });
    process.env[key] = target;
  }
});
after(async () => {
  if (fixture && path.dirname(fixture).toLowerCase() === path.resolve(base).toLowerCase())
    await fs.rm(fixture, { recursive: true, force: true, maxRetries: 2, retryDelay: 100 });
});
test('Continue JSONC and Aider YAML preserve other models, comments and raw native bytes through rotation', async (t) => {
  const dir = await home(t),
    c = '.continue/config.json',
    a = '.aider.conf.yml';
  const existing = '{"title":"local","model":"unchanged"}';
  const originalC =
    '\ufeff{\r\n // choices\r\n "models": [' +
    existing +
    ',\r\n' +
    '{"title":"Porta Gateway","apiBase":"old","role":"keep" /* preserved */},],\r\n}\r\n';
  const originalA =
    '# 文案\r\nother:\r\n  model: nested\r\nmodel: "native"  # old\r\n' +
    'openai-api-key: old-placeholder # preserve\r\n';
  await put(dir, c, originalC);
  await put(dir, a, originalA);
  const choices = ['continue', 'aider'].map((client) => ({ client, mode: 'gateway', model: 'group/test' }));
  const first = await plan(dir, choices);
  assert(!JSON.stringify(first.preview).includes(token));
  await first.apply();
  const cfg = await read(dir, c),
    y = await read(dir, a);
  assert.ok(cfg.includes(existing) && cfg.includes('/* preserved */') && cfg.includes(token));
  assert.ok(y.includes('  model: nested\r\n') && y.includes('"openai/group/test"  # old'));
  const updated = 'porta-gw-' + 'a'.repeat(64);
  const second = await prepareCliSwitch({
    home: dir,
    endpoint,
    token: updated,
    changes: choices,
    stashes: first.stashes,
  });
  await second.apply();
  for (const rel of [c, a]) {
    const body = await read(dir, rel);
    assert(body.includes(updated));
    assert(!body.includes(token));
  }
  const back = await plan(
    dir,
    choices.map((s) => ({ client: s.client, mode: 'native' })),
    second.stashes,
  );
  await back.apply();
  assert.equal(await read(dir, c), originalC);
  assert.equal(await read(dir, a), originalA);
});
test('ambiguous Continue entries, YAML aliases and an edited preimage do not rewrite either client', async (t) => {
  const dir = await home(t),
    c = '.continue/config.json',
    a = '.aider.conf.yml';
  const select = (client) => ({ client, mode: 'gateway', model: 'local' });
  await put(dir, c, '{"models":[{"title":"Porta Gateway"},{"title":"Porta Gateway"}]}');
  await assert.rejects(plan(dir, [select('continue')]), /AMBIGUOUS_CONTINUE_MODEL/);
  await put(dir, c, '{"models":[/* mine */]}');
  await put(dir, a, 'model: &m native\nsecond: *m\n');
  await assert.rejects(plan(dir, [select('aider')]), /AMBIGUOUS_AIDER_YAML/);
  await put(dir, a, '# keep me\n');
  const p = await plan(dir, [select('continue'), select('aider')]);
  await put(dir, a, 'model: independent\n');
  await assert.rejects(p.apply(), /CHANGED/);
  assert.equal(await read(dir, c), '{"models":[/* mine */]}');
  assert.equal(await read(dir, a), 'model: independent\n');
});
test('existing TOML dotted provider remains valid without redeclaring an implicit table', async (t) => {
  const dir = await home(t);
  await put(dir, codex, '[model_providers]\nporta.custom = "keep" # imported user field\n');
  const p = await plan(dir, [{ client: 'codex', mode: 'gateway', model: 'local' }]);
  await p.apply();
  const content = await read(dir, codex);
  assert.ok(!content.includes('[model_providers.porta]'));
  assert.ok(content.includes('porta.custom = "keep" # imported user field'));
  assert.ok(content.includes('porta.wire_api = "responses"'));
});
test('four clients switch, change model, apply profile and restore unowned bytes and native fields', async (t) => {
  const dir = await home(t);
  const initial = new Map([
    [
      codex,
      '\ufeff# 首页\r\nmodel  = \'native\'   # model comment\r\nmodel_reasoning_effort = "low"\r\n[named."other"]\r\nnote = """\r\n[model_providers.porta]\r\nthis is a multiline string\r\n"""\r\n',
    ],
    [
      claude,
      '{\r\n  "model" : "native",\r\n  "env": {\r\n    "ANTHROPIC_AUTH_TOKEN": "fixture-native-private",\r\n    "SHELL_COLOR": "green"\r\n  },\r\n  "custom": { "x" : 42 }\r\n}\r\n',
    ],
    [gemini, '{ "theme" : "native", "security": {"auth":{"selectedType":"oauth-personal"}} }\r\n'],
    [
      env,
      '# 保留这一行\r\nexport GEMINI_API_KEY = "fixture-not-a-real-key" # key comment\r\nUSER_CUSTOM=半角 # keep\r\n',
    ],
    [
      opencode,
      '\ufeff{\r\n\t/* 我的内容 */ "provider": {"other":{"options":{"baseURL":"https://example.test/a//b"}}},\r\n\t// 尾部注释\r\n\t"unrelated": [ true, false ],\r\n}\r\n',
    ],
  ]);
  for (const [file, bytes] of initial) await put(dir, file, bytes);
  await put(dir, '.codex/auth.json', 'private-file-untouched');
  const a = await plan(dir, changes('gateway'));
  const preview = JSON.stringify(a.preview);
  for (const secret of [token, 'fixture-native-private', 'fixture-not-a-real-key'])
    assert.equal(preview.includes(secret), false);
  assert.equal(a.preview.files.length, 6);
  for (const [file, bytes] of initial) assert.equal(await read(dir, file), bytes);
  await a.apply();
  await a.apply();
  assert.match(await read(dir, codex), /wire_api = "responses"/);
  assert.match(await read(dir, codex), /model  = "group\/review"   # model comment/);
  assert.equal(JSON.parse(await read(dir, catalog)).models[0].slug, 'group/review');
  const claudeConfig = JSON.parse(await read(dir, claude));
  assert.equal(claudeConfig.env.ANTHROPIC_AUTH_TOKEN, token);
  for (const alias of ['OPUS', 'SONNET', 'HAIKU', 'FABLE'])
    assert.equal(claudeConfig.env['ANTHROPIC_DEFAULT_' + alias + '_MODEL'], 'group/review');
  assert.equal(JSON.parse(await read(dir, gemini)).security.auth.selectedType, 'gemini-api-key');
  assert.match(await read(dir, env), / # key comment\r\n/);
  assert.equal(parseJsonc(await read(dir, opencode)).provider.porta.options.apiKey, token);
  assert.equal(parseJsonc(await read(dir, opencode)).small_model, 'porta/group/review');
  const b = await plan(dir, changes('gateway', 'model.two', 'low'), a.stashes);
  await b.apply();
  const c = await plan(
    dir,
    [{ client: 'claude', mode: 'gateway', model: 'group/review', effort: 'max' }],
    b.stashes,
  );
  await c.apply();
  assert.equal(JSON.parse(await read(dir, claude)).env.CLAUDE_CODE_EFFORT_LEVEL, 'max');
  const n = await plan(dir, changes('native'), c.stashes);
  await n.apply();
  for (const [file, bytes] of initial) {
    const restored = await read(dir, file);
    if (file === codex) {
      assert.ok(restored.startsWith(bytes));
      assert.match(restored, /\[model_providers\.porta\]\r\nname = "Porta"/);
    } else assert.equal(restored, bytes, file);
    assert.equal(restored.includes(token), false, file);
  }
  await assert.rejects(read(dir, catalog), { code: 'ENOENT' });
  assert.equal(await read(dir, '.codex/auth.json'), 'private-file-untouched');
  assert.deepEqual(n.stashes, {});
});
test('composite changes fail closed for unsupported array tables, duplicate fields, late edits and unsafe destinations', async (t) => {
  const dir = await home(t);
  const c = [{ client: 'claude', mode: 'gateway', model: 'mock' }];
  await put(dir, codex, '[[model_providers.porta]]\nname="original"\n');
  await assert.rejects(plan(dir, changes('gateway')), /CLI_TOML_TABLE_CONFLICT/);
  await put(dir, claude, '{"model":"a","model":"b"}');
  await assert.rejects(plan(dir, c), /AMBIGUOUS_JSONC/);
  await put(dir, claude, JSON.stringify({ env: { ANTHROPIC_AUTH_TOKEN: token } }));
  await assert.rejects(plan(dir, c), /CLI_UNMANAGED_GATEWAY_TOKEN/);
  await put(dir, claude, '{}');
  const p = await plan(dir, c);
  await put(dir, claude, '{"manual":"keep"}');
  await assert.rejects(p.apply(), /CLI_PREIMAGE_CHANGED/);
  assert.equal(await read(dir, claude), '{"manual":"keep"}');
  const target = await home(t);
  await put(target, 'secret.txt', 'unrelated');
  await fs.unlink(path.join(dir, claude));
  await fs.link(path.join(target, 'secret.txt'), path.join(dir, claude));
  await assert.rejects(plan(dir, c), /CLI_PATH_REDIRECTED/);
  assert.equal(await read(target, 'secret.txt'), 'unrelated');
  await fs.unlink(path.join(dir, claude));
  await fs.rmdir(path.join(dir, '.claude'));
  await fs.symlink(target, path.join(dir, '.claude'), win ? 'junction' : 'dir');
  try {
    await assert.rejects(plan(dir, c), /CLI_PATH_REDIRECTED/);
  } finally {
    await fs.unlink(path.join(dir, '.claude'));
  }
  await assert.rejects(
    prepareCliSwitch({ home: dir, endpoint: 'http://localhost:80/path', token, changes: c }),
    /INVALID_GATEWAY/,
  );
  await assert.rejects(
    prepareCliSwitch({ home: dir, endpoint, token: 'management-token', changes: c }),
    /INVALID_GATEWAY/,
  );
});
test('failure after the first file publishes restores only this batch, retaining an independent edit', async (t) => {
  const dir = await home(t);
  await put(dir, claude, '{ "model": "before" }');
  await put(dir, gemini, '{}');
  const p = await plan(dir, [
    { client: 'claude', mode: 'gateway', model: 'one' },
    { client: 'gemini', mode: 'gateway', model: 'two' },
  ]);
  const rename = fsApi.rename;
  let published = false;
  t.mock.method(fsApi, 'rename', async (a, b) => {
    await rename(a, b);
    if (!published && path.resolve(b) === path.resolve(dir, claude)) {
      published = true;
      await put(dir, gemini, '{"user":"retain"}');
    }
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(p.apply(), /CLI_PREIMAGE_CHANGED/);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.equal(published, true);
  assert.equal(await read(dir, claude), '{ "model": "before" }');
  assert.equal(await read(dir, gemini), '{"user":"retain"}');
});
test('new configs, persisted token-free stash metadata, explicit compensation, and stale native restore', async (t) => {
  const dir = await home(t),
    request = [{ client: 'gemini', mode: 'gateway', model: 'group/one' }];
  const p = await plan(dir, request);
  await p.apply();
  await p.rollback();
  await p.rollback();
  await assert.rejects(read(dir, env), { code: 'ENOENT' });
  const a = await plan(dir, request);
  await a.apply();
  assert.equal(JSON.stringify(a.stashes).includes(token), false);
  await put(dir, env, (await read(dir, env)) + 'MANUAL=retain\n');
  const restored = await plan(dir, [{ client: 'gemini', mode: 'native' }], a.stashes);
  await restored.apply();
  assert.equal(await read(dir, env), 'MANUAL=retain\n');
  const b = await plan(dir, request);
  await b.apply();
  await put(dir, env, (await read(dir, env)).replace(token, 'new-manual-value'));
  await assert.rejects(
    plan(dir, [{ client: 'gemini', mode: 'native' }], b.stashes),
    /CLI_FILE_CHANGED_SINCE_SWITCH/,
  );
  assert.match(await read(dir, env), /new-manual-value/);
});

test(
  'Windows atomic publication waits out a real shared reader and rechecks edits before retrying',
  { skip: !win },
  async (t) => {
    const dir = await home(t);
    const client = [{ client: 'claude', mode: 'gateway', model: 'one' }];
    const original = '{ "model": "native" }\n';
    const external = '{ "model": "edited outside" }\n';
    const file = path.join(dir, claude);
    for (const outcome of ['release', 'edit', 'held']) {
      await put(dir, claude, original);
      const p = await plan(dir, client);
      const lock = spawn(
        path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "$ErrorActionPreference='Stop'; $f=[IO.File]::Open($env:PORTA_SHARE_PATH,'Open','Read','ReadWrite'); " +
            "try { [Console]::WriteLine('ready'); [Console]::Out.Flush(); $null=[Console]::ReadLine() } finally { $f.Dispose() }",
        ],
        {
          env: { ...process.env, PORTA_SHARE_PATH: file },
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'ignore'],
        },
      );
      const closed = once(lock, 'close');
      try {
        const ready = await Promise.race([
          once(lock.stdout, 'data').then(([b]) => String(b).trim()),
          closed.then(() => null),
        ]);
        assert.equal(ready, 'ready');
        let busy;
        const rename = fsApi.rename;
        t.mock.method(fsApi, 'rename', async (from, to) => {
          try {
            return await rename(from, to);
          } catch (e) {
            if (!busy && path.resolve(to) === file) {
              busy = e.code;
              if (outcome !== 'held') {
                lock.stdin.end('\n');
                await closed;
                if (outcome === 'edit') await put(dir, claude, external);
              }
            }
            throw e;
          }
        });
        syncBuiltinESMExports();
        if (outcome === 'held') {
          await assert.rejects(p.apply(), /CLI_CONFIG_BUSY_OR_DENIED/);
          assert.equal(await read(dir, claude), original);
        } else if (outcome === 'edit') {
          await assert.rejects(p.apply(), /CLI_PREIMAGE_CHANGED/);
          assert.equal(await read(dir, claude), external);
        } else {
          await p.apply();
          assert.equal(JSON.parse(await read(dir, claude)).env.ANTHROPIC_AUTH_TOKEN, token);
        }
        assert.ok(['EBUSY', 'EPERM', 'EACCES'].includes(busy));
        assert.ok(!(await fs.readdir(path.dirname(file))).some((name) => name.startsWith('.porta-write-')));
        t.diagnostic('Windows rename returned ' + busy + ' for ' + outcome);
      } finally {
        t.mock.restoreAll();
        syncBuiltinESMExports();
        lock.stdin.end();
        if (lock.exitCode === null) lock.kill();
        await closed;
      }
    }
  },
);
