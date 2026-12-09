import assert from "node:assert/strict";
import test from "node:test";
import { createServer as httpServer } from "node:http";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { applyDepthInjections } from "@hlhaya-porta/contracts";

test("035 Web：buildTavernTurnContext 动态提取 systemPrefix、@Depth N 与 assistantPrefill", async (t) => {
  globalThis.window = {
    location: { search: "" },
  };
  const vite = await createServer({
    root: fileURLToPath(new URL("..", import.meta.url)),
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());

  const { DEFAULT_TAVERN_PRESETS, buildTavernTurnContext } = await vite.ssrLoadModule(
    "/src/zones/chat/tavern/tavernTypes.ts",
  );
  const preset = {
    ...DEFAULT_TAVERN_PRESETS[1],
    assistantPrefill: "{{char}}轻声说：",
    temperature: 0.8,
    lorebook: [
      ...DEFAULT_TAVERN_PRESETS[1].lorebook,
      {
        id: "lore-depth-2",
        title: "雾隐密约",
        keywords: "密约",
        content: "{{user}}携带了旧银币。",
        constant: false,
        enabled: true,
        position: "at_depth",
        depth: 2,
        priorityOrder: 5,
      },
    ],
  };

  const ctx = buildTavernTurnContext(preset, "出示密约与老规矩", "开场白前情");
  assert.match(ctx.systemPrefix ?? "", /林雾是旧港区/);
  assert.match(ctx.systemPrefix ?? "", /开场白前情/);
  assert.doesNotMatch(ctx.systemPrefix ?? "", /出示密约与老规矩/);
  assert.equal(ctx.assistantPrefill, "林雾轻声说：");
  assert.equal(ctx.temperature, 0.8);
  assert.ok(ctx.depthInjections?.some((d) => d.depth === 2 && d.content.includes("旅人携带了旧银币")));

  const assembled = applyDepthInjections(
    [
      {
        id: "u1",
        ordinal: 1,
        role: "user",
        commitState: "committed",
        createdAt: "",
        parts: [{ type: "text", text: "出示密约" }],
      },
    ],
    ctx.depthInjections,
    ctx.assistantPrefill,
  );
  assert.equal(assembled.at(-1)?.id, "depth-inj-prefill");
  assert.match(assembled.at(-1)?.parts[0].text ?? "", /林雾轻声说：/);
});
