import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const q = JSON.stringify;
const field = (label) => 'dialog [aria-label="' + label + '"]';
const account = '[data-budget-scope="channel"][data-budget-id="billing-a"]';
const member = (id, model) => ({ channelId: id, model });
const group = {
  id: 'budget-pair',
  routing: 'order',
  stays: 'off',
  members: [member('billing-a', 'cost-a'), member('billing-b', 'cost-b')],
};
const clients = ['codex', 'claude', 'gemini', 'opencode', 'continue', 'aider'];
const modelFor = (id) => (id === 'billing-a' ? 'cost-a' : 'cost-b');
const channel = (id, url) => ({
  id,
  name: 'Offline ' + id,
  models: [modelFor(id)],
  protocol: 'openai-chat',
  baseUrl: url,
  enabled: true,
});
const uiClose = async (page) => {
  await page.click('关闭');
  await page.wait('!document.querySelector("dialog[open]")');
};
const buttonIn = (page, selector, label) =>
  page.wait(
    '(()=>{const row=document.querySelector(' +
      q(selector) +
      ');const b=[...(row?.querySelectorAll("button")??[])].find(x=>x.innerText.trim()===' +
      q(label) +
      '&&!x.disabled);if(!b)return false;b.click();return true})()',
    label,
  );
const hasChannel = (id) =>
  '(async()=> (await window.porta.switchboardState()).channels.some(c=>c.id===' + q(id) + '))()';

