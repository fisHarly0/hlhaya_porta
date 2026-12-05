import assert from 'node:assert/strict';
import path from 'node:path';

export async function exerciseHyperFramesAndTweaks(page, dir) {
  const { js, click, wait, input, send } = page;
  const repoPath = path.join(dir, 'repo');

  // 1. 新建绑定含 DESIGN.md 工作区的会话，验证顶栏出现「设计契约已生效」胶囊且包含 #1f4e3d 色板
  await wait(`[...document.querySelectorAll('[aria-label="新会话工作区"] option')].some(o => o.value === ${JSON.stringify(repoPath)})`);
  await input('[aria-label="新会话工作区"]', repoPath);
  await click('新建');
  await wait('document.querySelector(".chat-header-title")?.innerText === "新会话 #1"');
  await wait('Boolean(document.querySelector("[data-design-contract-pill]"))');

  const pillColors = await js(
    'document.querySelector("[data-design-contract-pill]")?.dataset.designColors ?? ""',
  );
  assert.match(pillColors, /#1f4e3d/i, 'DESIGN.md 主色令牌 #1f4e3d 必须被自动感知');

  // 2. 发送一轮对话，让模拟模型返回带 porta-tweaks-manifest、__portaSeekFrame 钩子与恶意 http://127.0.0.1:9999/leak.png 的动态 HTML 工件
  await send('请生成可调字号与主色的品牌动态片头卡片');
  await wait('Boolean(document.querySelector("[data-artifact-card]"))');
  await click('预览产物');

  await wait('Boolean(document.querySelector(\'section[aria-label="受控产物预览舱"]\'))');
  await wait('Boolean(document.querySelector("[data-tweaks-panel]"))');

  // 校验 Tweaks HTML 工件使用 allow-scripts（绝不含 allow-same-origin）
  const sandboxAttr = await js(
    'document.querySelector(\'iframe[data-artifact-sandbox="html"]\')?.getAttribute("sandbox")',
  );
  assert.equal(sandboxAttr, 'allow-scripts');

  // 3. 拖动字号滑杆（28 -> 44），验证 postMessage 零 LLM 请求改变 iframe 内 CSS 变量并收到沙盒回执，点击「固化当前参数」后持久写回源码
  await input('input.tweaks-range-input[aria-label="主标题字号"]', '44');
  await wait('document.querySelector(".tweaks-val-badge")?.innerText.includes("44px")');
  await wait('document.querySelector("[data-tweaks-panel]")?.getAttribute("data-tweaks-ack")?.includes("44")');

  await click('固化当前参数');
  await click('源码视图');
  await wait('document.querySelector(\'pre[aria-label="产物源码"]\')?.innerText.includes("porta-tweaks-values")');
  const bakedSrc = await js('document.querySelector(\'pre[aria-label="产物源码"]\')?.innerText ?? ""');
  assert.match(bakedSrc, /"titleSize":\s*44/);
  await click('实时预览');
  await wait('Boolean(document.querySelector("[data-tweaks-panel]"))');

  // 4. 点击「导出动效 MP4 芯片」，真实经 Electron 隔离 offscreen BrowserWindow 逐帧捕获 + 内置 LGPL FFmpeg 合成 MP4 芯片
  await click('导出动效 MP4 芯片');
  await wait('Boolean(document.querySelector("[data-mp4-chip] video")?.getAttribute("src")?.startsWith("blob:"))');

  const chipInfo = await js(`(() => {
    const chip = document.querySelector('[data-mp4-chip]');
    const blocked = chip?.closest('[data-hyperframes-blocked]')?.getAttribute('data-hyperframes-blocked') ?? '';
    return {
      assetId: chip?.getAttribute('data-mp4-chip') ?? '',
      blocked,
    };
  })()`);
  assert.ok(chipInfo.assetId.length > 8, 'MP4-as-chip 必须绑定有效 CAS 资产 ID');
  assert.match(
    chipInfo.blocked,
    /127\.0\.0\.1:9999\/leak\.png/,
    '离屏渲染必须拦截并记录恶意 http://127.0.0.1:9999/leak.png 外联探测',
  );

  // 5. 将生成的 MP4-as-chip 送入/拖入「创作工坊 · 无限画布」，验证生成视频节点
  await click('创作工坊');
  await wait('Boolean(document.querySelector(\'section[aria-label="创作工坊"]\'))');
  await click('无限画布');
  await wait('Boolean(document.querySelector("[data-infinite-canvas]"))');

  const sha = await js(`(async () => {
    const sid = document.querySelector('[aria-label="创作工坊会话"]').value;
    const assets = await window.porta.studioAssets({ sessionId: sid, kind: 'video' });
    return assets.find(a => a.id === ${JSON.stringify(chipInfo.assetId)})?.sha256 ?? '';
  })()`);
  assert.equal(sha.length, 64);

  await js(`(() => {
    const stage = document.querySelector('.canvas-stage');
    const dt = new DataTransfer();
    dt.setData('application/x-porta-entity', JSON.stringify({
      kind: 'studio-asset',
      assetId: ${JSON.stringify(chipInfo.assetId)},
      sha256: ${JSON.stringify(sha)},
      mediaKind: 'video',
      mimeType: 'video/mp4',
      label: 'HyperFrames 动效芯片',
    }));
    const rect = stage.getBoundingClientRect();
    stage.dispatchEvent(new DragEvent('drop', {
      bubbles: true,
      cancelable: true,
      clientX: rect.left + 260,
      clientY: rect.top + 200,
      dataTransfer: dt,
    }));
  })()`);
  await wait('document.querySelectorAll("[data-canvas-node]").length >= 1');
  await wait('Boolean(document.querySelector("[data-canvas-node] video")?.getAttribute("src")?.startsWith("blob:"))');

  console.log('HYPERFRAMES_TWEAKS_030_OK ' + JSON.stringify({ ...chipInfo, sha }));
}
