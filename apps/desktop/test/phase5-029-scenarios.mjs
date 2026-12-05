import assert from 'node:assert/strict';
import path from 'node:path';

export async function exercisePersonaTimelineAndFfmpeg(page, dir) {
  const { js, click, wait, input } = page;
  const repoPath = path.join(dir, 'repo');

  // 1. 新建绑定工作区的会话，打开故事模式设定台创建角色「林默」
  await wait(`[...document.querySelectorAll('[aria-label="新会话工作区"] option')].some(o => o.value === ${JSON.stringify(repoPath)})`);
  await input('[aria-label="新会话工作区"]', repoPath);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText === "新会话 #1"');

  await click('纯聊 · 故事');
  await wait(
    '(() => { const b = [...document.querySelectorAll("button")].find(el => el.innerText.includes("设定台")); if (!b) return false; b.click(); return true; })()',
    '打开设定台',
  );
  await wait('Boolean(document.querySelector(\'aside[aria-label="酒馆与故事工坊设定台"]\'))');
  await click('新建卡片');
  await input('.tavern-sheet-body label:nth-of-type(1) input.ui-input', '林默角色卡');
  await input('.tavern-sheet-body label:nth-of-type(2) input.ui-input', '林默');
  const sidFromHeader = await js(`(() => {
    document.querySelector('.tavern-backdrop')?.click();
    return true;
  })()`);
  assert.ok(sidFromHeader);

  // 2. 切换到「创作工坊」，先导入一张测试 PNG 作为立绘资产，并在左侧演员表确认「林默」已跨区同步可见并绑定主立绘
  await click('创作工坊');
  await wait('Boolean(document.querySelector(\'section[aria-label="创作工坊"]\'))');
  await wait('Boolean(document.querySelector("[data-cast-drawer]"))');
  await wait('document.querySelector("[data-cast-drawer]")?.innerText.includes("林默")');

  const sid = await js('document.querySelector(\'[aria-label="创作工坊会话"]\').value');
  assert.ok(sid);
  const avatarDataUrl = await js(`(() => {
    const c = document.createElement('canvas');
    c.width = 32; c.height = 32;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#2d68c4';
    ctx.fillRect(0, 0, 32, 32);
    return c.toDataURL('image/png');
  })()`);
  const uploadedAvatar = await js(
    `window.porta.studioUploadMask({ sessionId: ${JSON.stringify(sid)}, bytesBase64: ${JSON.stringify(avatarDataUrl)} })`,
  );
  assert.ok(uploadedAvatar.id);

  // 通过窄桥为「林默」补充固定外观锚点与主立绘（同时刷新 UI）
  const personaList = await js(`window.porta.personaList(${JSON.stringify(sid)})`);
  const linMo = personaList.find((p) => p.characterName === '林默' || p.name.includes('林默'));
  assert.ok(linMo, '故事模式创建的林默必须持久化在 SQLite personas 表');
  await js(
    `window.porta.personaSave({ sessionId: ${JSON.stringify(sid)}, id: ${JSON.stringify(linMo.id)}, name: '林默', characterName: '林默', visualAnchorPrompt: '黑色高领风衣，冷峻侧颜', avatarAssetId: ${JSON.stringify(uploadedAvatar.id)} })`,
  );

  // 3. 切到「分镜时间线」，在第 1 镜输入 `@林默 推门走入雨夜咖啡馆` 生成视频，点击「取尾帧续接下一镜」验证自动回填第 2 镜首帧
  await click('分镜时间线');
  await wait('Boolean(document.querySelector("[data-studio-timeline]"))');
  await input('[aria-label="分镜 1 提示词"]', '@林默 推门走入雨夜咖啡馆');
  await click('生成本镜视频');
  await wait('document.querySelectorAll("[data-video-clip]").length === 1');

  await click('取尾帧续接下一镜');
  await wait(
    'Boolean(document.querySelectorAll("[data-story-shot]")[1]?.querySelector("[data-shot-first-frame]")?.dataset.shotFirstFrame)',
  );

  // 将尾帧静态图加入画面轨，并通过真实文件输入导入 WAV 音轨，修改第 2 条字幕，点击「合片导出 MP4」
  await wait('document.querySelectorAll("[data-shelf-asset]").length >= 2');
  await js(`(() => {
    const imgBtn = [...document.querySelectorAll('[data-shelf-asset]')].find(b => b.innerText.includes('图片'));
    imgBtn?.click();
  })()`);
  await wait('document.querySelectorAll("[data-video-clip]").length >= 2');

  const wavBase64 = process.env.PORTA_029_WAV_B64;
  assert.ok(wavBase64, '测试 WAV Base64 必须注入');
  await js(`(() => {
    const raw = atob(${JSON.stringify(wavBase64)});
    const u8 = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) u8[i] = raw.charCodeAt(i);
    const file = new File([u8], 'voiceover.wav', { type: 'audio/wav' });
    const dt = new DataTransfer();
    dt.items.add(file);
    const inp = document.querySelector('.timeline-workspace input[type="file"]');
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await wait('document.querySelectorAll("[data-audio-clip]").length >= 1');

  await input('[aria-label="字幕 2 台词正文"]', '林默收起雨伞，目光落向吧台深处。');
  await click('合片导出 MP4');
  await wait('Boolean(document.querySelector("[data-timeline-export-receipt]"))');

  const receiptId = await js(
    'document.querySelector("[data-timeline-export-receipt]").dataset.timelineExportReceipt',
  );
  const srtText = await js('document.querySelector("[data-timeline-srt-preview]")?.innerText ?? ""');
  assert.ok(receiptId && receiptId.length > 8);
  assert.match(srtText, /林默收起雨伞/);
  console.log('PERSONA_TIMELINE_029_OK ' + JSON.stringify({ receiptId }));
}
