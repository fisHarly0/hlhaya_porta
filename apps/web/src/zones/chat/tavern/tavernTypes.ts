/**
 * 纯聊 · 酒馆故事模式（Tavern & Story Studio）本地状态与上下文拼装引擎
 * 提供角色卡（Persona）、世界书按关键词触发（Worldbook / Lorebook）、文风锚点（Author's Note）
 * 与用户自定义前置/预填模板槽位，纯本地持久化并按轮组装请求。
 */

import {
  evaluateLorebook,
  type DepthInjectedMessage,
  type LorebookEvaluationResult,
  type TurnPromptContext,
} from "@hlhaya-porta/contracts";

export type ChatExperienceMode = "agent" | "hive" | "tavern";

export interface LorebookEntry {
  id: string;
  title: string;
  keywords: string;
  content: string;
  constant: boolean;
  enabled: boolean;
  recursive?: boolean;
  position?: "before_char" | "after_char" | "at_depth";
  depth?: number;
  priorityOrder?: number;
}

export interface PromptBlockSlot {
  id: string;
  name: string;
  role: "system" | "user" | "assistant";
  position: "before_input" | "after_input";
  content: string;
  enabled: boolean;
}

export interface TavernCardPreset {
  id: string;
  name: string;
  characterName: string;
  userName: string;
  tagline: string;
  characterPersona: string;
  userPersona: string;
  greeting: string;
  alternateGreetings?: string[];
  authorsNote: string;
  authorsNoteDepth?: number;
  tokenBudget?: number;
  systemFraming: string;
  assistantPrefill: string;
  proseSerif: boolean;
  temperature?: number;
  topP?: number;
  displayRegexRules?: Array<{
    id: string;
    pattern: string;
    replacement: string;
    enabled: boolean;
  }>;
  lorebook: LorebookEntry[];
  promptBlocks?: PromptBlockSlot[];
}

export interface TavernStudioState {
  mode: ChatExperienceMode;
  activePresetId: string;
  presets: TavernCardPreset[];
}

