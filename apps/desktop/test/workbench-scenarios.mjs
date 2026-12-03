import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';
import { pickFolder } from './picker-driver.mjs';
export async function exercise(page, win, { streams, opened, dir, faults }) {
  const { js, wait, click, text, input, send } = page,
    root = path.join(dir, 'repo');
  async function until(fn) {
    for (let i = 0; i < 160; i++) {
      if (await fn()) return;
      await delay(50);
    }
    throw new Error('未满足订阅或文件条件');
  }
  const reload = async () => {
    const done = once(win.webContents, 'did-finish-load');
    win.webContents.reload();
    await done;
    await page.ready();
  };
  await js(
    'localStorage.setItem("hlhaya_porta.daemon_conn.v1",JSON.stringify({mode:"live",bootToken:"expired-test",baseUrl:"http://127.0.0.1:1"}))',
  );
  await reload();
  assert.equal(await js('localStorage.getItem("hlhaya_porta.daemon_conn.v1")'), null);
  await click('中转路由');
  await input('input[type=password]', 'fixture-local');
  await click('加密写入');
  await text('凭据已加密保存');
  await click('对话与谱系');
  const initial = await js('window.porta.status()');
  assert.deepEqual(initial.trustedRoots, []);
  await assert.rejects(
    js('window.porta.createSession("unauthorized",{workspacePath:' + JSON.stringify(root) + '})'),
  );
  await assert.rejects(js('window.porta.pickWorkspace(' + JSON.stringify(root) + ')'));
  await pickFolder(page, win, root);
  await wait(
    'document.querySelector(\'select[aria-label="新会话工作区"]\').value === ' + JSON.stringify(root),
  );
  await pickFolder(page, win, null);
  assert.equal(await js('document.querySelector(\'select[aria-label="新会话工作区"]\').value'), root);
  assert.deepEqual((await js('window.porta.status()')).trustedRoots, [root]);
  await click('新建');
  await text(root);
  await text('开始新的工作区会话');
  const sid = await js('(async()=> (await window.porta.sessions())[0].id)()');
  const details = 'window.porta.sessionDetail(' + JSON.stringify(sid) + ')';
  assert.deepEqual((await js(details)).messages, []);
  assert.ok((await js('window.porta.sessionTree()')).some((n) => n.sessionId === sid));
  await send('stream-case');
  await text('STREAM_FIRST');
  const run = (await js(details)).activeRunId,
    before = opened();
  assert.equal(streams.size, 1);
  streams.values().next().value.abort();
  await until(() => opened() > before && streams.size === 1);
  const afterFault = opened();
  await reload();
  await text('STREAM_FIRST');
  await until(() => opened() > afterFault && streams.size === 1);
  await js(
    '(()=>{window.streamEvidence={};window.detach=window.porta.subscribeRunEvents(' +
      JSON.stringify(run) +
      ',()=>{},{onOpen:s=>window.streamEvidence.start=s});})()',
  );
  await wait('Number.isInteger(window.streamEvidence.start)');
  await until(() => streams.size === 2);
  await js('window.detach();window.detach()');
  await until(() => streams.size === 1);
  assert.equal((await js('window.porta.run(' + JSON.stringify(run) + ')')).status, 'running');
  await fs.writeFile(path.join(dir, 'release-stream'), '1');
  await text('STREAM_LAST');
  await until(async () => (await js(details)).runStatus === 'completed');
  assert.equal(
    (await js('document.querySelector(".chat-stream").innerText')).split('STREAM_FIRST').length,
    2,
  );
  assert.equal((await js('document.querySelector(".chat-stream").innerText')).split('STREAM_LAST').length, 2);
  await send('file-case');
  await text('文件补丁提案');
  const approval = (await js(details)).pendingApprovals[0];
  assert.equal(await fs.readFile(path.join(root, 'review.txt'), 'utf8'), 'one');
  await send('normal-after', '加入队列');
  await text('顺序排队');
  await send('priority-note', '立即插话');
  await text('下步插话 (Send Now)');
  await click('批准执行');
  const decision = await js('window.porta.decideApproval(' + JSON.stringify(approval.id) + ',true)');
  assert.equal(decision.id, approval.id);
  assert.equal(decision.approval, undefined);
  await text('PRIORITY_APPLIED');
  await text('NORMAL_AFTER');
  assert.equal(await fs.readFile(path.join(root, 'review.txt'), 'utf8'), 'two');
  assert.equal((await js('window.porta.getApproval(' + JSON.stringify(approval.id) + ')')).status, 'applied');
  await send('conflict-case');
  await text('文件补丁提案');
  await fs.writeFile(path.join(root, 'review.txt'), 'external');
  await click('批准执行');
  await text('CONFLICT_PROTECTED');
  assert.equal(await fs.readFile(path.join(root, 'review.txt'), 'utf8'), 'external');
  await send('command-case');
  await text('受控命令执行');
  const cmd = (await js(details)).pendingApprovals[0];
  await click('批准执行');
  await js('window.porta.decideApproval(' + JSON.stringify(cmd.id) + ',true)');
  await text('COMMAND_APPLIED');
  assert.equal(await fs.readFile(path.join(root, 'count.txt'), 'utf8'), '1');
  await send('park-case');
  await text('PARKED');
  await send('hold-me', '加入队列');
  await text('顺序排队');
  await send('held-delete', '加入队列');
  await text('held-delete');
  await click('停止生成');
  await text('恢复执行');
  assert.equal((await js('window.porta.listQueue(' + JSON.stringify(sid) + ')'))[0].held, true);
  const items = await js('window.porta.listQueue(' + JSON.stringify(sid) + ')');
  assert.equal(items.length, 2);
  assert.ok(items.every((item) => item.held));
  await click('移除', true);
  await until(async () => (await js('window.porta.listQueue(' + JSON.stringify(sid) + ')')).length === 1);
  await send('fresh-case');
  await text('FRESH_DONE');
  await click('恢复执行');
  await text('HELD_SENT');
  const source = (await js(details)).messages.filter((m) => m.commitState === 'committed').at(-1);
  await click('从此处分叉', true);
  await text('已创建分叉会话');
  const child = (await js('window.porta.sessions()')).find((s) => s.parentSessionId === sid);
  assert.ok(child);
  assert.equal(child.forkedFromMessageId, source.id);
  faults.gitDetail = 1;
  await click('查看 Git 存档地图');
  await text('commit-51');
  await text('提交详情加载失败');
  assert.equal(await js('document.querySelectorAll(".gv-file-row").length'), 0);
  await click('重试详情');
  await click('加载更多存档');
  await wait('![...document.querySelectorAll("button")].some(b=>b.innerText.trim()==="加载更多存档")');
  await wait('Boolean(document.querySelector(".gv-file-row"))');
  assert.ok(faults.gitPages.some(Boolean), '分页应带服务端返回的游标');
  await js(
    '[...document.querySelectorAll(".gv-file-row")].find(b=>b.innerText.includes("history.txt")).click()',
  );
  await wait('Boolean(document.querySelector(\'.gv-diff-patch[data-patch-kind="text"]\'))');
  const lines = await js(
    '[...document.querySelectorAll(".gv-diff-line")].map(e=>({old:e.dataset.oldLine,new:e.dataset.newLine,text:e.querySelector(".gv-diff-content")?.textContent}))',
  );
  assert.ok(lines.some((l) => l.old === '2' && l.text === '-MARKER_50'));
  assert.ok(lines.some((l) => l.new === '2' && l.text === '+MARKER_51'));
  assert.ok(lines.some((l) => l.old === '1' && l.new === '1' && l.text === ' stable context'));
  await js(
    '[...document.querySelectorAll(".gv-file-row")].find(b=>b.innerText.includes("binary.bin")).click()',
  );
  await wait('Boolean(document.querySelector(\'.gv-diff-patch[data-patch-kind="binary"]\'))');
  await click('对话与谱系');
  await wait('document.querySelector(".chat-header-title")?.innerText === ' + JSON.stringify(child.title));
  await send('destroy-case');
  await text('DESTROY_PARK');
  await until(() => streams.size === 1);
  win.destroy();
  await until(() => streams.size === 0);
  console.log('WORKBENCH_E2E_OK');
}
