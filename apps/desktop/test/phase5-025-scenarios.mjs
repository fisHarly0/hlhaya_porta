import assert from 'node:assert/strict';

export async function exerciseMinimalistThemeAndTavern(page) {
  const { js, click, wait } = page;

  // 1. 验证左轨默认收起为极简无框图标栏，且无旧版顶栏与底栏
  assert.equal(await js('Boolean(document.querySelector(".porta-topbar"))'), false);
  assert.equal(await js('Boolean(document.querySelector(".porta-statusbar"))'), false);
  assert.equal(await js('document.querySelector(".porta-body")?.classList.contains("is-rail-collapsed")'), true);

  // 2. 验证左轨日常轮换绝不自动进入 terminal-night，而手动可在外观抽屉开启 terminal-night
  for (let i = 0; i < 4; i++) {
    await js('document.querySelector(\'button[aria-label^="主题模式："]\')?.click()');
    const mode = await js('document.documentElement.dataset.termMode');
    assert.notEqual(mode, 'terminal-night', '日常轮换不得自动进入终端黑夜模式');
  }
  await js('document.querySelector(\'button[aria-label="外观与主题"]\')?.click()');
  await wait('Boolean(document.querySelector(".theme-sheet"))');
  await js('[...document.querySelectorAll(".theme-sheet button")].find(b=>b.innerText.includes("终端黑夜模式"))?.click()');
  await wait('document.documentElement.dataset.termMode === "terminal-night" && getComputedStyle(document.body).backgroundColor === "rgb(10, 14, 12)"');
  await js('[...document.querySelectorAll(".theme-sheet button")].find(b=>b.innerText.includes("跟随系统自动切换"))?.click()');
  await wait('document.documentElement.dataset.termMode === "system"');
  await js('[...document.querySelectorAll(".theme-sheet button")].find(b=>b.innerText.trim()==="关闭")?.click()');
  await wait('!document.querySelector(".theme-sheet")');

  // 3. 验证 Ctrl+K 全局命令面板直达「开源致谢与灵感来源名录」弹窗及分类筛选
  await js('window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }))');
  await wait('Boolean(document.querySelector(\'[role="dialog"][aria-label="全局命令面板"]\'))');
  await page.input('[aria-label="输入命令名称筛选"]', '开源致谢');
  await js('document.querySelector(".cmdk-item.is-active")?.click()');
  await wait('Boolean(document.querySelector(\'[role="dialog"][aria-label="开源致谢与灵感来源名录"]\'))');
  await wait('document.body.innerText.includes("cc-switch") && document.body.innerText.includes("SillyTavern")');
  await js('window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))');
  await wait('!document.querySelector(\'[role="dialog"][aria-label="开源致谢与灵感来源名录"]\')');

  // 4. 验证切换至「纯聊 · 故事」模式，真实导入内嵌 ccv3 的 PNG 角色卡并验证开场白宏替换与跨区不丢失
  await click('纯聊 · 故事');
  await wait('document.querySelector(".zone-chat")?.classList.contains("is-tavern-mode")');
  await js('[...document.querySelectorAll(".chat-header-actions button")].find(b=>b.innerText.includes("设定台"))?.click()');
  await wait('Boolean(document.querySelector(\'[aria-label="酒馆与故事工坊设定台"]\'))');

  await js(`(() => {
    const payload = {
      spec: 'chara_card_v3',
      data: {
        name: '沈青璃',
        description: '{{char}}是旧卷司主簿。',
        first_mes: '欢迎来到旧卷司，{{user}}。请问你要查哪枚铜牌？',
        character_book: {
          entries: [{ comment: '甲子铜牌', keys: ['铜牌'], content: '甲子铜牌可开启暗格。', constant: false, enabled: true }]
        }
      }
    };
    const b64 = btoa(unescape(encodeURIComponent(JSON.stringify(payload))));
    const kw = [99, 99, 118, 51, 0];
    const txt = [...kw, ...Array.from(b64, c => c.charCodeAt(0))];
    function chunk(type, data) {
      const buf = new Uint8Array(12 + data.length);
      new DataView(buf.buffer).setUint32(0, data.length, false);
      for (let i = 0; i < 4; i++) buf[4 + i] = type.charCodeAt(i);
      buf.set(data, 8);
      return buf;
    }
    const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = chunk('IHDR', new Uint8Array(13));
    const textChunk = chunk('tEXt', new Uint8Array(txt));
    const iend = chunk('IEND', new Uint8Array(0));
    const png = new Uint8Array(sig.length + ihdr.length + textChunk.length + iend.length);
    png.set(sig, 0); png.set(ihdr, sig.length); png.set(textChunk, sig.length + ihdr.length); png.set(iend, sig.length + ihdr.length + textChunk.length);
    const dt = new DataTransfer();
    dt.items.add(new File([png], 'shen_qingli.png', { type: 'image/png' }));
    const fileInput = document.querySelector('.tavern-sheet input[type="file"]');
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);

  await wait('document.body.innerText.includes("已导入角色卡「沈青璃」")');
  await js('[...document.querySelectorAll("button")].find(b=>b.innerText.includes("以此设定开启新章节"))?.click()');
  await wait('document.body.innerText.includes("欢迎来到旧卷司，你。")');

  // 切去中转路由再切回对话，验证开场白持久保留不丢失
  await click('中转路由');
  await click('对话与谱系');
  await wait('document.body.innerText.includes("欢迎来到旧卷司，你。")');

  // 输入含世界书关键词「铜牌」的对白，验证输入框上方实时浮现世界书唤醒微标
  await page.input('#porta-chat-input', '我带来了那枚铜牌');
  await wait('document.body.innerText.includes("世界书：甲子铜牌")');

  // 切回工程模式保持默认干净状态
  await js('[...document.querySelectorAll(".chat-mode-segment button")].find(b=>b.innerText.trim()==="工程")?.click()');
  await wait('!document.querySelector(".zone-chat")?.classList.contains("is-tavern-mode")');
}
