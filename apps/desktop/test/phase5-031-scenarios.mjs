import assert from 'node:assert/strict';
import path from 'node:path';

export async function exerciseArenaLorebookAndV3(page, dir) {
  const { js, click, wait, input } = page;
  const repoPath = path.join(dir, 'repo');

  // 1. 新建绑定工作区的会话，开启「多模竞速」选择 2 个模型并行发送，验证 2 列并排候选并点击「采纳为主线回复」
  await wait(`[...document.querySelectorAll('[aria-label="新会话工作区"] option')].some(o => o.value === ${JSON.stringify(repoPath)})`);
  await input('[aria-label="新会话工作区"]', repoPath);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText === "新会话 #1"');

  await click('并排对比');
  await wait('Boolean(document.querySelector("[data-arena-selector]"))');
  await input('#porta-chat-input', '请给出零外网泄露的沙盒渲染方案');
  await click('并发竞速发送');

  await wait('document.querySelectorAll("[data-arena-candidate]").length === 2');
  await wait(
    '[...document.querySelectorAll("[data-arena-candidate]")].every(el => el.innerText.includes("方案"))',
  );
  await js(`(() => {
    const btns = [...document.querySelectorAll('[data-arena-candidate] button')].filter(b => b.innerText.includes('采纳为主线回复'));
    btns[1]?.click();
  })()`);
  await wait('Boolean(document.querySelector("[data-arena-winner-badge]"))');

  // 2. 切到「纯聊 · 故事」打开设定台「世界书」，验证高阶世界书编辑面板（递归开关、@Depth、命中微标）
  await click('纯聊 · 故事');
  await wait(
    '(() => { const b = [...document.querySelectorAll("button")].find(el => el.innerText.includes("设定台")); if (!b) return false; b.click(); return true; })()',
    '打开设定台',
  );
  await wait('Boolean(document.querySelector(\'aside[aria-label="酒馆与故事工坊设定台"]\'))');
  await wait(
    '(() => { const b = [...document.querySelectorAll(".tavern-subtab")].find(el => el.innerText.includes("世界书")); if (!b) return false; b.click(); return true; })()',
    '切到世界书',
  );
  await wait('Boolean(document.querySelector("[data-lorebook-pro]"))');
  await click('新增词条');
  await wait('document.querySelectorAll("[data-lore-entry]").length >= 1');
  await js(`document.querySelector('.tavern-backdrop')?.click()`);
  await click('工程', true);

  // 3. 打开右侧「工作区文件」，展开 src 并选中已产生两处改动的 src/demo.ts，在逐块 Diff 审阅器仅退回第 2 块 Hunk
  await click('工作区文件');
  await wait('Boolean(document.querySelector(\'aside[aria-label="共享文件面板"]\'))');
  await wait(
    '(() => { const d = document.querySelector(\'button[data-path="src"]\'); if (!d) return false; if (d.getAttribute("aria-expanded") !== "true") d.click(); return true; })()',
    '展开 src 目录',
  );
  await wait(
    '(() => { const b = document.querySelector(\'button[data-path="src/demo.ts"]\'); if (!b) return false; b.click(); return true; })()',
    '选中 src/demo.ts',
  );
  await click('刷新文件审阅');
  await wait('document.querySelectorAll("[data-diff-hunk]").length === 2');
  await js(`(() => {
    const btns = [...document.querySelectorAll('[data-diff-hunk] button')].filter(b => b.innerText.includes('退回此块'));
    btns[1]?.click();
  })()`);
  await wait('document.querySelectorAll("[data-diff-hunk]").length === 1');

  // 4. 切换到左轨「中转路由」，验证顶部渲染 90 天调用与缓存省钱热力看板
  await click('收起文件面板');
  await click('中转路由');
  await wait('Boolean(document.querySelector("[data-cache-savings-heatmap]"))');
  const savedLabel = await js('document.querySelector("[data-cache-savings-heatmap]")?.innerText ?? ""');
  assert.match(savedLabel, /缓存累计省下/);

  console.log('ARENA_LOREBOOK_V3_031_OK ' + JSON.stringify({ ok: true }));
}
