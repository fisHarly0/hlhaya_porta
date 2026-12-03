import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const q = JSON.stringify;
const fee = 'input[aria-label="确认本次 Codex 费用来源"]';
async function waitForStarts(log, count) {
  for (let attempt = 0; attempt < 160; attempt++) {
    const starts = ((await readFile(log, 'utf8')).match(/^start$/gm) ?? []).length;
    if (starts === count) return;
    assert.ok(starts < count, '同一输入触发了重复的 turn/start');
    await delay(50);
  }
  assert.fail('未观察到第 ' + count + ' 次 turn/start');
}

export async function exerciseEngine(page, dir, window, reopen) {
  const workspace = path.join(dir, 'workspace'),
    log = path.join(workspace, '.engine-test-log');
  const { input, click, text, wait, js } = page;
  const disabledSend =
    '[...document.querySelectorAll("button")].find(b=>b.innerText.trim()==="发送回合")?.disabled';
  async function permitAndSend(value) {
    await input('#porta-chat-input', value);
    await wait(disabledSend);
    await wait(
      '(()=>{const e=document.querySelector(' +
        q(fee) +
        ');if(!e||e.checked)return false;e.click();return true})()',
    );
    await click('发送回合');
  }
  await wait('[...document.querySelectorAll(\'select[aria-label="新会话工作区"] option\')].some(o=>o.value===' + q(workspace) + ')');
  await input('select[aria-label="新会话工作区"]', workspace);
  await click('新建');
  await text(workspace);
  await text('开始新的工作区会话');
  assert.equal(await js('document.querySelector(\'select[aria-label="执行引擎"]\').value'), 'porta-native');
  await assert.rejects(access(log), { code: 'ENOENT' });
  await input('select[aria-label="执行引擎"]', 'codex-app-server');
  await text('ChatGPT 账号额度');
  await text('模型 fixture');
  await permitAndSend('file');
  await text('仅批准本次文件变更');
  await text('approved.txt');
  await text('+hello');
  await assert.rejects(access(path.join(workspace, 'approved.txt')), { code: 'ENOENT' });
  await click('批准执行');
  await text('engine answer');
  assert.equal(await readFile(path.join(workspace, 'approved.txt'), 'utf8'), 'hello');
  await permitAndSend('command');
  await text('仅批准本次命令执行');
  await text('--version');
  await click('拒绝提案');
  await wait('!!document.querySelector(' + q(fee) + ')');
  await permitAndSend('wait');
  // UI 先显示进行中，协议完成 turn/start 后才允许实时引导。由夹具收据定位边界。
  await waitForStarts(log, 3);
  const activePid = Number([...(await readFile(log, 'utf8')).matchAll(/^pid (\d+)$/gm)].at(-1)[1]);
  window.close();
  assert.equal(window.isDestroyed(), false);
  assert.equal(window.isVisible(), false);
  assert.doesNotThrow(() => process.kill(activePid, 0));
  reopen();
  await wait('document.querySelector(".chat-header-actions")?.textContent.includes("running")');
  await input('#porta-chat-input', 'mismatch');
  await click('实时引导当前回合 (Codex Steer)');
  await text('已挂起 (held)');
  await text('mismatch');
  await click('停止生成');
  await wait('!!document.querySelector(' + q(fee) + ')');
  assert.equal(await js('document.querySelector(' + q(fee) + ').checked'), false);
  await permitAndSend('wait');
  await waitForStarts(log, 4);
  await input('#porta-chat-input', 'closed boundary');
  await click('实时引导当前回合 (Codex Steer)', true);
  await waitForStarts(log, 5);
  await wait('document.querySelector(".chat-header-actions")?.textContent.includes("completed")');
  await text('closed boundary');
  await text('已挂起 (held)');
}

export async function checkEngineRecovery(page, dir) {
  await page.text(path.join(dir, 'workspace'));
  await page.text('engine answer');
  await page.text('closed boundary');
  await page.wait('document.querySelector(".chat-queue-row.is-held")?.textContent.includes("mismatch")');
  const log = await readFile(path.join(dir, 'workspace', '.engine-test-log'), 'utf8');
  assert.equal((log.match(/^start$/gm) ?? []).length, 5, '重启没有重复派发挂起或已完成的输入');
}
