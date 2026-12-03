import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { CapabilityBus, ExtensionRuntime } from '@hlhaya-porta/capability-bus';
import { ExtensionSettings } from '../dist/extension-settings.js';
import { folder, remove } from './util.mjs';

async function setup(t) {
  const root = await folder();
  const db = new DatabaseSync(path.join(root, 'prefs.sqlite'));
  const prefs = new ExtensionSettings(db);
  const bus = await CapabilityBus.open(root, path.join(root, 'blobs'));
  const runtime = new ExtensionRuntime('workspace', bus.workspace, [], prefs);
  bus.attachExtensions(runtime);
  t.after(async () => {
    try {
      await runtime.stop();
    } finally {
      db.close();
      await remove(root);
    }
  });
  for (const name of ['Demo', 'Extra']) {
    const dir = path.join(root, '.agents', 'skills', name);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'SKILL.md'), '# ' + name + '\nA test skill');
  }
  const exec = (name, args) =>
    bus.execute(name, args, 'message', new Set(['read_skill']), new AbortController().signal);
  return { bus, prefs, runtime, exec };
}
function afterRead(t, target, method) {
  const arrived = Promise.withResolvers(),
    resume = Promise.withResolvers();
  const original = target[method].bind(target);
  const hook = t.mock.method(target, method, async (...args) => {
    const value = await original(...args);
    arrived.resolve();
    await resume.promise;
    return value;
  });
  return { arrived: arrived.promise, resume: resume.resolve, hook };
}
test('真实 SQLite 技能偏好兼容 Windows 别名，读回期间停用技能或开启 Safe Mode 均丢弃结果', async (t) => {
  const { bus, prefs, exec } = await setup(t);
  const alias = process.platform === 'win32' ? 'dEMo' : 'Demo';
  const target = '.agents/skills/' + alias + '/SKILL.md';
  prefs.set('workspace', 'skill', 'Demo', false);
  assert.equal(prefs.enabled('workspace', 'skill', alias, true), false);
  await assert.rejects(exec('read_file', { file: target }), { code: 'SKILL_DISABLED' });
  for (const mode of ['skill', 'safe']) {
    prefs.set('workspace', 'skill', 'Demo', true);
    prefs.set('', 'mode', 'safe', false);
    const wait = afterRead(t, bus.workspace, 'read');
    const pending = exec('read_file', { file: '.agents/skills/Demo/SKILL.md' });
    await wait.arrived;
    if (mode === 'skill') prefs.set('workspace', 'skill', alias, false);
    else prefs.set('', 'mode', 'safe', true);
    wait.resume();
    await assert.rejects(pending, { code: 'SKILL_DISABLED' });
    wait.hook.mock.restore();
  }
});
test('目录枚举中开启 Safe Mode 后不再读下一份 SKILL.md，返回清空', async (t) => {
  const { bus, prefs } = await setup(t);
  const wait = afterRead(t, bus.workspace, 'read');
  const pending = bus.skills();
  await wait.arrived;
  prefs.set('', 'mode', 'safe', true);
  wait.resume();
  assert.deepEqual(await pending, []);
  assert.equal(wait.hook.mock.callCount(), 1);
});
test('异步检索期间切换授权后，结果不返回已读取的技能摘要', async (t) => {
  const { prefs, runtime, exec } = await setup(t);
  for (const mode of ['skill', 'safe']) {
    prefs.set('', 'mode', 'safe', false);
    prefs.set('workspace', 'skill', 'Demo', true);
    const wait = afterRead(t, runtime, 'search');
    const pending = exec('search_capabilities', { query: 'Demo' });
    await wait.arrived;
    if (mode === 'skill') prefs.set('workspace', 'skill', 'Demo', false);
    else prefs.set('', 'mode', 'safe', true);
    wait.resume();
    const { loaded, output } = await pending;
    assert.deepEqual(JSON.parse(output.content).skills, []);
    assert.ok(!loaded.includes('read_skill'));
    wait.hook.mock.restore();
  }
});