export const DEFAULT_TAVERN_PRESETS: TavernCardPreset[] = [
  {
    id: "pure-chat",
    name: "纯享清谈",
    characterName: "伴谈者",
    userName: "你",
    tagline: "零代码与工具干扰 · 专注思辨、问答与日常深聊",
    characterPersona:
      "你是一位言辞克制、洞察敏锐的私人对话伙伴。直接切入核心问题，用自然平实的中文交流，不堆砌套话与列表模板。",
    userPersona: "",
    greeting: "今天想聊点什么？无论是随手记下的念头、读书札记，还是想推演一个想法，直接开口就好。",
    authorsNote: "",
    systemFraming: "",
    assistantPrefill: "",
    proseSerif: false,
    lorebook: [],
  },
  {
    id: "tavern-rain",
    name: "雾隐酒馆 · 角色扮演",
    characterName: "林雾",
    userName: "旅人",
    tagline: "沉浸式对白与神态描写 · 关键词自动唤醒世界书",
    characterPersona:
      "林雾是旧港区『雾隐』地下清吧的调酒师，二十七岁，左腕有一道细微的银色机械接缝。说话语速偏慢，外冷内敛，善于从客人的大衣水汽和细微神情判断来意。",
    userPersona: "深夜推门避雨的熟客，刚从北城封锁线归来。",
    greeting:
      "铜铃在门扉后轻响了一声，将外头连绵的酸雨隔绝在磨砂玻璃之外。\n\n林雾没有抬头，指尖稳稳旋开冰球模具，直到剔透的冰棱落入矮脚杯发出清脆一撞，才抬眼望向门口：「北城今晚戒严，你比平时晚了整整两个钟头。老规矩，还是换杯热的？」",
    authorsNote: "保持具象感官描写（光线、雨声、器皿细节）与自然对白节奏；只扮演林雾与环境，绝不替旅人做决定或抢说台词。",
    systemFraming: "",
    assistantPrefill: "",
    proseSerif: true,
    lorebook: [
      {
        id: "lore-harbor",
        title: "旧港与雾隐酒馆",
        keywords: "旧港,雾隐,酒馆,雨",
        content: "旧港区位于临海下层街区，常年笼罩工业水雾。『雾隐』不挂招牌，只收现金与旧时代铜币，是信息掮客默认的休战地。",
        constant: true,
        enabled: true,
      },
      {
        id: "lore-amber",
        title: "特调『琥珀灰烬』",
        keywords: "琥珀,老规矩,酒,点单",
        content: "店内的暗号特调，以泥煤威士忌兑入烤迷迭香苦精；若客人点『热琥珀』，代表需要借用后巷的离线加密终端。",
        constant: false,
        enabled: true,
      },
    ],
  },
  {
    id: "story-craft",
    name: "长篇故事共创工坊",
    characterName: "叙事主笔",
    userName: "统筹",
    tagline: "小说正文连载生成 · 严控视角、冷峻笔触与去 AI 腔",
    characterPersona:
      "你是一位擅长现代悬疑与奇幻群像的长篇小说主笔。行文注重动作留白、人物潜台词与场景纵深，杜绝廉价抒情、排比总结与生硬转折。",
    userPersona: "提供本章大纲、冲突节点与修稿指令的小说作者。",
    greeting:
      "故事工坊已就绪。把这一节的场景引子、出场人物或一句关键台词发给我，我们直接落笔正文。",
    authorsNote: "第三人称有限视角；多用短句推进紧张动作，对话前后附带克制的肢体细节，严禁在章末做中心思想升华。",
    systemFraming: "",
    assistantPrefill: "",
    proseSerif: true,
    lorebook: [
      {
        id: "lore-style",
        title: "行文禁忌备忘",
        keywords: "正文,续写,开篇,描写",
        content: "禁用『不仅…更…』『宛如一幅画卷』『嘴角勾起一抹弧度』等套路词；情绪通过环境物象与反常举动侧面呈现。",
        constant: true,
        enabled: true,
      },
    ],
  },
];

const STORAGE_KEY = "hlhaya_porta.tavern.v1";

export function loadTavernState(): TavernStudioState {
  const params =
    typeof window !== "undefined" ? new URLSearchParams(window.location?.search ?? "") : null;
  const queryMode = params?.get("chatMode");
  const fallback: TavernStudioState = {
    mode: queryMode === "tavern" ? "tavern" : queryMode === "hive" ? "hive" : "agent",
    activePresetId: "tavern-rain",
    presets: DEFAULT_TAVERN_PRESETS,
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<TavernStudioState>;
    const rawPresets =
      Array.isArray(parsed.presets) && parsed.presets.length > 0
        ? parsed.presets
        : DEFAULT_TAVERN_PRESETS;
    const presets = rawPresets.map((p) => ({
      ...p,
      lorebook: Array.isArray(p.lorebook) ? p.lorebook : [],
      promptBlocks: Array.isArray(p.promptBlocks) ? p.promptBlocks : [],
    }));
    const activePresetId = presets.some((p) => p.id === parsed.activePresetId)
      ? parsed.activePresetId!
      : presets[0].id;
    const resolvedMode: ChatExperienceMode =
      queryMode === "tavern" || queryMode === "hive" || queryMode === "agent"
        ? queryMode
        : parsed.mode === "tavern" || parsed.mode === "hive"
          ? parsed.mode
          : "agent";
    return {
      mode: resolvedMode,
      activePresetId,
      presets,
    };
  } catch {
    return fallback;
  }
}

export function saveTavernState(state: TavernStudioState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 忽略存储配额限制
  }
}

