import assert from 'node:assert/strict';
import path from 'node:path';

export async function exerciseTavernSwipeAndArenaSse(page, dir) {
  const { js, click, wait, input } = page;
  const repoPath = path.join(dir, 'repo');

  // 1. 酒馆模式：发送干净消息（零 [TAVERN_MODE]），等待回复 V1
  await click('纯聊 · 故事');
  await wait('Boolean(document.querySelector(".chat-launchpad"))');
  await click('展开序幕开场白');
  await wait('document.querySelectorAll(".chat-turn").length >= 1');

  await input('#porta-chat-input', '推开木门来一杯热茶');
  await click('发送回合');
  await wait('document.querySelectorAll(".chat-turn").length >= 3');
  await wait('document.body.innerText.includes("TAVERN_REPLY_V1")');

  const userBubbleText = await js(
    '[...document.querySelectorAll(".chat-turn--user")].at(-1)?.innerText ?? ""',
  );
  assert.match(userBubbleText, /推开木门来一杯热茶/);
  assert.doesNotMatch(userBubbleText, /\[TAVERN_MODE\]/);

  // 2. 助手消息多版本 Swipe（重写 V2 -> 切回 V1）
  await wait('Boolean(document.querySelector("[data-swipe-regen]"))');
  await js('document.querySelector("[data-swipe-regen]")?.click()');
  await wait('document.querySelector("[data-swipe-count]")?.textContent?.trim() === "2/2"');
  await wait('document.body.innerText.includes("TAVERN_REPLY_V2")');

  await js('document.querySelector("[data-swipe-prev]")?.click()');
  await wait('document.querySelector("[data-swipe-count]")?.textContent?.trim() === "1/2"');
  await wait('document.body.innerText.includes("TAVERN_REPLY_V1")');

  // 3. 桌面端内联编辑用户消息并核验 SQLite 持久化
  await js('[...document.querySelectorAll(".chat-turn--user [data-edit-msg]")].at(-1)?.click()');
  await wait('Boolean(document.querySelector("textarea[aria-label=\\"编辑消息正文\\"]"))');
  await input('textarea[aria-label="编辑消息正文"]', '推开铜铃木门_EDITED_035');
  await click('保存修改');
  await wait('document.body.innerText.includes("推开铜铃木门_EDITED_035")');

  const sessions = await js('window.porta.sessions()');
  const activeDetail = await js(`window.porta.sessionDetail(${JSON.stringify(sessions[0].id)})`);
  const editedUser = activeDetail.messages.find((m) => m.role === 'user');
  assert.equal(editedUser.parts[0].text, '推开铜铃木门_EDITED_035');

  // 4. 工程模式：Arena 真 SSE 流式推送 + 只读工具徽标 + 采纳赢家
  await click('工程', true);
  await wait(
    `[...document.querySelectorAll('[aria-label="新会话工作区"] option')].some(o => o.value === ${JSON.stringify(repoPath)})`,
  );
  await input('[aria-label="新会话工作区"]', repoPath);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText === "新会话 #2"');

  await click('并排对比');
  await wait('Boolean(document.querySelector("[data-arena-selector]"))');
  await input('#porta-chat-input', '检查 src 目录并对比输出');
  await click('并发竞速发送');

  await wait('document.querySelectorAll("[data-arena-candidate]").length === 2');
  await wait('Boolean(document.querySelector("[data-arena-tool=\\"list_directory\\"]"))');
  await wait('document.body.innerText.includes("ARENA_ALPHA_SSE_OK")');
  await wait('document.body.innerText.includes("ARENA_BETA_SSE_OK")');

  await js(`(() => {
    const btns = [...document.querySelectorAll('[data-arena-candidate] button')].filter(b => b.innerText.includes('采纳为主线回复'));
    btns[0]?.click();
  })()`);
  await wait('Boolean(document.querySelector("[data-arena-winner-badge=\\"true\\"]"))');
}
