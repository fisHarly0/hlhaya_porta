import assert from "node:assert/strict";
import { createServer as httpServer } from "node:http";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

test("036 Studio Pro：智能边缘去白边抠图、播放头标尺拖拽换算与实时字幕预监匹配", async (t) => {
  globalThis.window = {
    location: { search: "" },
  };
  const vite = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());

  const { floodFillMatteRgba, smartEdgeMatteRgba } = await vite.ssrLoadModule(
    "/src/zones/studio/tools/pixelCutTools.ts",
  );
  const { findActiveCaption, pointerXToPlayheadSec } = await vite.ssrLoadModule(
    "/src/zones/studio/timeline/TimelineTracksBar.tsx",
  );

  // 1. 构造 24x24 合成画布：四周纯白背景(255,255,255)、主体 1px 浅灰抗锯齿过渡边缘、内部实心洋红主体+白色高光闭孔
  const w = 24;
  const h = 24;
  const rgba = new Uint8ClampedArray(w * h * 4);
  const setPx = (x, y, r, g, b, a = 255) => {
    const off = (y * w + x) * 4;
    rgba[off] = r;
    rgba[off + 1] = g;
    rgba[off + 2] = b;
    rgba[off + 3] = a;
  };
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      setPx(x, y, 255, 255, 255, 255);
    }
  }
  // 过渡边环 (x in 5..18, y in 5..18)
  for (let y = 5; y <= 18; y++) {
    for (let x = 5; x <= 18; x++) {
      setPx(x, y, 220, 120, 180, 255);
    }
  }
  // 深色实心前景核 (x in 6..17, y in 6..17)
  for (let y = 6; y <= 17; y++) {
    for (let x = 6; x <= 17; x++) {
      setPx(x, y, 160, 20, 90, 255);
    }
  }
  // 内部高光孔 (x in 10..13, y in 10..13) — 应受 Sobel 边缘保护而不被背景泛洪穿透
  for (let y = 10; y <= 13; y++) {
    for (let x = 10; x <= 13; x++) {
      setPx(x, y, 250, 250, 250, 255);
    }
  }

  const out = smartEdgeMatteRgba(rgba, w, h, { tolerance: 40, edgeSensitivity: 40, featherRadius: 2 });
  // 外围背景应完全透明
  assert.equal(out[3], 0);
  assert.equal(out[(2 * w + 2) * 4 + 3], 0);
  // 紧邻背景的过渡边应平滑半透且做去白边净化
  const edgeAlpha = out[(5 * w + 5) * 4 + 3];
  assert.ok(edgeAlpha > 0 && edgeAlpha < 255, `expected soft fringe alpha, got ${edgeAlpha}`);
  // 内部深色核与闭合高光区保持完全不透明
  assert.equal(out[(7 * w + 7) * 4 + 3], 255);
  assert.equal(out[(11 * w + 11) * 4 + 3], 255);

  // 确认旧 floodFillMatteRgba 导出与基础行为向后兼容
  const legacyOut = floodFillMatteRgba(rgba, w, h, 36, 1);
  assert.equal(legacyOut[3], 0);
  assert.equal(legacyOut[(11 * w + 11) * 4 + 3], 255);

  // 2. 时间线标尺点击坐标换算与播放头激活字幕查询
  assert.equal(pointerXToPlayheadSec(-10, 6), 0);
  assert.equal(pointerXToPlayheadSec(108, 6, 72), 1.5);
  assert.equal(pointerXToPlayheadSec(999, 6, 72), 6);

  const captions = [
    { id: "c1", startSec: 0, endSec: 2, text: "首句" },
    { id: "c2", startSec: 3, endSec: 5, text: "次句" },
  ];
  assert.equal(findActiveCaption(captions, 1.2)?.id, "c1");
  assert.equal(findActiveCaption(captions, 2.5), undefined);
  assert.equal(findActiveCaption(captions, 3.0)?.id, "c2");
});
