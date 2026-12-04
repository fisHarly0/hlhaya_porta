import assert from 'node:assert/strict';
import path from 'node:path';

export async function exerciseKnowledgeVault(page, dir) {
  const { js, click, wait, input, text } = page;
  const personalRepo = path.join(dir, 'personal');
  const clientRepo = path.join(dir, 'client');

  // 1. Create Personal session & Client Isolated session in Chat zone
  await click('对话与谱系');
  await input('[aria-label="新会话工作区"]', personalRepo);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText === "新会话 #1"');

  await input('[aria-label="新会话工作区"]', clientRepo);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText === "新会话 #2"');

  const sessions = await js('window.porta.sessions()');
  const personalSid = sessions.find((s) => s.workspacePath === personalRepo).id;
  const clientSid = sessions.find((s) => s.workspacePath === clientRepo).id;

  // 2. Open Extensions -> 项目知识库 for Personal Repo
  await click('扩展与记忆');
  await click('项目知识库');
  await wait('Boolean(document.querySelector("[data-knowledge-vault]"))');

  // Select Personal session in workspace dropdown
  await js(`(() => {
    const sel = document.querySelector('[aria-label="扩展工作区会话"]');
    sel.value = ${JSON.stringify(personalSid)};
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await text('工作区私有索引');

  // Select Hybrid Embedding channel
  await js(`(() => {
    const sel = document.querySelector('[aria-label="知识库向量渠道"]');
    sel.value = 'rag-up';
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await text('知识库索引配置已保存');

  // First sync: 2 files updated
  await click('增量同步索引');
  await wait('document.querySelector("[data-sync-stats]")?.dataset.syncStats === "2:0"');

  // Second sync without file edits: 0 updated, 2 unchanged!
  await click('增量同步索引');
  await wait('document.querySelector("[data-sync-stats]")?.dataset.syncStats === "0:2"');

  // Hybrid search in Personal Vault
  await input('[aria-label="知识库检索测试词"]', '多级熔断 备用渠道');
  await click('执行混合检索');
  await wait('document.querySelector("[data-knowledge-results]")?.dataset.knowledgeResults === "hybrid"');
  await wait('Boolean(document.querySelector(\'[data-knowledge-hit="docs/architecture.md"]\'))');

  // 3. Switch to Client Isolated Repo -> verify badge + zero cross-repo hits!
  await js(`(() => {
    const sel = document.querySelector('[aria-label="扩展工作区会话"]');
    sel.value = ${JSON.stringify(clientSid)};
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await text('客户隔离仓 · 零跨仓检索');
  await click('增量同步索引');
  await wait('document.querySelector("[data-sync-stats]")?.dataset.syncStats === "1:0"');

  await input('[aria-label="知识库检索测试词"]', '多级熔断 备用渠道');
  await click('执行混合检索');
  await text('当前工作区知识库未检索到匹配分块');

  await input('[aria-label="知识库检索测试词"]', '私有甲乙验收密级');
  await click('执行混合检索');
  await wait('Boolean(document.querySelector(\'[data-knowledge-hit="docs/client-spec.md"]\'))');

  // 4. Switch to Chat Zone -> select Personal session -> enable 挂载知识库 -> send turn -> click citation to open WorkspaceDock!
  await click('对话与谱系');
  const rowSel = `[data-session-row="${personalSid}"] .chat-list-row`;
  await wait(`Boolean(document.querySelector(${JSON.stringify(rowSel)}))`);
  await js(`document.querySelector(${JSON.stringify(rowSel)}).click()`);
  await wait('document.querySelector(".chat-header-title")?.innerText === "新会话 #1"');

  await click('挂载知识库');
  await wait('document.querySelector(\'button[title*="知识库"]\')?.getAttribute("aria-pressed") === "true"');

  await page.send('请结合架构规范说明多级熔断机制');
  await wait('document.querySelector(".chat-header-actions")?.textContent.includes("completed")');
  await wait('Boolean(document.querySelector("[data-rag-citations]"))');

  // Expand citations & click docs/architecture.md citation -> opens right-hand file panel at exact line!
  await js(`(() => {
    const det = document.querySelector('[data-rag-citations]');
    det.open = true;
    const btn = det.querySelector('[data-rag-cite^="docs/architecture.md:"]');
    btn.click();
  })()`);
  await text('收起文件面板');
  await text('## 多级熔断与备用渠道');
}
