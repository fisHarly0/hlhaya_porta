import assert from 'node:assert/strict';
import test from 'node:test';
import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { startDaemon } from '@hlhaya-porta/core';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { client, folder, policy, post, remove, until, waitRun } from './util.mjs';
import { fixtureEngine } from '../../../apps/desktop/test/phase3-engine-shim.mjs';

const fixture = fileURLToPath(new URL('./engine-fixture.mjs', import.meta.url));
const base = '/api/engine/settings';
test(
  '设置按配置、持久化和受信路径优先；旧回合冻结、首选模型持久化、管理鉴权',
  {
    skip: process.platform !== 'win32',
    timeout: 90000,
  },
  async (t) => {
    const root = await folder(),
      workspace = path.join(root, 'workspace');
    const local = path.join(root, 'local'),
      roaming = path.join(root, 'roaming');
    const bin = path.join(local, 'Programs', 'fixture-bin'),
      manual = path.join(root, 'chosen');
    const npm = path.join(roaming, 'npm'),
      bad = path.join(root, 'untrusted');
    for (const d of [bin, manual, workspace, bad, npm]) await mkdir(d, { recursive: true });
    const original = Object.fromEntries(
      ['PATH', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP'].map((k) => [k, process.env[k]]),
    );
    let daemon;
    t.after(async () => {
      await daemon?.close();
      for (const [k, v] of Object.entries(original)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      await remove(root);
    });
    process.env.LOCALAPPDATA = local;
    process.env.APPDATA = roaming;
    process.env.TMP = process.env.TEMP = root;
    const generated = await fixtureEngine(bin, fixture);
    const exe = path.join(bin, 'codex.exe'),
      picked = path.join(manual, 'codex.exe');
    await copyFile(generated, path.join(bad, 'codex.exe'));
    await copyFile(generated, picked);
    // 仅声明受控 npm 包的外形并放置无效字节，以此核验未安装官方程序时保持 unavailable。
    const fakeRoot = path.join(npm, 'node_modules/@openai/codex');
    await mkdir(path.join(fakeRoot, 'bin'), { recursive: true });
    await writeFile(path.join(npm, 'codex.cmd'), 'placeholder: should never execute');
    await writeFile(
      path.join(fakeRoot, 'package.json'),
      JSON.stringify({ name: '@openai/codex', version: '0.153.4', bin: { codex: 'bin/codex.js' } }),
    );
    await writeFile(path.join(fakeRoot, 'bin/codex.js'), '// unsigned fixture');
    process.env.PATH = [bad, '.', npm, bin, manual].join(path.delimiter);
    const token = randomUUID(),
      databaseFile = path.join(root, 'core.sqlite');
    const start = async (extra = {}) => {
      daemon = await startDaemon({
        databaseFile,
        bootToken: token,
        trustedRoots: [workspace],
        ...extra,
        gateway: new RelayGateway([], policy, async () => null),
      });
      return client(daemon.url, token);
    };
    let api = await start();
    assert.equal((await fetch(daemon.url + base)).status, 403);
    assert.equal((await api(base)).data.source, 'none');
    assert.equal((await api(base, post({ model: 'chosen-default' }))).data.available, false);
    const worktreeProgram = path.join(workspace, 'codex.exe');
    await copyFile(generated, worktreeProgram);
    for (const executable of [worktreeProgram, picked, generated, null]) {
      const rejected = await api(base, post({ model: 'bad', executable }));
      assert.equal(rejected.status, 403);
      assert.equal(rejected.error.code, 'ENGINE_PICK_REQUIRED');
    }
    for (const file of [
      generated,
      worktreeProgram,
      path.join(npm, 'codex.cmd'),
      path.join(fakeRoot, 'bin/codex.js'),
    ])
      assert.throws(() => daemon.enginePick('bad', file), { code: 'ENGINE_INVALID_EXECUTABLE' });
    assert.equal((await api(base)).data.source, 'none');
    assert.equal((await api(base)).data.model, 'chosen-default');
    await assert.rejects(access(path.join(workspace, '.engine-shim-pids')), { code: 'ENOENT' });
    assert.equal(
      (await api('/api/engine/rescan', post({ executable: picked }))).error.code,
      'INVALID_REQUEST',
    );
    await copyFile(generated, exe);
    assert.deepEqual((await api('/api/engine/rescan', post())).data, {
      source: 'discovered',
      model: 'chosen-default',
      executable: exe,
      available: true,
    });
    const sid = (await api('/api/sessions', post({ workspacePath: workspace }))).data.id;
    const session = '/api/sessions/' + sid;
    const source = (await api(session + '/engines')).data.engines[1];
    assert.equal(source.billingLabel, 'ChatGPT 账号额度');
    const send = (text, billingFingerprint) =>
      api(
        session + '/turns',
        post({ text, clientTurnId: randomUUID(), engine: 'codex-app-server', billingFingerprint }),
      );
    const response = await send('file', source.billingFingerprint);
    assert.equal(response.status, 201);
    const approval = await until(async () => (await api(session)).data.pendingApprovals?.[0]);
    assert.deepEqual(daemon.enginePick('manual-model', picked), {
      source: 'manual',
      model: 'manual-model',
      executable: picked,
      available: true,
    });
    await api('/api/approvals/' + approval.id + '/decision', post({ approve: true }));
    await waitRun(api, response.data.run.runId, 'completed');
    assert.equal(await readFile(path.join(workspace, 'approved.txt'), 'utf8'), 'hello');
    assert.equal((await send('stale', source.billingFingerprint)).error.code, 'BILLING_FINGERPRINT_CHANGED');
    const updated = (await api(session + '/engines')).data.engines[1];
    assert.notEqual(updated.billingFingerprint, source.billingFingerprint);
    assert.equal(updated.model, 'manual-model');
    assert.equal((await api('/api/engine/rescan', post())).data.executable, picked);
    await daemon.close();
    api = await start({ codexEngine: { executable: generated, model: 'explicit-model' } });
    assert.deepEqual((await api(base)).data, {
      source: 'config',
      model: 'explicit-model',
      executable: generated,
      available: true,
    });
    assert.equal((await api(base, post({ model: 'overwritten' }))).error.code, 'ENGINE_CONFIG_READ_ONLY');
    await daemon.close();
    api = await start();
    assert.equal((await api(base)).data.model, 'manual-model');
    await daemon.close();
    const db = new DatabaseSync(databaseFile);
    try {
      assert.deepEqual(
        JSON.parse(db.prepare("SELECT value FROM host_settings WHERE key='engine'").get().value),
        { model: 'manual-model', executable: picked },
      );
      db.prepare("UPDATE host_settings SET value=? WHERE key='engine'").run('not a preferences object');
    } finally {
      db.close();
    }
    api = await start();
    assert.equal((await api(base)).data.available, false);
    assert.equal((await api(session + '/engines')).data.engines[0].available, true);
    assert.equal(daemon.enginePick('repaired', picked).available, true);
  },
);
