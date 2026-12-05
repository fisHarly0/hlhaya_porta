import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export async function exerciseStudioDragAndGalleryV3(page, dir) {
  const { js, click, wait, input } = page;

  // 1. 验证左轨 5 项合一（对话与谱系 / Git 存档树 / 创作工坊 / 中转路由 / 扩展与记忆）及 Alt+3 切页
  const railLabels = await js(
    '[...document.querySelectorAll(".porta-rail-nav button .rail-item-text")].map(n => n.textContent.trim())',
  );
  assert.deepEqual(railLabels, ['对话与谱系', 'Git 存档树', '创作工坊', '中转路由', '扩展与记忆']);

  await js('window.dispatchEvent(new KeyboardEvent("keydown", { key: "3", altKey: true, bubbles: true }))');
  await wait('Boolean(document.querySelector(\'section[aria-label="创作工坊"]\'))');
  await click('对话与谱系');
  await wait('Boolean(document.querySelector("#porta-chat-input"))');

  // 2. 创建绑定工作区的会话并在对话区上传一张 PNG 附图发出回合，生成可拖拽的 .chat-msg-image-badge
  const repoPath = path.join(dir, 'repo');
  await wait(`[...document.querySelectorAll('[aria-label="新会话工作区"] option')].some(o => o.value === ${JSON.stringify(repoPath)})`);
  await input('[aria-label="新会话工作区"]', repoPath);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText === "新会话 #1"');

  const pngBytes = await fs.readFile(path.join(repoPath, 'grid.png'));
  const pngB64 = pngBytes.toString('base64');
  await js(`(async () => {
    const bin = atob(${JSON.stringify(pngB64)});
    const arr = Uint8Array.from(bin, c => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([arr], 'grid.png', { type: 'image/png' }));
    const fileInput = document.querySelector('input[type="file"][accept*="image/png"]');
    fileInput.files = dt.files;
    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await wait('document.body.innerText.includes("grid.png")');
  await page.send('请记下这张四宫格参考图');
  await wait('Boolean(document.querySelector(".chat-msg-image-badge"))');

  // 3. 实测全域弹簧拖放：按住对话区图片悬停左轨「创作工坊」满 410ms 自动切入创作工坊并落入 @图1 槽位
  await js(`(() => {
    const badge = document.querySelector('.chat-msg-image-badge');
    const railStudio = document.querySelector('.porta-rail-nav button[data-zone-id="studio"]');
    const dt = new DataTransfer();
    badge.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt }));
    railStudio.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
    window.__testStudioDt = dt;
  })()`);
  assert.equal(await js('Boolean(document.querySelector(\'button[data-zone-id="studio"][data-spring-priming]\'))'), true);
  await delay(430);
  await wait('Boolean(document.querySelector(\'section[aria-label="创作工坊"]\'))');

  await js(`(() => {
    const studio = document.querySelector('section[aria-label="创作工坊"]');
    studio.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: window.__testStudioDt }));
  })()`);
  await wait('Boolean(document.querySelector(\'[data-studio-ref-slot="1"]\'))');

  // 4. 打开涂鸦批注画板绘制引导箭头与坐标批注钉并保存入库
  await click('涂鸦批注');
  await wait('Boolean(document.querySelector("[data-sketch-canvas]"))');
  await js(`(() => {
    const c = document.querySelector('[data-sketch-canvas]');
    const r = c.getBoundingClientRect();
    const mk = (t, x, y) => new PointerEvent(t, { bubbles: true, clientX: r.left + x, clientY: r.top + y, pointerId: 1 });
    c.dispatchEvent(mk('pointerdown', 10, 10));
    c.dispatchEvent(mk('pointermove', 60, 50));
    c.dispatchEvent(mk('pointerup', 60, 50));
  })()`);
  await click('坐标批注钉');
  await input('[aria-label="批注钉说明文字"]', '点亮右侧暖黄灯笼');
  await js(`(() => {
    const c = document.querySelector('[data-sketch-canvas]');
    const r = c.getBoundingClientRect();
    c.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: r.left + r.width * 0.5, clientY: r.top + r.height * 0.5, pointerId: 1 }));
  })()`);
  await wait('document.querySelectorAll(".studio-v3-pin-chip").length === 1');
  await click('保存涂鸦与批注');
  await wait('!document.querySelector("[data-sketch-canvas]")');
  await wait('document.body.innerText.includes("1钉")');

  // 5. 在悬浮舱输入 @ 唤起 @图1 提及菜单，选中后提交快创任务产出瀑布流卡片
  await js(`(() => {
    const ta = document.querySelector('[aria-label="快创提示词输入"]');
    ta.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, '水墨江南夜雨 @');
    ta.setSelectionRange(8, 8);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    ta.dispatchEvent(new Event('select', { bubbles: true }));
  })()`);
  await wait('Boolean(document.querySelector("[data-mention-menu]"))');
  await js('[...document.querySelector("[data-mention-menu]").querySelectorAll("button")].find(b => b.textContent.trim() === "@图1").click()');
  await wait('Boolean(document.querySelector("[data-mention-preview]"))');
  await click('开始生成');
  await wait('document.body.innerText.includes("生成完成，新增")');
  await wait('document.querySelectorAll("[data-gallery-card]").length >= 1');

  // 6. 在画廊卡片触发一键连通域抠图、2x2 宫格切分（自动折叠进版本胶片条）及原生文件拖出
  await wait('Boolean([...(document.querySelector("[data-gallery-card]")?.querySelectorAll("button") ?? [])].find(b => b.textContent.trim() === "一键抠图" && !b.disabled))');
  await js('[...document.querySelector("[data-gallery-card]").querySelectorAll("button")].find(b => b.textContent.trim() === "一键抠图").click()');
  await wait('document.body.innerText.includes("一键连通域透明去底完成")');
  await wait('Boolean(document.querySelector("[data-version-strip]"))');

  await wait('Boolean([...(document.querySelector("[data-gallery-card]")?.querySelectorAll("button") ?? [])].find(b => b.textContent.trim() === "2×2切图" && !b.disabled))');
  await js('[...document.querySelector("[data-gallery-card]").querySelectorAll("button")].find(b => b.textContent.trim() === "2×2切图").click()');
  await wait('document.body.innerText.includes("已完成 2×2 宫格切图")');

  const sid = await js('document.querySelector(\'[aria-label="创作工坊会话"]\').value');
  const firstCardId = await js('document.querySelector("[data-gallery-card]").dataset.galleryCard');
  const dragOutRes = await js(`window.porta.startAssetDrag({ sessionId: ${JSON.stringify(sid)}, assetId: ${JSON.stringify(firstCardId)} })`);
  assert.equal(dragOutRes.started, true);
  assert.ok(dragOutRes.filePath.endsWith('.png'));

  // 7. 拖入内嵌 ComfyUI tEXt 工作流的 PNG，验证自动弹出动态参数表单并调用释放显存
  const comfyPngB64 = (await fs.readFile(path.join(repoPath, 'comfy_sample.png'))).toString('base64');
  await js(`(() => {
    const bin = atob(${JSON.stringify(comfyPngB64)});
    const arr = Uint8Array.from(bin, c => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([arr], 'comfy_sample.png', { type: 'image/png' }));
    const studio = document.querySelector('section[aria-label="创作工坊"]');
    studio.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  })()`);
  await wait('Boolean(document.querySelector("[data-comfy-exposed-drawer]"))');
  await click('释放显存');
  await wait('document.body.innerText.includes("已通知 ComfyUI 卸载驻留模型并释放显存")');
}
