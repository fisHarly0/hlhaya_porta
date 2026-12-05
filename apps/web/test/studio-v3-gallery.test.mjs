import assert from "node:assert/strict";
import test from "node:test";
import { createServer as httpServer } from "node:http";
import { createServer } from "vite";
import { folder, remove } from "../../../packages/core/test/util.mjs";

async function loadVite(t) {
  const dir = await folder();
  t.after(() => remove(dir));
  const vite = await createServer({
    configFile: false,
    cacheDir: dir,
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    esbuild: { jsx: "automatic" },
  });
  t.after(() => vite.close());
  return vite;
}

test("027 Web：左轨 5 项合一兼容别名、@图N 光标换算与删除重排、连通域抠图及宫格切分", async (t) => {
  const vite = await loadVite(t);
  const { ZONE_MANIFESTS, normalizeZoneId } = await vite.ssrLoadModule("/src/zones/registry.ts");
  const mentions = await vite.ssrLoadModule("/src/zones/studio/gallery/promptImageMentions.ts");
  const pixels = await vite.ssrLoadModule("/src/zones/studio/tools/pixelCutTools.ts");
  const dragBus = await vite.ssrLoadModule("/src/shared/drag-bus.ts");
  const helpers = await vite.ssrLoadModule("/src/zones/studio/studioIngestHelpers.ts");

  // 1. 5-item unified rail & backward-compatible ZoneId normalization
  assert.deepEqual(
    ZONE_MANIFESTS.map((z) => z.id),
    ["chat", "git-vault", "studio", "relay-hub", "extensions"],
  );
  assert.equal(normalizeZoneId("image-studio"), "studio");
  assert.equal(normalizeZoneId("video-studio"), "studio");
  assert.equal(normalizeZoneId("studio"), "studio");

  // 2. @图N inline mention cursor mapping, Backspace whole-chip deletion, and order remapping
  const refs = [
    { id: "r1", dataUrl: "data:image/png;base64,AA==" },
    { id: "r2", dataUrl: "data:image/png;base64,BB==" },
  ];
  const baseText = "请参考 @ 把背景换成竹林";
  const q = mentions.getAtImageQuery(baseText, 5, refs);
  assert.deepEqual(q, { start: 4, query: "" });

  const inserted1 = mentions.insertImageMentionAtVisibleRange(baseText, 4, 5, 0);
  assert.equal(mentions.stripImageMentionMarkers(inserted1.prompt), "请参考 @图1 把背景换成竹林");
  assert.equal(inserted1.visibleCursor, 7);

  const inserted2 = mentions.insertImageMentionAtVisibleRange(
    inserted1.prompt,
    inserted1.visibleCursor,
    inserted1.visibleCursor,
    1,
  );
  assert.equal(mentions.stripImageMentionMarkers(inserted2.prompt), "请参考 @图1@图2 把背景换成竹林");

  // Delete @图1 via Backspace at visible end of @图1 (index 7)
  const backspaced = mentions.deleteWholeMentionOnBackspace(inserted2.prompt, 7);
  assert.ok(backspaced);
  assert.equal(mentions.stripImageMentionMarkers(backspaced.prompt), "请参考 @图2 把背景换成竹林");

  // Remap when r1 is removed -> @图2 automatically becomes @图1
  const remapped = mentions.remapImageMentionsForOrder(backspaced.prompt, refs, [refs[1]]);
  assert.equal(mentions.stripImageMentionMarkers(remapped), "请参考 @图1 把背景换成竹林");

  // Coordinate pin comment upsert & submission normalization
  const withPin = mentions.upsertImageCommentMention(
    remapped,
    0,
    [{ x: 0.25, y: 0.75, text: "换成暖黄灯笼" }],
    mentions.stripImageMentionMarkers(remapped).length,
  );
  const submittedPrompt = mentions.normalizePromptMentionsForSubmit(withPin, 1);
  assert.ok(submittedPrompt.includes("[image 1]"));
  assert.ok(submittedPrompt.includes("(X=25%, Y=75%) 换成暖黄灯笼"));
  const clearedPin = mentions.upsertImageCommentMention(
    withPin,
    0,
    [],
    mentions.stripImageMentionMarkers(withPin).length,
  );
  assert.equal(clearedPin.includes("换成暖黄灯笼"), false);
  assert.equal(helpers.isComfyApiGraphObject({ "1": { class_type: "KSampler", inputs: { seed: 1 } } }), true);
  assert.equal(helpers.isComfyApiGraphObject({ name: "TavernCard" }), false);

  // 3. Pure RGBA BFS 4-corner flood-fill matte & 2x2 grid splitting
  const w = 8;
  const h = 8;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const off = (y * w + x) * 4;
      const isSubject = x >= 2 && x <= 5 && y >= 2 && y <= 5;
      rgba[off] = isSubject ? 220 : 250;
      rgba[off + 1] = isSubject ? 40 : 250;
      rgba[off + 2] = isSubject ? 40 : 250;
      rgba[off + 3] = 255;
    }
  }
  const matted = pixels.floodFillMatteRgba(rgba, w, h, 30, 1);
  // Four corners must have alpha === 0
  for (const [cx, cy] of [
    [0, 0],
    [7, 0],
    [0, 7],
    [7, 7],
  ]) {
    assert.equal(matted[(cy * w + cx) * 4 + 3], 0);
  }
  // Inner center (3, 3) stays opaque 255
  assert.equal(matted[(3 * w + 3) * 4 + 3], 255);

  const slices = pixels.splitGridRgba(rgba, w, h, 2, 2, 0);
  assert.equal(slices.length, 4);
  for (const s of slices) {
    assert.equal(s.width, 4);
    assert.equal(s.height, 4);
    assert.equal(s.rgba.length, 4 * 4 * 4);
  }
  const slices3 = pixels.splitGridRgba(new Uint8ClampedArray(9 * 9 * 4), 9, 9, 3, 3, 0);
  assert.equal(slices3.length, 9);

  // 4. Drag bus ignores plain text selection drag, accepts application/x-porta-entity and Files
  dragBus.clearPortaDragData();
  assert.equal(dragBus.hasPortaDragPayload({ types: ["text/plain"] }), false);
  assert.equal(dragBus.hasPortaDragPayload({ types: ["Files"] }), true);
  assert.equal(dragBus.hasPortaDragPayload({ types: [dragBus.PORTA_DRAG_MIME] }), true);
});
