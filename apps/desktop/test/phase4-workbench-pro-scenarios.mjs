import assert from 'node:assert/strict';

const q = JSON.stringify;

export async function exerciseWorkbenchPro(page) {
  await page.js("window.porta.saveCredential('016-ref', 'fixture-local')");
  // 1. 新建主会话并发起两轮对话（含中英文混合与待压缩内容）
  await page.click('新建');
  await page.wait('document.querySelector(".chat-header-title")?.innerText.includes("新会话")');

  await page.send('第一轮：排查 capability_bus 文件哈希冲突保护');
  await page.wait('document.querySelector(".chat-header-actions")?.textContent.includes("completed")');

  await page.send('第二轮：验证全文检索定位锚点 FTS_ANCHOR_8848');
  await page.wait('document.body.innerText.includes("ECHO:第二轮")');

  // 2. 会话悬停操作菜单：重命名与置顶
  await page.wait('Boolean(document.querySelector(\'button[aria-label^="会话操作："]\'))');
  await page.js('document.querySelector(\'button[aria-label^="会话操作："]\').click()');
  await page.click('重命名');
  await page.input('dialog input[aria-label="新会话标题"]', '核心网关压测主线');
  await page.click('保存标题');
  await page.wait('!document.querySelector("dialog[open]")');
  await page.wait('document.querySelector(".chat-header-title")?.innerText.trim() === "核心网关压测主线"');

  // 新建第二个会话后，将“核心网关压测主线”置顶，验证其排在首位
  await page.click('新建');
  await page.wait('document.querySelector(".chat-header-title")?.innerText.includes("新会话")');
  await page.js(
    '(() => { const btn = [...document.querySelectorAll(\'button[aria-label^="会话操作："]\')].find(b => b.getAttribute("aria-label").includes("核心网关压测主线")); btn.click(); })()',
  );
  await page.click('置顶会话');
  await page.wait(
    'document.querySelector(".chat-session-list .chat-card-title")?.innerText.includes("核心网关压测主线")',
  );

  // 3. 将第二个空会话移入回收站 -> 打开回收站恢复 -> 再移入回收站并彻底删除
  await page.js(
    '(() => { const btn = [...document.querySelectorAll(\'button[aria-label^="会话操作："]\')].find(b => !b.getAttribute("aria-label").includes("核心网关压测主线")); btn.click(); })()',
  );
  await page.click('移入回收站');
  await page.wait('document.querySelectorAll(".chat-session-list .chat-row-shell").length === 1');

  await page.click('回收站');
  await page.wait('document.querySelectorAll("dialog .chat-trash-row").length === 1');
  await page.click('恢复会话');
  await page.wait('document.querySelectorAll(".chat-session-list .chat-row-shell").length === 2');
  await page.click('关闭');
  await page.wait('!document.querySelector("dialog[open]")');

  await page.js(
    '(() => { const btn = [...document.querySelectorAll(\'button[aria-label^="会话操作："]\')].find(b => !b.getAttribute("aria-label").includes("核心网关压测主线")); btn.click(); })()',
  );
  await page.click('移入回收站');
  await page.wait('document.querySelectorAll(".chat-session-list .chat-row-shell").length === 1');
  await page.click('回收站');
  await page.wait('document.querySelectorAll("dialog .chat-trash-row").length === 1');
  await page.click('彻底删除');
  await page.wait('document.body.innerText.includes("回收站为空")');
  await page.click('关闭');
  await page.wait('!document.querySelector("dialog[open]")');

  // 4. 全文检索命中正文并定位高亮目标消息
  await page.input('input[aria-label="搜索会话标题或正文"]', 'FTS_ANCHOR_8848');
  await page.wait('document.querySelectorAll(".chat-hit-card").length >= 1');
  await page.js('document.querySelector(".chat-hit-card").click()');
  await page.wait('Boolean(document.querySelector(\'.chat-turn[data-highlighted="true"]\'))');
  await page.input('input[aria-label="搜索会话标题或正文"]', '');
  await page.wait('!document.querySelector(".chat-search-hits")');

  // 5. 从第 2 条消息分叉出试验分支并发送一轮，然后开启双栏对比视图
  await page.js('document.querySelectorAll(".chat-fork-btn")[1].click()');
  await page.wait('document.querySelector(".chat-header-title")?.innerText.includes("分叉自 #2")');
  await page.send('分叉分支试验：改用流式增量双缓冲');
  await page.wait('document.body.innerText.includes("ECHO:分叉分支试验")');

  await page.click('对比分叉');
  await page.wait('Boolean(document.querySelector(".chat-compare-grid"))');
  await page.text('共同分叉边界 #2');
  assert.equal(await page.js('document.querySelectorAll(".chat-compare-col").length'), 2);
  await page.click('返回单列对话');
  await page.wait('!document.querySelector(".chat-compare-grid")');

  // 6. 切回主线会话，执行上下文压缩并发送压缩后回合，验证压缩检查点条与原历史保留
  await page.js(
    '(() => { const row = [...document.querySelectorAll(".chat-session-list .chat-list-row")].find(r => r.innerText.includes("核心网关压测主线")); row.click(); })()',
  );
  await page.wait('document.querySelector(".chat-header-title")?.innerText.trim() === "核心网关压测主线"');
  await page.click('压缩上下文');
  await page.wait('Boolean(document.querySelector("dialog[open]"))');
  await page.input('dialog textarea[aria-label="自定义压缩摘要"]', '已确认哈希冲突保护与 FTS 锚点策略');
  await page.click('执行上下文压缩');
  await page.wait('!document.querySelector("dialog[open]")');
  await page.wait('Boolean(document.querySelector(".chat-compaction-bar"))');

  await page.send('压缩后继续推进第三轮');
  await page.wait('document.body.innerText.includes("ECHO:压缩后继续推进第三轮")');
  // 原始前两轮消息仍在画布中可见
  assert.equal(await page.js('document.body.innerText.includes("第一轮：排查 capability_bus")'), true);
}