export function evaluatePresetLorebook(
  preset: TavernCardPreset,
  input: string,
  historyTexts: string[] = [],
): LorebookEvaluationResult {
  const messages = [
    ...historyTexts.map((t) => ({ role: "assistant", text: t })),
    ...(input.trim() ? [{ role: "user", text: input }] : []),
  ];
  return evaluateLorebook({
    messages,
    entries: preset.lorebook,
    authorsNote: preset.authorsNote,
    authorsNoteDepth: preset.authorsNoteDepth ?? 2,
    tokenBudget: preset.tokenBudget ?? 2048,
  });
}

export function extractRecentSessionTexts(
  messages?: Array<{ commitState?: string; parts: Array<{ type: string; text?: string }> }>,
): string[] {
  if (!messages || messages.length === 0) return [];
  return messages
    .filter((m) => !m.commitState || m.commitState === "committed")
    .slice(-12)
    .map((m) =>
      m.parts
        .filter((p) => p.type === "text" && typeof p.text === "string")
        .map((p) => p.text!)
        .join("\n")
        .trim(),
    )
    .filter(Boolean);
}

export function findMatchedLore(
  preset: TavernCardPreset,
  input: string,
  historyTexts: string[] = [],
): LorebookEntry[] {
  const res = evaluatePresetLorebook(preset, input, historyTexts);
  const hitSet = new Set(res.matchedEntryIds);
  return preset.lorebook.filter((e) => hitSet.has(e.id));
}

export function expandTavernMacros(
  text: string,
  preset: Pick<TavernCardPreset, "characterName" | "userName">,
): string {
  return text
    .replaceAll("{{char}}", preset.characterName || "AI")
    .replaceAll("{{user}}", preset.userName || "你");
}

export function composeTavernPrompt(
  preset: TavernCardPreset,
  rawInput: string,
  openingGreeting?: string,
  historyTexts: string[] = [],
): string {
  const blocks: string[] = [];
  const enabledSlots = (preset.promptBlocks ?? []).filter((b) => b.enabled && b.content.trim());
  const replaceMacros = (s: string) => expandTavernMacros(s, preset);
  const loreRes = evaluatePresetLorebook(preset, rawInput, historyTexts);

  for (const slot of enabledSlots.filter((b) => b.position === "before_input")) {
    blocks.push(`[预设条目 · ${slot.name}]\n${replaceMacros(slot.content.trim())}`);
  }
  if (preset.systemFraming.trim()) {
    blocks.push(`[全局创作框架]\n${replaceMacros(preset.systemFraming.trim())}`);
  }
  if (loreRes.beforeCharBlocks.length > 0) {
    blocks.push(
      `[世界书设定 · 前置]\n` +
        loreRes.beforeCharBlocks.map((l) => `- ${l.title}：${replaceMacros(l.content)}`).join("\n"),
    );
  }
  if (preset.characterPersona.trim()) {
    blocks.push(`[角色与叙事设定 · ${preset.characterName || "AI"}]\n${replaceMacros(preset.characterPersona.trim())}`);
  }
  if (loreRes.afterCharBlocks.length > 0) {
    blocks.push(
      `[世界书设定 · 补充]\n` +
        loreRes.afterCharBlocks.map((l) => `- ${l.title}：${replaceMacros(l.content)}`).join("\n"),
    );
  }
  if (preset.userPersona.trim()) {
    blocks.push(`[对话对象设定 · ${preset.userName || "用户"}]\n${replaceMacros(preset.userPersona.trim())}`);
  }
  if (openingGreeting?.trim()) {
    blocks.push(`[开场白前情 · ${preset.characterName || "AI"}]\n${openingGreeting.trim()}`);
  }
  if (loreRes.depthBlocks.length > 0) {
    blocks.push(
      `[楼层深度注入世界书]\n` +
        loreRes.depthBlocks
          .map((l) => `- [@Depth ${l.depth}] ${l.title}：${replaceMacros(l.content)}`)
          .join("\n"),
    );
  }
  blocks.push(`[本轮输入]\n${rawInput.trim()}\n[/本轮输入]`);
  for (const slot of enabledSlots.filter((b) => b.position === "after_input")) {
    blocks.push(`[后置条目 · ${slot.name}]\n${replaceMacros(slot.content.trim())}`);
  }
  if (loreRes.authorsNoteBlock) {
    blocks.push(
      `[文风与演进锚点 · @Depth ${loreRes.authorsNoteBlock.depth}]\n${replaceMacros(loreRes.authorsNoteBlock.content)}`,
    );
  }
  if (preset.assistantPrefill.trim()) {
    blocks.push(`[回复起始引导]\n请自然承接以下开头展开：${replaceMacros(preset.assistantPrefill.trim())}`);
  }
  return `[TAVERN_MODE]\n` + blocks.join("\n\n");
}

