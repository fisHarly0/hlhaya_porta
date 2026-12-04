import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export async function exerciseCheckRunner(page, _win, dir) {
  const meta = JSON.parse(await readFile(path.join(dir, 'check-runner-meta.json'), 'utf8'));
  await page.js("window.porta.saveCredential('018-ref', 'fixture-local')");

  // 1. 选择已授权工作区并新建会话
  await page.wait('document.querySelectorAll(\'select[aria-label="新会话工作区"] option\').length >= 2');
  await page.input('select[aria-label="新会话工作区"]', meta.workspace);
  await page.click('新建');
  await page.wait('document.querySelector(".chat-header-title")?.innerText.includes("新会话")');

  // 2. 打开右侧工作区面板并切至「验证台」
  await page.click('工作区文件');
  await page.wait('Boolean(document.querySelector(".porta-workspace-dock"))');
  await page.click('验证台');
  await page.wait('Boolean(document.querySelector(".wd-check-pane"))');

  // 3. 登记长耗时流式脚本 -> 启动 -> 观察实时流式日志 -> 手动中止验证 cancelled
  await page.click('登记检查');
  await page.wait('Boolean(document.querySelector("dialog[open]"))');
  await page.input('input[aria-label="检查配置 ID"]', 'slow-stream');
  await page.input('input[aria-label="检查显示名称"]', '长时流式检查');
  await page.input('input[aria-label="检查可执行程序绝对路径"]', meta.nodePath);
  await page.input('textarea[aria-label="检查参数列表"]', 'scripts/slow-stream.mjs');
  await page.click('保存检查配置');
  await page.wait('!document.querySelector("dialog[open]")');

  await page.click('运行检查');
  await page.wait('document.querySelector(".wd-check-output")?.innerText.includes("STREAM_TICK_1")');
  await page.click('停止检查');
  await page.wait('document.querySelector(".wd-check-status-bar")?.innerText.includes("已中止")');

  // 4. 登记编译验证脚本 -> 运行触发 TS2322 失败与定位芯片
  await page.click('登记检查');
  await page.wait('Boolean(document.querySelector("dialog[open]"))');
  await page.input('input[aria-label="检查配置 ID"]', 'compile-check');
  await page.input('input[aria-label="检查显示名称"]', '编译与类型校验');
  await page.input('input[aria-label="检查可执行程序绝对路径"]', meta.nodePath);
  await page.input('textarea[aria-label="检查参数列表"]', 'scripts/verify-calc.mjs');
  await page.click('保存检查配置');
  await page.wait('!document.querySelector("dialog[open]")');

  await page.input('select[aria-label="选择已登记检查配置"]', 'compile-check');
  await page.click('运行检查');
  await page.wait('document.querySelector(".wd-check-status-bar")?.innerText.includes("未通过")');
  await page.wait('Boolean(document.querySelector(\'[data-check-location="src/calc.ts"][data-line="6"]\'))');
  const outText = await page.js('document.querySelector(".wd-check-output").innerText');
  assert.ok(!outText.includes('\x1b['), '界面输出不得残留终端控制码');

  // 5. 点击报错芯片 -> 自动切回文件浏览并定位选中第 6 行
  await page.js('document.querySelector(\'[data-check-location="src/calc.ts"][data-line="6"]\').click()');
  await page.wait(
    'document.querySelector(\'.wd-code-lines button[data-line="6"]\')?.getAttribute("aria-pressed") === "true"',
  );

  // 6. 切回验证台 -> 点击「发送失败摘要到当前对话」 -> 验证自动填入输入舱与带 sha256 选区芯片
  await page.click('验证台');
  await page.click('发送失败摘要到当前对话');
  await page.wait('!document.querySelector(".porta-workspace-dock")');
  await page.wait('Boolean(document.querySelector(\'.chat-quote-chip[data-selection="src/calc.ts"]\'))');
  await page.wait('document.querySelector("#porta-chat-input").value.includes("编译与类型校验")');

  // 7. 发送修复回合 -> 模型提交补丁 -> 批准执行落盘
  await page.click('发送回合');
  await page.wait('document.body.innerText.includes("批准执行")');
  await page.click('批准执行');
  await page.wait('document.body.innerText.includes("CHECK_FIX_APPLIED")');

  // 8. 再次打开验证台重跑「编译与类型校验」 -> 验证转为「通过」(exit 0)
  await page.click('工作区文件');
  await page.click('验证台');
  await page.wait('document.querySelectorAll(\'select[aria-label="选择已登记检查配置"] option\').length >= 2');
  await page.input('select[aria-label="选择已登记检查配置"]', 'compile-check');
  await page.click('运行检查');
  await page.wait('document.querySelector(".wd-check-status-bar")?.innerText.includes("通过")');
  await page.wait('document.querySelector(".wd-check-output")?.innerText.includes("BUILD_CLEAN_OK")');
}
