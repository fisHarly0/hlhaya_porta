import assert from 'node:assert/strict';

const q = JSON.stringify;

export async function exerciseContextAndChangeset(page) {
  await page.js("window.porta.saveCredential('017-ref', 'fixture-local')");

  // 1. 选择已授权工作区并新建会话
  await page.wait('document.querySelectorAll(\'select[aria-label="新会话工作区"] option\').length >= 2');
  const wsPath = await page.js(
    'document.querySelectorAll(\'select[aria-label="新会话工作区"] option\')[1].value',
  );
  await page.input('select[aria-label="新会话工作区"]', wsPath);
  await page.click('新建');
  await page.wait('document.querySelector(".chat-header-title")?.innerText.includes("新会话")');

  // 2. 行首键入 / 触发快捷指令模板浮层并套用
  await page.input('#porta-chat-input', '/review');
  await page.wait('document.querySelectorAll(\'.chat-ctx-popover [data-ctx-kind="template"]\').length >= 1');
  await page.js('document.querySelector(\'.chat-ctx-popover [data-ctx-kind="template"]\').dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
  await page.wait('document.querySelector("#porta-chat-input").value.includes("深度工程审查")');

  // 3. 键入 @computeScore 选择符号引用芯片 + @git:unstaged 选择 Git 脱敏上下文芯片并发送第一轮
  await page.input('#porta-chat-input', '请审查 @computeScore');
  await page.wait('document.querySelectorAll(\'.chat-ctx-popover [data-ctx-kind="symbol"]\').length >= 1');
  await page.js('document.querySelector(\'.chat-ctx-popover [data-ctx-kind="symbol"]\').dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
  await page.wait('Boolean(document.querySelector(\'.chat-quote-chip[data-selection="src/math.ts"]\'))');

  await page.input('#porta-chat-input', '请审查 @git:unstaged');
  await page.wait('document.querySelectorAll(\'.chat-ctx-popover [data-ctx-kind="git"]\').length >= 1');
  await page.js('document.querySelector(\'.chat-ctx-popover [data-ctx-kind="git"]\').dispatchEvent(new MouseEvent("mousedown", { bubbles: true }))');
  await page.wait('Boolean(document.querySelector(\'.chat-quote-chip[data-git-context="unstaged"]\'))');

  await page.input('#porta-chat-input', '第一轮：结合符号与 Git 上下文审查');
  await page.click('发送回合');
  await page.wait('document.body.innerText.includes("ROUND_1_OK")');

  // 4. 第二轮触发三文件原子变更集提案并在审批栏一键批准落盘
  await page.send('TRIGGER_CHANGESET');
  await page.wait('Boolean(document.querySelector("[data-changeset-approval]"))');
  assert.equal(await page.js('document.querySelectorAll("[data-changeset-file]").length'), 3);
  await page.click('批准执行');
  await page.wait('document.body.innerText.includes("CHANGESET_APPLIED_OK")');

  // 5. 在第 2 条消息（第一轮助手回复）点击「回溯」，验证弹窗列出 3 个受控文件并一键分叉撤回
  await page.wait('document.querySelectorAll(".chat-turn-actions button").length >= 4');
  await page.js(
    '(() => { const msg2 = document.querySelectorAll(".chat-turn")[1]; const btn = [...msg2.querySelectorAll("button")].find(b => b.innerText.trim() === "回溯"); btn.click(); })()',
  );
  await page.wait('document.querySelectorAll("dialog [data-rewind-file]").length === 3');
  await page.click('分叉并撤回受控文件修改');
  await page.wait('!document.querySelector("dialog[open]")');
  await page.wait('document.querySelector(".chat-header-title")?.innerText.includes("回溯 #2")');
}
