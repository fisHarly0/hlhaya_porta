import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const q = JSON.stringify;
const f = (label) => '[aria-label="' + label + '"]';
const dialog = 'dialog[open] ';
const channel = 'custom-013';
const row = (id) => '[data-provider-channel="' + id + '"]';
const scope = (page, selector, label) =>
  page.wait(
    '(()=>{const b=[...(document.querySelector(' +
      q(selector) +
      ')?.querySelectorAll("button")??[])].find(b=>b.innerText.trim()===' +
      q(label) +
      '&&!b.disabled);if(!b)return false;b.click();return true})()',
    label,
  );
const manage = (page, id) => scope(page, row(id), '管理渠道');
async function close(page) {
  await scope(page, 'dialog[open]', '关闭');
  await page.wait('!document.querySelector("dialog[open]")');
}
async function create(page, id, base, protocol, key) {
  await page.click('+ 自定义私有渠道');
  await page.input(dialog + f('私有渠道 ID'), id);
  await page.input(dialog + f('私有渠道名称'), 'Local ' + id);
  await page.input(dialog + f('上游协议'), protocol);
  await page.input(dialog + f('Base URL'), base);
  await page.input(dialog + f('模型列表'), 'local-alias');
  await page.input(dialog + f('模型映射'), 'local-alias=wire-013');
  if (key) await page.input(dialog + f('新渠道密钥'), key);
  await page.click('保存渠道');
  await page.wait('!!document.querySelector(' + q(row(id)) + ')&&!document.querySelector("dialog[open]")');
}
async function edit(page, base, key) {
  await page.click('编辑渠道');
  const input = dialog + f('新渠道密钥');
  assert.equal(await page.js('document.querySelector(' + q(input) + ').value'), '');
  if (base) {
    await page.input(dialog + f('Base URL'), base);
    assert.equal(
      await page.js(
        '[...document.querySelectorAll("dialog button")].find(b=>b.innerText==="保存渠道").disabled',
      ),
      true,
    );
    await page.js('document.querySelector(\'dialog input[type="checkbox"]\').click()');
  }
  if (key) await page.input(input, key);
  await page.click('保存渠道');
  await page.wait('!document.querySelector(\'dialog[aria-label="私有渠道配置"]\')');
  if (!(await page.js('!!document.querySelector(\'dialog[aria-label="渠道管理"]\')')))
    await manage(page, channel);
}
async function probe(page, conn, tools, reasoning) {
  const stamp = await page.js('document.querySelector("dialog time")?.dateTime ?? null');
  await page.click('运行四项自检');
  await page.wait(
    'document.querySelector("dialog time")?.dateTime && document.querySelector("dialog time").dateTime!== ' +
      q(stamp),
  );
  const values = await page.js(
    'Object.fromEntries([...document.querySelectorAll("dialog [data-probe-dimension]")].map(n=>[n.dataset.probeDimension,n.dataset.probeValue]))',
  );
  assert.equal(values.connectivity, conn);
  assert.equal(values.tools, tools);
  assert.equal(values.reasoning, reasoning);
  if (conn === 'ok') assert.match(values.ttft, /^\d+$/);
  else assert.equal(values.ttft, 'unknown');
}
async function remove(page, withGroup = false) {
  await page.click('删除渠道');
  await page.click('确认删除');
  if (withGroup) {
    await page.wait('!!document.querySelector(\'[data-delete-group="desk-013"]\')');
    await page.click('取消删除');
    assert.ok(await page.js('!!document.querySelector(\'[data-channel-enabled="true"]\')'));
    await page.click('删除渠道');
    await page.click('确认删除');
    await page.click('解绑并删除');
  }
}
function vault(dir) {
  return new DatabaseSync(path.join(dir, 'hlhaya_porta', 'credentials.sqlite'), { readOnly: true });
}
export async function exerciseChannels(page, dir) {
  const { PORTA_PROBE_A: a, PORTA_PROBE_B: b, PORTA_PROBE_KEY_A: ka, PORTA_PROBE_KEY_B: kb } = process.env;
  assert.equal(new URL(a).hostname, '127.0.0.1');
  assert.equal(new URL(b).hostname, '127.0.0.1');
  await page.click('中转路由');
  await create(page, channel, a, 'openai-chat', ka);
  await manage(page, channel);
  await probe(page, 'ok', 'ok', 'ok');
  await close(page);
  await page.wait(
    '(()=>{const b=document.querySelector(\'[data-channel-probe="custom-013"]\');if(!b)return false;b.click();return true})()',
  );
  await page.wait(
    'document.querySelector(\'dialog [data-probe-dimension="tools"]\')?.dataset.probeValue==="ok"',
  );
  await page.click('停用渠道');
  await page.wait('!!document.querySelector(\'[data-channel-enabled="false"]\')');
  assert.ok(
    await page.js(
      '[...document.querySelectorAll("dialog button")].find(b=>b.innerText==="运行四项自检").disabled',
    ),
  );
  await page.click('启用渠道');
  await page.wait('!!document.querySelector(\'[data-channel-enabled="true"]\')');
  await edit(page, b);
  await probe(page, 'failed', 'unknown', 'unknown');
  await edit(page, null, kb + 'invalid');
  await probe(page, 'failed', 'unknown', 'unknown');
  await page.text('401');
  await edit(page, null, kb);
  await probe(page, 'ok', 'unsupported', 'unsupported');
  await close(page);
  await page.click('路由组与分账遥测');
  await page.input(f('路由组 ID'), 'desk-013');
  await page.click('添加路由成员');
  await page.input(f('成员渠道 1'), channel);
  await page.input(f('成员模型 1'), 'local-alias');
  await page.click('保存路由组');
  await page.text('已保存 group/desk-013');
  await page.click('渠道、预设与凭据');
  await manage(page, channel);
  await remove(page, true);
  await page.wait('!document.querySelector(' + q(row(channel)) + ')&&!document.querySelector("dialog[open]")');
  const v = vault(dir);
  try {
    assert.equal(v.prepare('SELECT 1 FROM vault WHERE ref=?').get('switchboard/' + channel), undefined);
  } finally {
    v.close();
  }
  for (const [name, protocol] of [
    ['responses', 'openai-responses'],
    ['anthropic', 'anthropic-messages'],
    ['gemini', 'gemini-native'],
  ]) {
    await create(page, name, a, protocol);
    const current = await page.js(
      '(async()=> (await window.porta.switchboardState()).channels.find(c=>c.id===' + q(name) + '))()',
    );
    assert.equal(current.protocol, protocol);
    await manage(page, name);
    await remove(page);
    await page.wait('!document.querySelector(' + q(row(name)) + ')');
  }
  await create(page, 'recover-013', a, 'openai-chat', ka);
  // A real competing SQLite writer holds the vault until Electron exits. Core must retry deletion on next boot.
  const lock = new DatabaseSync(path.join(dir, 'hlhaya_porta', 'credentials.sqlite'));
  lock.exec('BEGIN IMMEDIATE');
  try {
    await manage(page, 'recover-013');
    await remove(page);
    await page.wait('Boolean(document.querySelector("dialog [role=alert]")?.textContent)');
    assert.ok(lock.prepare('SELECT 1 FROM vault WHERE ref=?').get('switchboard/recover-013'));
    globalThis.phase4VaultHold = lock;
  } catch (e) {
    lock.close();
    throw e;
  }
}
export async function verifyChannelsAfterRestart(page, dir) {
  await page.click('中转路由');
  await page.wait(
    '(async()=> !(await window.porta.switchboardState()).channels.some(c=>c.id==="recover-013"))()',
    '重启回收受管凭据并删除已停用的渠道',
  );
  const v = vault(dir);
  try {
    assert.equal(v.prepare('SELECT 1 FROM vault WHERE ref=?').get('switchboard/recover-013'), undefined);
  } finally {
    v.close();
  }
  await create(page, 'recover-013', process.env.PORTA_PROBE_B, 'openai-chat');
  await manage(page, 'recover-013');
  await probe(page, 'failed', 'unknown', 'unknown');
}