async function saveBundleFile(page, win, dir) {
  const file = path.join(dir, 'export-014.json');
  const finished = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('配置包文件下载超时')), 10000);
    win.webContents.session.once('will-download', (event, item, source) => {
      if (source !== win.webContents || item.getFilename() !== 'porta-switchboard-v1.json') {
        event.preventDefault();
        clearTimeout(timeout);
        reject(Error('未知下载请求'));
        return;
      }
      item.setSavePath(file);
      item.once('done', (_event, state) => {
        clearTimeout(timeout);
        if (state === 'completed') resolve();
        else reject(Error('配置包下载未完成'));
      });
    });
  });
  await Promise.all([finished, page.click('下载 JSON 文件')]);
  return readFile(file, 'utf8');
}
async function setupBundle(page, win, dir) {
  await page.click('本机 CLI 总控台');
  await page.click('配置包迁移');
  await page.click('导出脱敏配置包');
  const exported = await page.wait('document.querySelector(' + q(field('已导出的配置包')) + ')?.value');
  const snapshot = JSON.parse(exported);
  assert.equal(await saveBundleFile(page, win, dir), exported);
  assert.equal(snapshot.version, 1);
  assert.ok(snapshot.channels.some((c) => c.id === 'billing-a'));
  assert.ok(
    !exported.includes(process.env.PORTA_BUDGET_KEY) &&
      !/porta-gw-|credentialRef|bootToken|[A-Za-z]:\\\\/i.test(exported),
  );
  const bundle = {
    version: 1,
    channels: [channel('billing-b', process.env.PORTA_BUDGET_B)],
    groups: [group],
    profiles: [{ name: 'migrated-014', changes: clients.map((client) => ({ client, mode: 'native' })) }],
  };
  await page.input(field('待导入的配置包'), q(bundle));
  await page.click('预览导入');
  await page.wait('document.querySelector("[data-bundle-preview]")?.textContent.includes("billing-b")');
  await page.text('migrated-014');
  assert.equal(
    await page.js('document.querySelector(\'[data-bundle-items="needsCredentials"]\').textContent.trim()'),
    'billing-b',
  );
  assert.equal(await page.js(hasChannel('billing-b')), false);
  await page.click('确认导入配置包');
  await page.wait(hasChannel('billing-b'));
  await page.input(field('待导入的配置包'), q(bundle));
  await page.click('预览导入');
  await page.wait('document.querySelector("[data-bundle-preview]")?.innerText.includes("billing-b")');
  const again = await page.js(
    '[...document.querySelectorAll("dialog button")].find(b=>b.textContent==="确认导入配置包")?.disabled ?? true',
  );
  assert.ok(again, '发生对象撞名时不得启用导入确认');
  const nested = {
    ...bundle,
    groups: [{ ...group, members: [{ ...group.members[0], apiKey: 'redaction-fixture' }] }],
  };
  await assert.rejects(page.js('window.porta.switchBundlePreview(' + q(nested) + ')'));
  const drift = {
    version: 1,
    channels: [channel('drift-014', process.env.PORTA_BUDGET_B)],
    groups: [],
    profiles: [{ name: 'profile-drift-014', changes: bundle.profiles[0].changes }],
  };
  await page.input(field('待导入的配置包'), q(drift));
  await page.click('预览导入');
  await page.wait('document.querySelector("[data-bundle-preview]")?.innerText.includes("drift-014")');
  await page.js('window.porta.switchboardSaveProfile("profile-drift-014")');
  await page.click('确认导入配置包');
  await page.wait('!!document.querySelector("dialog [role=alert]")');
  assert.equal(await page.js(hasChannel('drift-014')), false, '预览后撞名应当整批拒绝');
  await uiClose(page);
  const state = await page.js('window.porta.switchboardState()');
  assert.ok(state.profiles.includes('migrated-014'));
  assert.ok(state.groups.some((g) => g.id === group.id));
}
async function inference(page, home, model, text) {
  const cfg = await readFile(path.join(home, '.claude', 'settings.json'), 'utf8');
  const key = cfg.match(/porta-gw-[0-9a-f]{64}/)?.[0];
  assert.ok(key, '需要来自隔离 CLI 配置的真实推理端口令牌');
  const { gateway } = await page.js('window.porta.switchboardState()');
  const url = new URL(gateway.origin);
  assert.equal(url.hostname, '127.0.0.1');
  const result = await fetch(url.origin + '/v1/chat/completions', {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: q({ model, messages: [{ role: 'user', content: text }], stream: false }),
    signal: AbortSignal.timeout(12000),
  });
  const body = await result.json();
  return { status: result.status, text: body.choices?.[0]?.message?.content, error: body.error?.message };
}
async function refresh(page, expected) {
  await page.click('刷新费用');
  await page.wait('document.querySelector(' + q(account) + ')?.dataset.budgetState===' + q(expected));
}
async function openBudget(page) {
  await page.click('路由组与分账遥测');
  await page.click('费率与日预算');
}
export async function exerciseFinance(page, win, dir, reopened) {
  const home = process.env.HLHAYA_PORTA_CLI_HOME;
  assert.equal(path.relative(dir, home), 'cli-home');
  await page.click('中转路由');
  if (reopened) {
    const state = await page.js('window.porta.switchboardState()');
    assert.ok(state.channels.some((c) => c.id === 'billing-b'));
    assert.ok(state.profiles.includes('migrated-014'));
    await openBudget(page);
    await refresh(page, 'hard_stop');
    assert.equal(
      (await page.js('window.porta.switchBudget()')).limits.find((r) => r.id === 'billing-a').passAvailable,
      false,
    );
    const result = await inference(page, home, 'group/budget-pair', 'reopen');
    assert.equal(result.text, 'from-b');
    return;
  }
  const { enabled, ...existing } = channel('billing-a', process.env.PORTA_BUDGET_A);
  await page.js(
    'window.porta.customChannelSave(' +
      q({ ...existing, mode: 'create' }) +
      ',' +
      q(process.env.PORTA_BUDGET_KEY) +
      ')',
  );
  await setupBundle(page, win, dir);
  await page.click('本机 CLI 总控台');
  await page.input('[aria-label="Claude Code 模型"]', 'cost-a');
  await buttonIn(page, '[data-cli-client="claude"]', '预览接管配置');
  await page.click('确认写入上述配置');
  await page.wait('!document.querySelector("[data-config-preview]")');
  await openBudget(page);
  await page.wait(
    '(()=>{const s=[...document.querySelectorAll("dialog summary")].find(e=>e.textContent.includes("模型费率"));if(!s)return false;s.click();return true})()',
  );
  await page.input(field('费率渠道'), 'billing-a');
  await page.input(field('实际上游模型'), 'cost-a');
  await page.input(field('输入单价'), '1000');
  await page.input(field('输出单价'), '1000');
  await page.input(field('缓存读取单价'), '0');
  await page.click('保存费率');
  await page.wait(
    '(async()=>(await window.porta.switchBudget()).rates.some(r=>r.channelId==="billing-a"&&r.input===1000))()',
  );
  await page.input(field('预算范围'), 'channel');
  await page.input(field('预算对象'), 'billing-a');
  await page.input(field('日限额 USD'), '0.1');
  await page.click('保存日预算');
  await page.wait('document.querySelector(' + q(account) + ')?.dataset.budgetState==="ok"');
  const invoke = (model, text) => inference(page, home, model, text);
  assert.equal((await invoke('group/budget-pair', 'warn80')).text, 'from-a');
  await refresh(page, 'warn');
  assert.equal((await invoke('group/budget-pair', 'hard100')).text, 'from-a');
  await refresh(page, 'hard_stop');
  assert.equal((await invoke('group/budget-pair', 'fallback')).text, 'from-b');
  assert.equal((await invoke('cost-b', 'partial-counts')).text, 'from-b');
  assert.equal((await invoke('cost-b', 'missing-rate')).text, 'from-b');
  const blocked = await invoke('cost-a', 'strict-denied');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.error, 'BUDGET_HARD_STOP');
  await buttonIn(page, account, '放行一次');
  await page.click('确认放行一次');
  await page.wait(
    '(async()=> (await window.porta.switchBudget()).limits.find(r=>r.id==="billing-a").passAvailable)()',
  );
  assert.equal((await invoke('cost-a', 'single-pass')).text, 'from-a');
  const deniedAgain = await invoke('cost-a', 'already-used');
  assert.equal(deniedAgain.status, 429);
  assert.equal(deniedAgain.error, 'BUDGET_HARD_STOP');
  await refresh(page, 'hard_stop');
  const v = await page.js('window.porta.switchBudget()');
  const a = v.limits.find((rule) => rule.id === 'billing-a');
  assert.equal(a.passAvailable, false);
  assert.equal(v.totals.unknownUsage, 1);
  assert.equal(v.totals.partialUsage, 1);
  assert.equal(v.totals.unpriced, 1);
  assert.equal(v.totals.priced, 3);
  assert.ok(Math.abs(a.knownUsd - 0.101) < 0.000001);
  for (const [key,value] of [['unknownUsage',1],['partialUsage',1],['unpriced',1],['priced',3]]) {
    await page.wait('document.querySelector('+q('[data-cost="'+key+'"]')+')?.dataset.value==='+q(String(value)));
  }
  assert.equal(v.day, new Date().toISOString().slice(0, 10));
}
