import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function exerciseSupershellAndBridge(
  page,
  win,
  dir,
  getTrayMenu,
  BrowserWindow,
  driver,
  processes,
) {
  const { js, click, wait, input, text } = page;
  const meta = JSON.parse(await fs.readFile(path.join(dir, 'supershell-meta.json'), 'utf8'));
  const { repo, imOrigin, botSecret } = meta;

  // 1. 核验托盘首项文案严格保持 011 契约兼容（空闲）
  for (let i = 0; i < 40; i++) {
    if (getTrayMenu()?.items?.[0]?.label === '空闲') break;
    await delay(100);
  }
  assert.equal(getTrayMenu()?.items?.[0]?.label, '空闲', '托盘第 1 项状态文案必须保持兼容');

  // 2. 保存 CLI Profile 后切换回 native，再通过托盘二级菜单「切换 CLI Profile」一键切回 gateway
  const previewGw = await js(
    'window.porta.switchboardPreviewCli({ changes: [{ client: "claude", mode: "gateway", model: "gpt-5.4" }] })',
  );
  await js(`window.porta.switchboardApplyCli(${JSON.stringify(previewGw.previewId)})`);
  await js('window.porta.switchboardSaveProfile("work-gateway")');

  const previewNative = await js(
    'window.porta.switchboardPreviewCli({ changes: [{ client: "claude", mode: "native" }] })',
  );
  await js(`window.porta.switchboardApplyCli(${JSON.stringify(previewNative.previewId)})`);
  const beforeSwitch = await js('window.porta.switchboardState()');
  assert.equal(beforeSwitch.clients.find((c) => c.client === 'claude')?.mode, 'native');

  // 等待托盘轮询刷新出 work-gateway 子菜单项并点击
  let profileItem;
  for (let i = 0; i < 40; i++) {
    const sub = getTrayMenu()?.items?.find((it) => it.label === '切换 CLI Profile')?.submenu;
    profileItem = sub?.items?.find((it) => it.label === 'work-gateway');
    if (profileItem) break;
    await delay(120);
  }
  assert.ok(profileItem, '托盘二级菜单列出已保存 CLI Profile');
  profileItem.click(profileItem, win);

  for (let i = 0; i < 40; i++) {
    const st = await js('window.porta.switchboardState()');
    if (st.clients.find((c) => c.client === 'claude')?.mode === 'gateway') break;
    await delay(100);
  }
  const afterSwitch = await js('window.porta.switchboardState()');
  assert.equal(
    afterSwitch.clients.find((c) => c.client === 'claude')?.mode,
    'gateway',
    '托盘二级菜单秒切 CLI Profile 生效',
  );

  // 3. 触发路由组冷却后点击托盘「解除全部上游冷却」
  await js(
    'window.porta.switchboardSaveGroup({ id: "fast", routing: "order", stays: "off", members: [{ channelId: "ss-up", model: "cooldown-probe" }, { channelId: "ss-up", model: "gpt-5.4" }] })',
  );
  const probeSess = await js('window.porta.createSession("冷却探测会话", { model: "group/fast" })');
  await js(
    `window.porta.turn(${JSON.stringify(probeSess.id)}, "触发组内首个候选 429 冷却", crypto.randomUUID(), { model: "group/fast" })`,
  );
  for (let i = 0; i < 40; i++) {
    const st = await js('window.porta.switchboardState()');
    if (st.cooldowns.length > 0) break;
    await delay(100);
  }
  assert.ok((await js('window.porta.switchboardState()')).cooldowns.length > 0, '已产生上游冷却项');

  const unrestItem = getTrayMenu()?.items?.find((it) => it.label === '解除全部上游冷却');
  assert.ok(unrestItem, '托盘包含解除全部上游冷却入口');
  unrestItem.click(unrestItem, win);
  for (let i = 0; i < 40; i++) {
    const st = await js('window.porta.switchboardState()');
    if (st.cooldowns.length === 0) break;
    await delay(100);
  }
  assert.equal((await js('window.porta.switchboardState()')).cooldowns.length, 0, '托盘一键解除冷却生效');

  // 4. 点击托盘「打开速问小窗」-> 流式速问 -> 一键「在主工作台展开完整会话」
  const quickItem = getTrayMenu()?.items?.find((it) => it.label === '打开速问小窗');
  assert.ok(quickItem, '托盘包含打开速问小窗入口');
  quickItem.click(quickItem, win);

  let quickWin;
  for (let i = 0; i < 60; i++) {
    quickWin = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes('quick-ask=1'),
    );
    if (quickWin && quickWin.isVisible()) break;
    await delay(80);
  }
  assert.ok(quickWin, '速问悬浮小窗已打开');
  processes.add(quickWin.webContents.getOSProcessId());

  const qPage = driver(quickWin);
  await qPage.wait('Boolean(document.querySelector(\'[data-quick-ask="1"]\'))');
  await qPage.input('[aria-label="速问输入框"]', '速问测试：请返回流式简答');
  await qPage.click('发送');
  await qPage.text('QUICK_ASK_STREAM_OK');

  await qPage.click('在主工作台展开完整会话');
  for (let i = 0; i < 40; i++) {
    if (!quickWin.isVisible()) break;
    await delay(80);
  }
  assert.equal(quickWin.isVisible(), false, '展开完整会话后速问小窗自动收起');
  await wait('document.querySelector(".chat-header-title")?.innerText?.includes("速问 · 速问测试")');
  await text('QUICK_ASK_STREAM_OK');

  // 5. 绑定工作区会话并开启「扩展与记忆 -> 远程通知审批桥」弹窗完成 DPAPI 存凭据、配对与远程批准
  await input('[aria-label="新会话工作区"]', repo);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText?.startsWith("新会话")');
  const wsSessions = await js('window.porta.sessions()');
  const wsSession = wsSessions.find((s) => s.workspacePath === repo);
  assert.ok(wsSession);

  await click('扩展与记忆');
  await click('远程通知审批桥');
  await wait('Boolean(document.querySelector(\'dialog[aria-label="受控远程通知与审批桥"]\'))');

  await input('[aria-label="远程 Bot 凭据"]', botSecret);
  await click('加密保存凭据');
  await text('Bot 凭据已通过 Windows DPAPI 加密写入保险库');
  assert.equal(await js('document.querySelector(\'[aria-label="远程 Bot 凭据"]\').value'), '');

  await input('[aria-label="远程 IM 接口基址"]', imOrigin);
  await js(`(() => {
    const box = document.querySelector('[aria-label="启用出站轮询"]');
    if (!box.checked) box.click();
  })()`);
  await click('保存审批桥配置');
  await text('受控远程审批桥配置已保存');

  await click('生成 6 位配对码');
  await wait('Boolean(document.querySelector(\'[data-testid="pair-code-value"]\'))');
  const pairCode = await js(
    'document.querySelector(\'[data-testid="pair-code-value"]\').textContent.trim()',
  );
  await fs.writeFile(path.join(dir, 'issued-pair-code.txt'), pairCode, 'utf8');

  // 通知测试宿主侧向模拟 IM 队列压入未配对消息与合法配对消息
  await fs.writeFile(path.join(dir, 'step-pair-ready.flag'), pairCode, 'utf8');
  for (let i = 0; i < 50; i++) {
    if (
      await fs
        .stat(path.join(dir, 'step-pair-queued.flag'))
        .then(() => true)
        .catch(() => false)
    )
      break;
    await delay(60);
  }

  await click('立即同步');
  await wait('Boolean(document.querySelector(\'[data-testid="paired-chat-id"]\'))');
  await text('777001');
  assert.ok(
    await js('Boolean(document.querySelector(\'[data-audit-event="unpaired_dropped"]\'))'),
    '审计日志已记录未配对消息丢弃',
  );

  // 关闭弹窗，发起文件修改回合产生待审批单，再经远程 IM 错码拦截 + 正确确认码单次批准
  await js('document.querySelector(\'dialog[aria-label="受控远程通知与审批桥"] header button\').click()');
  await click('对话与谱系');
  await js(
    `window.porta.turn(${JSON.stringify(wsSession.id)}, "PROPOSE_REMOTE_EDIT", crypto.randomUUID(), { model: "gpt-5.4" })`,
  );
  for (let i = 0; i < 50; i++) {
    const detail = await js(`window.porta.sessionDetail(${JSON.stringify(wsSession.id)})`);
    if (detail.pendingApprovals.length > 0) break;
    await delay(80);
  }

  // 触发审批推送到模拟 IM，再由宿主侧推入错码与正确确认码
  await js('window.porta.remoteBridgePollOnce()');
  await fs.writeFile(path.join(dir, 'step-approval-pushed.flag'), '1', 'utf8');
  for (let i = 0; i < 60; i++) {
    if (
      await fs
        .stat(path.join(dir, 'step-approval-commands-queued.flag'))
        .then(() => true)
        .catch(() => false)
    )
      break;
    await delay(60);
  }

  const finalBridgeState = await js('window.porta.remoteBridgePollOnce()');
  assert.ok(finalBridgeState.audit.some((a) => a.event === 'rejected_bad_code'));
  assert.ok(finalBridgeState.audit.some((a) => a.event === 'approved_remote'));

  for (let i = 0; i < 60; i++) {
    const detail = await js(`window.porta.sessionDetail(${JSON.stringify(wsSession.id)})`);
    if (detail.runStatus === 'idle' && detail.pendingApprovals.length === 0) break;
    await delay(80);
  }
}
