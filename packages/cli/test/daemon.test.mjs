import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { end, fixture, folder, frame, post, remove } from '../../core/test/util.mjs';

const execute = promisify(execFile);
const cli = fileURLToPath(new URL('../dist/main.js', import.meta.url));

test('跨进程 CLI 经本 SID 握手完成状态、会话、配额与一次回环对话', async () => {
  const root = await folder();
  const home = path.join(root, 'cli-home');
  const handshake = path.join(root, 'runtime.json');
  await mkdir(home);
  // 清理由同一个 finally 驱动，握手及数据库须在关闭 daemon 后才可删除。
  const cleanups = [];
  try {
    const f = await fixture(
      { after: (fn) => cleanups.push(fn) },
      (res) => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(frame({ content: 'cli-local-reply' }));
        end(res);
      },
      { runtimeHandshakeFile: handshake, switchboard: { home, resolve: async () => 'fixture' } },
    );
    const session = (await f.api('/api/sessions', post({ title: 'CLI loopback' }))).data.id;
    const invoke = async (...args) => {
      const { stdout } = await execute(process.execPath, [cli, ...args], {
        env: { ...process.env, HLHAYA_PORTA_HANDSHAKE: handshake },
        windowsHide: true,
        timeout: 25000,
      });
      assert.ok(!stdout.includes(f.token));
      return JSON.parse(stdout);
    };
    // 同一用户创建的副本也不能绕过专属 ACL；仅操作本次 F 盘夹具。
    const unsafe = path.join(root, 'inherited.json');
    await writeFile(unsafe, await readFile(handshake));
    if (process.platform === 'win32') {
      const icacls = path.join(process.env.SystemRoot, 'System32', 'icacls.exe');
      await execute(icacls, [unsafe, '/inheritance:e'], {windowsHide: true});
    } else await chmod(unsafe, 0o644);
    await assert.rejects(execute(process.execPath, [cli, 'status'], {
      env: {...process.env, HLHAYA_PORTA_HANDSHAKE: unsafe}, windowsHide: true,
    }), (error) => error.code === 1 && /UNSAFE_HANDSHAKE_ACL/.test(error.stderr) && !error.stderr.includes(f.token));
    assert.ok(await invoke('status'));
    assert.match(JSON.stringify(await invoke('sessions')), new RegExp(session));
    assert.ok(Array.isArray((await invoke('quota')).groups));
    assert.ok(Array.isArray((await invoke('cli-switch')).clients));
    const reply = await invoke('ask', '--session', session, '一次回环验收');
    assert.equal(reply.status, 'completed');
    assert.equal(reply.text, 'cli-local-reply');

    const original = '{"model":"original","custom":17}\r\n';
    await mkdir(path.join(home, '.claude'), {recursive: true});
    const settings = path.join(home, '.claude', 'settings.json');
    await writeFile(settings, original);
    assert.equal((await f.api('/api/switchboard/add', post({
      presetId: 'ollama', channelId: 'fixture-local', models: ['cli-only'],
    }))).status, 200);
    const preview = await invoke('cli-switch', 'claude', 'cli-only');
    assert.ok(preview.previewId);
    assert.equal((await readFile(settings, 'utf8')) === original, true);
    await invoke('cli-switch', '--apply', preview.previewId);
    assert.equal(JSON.parse(await readFile(settings, 'utf8')).model, 'cli-only');
    await f.api('/api/switchboard/save-profile', post({name: 'loopback-test'}));
    await invoke('cli-switch', 'claude', 'native', '--yes');
    assert.ok((await readFile(settings, 'utf8')) === original);
    await invoke('profile', 'use', 'loopback-test', '--yes');
    assert.equal(JSON.parse(await readFile(settings, 'utf8')).model, 'cli-only');
    await invoke('cli-switch', 'claude', 'native', '--yes');
    assert.ok((await readFile(settings, 'utf8')) === original);
    assert.equal(f.up.requests.length, 1);
  } finally {
    try {
      for (const cleanup of cleanups.reverse()) await cleanup();
    } finally {
      await remove(root);
    }
  }
});
