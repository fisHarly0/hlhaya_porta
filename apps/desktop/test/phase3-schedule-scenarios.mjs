import assert from 'node:assert/strict';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
async function waitForTray(readTrayLabel, target) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    if (readTrayLabel() === target) return;
    await delay(80);
  }
  assert.equal(readTrayLabel(), target, '生产托盘菜单首项');
}

function rule(title) {
  return '[...document.querySelectorAll("[data-schedule-id]")].find(row=>row.querySelector("strong").innerText===' +
    JSON.stringify(title) + ')';
}

async function runRule(page, title) {
  const row = rule(title);
  await page.wait('(()=>{const b=[...(' + row + ')?.querySelectorAll("button")??[]]' +
    '.find(el=>el.innerText.trim()==="立即试跑"&&!el.disabled);if(!b)return false;b.click();return true})()');
}

export async function exerciseSchedules(page, dir, readTrayLabel) {
  const { input, click, wait, js, text } = page,
    root = path.join(dir, 'workspace');
  await page.wait(
    '[...document.querySelectorAll(\'select[aria-label="新会话工作区"] option\')].some(o=>o.value===' +
      JSON.stringify(root) + ')',
  );
  await input('select[aria-label="新会话工作区"]', root);
  await click('新建');
  await text(root);
  await click('扩展与记忆');
  await click('定时巡检');
  await text('尚无巡检规则');
  await input('input[aria-label="巡检名称"]', '桌面人工核对');
  await input('select[aria-label="巡检项目"]', 'proposal');
  const interval = 'input[aria-label="间隔分钟"]';
  await input(interval, '14');
  await click('创建巡检');
  assert.equal(await js("document.querySelector('" + interval + "').validity.rangeUnderflow"), true);
  assert.equal(await js('document.querySelectorAll("[data-schedule-id]").length'), 0);
  await input(interval, '15');
  await click('创建巡检');
  await wait('document.querySelector("[data-schedule-id]")?.textContent.includes("每 15 分钟")');
  await click('立即试跑');
  await wait('document.querySelector("[data-schedule-proposal]")?.textContent.includes("已登记待人工处理建议")');
  await waitForTray(readTrayLabel, '待审批');
  await click('确认收到提案');
  await text('已确认收到');
  await waitForTray(readTrayLabel, '空闲');
  await click('暂停巡检');
  await text('已暂停');
  await click('恢复巡检');
  await text('生效中');
  await click('立即试跑');
  await wait('document.querySelectorAll("[data-schedule-proposal]").length===2');
  await waitForTray(readTrayLabel, '待审批');
  await click('忽略提案');
  await text('已忽略');
  await waitForTray(readTrayLabel, '空闲');
  assert.equal(await js('document.querySelectorAll("[data-schedule-id]").length'), 1);
  await input('input[aria-label="巡检名称"]','本机配额核对');
  await input('select[aria-label="巡检项目"]','quota');
  await click('创建巡检');
  await wait('document.querySelectorAll("[data-schedule-id]").length===2');
  await runRule(page, '本机配额核对');
  await text('已知配额窗 0，使用率 90% 以上 0，冷却 0');
  await input('input[aria-label="巡检名称"]', '本地连通探测');
  await input('select[aria-label="巡检项目"]', 'health');
  await click('创建巡检');
  await runRule(page, '本地连通探测');
  await text('HTTP 可达 1，连接失败 0，未探测 0');
  // 夹具是普通目录，Git 状态检查应失败。三次人工试跑后规则必须自动暂停。
  const missingGit = '未建仓目录的 Git 检查';
  await input('input[aria-label="巡检名称"]', missingGit);
  await input('select[aria-label="巡检项目"]', 'git');
  await click('创建巡检');
  for (let failures = 1; failures <= 3; failures++) {
    await runRule(page, missingGit);
    await wait('(' + rule(missingGit) + ')?.textContent.includes(' + JSON.stringify('连续失败 ' + failures + ' 次') + ')');
  }
  await wait('(' + rule(missingGit) + ')?.textContent.includes("已暂停")');
}
