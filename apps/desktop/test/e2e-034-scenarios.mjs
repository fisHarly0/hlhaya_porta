import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function exerciseEditorAndTerminal(page, win, dir) {
  const meta = JSON.parse(await readFile(path.join(dir, 'editor-terminal-meta.json'), 'utf8'));
  const { js, wait, click, input } = page;

  await wait('document.querySelectorAll(\'select[aria-label="新会话工作区"] option\').length >= 2');
  await input('select[aria-label="新会话工作区"]', meta.workspace);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText.includes("新会话")');

  // 1. 打开工作区面板并选中 src/demo.ts -> 进入 CodeMirror 6 编辑草稿并保存
  await click('工作区文件');
  await wait('Boolean(document.querySelector(".porta-workspace-dock"))');
  await wait('Boolean(document.querySelector(\'[role="treeitem"][data-path="src"]\'))');
  await js('document.querySelector(\'[role="treeitem"][data-path="src"]\').click()');
  await wait('Boolean(document.querySelector(\'[role="treeitem"][data-path="src/demo.ts"]\'))');
  await js('document.querySelector(\'[role="treeitem"][data-path="src/demo.ts"]\').click()');
  await wait('Boolean(document.querySelector(".wd-code-lines"))');

  await click('编辑草稿');
  const cmSelector = '[data-cm-editor="src/demo.ts"][data-editor-mode="codemirror6"] .cm-content';
  await wait(`Boolean(document.querySelector(${JSON.stringify(cmSelector)}))`);
  await wait('Boolean(document.querySelector("[data-cm-editor] .cm-gutters"))');
  await wait('document.querySelector(".wd-cm-status")?.textContent?.includes("TypeScript")');

  // Ctrl+F 打开 CodeMirror 6 内置检索面板
  win.focus();
  win.webContents.focus();
  await js(`document.querySelector(${JSON.stringify(cmSelector)}).focus()`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'f', modifiers: ['control'] });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'F', modifiers: ['control'] });
  await wait('Boolean(document.querySelector("[data-cm-editor] .cm-search"))');

  // 修改内容 -> Ctrl+S 精确保存写盘
  const editedText = [
    'export function greet(name: string): string {',
    '  return "hola " + name;',
    '}',
    '',
  ].join('\n');
  await page.wait(
    `(() => { const el = document.querySelector(${JSON.stringify(cmSelector)}); if (!el) return false; if (document.activeElement !== el) el.focus(); return document.activeElement === el; })()`,
    'CodeMirror6 获焦',
  );
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'a', modifiers: ['control'] });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'A', modifiers: ['control'] });
  await delay(30);
  await js(`(() => {
    const el = document.querySelector(${JSON.stringify(cmSelector)});
    const dt = new DataTransfer();
    dt.setData('text/plain', ${JSON.stringify(editedText)});
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  })()`);
  await wait(
    `[...document.querySelectorAll(${JSON.stringify(cmSelector)} + " .cm-line")].map(n=>n.textContent).join("\\n") === ${JSON.stringify(editedText)}`,
  );
  await js(`document.querySelector(${JSON.stringify(cmSelector)}).focus()`);
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 's', modifiers: ['control'] });
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'S', modifiers: ['control'] });
  await wait('!document.querySelector("[data-cm-editor]")');

  // 2. 切到验证台 -> 运行高危关键字命令先触发内联确认 -> 再运行交互终端脚本（ANSI + stdin）
  await click('验证台');
  await wait('Boolean(document.querySelector(\'input[aria-label="运行受控工作区命令"]\'))');
  await input('input[aria-label="运行受控工作区命令"]', `Write-Output 'rm -rf /tmp/fake-ui'`);
  await click('运行命令');
  await wait('Boolean(document.querySelector("[data-terminal-high-risk]"))');
  await click('取消');
  await wait('!document.querySelector("[data-terminal-high-risk]")');

  const interactiveCmd = `& '${meta.nodePath}' scripts/interactive.mjs`;
  await input('input[aria-label="运行受控工作区命令"]', interactiveCmd);
  await click('运行命令');
  await wait('document.querySelector(".wd-check-output")?.innerText.includes("BOOT_GREEN")');
  await wait('Boolean(document.querySelector(".wd-check-output .ansi-fg-green"))');
  const outText = await js('document.querySelector(".wd-check-output").innerText');
  assert.equal(outText.includes('\x1b['), false, '终端渲染 DOM innerText 不得泄露控制符');

  await input('input[aria-label="向运行中进程发送标准输入"]', 'done-from-e2e');
  await click('发送输入');
  await wait('document.querySelector(".wd-check-status-bar")?.innerText.includes("通过")');
  await wait('document.querySelector(".wd-check-output")?.innerText.includes("GOT_STDIN:done-from-e2e")');
}
