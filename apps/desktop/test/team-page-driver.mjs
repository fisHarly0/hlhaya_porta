import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { checkId, contract, contractDir, webDir } from './team-fixture.mjs';

export const roleLabels = { engineering: '工程位', ui: '界面位' };
const q = JSON.stringify;
export const field = (name) => '[aria-label="' + name + '"]';
export async function eventually(label, read, ok, timeout = 30000) {
  let last;
  for (const until = Date.now() + timeout; Date.now() < until; ) {
    last = await read();
    if (ok(last)) return last;
    await delay(100);
  }
  throw new Error(label + ' 等待超时，最后结果 ' + JSON.stringify(last).slice(-3000));
}
export function teamPage(page, dir) {
  const { js, click, input, wait } = page;
  const fill = (label, value) => input(field(label), String(value));
  async function chosen(label, model) {
    const selector = field(label),
      val = JSON.stringify(['text', model]);
    await wait(
      '[...document.querySelector(' + q(selector) + ').options].some(o=>o.value===' + q(val) + ')',
      label + ' ' + model,
    );
    await fill(label, val);
  }
  async function checked(label) {
    const selector = field(label);
    await wait('Boolean(document.querySelector(' + q(selector) + '))', label);
    await js('(()=>{const e=document.querySelector(' + q(selector) + ');if(!e.checked)e.click()})()');
  }
  async function createSessions() {
    await click('中转路由');
    await input(field('渠道密钥'), 'team-fixture-token');
    await click('加密写入');
    await page.text('凭据已加密保存');
    await click('对话与谱系');
    for (const [n, role] of ['engineering', 'ui'].entries()) {
      await input(field('新会话工作区'), path.join(dir, role));
      await click('新建');
      await wait('document.querySelector(".chat-header-title")?.innerText===' + q('新会话 #' + (n + 1)));
      await page.text(path.join(dir, role));
    }
    const list = await js('window.porta.sessions()');
    return Object.fromEntries(
      ['engineering', 'ui'].map((role) => [
        role,
        list.find((s) => s.workspacePath === path.join(dir, role)).id,
      ]),
    );
  }
  async function create(title, phase, sessions, overlap) {
    await fill('双树任务名称', title);
    await fill('双树验收口径', phase);
    await fill('共享契约文件', contract);
    await fill('双树调用上限', 20);
    for (const [role, label] of Object.entries(roleLabels)) {
      await wait(
        '[...document.querySelector(' +
          q(field(label + '会话')) +
          ').options].some(o=>o.value===' +
          q(sessions[role]) +
          ')',
      );
      await fill(label + '会话', sessions[role]);
      await fill(
        label + '可写路径',
        role === 'engineering' ? contractDir : overlap ? [webDir, contractDir].join('\n') : webDir,
      );
      await fill(label + '可写范围', '');
      await fill(label + '申请文件', (role === 'engineering' ? contractDir : webDir) + '/deliver.ts');
      await chosen(label + '写入目标', role + '-write');
      await chosen(label + '复核目标', role + '-review');
      await checked(label + '检查 ' + checkId);
    }
    await click('保存双树任务');
    await wait('document.querySelector("[data-team-id]")?.textContent.includes(' + q(title) + ')');
    const id = await js('document.querySelector("[data-team-id]").dataset.teamId');
    assert.ok(id);
    return id;
  }
  const getCard = (id) => js('window.porta.teamDetail(' + q(id) + ')');
  async function publish() {
    for (const label of Object.values(roleLabels)) {
      await wait('document.querySelector(' + q(field(label + '会话')) + ')?.value.length > 0');
      await wait('document.querySelector(' + q(field(label + '复核目标')) + ')?.value.length > 0');
    }
    const invalid = await js(
      '[...document.querySelector(".team-editor").elements].filter(e=>e.willValidate&&!e.validity.valid).map(e=>[e.name,e.value,e.validationMessage])',
    );
    assert.deepEqual(invalid, [], '改版表单必须可提交');
    await click('发布双树新版');
    await wait('!document.querySelector(".team-editor")', '改版提交成功');
  }
  const card = (id, p, label, timeout) => eventually(label, () => getCard(id), p, timeout);
  const requests = async () =>
    (await fs.readFile(path.join(dir, 'team-posts.log'), 'utf8'))
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map((s) => JSON.parse(s));
  return { fill, checked, createSessions, create, publish, getCard, card, requests };
}
