import assert from 'node:assert/strict';

export async function exercisePerfAndPolish(page) {
  const { js, click, wait, input } = page;

  // 1. 验证默认跟随系统（温润书页·日 / 现代云白·夜）以及左轨日常轮换与手动终端黑夜真实计算样式
  const initialMode = await js('document.documentElement.dataset.termMode');
  assert.equal(initialMode, 'system', '默认启动为跟随系统自动日夜模式');
  await js('document.querySelector(\'button[aria-label^="主题模式："]\')?.click()');
  await wait('document.documentElement.dataset.termMode === "day" && getComputedStyle(document.body).backgroundColor === "rgb(248, 246, 240)"');
  await js('document.querySelector(\'button[aria-label^="主题模式："]\')?.click()');
  await wait('document.documentElement.dataset.termMode === "night" && getComputedStyle(document.body).backgroundColor === "rgb(19, 20, 23)"');
  await js('document.querySelector(\'button[aria-label^="主题模式："]\')?.click()');
  await wait('document.documentElement.dataset.termMode === "system"');

  // 2. 验证 620 条历史消息会话按需窗口化渲染（首屏仅挂载最新 120 条，避免 620 条 DOM 一次性阻塞）
  await wait('document.querySelector("[data-windowed-hidden]")?.getAttribute("data-windowed-hidden") === "500"');
  assert.equal(await js('document.querySelectorAll(".chat-turn").length'), 120);

  await click('加载更早 120 条');
  await wait('document.querySelector("[data-windowed-hidden]")?.getAttribute("data-windowed-hidden") === "380"');
  assert.equal(await js('document.querySelectorAll(".chat-turn").length'), 240);

  // 3. 验证 Ctrl+K 全局命令面板收录全部新增工作流与 Escape 逐层关闭栈
  async function runPaletteCommand(filterKeyword, expectedDialogOrSelector, closeWithEscape = false) {
    await js('window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }))');
    await wait('Boolean(document.querySelector(\'[aria-label="全局命令面板"]\'))');
    await input('[aria-label="输入命令名称筛选"]', filterKeyword);
    await js('document.querySelector(".cmdk-item.is-active")?.click()');
    await wait(`Boolean(document.querySelector(${JSON.stringify(expectedDialogOrSelector)}))`);
    if (closeWithEscape) {
      await js(`(() => {
        const dlg = document.querySelector(${JSON.stringify(expectedDialogOrSelector)});
        if (dlg && dlg.tagName === 'DIALOG') dlg.dispatchEvent(new Event('cancel', { cancelable: true }));
        else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      })()`);
      await wait(`!document.querySelector(${JSON.stringify(expectedDialogOrSelector)})`);
    }
  }

  await runPaletteCommand('验证台', '.porta-workspace-dock [role="tab"][aria-selected="true"]');
  assert.equal(
    await js('document.querySelector(\'.porta-workspace-dock [role="tab"][aria-selected="true"]\')?.textContent?.trim()'),
    '验证台',
  );

  await runPaletteCommand('回收站', 'dialog[aria-label="会话回收站"]', true);
  await runPaletteCommand('批量回归对比', 'dialog[aria-label="渠道与模型批量回归对比"]', true);
  await runPaletteCommand('知识库', '[data-knowledge-vault]');
  await runPaletteCommand('远程通知', 'dialog[aria-label="受控远程通知与审批桥"]', true);
  await runPaletteCommand('CLI Profile', '.switchboard');
}
