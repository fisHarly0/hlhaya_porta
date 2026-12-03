import assert from 'node:assert/strict';
import { clipboard } from 'electron';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const q = JSON.stringify;
const field = (label) => ':is(input, select)[aria-label="' + label + '"]';
async function rowButton(page, selector, label) {
  await page.wait(
    '(()=>{const row=document.querySelector(' +
      q(selector) +
      ');const btn=[...(row?.querySelectorAll("button")??[])].find(b=>b.innerText.trim()===' +
      q(label) +
      '&&!b.disabled);if(!btn)return false;btn.click();return true})()',
    label,
  );
}
function link(origin, key) {
  const href = new URL('magpie://import');
  href.hash = new URLSearchParams({
    id: 'fixture-provider',
    name: 'Fixture relay',
    chat: origin + '/v1',
    models: 'fixture-model',
    key,
  }).toString();
  return href.href;
}
async function openPreview(page, raw) {
  await page.input(field('渠道导入链接'), raw);
  await page.click('预览导入链接');
  await page.wait('Boolean(document.querySelector("[data-import-preview]"))');
  assert.equal(await page.js('document.querySelector(' + q(field('渠道导入链接')) + ').value'), '');
}
export async function exerciseSwitchboard(page, dir) {
  const origin = process.env.PORTA_BOARD_ORIGIN,
    secret = process.env.PORTA_BOARD_KEY;
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  assert.ok(secret);
  const home = path.join(dir, 'cli-home');
  assert.equal(path.resolve(process.env.HLHAYA_PORTA_CLI_HOME), home);
  await page.click('中转路由');
  const gateway = await page.wait('document.querySelector("[data-gateway-origin]")?.innerText');
  assert.equal(new URL(gateway).hostname, '127.0.0.1');
  // Replace only this process's native write. The operator's clipboard contents are never read or changed.
  const nativeWrite = clipboard.writeText;
  try {
    for (const [label, expected] of [
      [
        '复制 curl 模板',
        'curl.exe "' + gateway + '/v1/models" -H "Authorization: Bearer $env:PORTA_GW_TOKEN"',
      ],
      [
        '复制环境变量模板',
        "$env:OPENAI_BASE_URL = '" + gateway + "/v1'\n$env:OPENAI_API_KEY = $env:PORTA_GW_TOKEN",
      ],
    ]) {
      const captured = new Promise((resolve) => {
        clipboard.writeText = (value) => resolve(value);
      });
      await page.click(label);
      assert.equal(await Promise.race([captured, delay(8000, undefined, { ref: false })]), expected);
      await page.text('已复制命令模板。');
    }
  } finally {
    clipboard.writeText = nativeWrite;
  }
  await assert.rejects(page.js("window.porta.switchboardCopyTemplate('arbitrary')"), /INVALID_REQUEST/);
  await page.input(field('供应商预设'), 'zhipu');
  await page.input(field('新渠道密钥'), secret);
  await page.input(field('供应商分区或套餐'), 'coding');
  assert.ok(
    await page.js('document.querySelector(' + q(field('新渠道密钥')) + ').value === ' + q(secret)),
    '分区切换保留本次输入',
  );
  await page.click('预览渠道配置');
  await page.text('/api/coding/paas/v4');
  await page.click('取消添加');
  await page.input(field('新渠道密钥'), '');
  await page.click('探测 3425 服务');
  await page.text('local-magpie-proof');
  const raw = link(origin, secret);
  await openPreview(page, raw);
  await page.text(origin + '/v1');
  assert.equal(await page.js('document.body.innerText.includes(' + q(secret) + ')'), false);
  const cancelled = await page.js('document.querySelector("[data-import-preview]").dataset.importPreview');
  await page.click('取消导入');
  await page.wait('!document.querySelector("[data-import-preview]")');
  await assert.rejects(
    page.js('window.porta.switchboardConfirmImport(' + q(cancelled) + ')'),
    /PREVIEW_EXPIRED/,
  );
  assert.equal(await page.js('!!document.querySelector("[data-provider-channel=fixture-provider]")'), false);
  await openPreview(page, raw);
  await page.click('确认添加并加密保存');
  await page.wait('!!document.querySelector("[data-provider-channel=fixture-provider]")');
  const row = '[data-provider-channel="fixture-provider"]';
  await rowButton(page, row, '发现模型');
  await page.text('discovered-only');
  // 同 ID 的新导入不能覆盖先前写入 DPAPI 的密钥；由第二次真实发现验证。
  await openPreview(page, link(origin, secret + 'duplicate'));
  await page.click('确认添加并加密保存');
  await page.text('DUPLICATE_CHANNEL');
  await rowButton(page, row, '发现模型');
  await page.wait(
    '[...document.querySelectorAll("button")].some(b=>b.innerText==="刷新管理状态"&&!b.disabled)',
  );
  await page.input('section[aria-label="中转渠道凭据"] select', 'switchboard/fixture-provider');
  await page.input(field('渠道密钥'), secret + '-edited');
  await page.click('加密写入');
  await page.text('凭据已加密保存');
  await page.click('路由组与分账遥测');
  await page.input(field('路由组 ID'), 'Legacy.Group');
  await page.click('添加路由成员');
  await page.input(field('成员渠道 1'), 'Legacy.1');
  await page.input(field('成员模型 1'), 'legacy-model');
  await page.click('保存路由组');
  await page.text('已保存 group/Legacy.Group');
  await page.wait(
    '[...document.querySelector(\'select[aria-label="选择路由组"]\').options].some(o=>o.value==="Legacy.Group")',
  );
  await page.input(field('选择路由组'), '');
  await page.input(field('路由组 ID'), 'desk-check');
  await page.input(field('会话亲和'), 'session');
  await page.click('添加路由成员');
  await page.input(field('成员渠道 1'), 'fixture-provider');
  await page.input(field('成员模型 1'), 'fixture-model');
  await page.text('组内共同推理档位：low、high');
  await page.click('保存路由组');
  await page.text('已保存 group/desk-check');
  await page.click('本机 CLI 总控台');
  const claude = '[data-cli-client="claude"]';
  await page.input(field('Claude Code 模型'), 'group/desk-check');
  await rowButton(page, claude, '预览接管配置');
  await page.wait('!!document.querySelector("[data-config-preview]")');
  await page.click('确认写入上述配置');
  await page.text('本机配置已应用');
  const config = JSON.parse(await readFile(path.join(home, '.claude/settings.json'), 'utf8'));
  const base = new URL(config.env.ANTHROPIC_BASE_URL);
  assert.equal(base.hostname, '127.0.0.1');
  assert.equal(base.protocol, 'http:');
  const token = config.env.ANTHROPIC_AUTH_TOKEN;
  assert.ok(typeof token === 'string' && token.length >= 24);
  async function inference(text) {
    const response = await fetch(new URL('/v1/chat/completions', base), {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer ' + token,
        'x-session-id': 'fixture-desktop-009',
      },
      body: JSON.stringify({ model: 'group/desk-check', messages: [{ role: 'user', content: text }] }),
      signal: AbortSignal.timeout(12000),
    });
    const result = await response.json();
    return { status: response.status, text: result?.choices?.[0]?.message?.content };
  }
  for (const text of ['first turn', 'second turn'])
    assert.deepEqual(await inference(text), { status: 200, text: 'local-response' });
  assert.equal((await inference('simulate-credit-exhaustion')).status, 502);
  await page.click('路由组与分账遥测');
  await page.click('刷新管理状态');
  await page.wait('!!document.querySelector("[data-cooldown-by=credit]")');
  await page.click('刷新遥测');
  await page.wait(
    '[...document.querySelectorAll("[data-affinity-why=session]")].some(e=>e.textContent.includes("openai-chat"))',
  );
  await page.click('解除冷却（Unrest）');
  await page.text('当前没有上游处于冷却中');
  await page.click('渠道、预设与凭据');
  assert.equal(await page.js('JSON.stringify(localStorage).includes(' + q(secret) + ')'), false);
  assert.equal(await page.js('JSON.stringify(localStorage).includes(' + q(token) + ')'), false);
  assert.equal(await page.js('document.body.innerText.includes(' + q(token) + ')'), false);
}