export function buildTavernTurnContext(
  preset: TavernCardPreset,
  rawInput: string,
  openingGreeting?: string,
  historyTexts: string[] = [],
): TurnPromptContext {
  const replaceMacros = (s: string) => expandTavernMacros(s, preset);
  const enabledSlots = (preset.promptBlocks ?? []).filter((b) => b.enabled && b.content.trim());
  const loreRes = evaluatePresetLorebook(preset, rawInput, historyTexts);

  const prefixParts: string[] = [];
  for (const slot of enabledSlots.filter((b) => b.position === "before_input")) {
    prefixParts.push(`[预设条目 · ${slot.name}]\n${replaceMacros(slot.content.trim())}`);
  }
  if (preset.systemFraming.trim()) {
    prefixParts.push(`[全局创作框架]\n${replaceMacros(preset.systemFraming.trim())}`);
  }
  if (loreRes.beforeCharBlocks.length > 0) {
    prefixParts.push(
      `[世界书设定 · 前置]\n` +
        loreRes.beforeCharBlocks.map((l) => `- ${l.title}：${replaceMacros(l.content)}`).join("\n"),
    );
  }
  if (preset.characterPersona.trim()) {
    prefixParts.push(`[角色与叙事设定 · ${preset.characterName || "AI"}]\n${replaceMacros(preset.characterPersona.trim())}`);
  }
  if (loreRes.afterCharBlocks.length > 0) {
    prefixParts.push(
      `[世界书设定 · 补充]\n` +
        loreRes.afterCharBlocks.map((l) => `- ${l.title}：${replaceMacros(l.content)}`).join("\n"),
    );
  }
  if (preset.userPersona.trim()) {
    prefixParts.push(`[对话对象设定 · ${preset.userName || "用户"}]\n${replaceMacros(preset.userPersona.trim())}`);
  }
  if (openingGreeting?.trim()) {
    prefixParts.push(`[开场白前情 · ${preset.characterName || "AI"}]\n${openingGreeting.trim()}`);
  }

  const depthInjections: DepthInjectedMessage[] = [];
  for (const b of loreRes.depthBlocks) {
    depthInjections.push({
      role: "system",
      depth: b.depth,
      content: `[${b.title}] ${replaceMacros(b.content)}`,
    });
  }
  for (const slot of enabledSlots.filter((b) => b.position === "after_input")) {
    depthInjections.push({
      role: slot.role,
      depth: 0,
      content: `[${slot.name}] ${replaceMacros(slot.content.trim())}`,
    });
  }
  if (loreRes.authorsNoteBlock) {
    depthInjections.push({
      role: "system",
      depth: loreRes.authorsNoteBlock.depth,
      content: `[文风与演进锚点]\n${replaceMacros(loreRes.authorsNoteBlock.content)}`,
    });
  }

  const assistantPrefill = preset.assistantPrefill.trim()
    ? replaceMacros(preset.assistantPrefill.trim())
    : undefined;
  return {
    ...(prefixParts.length > 0 ? { systemPrefix: prefixParts.join("\n\n") } : {}),
    ...(depthInjections.length > 0 ? { depthInjections } : {}),
    ...(assistantPrefill ? { assistantPrefill } : {}),
    ...(typeof preset.temperature === "number" ? { temperature: preset.temperature } : {}),
  };
}
