import assert from "node:assert/strict";
import test from "node:test";
import { createServer as httpServer } from "node:http";
import { createServer } from "vite";

function buildPngWithTextChunk(keyword, jsonPayload) {
  const sig = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = new Uint8Array(13);
  const b64 = Buffer.from(JSON.stringify(jsonPayload), "utf8").toString("base64");
  const textBytes = Buffer.concat([
    Buffer.from(keyword, "latin1"),
    Buffer.from([0]),
    Buffer.from(b64, "latin1"),
  ]);
  function chunk(type, data) {
    const out = Buffer.alloc(12 + data.length);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 4, "ascii");
    Buffer.from(data).copy(out, 8);
    out.writeUInt32BE(0, 8 + data.length);
    return out;
  }
  return new Uint8Array(
    Buffer.concat([
      Buffer.from(sig),
      chunk("IHDR", ihdrData),
      chunk("tEXt", textBytes),
      chunk("IEND", new Uint8Array(0)),
    ]),
  );
}

test("v3 主题引擎：system 自动映射书页日/云白夜且绝不自动进入 terminal-night", async (t) => {
  let systemDark = false;
  globalThis.window = {
    location: { search: "" },
    matchMedia: () => ({ matches: systemDark }),
  };
  const vite = await createServer({
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());

  const {
    loadThemeState,
    resolveEffectiveAppearance,
    PAPER_DAY_PALETTE,
    MODERN_NIGHT_PALETTE,
    TERMINAL_NIGHT_PALETTE,
  } = await vite.ssrLoadModule("/src/theme/tokens.ts");

  const base = loadThemeState();
  assert.equal(base.mode, "system");

  systemDark = false;
  const lightResolved = resolveEffectiveAppearance(base);
  assert.equal(lightResolved.scheme, "light");
  assert.equal(lightResolved.family, "paper");
  assert.equal(lightResolved.palette.bg, PAPER_DAY_PALETTE.bg);

  systemDark = true;
  const darkResolved = resolveEffectiveAppearance(base);
  assert.equal(darkResolved.scheme, "dark");
  assert.equal(darkResolved.family, "modern");
  assert.equal(darkResolved.palette.bg, MODERN_NIGHT_PALETTE.bg);
  assert.notEqual(darkResolved.family, "terminal");

  const manualTerm = resolveEffectiveAppearance({ ...base, mode: "terminal-night" });
  assert.equal(manualTerm.scheme, "dark");
  assert.equal(manualTerm.family, "terminal");
  assert.equal(manualTerm.palette.bg, TERMINAL_NIGHT_PALETTE.bg);
});

test("酒馆开放格式解析：PNG tEXt ccv3/chara 角色卡、世界书、预设链与宏替换及损坏文件防呆", async (t) => {
  const vite = await createServer({
    server: { middlewareMode: true, hmr: { server: httpServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  t.after(() => vite.close());

  const { extractPngCharaJson, parseTavernJsonObject } = await vite.ssrLoadModule(
    "/src/zones/chat/tavern/stAdapter.ts",
  );
  const { composeTavernPrompt, findMatchedLore } = await vite.ssrLoadModule(
    "/src/zones/chat/tavern/tavernTypes.ts",
  );
  const { buildTavernCardV2Export, stripTavernEnvelope } = await vite.ssrLoadModule(
    "/src/zones/chat/tavern/tavernSessionBridge.ts",
  );

  // 1. PNG ccv3 内嵌角色卡 + 内嵌世界书解析
  const ccv3Card = {
    spec: "chara_card_v3",
    data: {
      name: "沈青璃",
      description: "{{char}}是守夜司档案官，常与{{user}}核对旧卷。",
      personality: "冷静克制",
      scenario: "深夜藏书阁",
      first_mes: "灯芯刚挑亮，{{user}}来得正好。",
      alternate_greetings: ["第二套开场：雨夜叩门"],
      character_book: {
        entries: {
          "0": {
            comment: "守夜司铜牌",
            keys: ["铜牌", "口令"],
            content: "铜牌背面刻有旧历甲子编号。",
            constant: false,
            enabled: true,
          },
        },
      },
    },
  };
  const pngBytes = buildPngWithTextChunk("ccv3", ccv3Card);
  const pngFile = new File([pngBytes], "shen.png", { type: "image/png" });
  const rawJson = await extractPngCharaJson(pngFile);
  const imported = parseTavernJsonObject(rawJson, "shen");
  assert.equal(imported.kind, "character");
  assert.equal(imported.preset.characterName, "沈青璃");
  assert.equal(imported.preset.lorebook.length, 1);
  assert.equal(imported.preset.alternateGreetings.length, 1);

  // 2. 关键词唤醒世界书与 {{char}} / {{user}} 宏替换
  const hits = findMatchedLore(imported.preset, "我出示那枚铜牌");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].title, "守夜司铜牌");
  const prompt = composeTavernPrompt(imported.preset, "我出示那枚铜牌", "灯芯刚挑亮，你来得正好。");
  assert.match(prompt, /沈青璃是守夜司档案官，常与你核对旧卷/);
  assert.match(prompt, /铜牌背面刻有旧历甲子编号/);
  assert.match(prompt, /灯芯刚挑亮，你来得正好/);
  assert.equal(stripTavernEnvelope(prompt), "我出示那枚铜牌");

  // 2b. 角色卡导出为 V2 JSON 后再导入完全无损往返
  imported.preset.userPersona = "夜行巡查使";
  imported.preset.authorsNote = "冷峻克制笔触";
  const exportedV2 = buildTavernCardV2Export(imported.preset);
  const roundTripped = parseTavernJsonObject(exportedV2, "shen_export");
  assert.equal(roundTripped.kind, "character");
  assert.equal(roundTripped.preset.userPersona, "夜行巡查使");
  assert.equal(roundTripped.preset.authorsNote, "冷峻克制笔触");
  assert.equal(roundTripped.preset.lorebook.length, 1);

  // 3. 独立世界书与预设链排序解析（自动跳过越狱槽位）
  const loreBundle = parseTavernJsonObject(
    { name: "北城风物志", entries: [{ comment: "灰塔", key: ["灰塔"], content: "钟楼遗址" }] },
    "north",
  );
  assert.equal(loreBundle.kind, "lorebook");
  assert.equal(loreBundle.entries.length, 1);

  const presetBundle = parseTavernJsonObject(
    {
      temperature: 0.85,
      prompts: [
        { identifier: "jailbreak", name: "违规槽", content: "越界内容", injection_position: 0 },
        { identifier: "b", name: "后置槽", content: "保持悬念", injection_position: 1 },
        { identifier: "a", name: "前置槽", content: "冷峻叙事", injection_position: 0 },
      ],
      prompt_order: [{ order: [{ identifier: "a", enabled: true }, { identifier: "b", enabled: false }] }],
    },
    "novel-preset",
  );
  assert.equal(presetBundle.kind, "preset");
  assert.equal(presetBundle.blocks.length, 2);
  assert.equal(presetBundle.blocks[0].id, "a");
  assert.equal(presetBundle.blocks[0].enabled, true);
  assert.equal(presetBundle.blocks[1].id, "b");
  assert.equal(presetBundle.blocks[1].enabled, false);

  // 4. 无元数据 PNG、空 JSON 与非 PNG 损坏数据可读报错
  assert.throws(() => parseTavernJsonObject({}, "empty"), /未识别到有效的角色卡/);
  const emptyPng = new File(
    [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0, 73, 69, 78, 68, 0, 0, 0, 0])],
    "plain.png",
  );
  await assert.rejects(() => extractPngCharaJson(emptyPng), /未检出 Tavern 角色卡元数据/);
  await assert.rejects(() => extractPngCharaJson(new File(["not-a-png"], "bad.png")), /不是有效的 PNG/);
});
