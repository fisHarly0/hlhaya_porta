import assert from 'node:assert/strict';
import { access } from 'node:fs/promises';
import path from 'node:path';
import { saveDiagnosticFile } from './picker-driver.mjs';
export async function exerciseDiagnostics(page, win, dir) {
  const { input, click, text, js } = page,
    workspace = path.join(dir, 'workspace');
  await click('中转路由');
  await input('input[aria-label="渠道密钥"]', process.env.PORTA_DIAGNOSTIC_CANARY);
  await click('加密写入');
  await text('凭据已加密保存');
  await click('对话与谱系');
  await page.wait(
    '[...document.querySelectorAll(\'select[aria-label="新会话工作区"] option\')].some(o=>o.value===' +
      JSON.stringify(workspace) + ')',
  );
  await input('select[aria-label="新会话工作区"]', workspace);
  await click('新建');
  await text(workspace);
  await click('扩展与记忆');
  await click('工作区健康');
  await text('本地诊断包');
  const file = path.join(dir, 'diagnostics.json');
  await input('input[aria-label="最近诊断记录数"]', '1');
  await saveDiagnosticFile(page, win, null);
  await text('已取消保存');
  await assert.rejects(access(file), { code: 'ENOENT' });
  await saveDiagnosticFile(page, win, file);
  await text('已保存 diagnostics.json');
  assert.equal(
    await js(
      'document.querySelector("[data-diagnostic-result]").innerText.includes("' + path.basename(dir) + '")',
    ),
    false,
  );
}
