import assert from 'node:assert/strict';
import path from 'node:path';
import { access, readFile } from 'node:fs/promises';
import { pickEngine, pickFolder } from './picker-driver.mjs';
import { exerciseChannels, verifyChannelsAfterRestart } from './phase4-channel-scenarios.mjs';

const field = (name) => '[aria-label="' + name + '"]';
const q = JSON.stringify;
const checkbox = 'input[aria-label="确认本次 Codex 费用来源"]';
const model = 'local-013-model';
async function chooseSession(page, dir, win) {
  const root = path.join(dir, 'workspace');
  const known = await page.js('window.porta.listWorkspaces()');
  if (!known.some((r) => Object.values(r).includes(root))) await pickFolder(page, win, root);
  await page.wait(
    '[...document.querySelectorAll(\'select[aria-label="新会话工作区"] option\')].some(o=>o.value===' +
      q(root) +
      ')',
  );
  await page.input(field('新会话工作区'), root);
  const count = (await page.js('window.porta.sessions()')).length;
  await page.click('新建');
  await page.wait('document.querySelector(".chat-header-title")?.innerText===' + q('新会话 #' + (count + 1)));
  await page.input(field('执行引擎'), 'codex-app-server');
}
async function openSettings(page, expected) {
  await page.click('引擎设置');
  await page.wait('document.querySelector("[data-engine-source]")?.dataset.engineSource===' + q(expected));
}
async function closeSettings(page) {
  await page.click('关闭');
  await page.wait('!document.querySelector("dialog[open]")');
}
export async function exerciseZeroConfig(page, win, dir, phase) {
  if (phase === 'channels') return exerciseChannels(page, dir);
  if (phase === 'channel-recovery') return verifyChannelsAfterRestart(page, dir);
  const discovered = path.join(process.env.LOCALAPPDATA, 'Programs', 'PortaEngineFixture', 'codex.exe');
  const manual = path.join(dir, 'manual', 'codex.exe');
  if (phase !== 'explicit') assert.equal(process.env.HLHAYA_PORTA_CONFIG, undefined);
  await chooseSession(page, dir, win);
  if (phase === 'explicit') {
    await openSettings(page, 'config');
    assert.equal(await page.js('document.querySelector(\'[aria-label="默认模型"]\').value'), 'immutable-model');
    assert.ok(await page.js('document.querySelector(\'[aria-label="默认模型"]\').disabled'));
    assert.ok(
      await page.js(
        '[...document.querySelectorAll("dialog button")].find(b=>b.innerText==="选择可执行文件").disabled',
      ),
    );
    return;
  }
  if (phase === 'engine-reopen') {
    await openSettings(page, 'manual');
    assert.equal(await page.js('document.querySelector("[data-engine-path]").innerText'), manual);
    assert.equal(await page.js('document.querySelector(\'[aria-label="默认模型"]\').value'), model);
    return;
  }
  assert.equal(phase, 'engine');
  await openSettings(page, 'discovered');
  assert.equal(await page.js('document.querySelector("[data-engine-path]").innerText'), discovered);
  await page.click('重新扫描');
  await page.text('已重新扫描。');
  await pickEngine(page, win, null);
  await page.text('已取消选择，现有设置已保留。');
  assert.equal((await page.js('window.porta.engineSettings()')).source, 'discovered');
  await assert.rejects(page.js('window.porta.engineSave("fixture", "arbitrary.exe")'), /INVALID_REQUEST/);
  // The test host holds the local management token. Even that token cannot stand in for a native selection.
  const handshake = JSON.parse(await readFile(path.join(dir, 'hlhaya_porta', 'runtime.json'), 'utf8'));
  assert.equal(handshake.host, '127.0.0.1');
  const refused = await fetch('http://127.0.0.1:' + handshake.port + '/api/engine/settings', {
    method: 'POST',
    redirect: 'error',
    headers: { authorization: 'Bearer ' + handshake.bootToken, 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'blocked-http-test', executable: manual }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(refused.status,403);
  await refused.body?.cancel();
  assert.equal((await page.js('window.porta.engineSettings()')).source, 'discovered');
  await page.input(field('默认模型'), 'preliminary-model');
  await pickEngine(page, win, manual);
  await page.wait('document.querySelector("[data-engine-source]")?.dataset.engineSource==="manual"');
  await page.input(field('默认模型'), model);
  await page.click('保存模型');
  await page.wait('(async()=> (await window.porta.engineSettings()).model === ' + q(model) + ')()');
  await closeSettings(page);
  await page.text('模型 ' + model);
  await page.text('ChatGPT 账号额度');
  await page.input('#porta-chat-input', 'file');
  assert.ok(
    await page.js('[...document.querySelectorAll("button")].find(b=>b.innerText==="发送回合").disabled'),
  );
  await page.js('document.querySelector(' + q(checkbox) + ').click()');
  await page.click('发送回合');
  await page.text('仅批准本次文件变更');
  const file = path.join(dir, 'workspace', 'approved.txt');
  await assert.rejects(access(file), { code: 'ENOENT' });
  await page.click('批准执行');
  await page.text('engine answer');
  assert.equal(await readFile(file, 'utf8'), 'hello');
  await chooseSession(page, dir, win);
  await page.wait('!!document.querySelector(' + q(checkbox) + ')');
  assert.equal(await page.js('document.querySelector(' + q(checkbox) + ').checked'), false);
}
