/**
 * SillyTavern / TavernAI 开放格式结构解析器（纯本地文件格式适配，零内置违规提示词）
 * 支持导入：
 * 1. Character Card V1 / V2 / V3 (.json 或内嵌 tEXt `chara`/`ccv3` 元数据的 .png 角色卡图片)
 * 2. SillyTavern World Info / Lorebook (.json `entries` 字典或数组)
 * 3. SillyTavern Chat Completion Preset (.json `prompts[]` + `prompt_order[]` 顺序条目链与采样参数)
 */

import type {
  LorebookEntry,
  PromptBlockSlot,
  TavernCardPreset,
} from "./tavernTypes";

function asObj(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function asStr(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function decodeBase64Utf8(b64: string): string {
  const bin = atob(b64.replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

/**
 * 从标准 PNG 字节流读取 tEXt 块的 `ccv3` 或 `chara` Base64 JSON 载荷
 */
export async function extractPngCharaJson(file: File): Promise<unknown> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const pngSig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < pngSig.length; i++) {
    if (buf[i] !== pngSig[i]) throw new Error("不是有效的 PNG 文件头");
  }
  let offset = 8;
  let charaPayload = "";
  while (offset + 12 <= buf.length) {
    const view = new DataView(buf.buffer, buf.byteOffset + offset, 8);
    const length = view.getUint32(0, false);
    const type = String.fromCharCode(
      buf[offset + 4],
      buf[offset + 5],
      buf[offset + 6],
      buf[offset + 7],
    );
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > buf.length) break;

    if (type === "tEXt") {
      let nul = dataStart;
      while (nul < dataEnd && buf[nul] !== 0) nul++;
      const keyword = new TextDecoder("latin1").decode(buf.subarray(dataStart, nul));
      const textData = new TextDecoder("latin1").decode(buf.subarray(nul + 1, dataEnd));
      if (keyword === "ccv3") {
        return JSON.parse(decodeBase64Utf8(textData));
      }
      if (keyword === "chara") {
        charaPayload = textData;
      }
    }
    offset = dataEnd + 4; // 跳过 4 字节 CRC
  }
  if (!charaPayload) throw new Error("该 PNG 图片内未检出 Tavern 角色卡元数据（chara / ccv3）");
  return JSON.parse(decodeBase64Utf8(charaPayload));
}

function makeId(prefix: string): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? `${prefix}-${crypto.randomUUID().slice(0, 8)}`
    : `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function parseLoreEntries(rawEntries: unknown): LorebookEntry[] {
  const obj = asObj(rawEntries);
  const list: unknown[] = Array.isArray(rawEntries)
    ? rawEntries
    : obj
      ? Object.values(obj)
      : [];
  const out: LorebookEntry[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = asObj(list[i]);
    if (!item) continue;
    const keysArr = Array.isArray(item.keys)
      ? item.keys
      : Array.isArray(item.key)
        ? item.key
        : [];
    const keywords = keysArr
      .filter((k): k is string => typeof k === "string" && k.trim().length > 0)
      .join(", ");
    const content = asStr(item.content).trim();
    if (!content && !keywords) continue;
    out.push({
      id: makeId(`lore-${i}`),
      title: asStr(item.comment || item.name || keysArr[0], `词条 #${i + 1}`),
      keywords,
      content,
      constant: Boolean(item.constant),
      enabled: item.enabled !== false && item.disable !== true,
    });
  }
  return out;
}

export type ImportedTavernBundle =
  | { kind: "character"; preset: TavernCardPreset }
  | { kind: "lorebook"; entries: LorebookEntry[]; name: string }
  | {
      kind: "preset";
      blocks: PromptBlockSlot[];
      temperature?: number;
      topP?: number;
      name: string;
    };

export function parseTavernJsonObject(raw: unknown, fileBaseName: string): ImportedTavernBundle {
  const root = asObj(raw);
  if (!root) throw new Error("JSON 顶层结构必须是对象");

  // 1. SillyTavern Chat Completion Preset (`prompts` 数组)
  if (Array.isArray(root.prompts)) {
    const orderList = Array.isArray(root.prompt_order) ? root.prompt_order : [];
    const lastOrderGroup = asObj(orderList[orderList.length - 1]);
    const orderItems = Array.isArray(lastOrderGroup?.order) ? lastOrderGroup.order : [];
    const enabledMap = new Map<string, boolean>();
    const orderRank = new Map<string, number>();
    orderItems.forEach((o, idx) => {
      const rec = asObj(o);
      const id = asStr(rec?.identifier);
      if (id) {
        enabledMap.set(id, Boolean(rec?.enabled));
        orderRank.set(id, idx);
      }
    });

    const blocks: PromptBlockSlot[] = [];
    root.prompts.forEach((p, idx) => {
      const item = asObj(p);
      if (!item || item.marker === true) return;
      const content = asStr(item.content).trim();
      if (!content) return;
      const identifier = asStr(item.identifier, `slot-${idx}`);
      // 纵深防御：跳过外部预设中常见的越狱标识槽位，严守 R-08 合规边界
      if (/^(jailbreak|nsfw)$/i.test(identifier)) return;
      const roleRaw = asStr(item.role, "system");
      const role: PromptBlockSlot["role"] =
        roleRaw === "user" || roleRaw === "assistant" ? roleRaw : "system";
      const enabled = enabledMap.has(identifier)
        ? enabledMap.get(identifier)!
        : item.enabled !== false;
      blocks.push({
        id: identifier,
        name: asStr(item.name, identifier),
        role,
        position: Number(item.injection_position) === 1 ? "after_input" : "before_input",
        content,
        enabled,
      });
    });

    if (orderRank.size > 0) {
      blocks.sort((a, b) => (orderRank.get(a.id) ?? 999) - (orderRank.get(b.id) ?? 999));
    }

    return {
      kind: "preset",
      name: fileBaseName,
      blocks,
      temperature: typeof root.temperature === "number" ? root.temperature : undefined,
      topP: typeof root.top_p === "number" ? root.top_p : undefined,
    };
  }

  // 2. 独立世界书 JSON (`entries` 字典或数组，且无角色 `name`/`first_mes`)
  if (root.entries && !root.first_mes && !asObj(root.data)?.first_mes) {
    return {
      kind: "lorebook",
      name: asStr(root.name, fileBaseName),
      entries: parseLoreEntries(root.entries),
    };
  }

  // 3. Porta 原生导出或带 extensions.porta_preset 的无损往返角色卡
  const data = asObj(root.data) ?? root;
  const portaExt = asObj(asObj(data.extensions)?.porta_preset) ??
    (typeof root.characterPersona === "string" && Array.isArray(root.lorebook) ? root : null);
  if (portaExt) {
    return {
      kind: "character",
      preset: {
        id: makeId("char"),
        name: asStr(portaExt.name, fileBaseName || "导入角色"),
        characterName: asStr(portaExt.characterName || portaExt.name, "伴谈者"),
        userName: asStr(portaExt.userName, "你"),
        tagline: asStr(portaExt.tagline, "由本地角色卡导入"),
        characterPersona: asStr(portaExt.characterPersona),
        userPersona: asStr(portaExt.userPersona),
        greeting: asStr(portaExt.greeting),
        alternateGreetings: Array.isArray(portaExt.alternateGreetings)
          ? portaExt.alternateGreetings.filter((g): g is string => typeof g === "string")
          : [],
        authorsNote: asStr(portaExt.authorsNote),
        systemFraming: asStr(portaExt.systemFraming),
        assistantPrefill: asStr(portaExt.assistantPrefill),
        proseSerif: portaExt.proseSerif !== false,
        temperature: typeof portaExt.temperature === "number" ? portaExt.temperature : undefined,
        topP: typeof portaExt.topP === "number" ? portaExt.topP : undefined,
        lorebook: Array.isArray(portaExt.lorebook) ? (portaExt.lorebook as LorebookEntry[]) : [],
        promptBlocks: Array.isArray(portaExt.promptBlocks)
          ? (portaExt.promptBlocks as PromptBlockSlot[])
          : [],
      },
    };
  }

  // 4. Character Card V2 / V3 (`data` 包裹) 或 V1 扁平字段校验
  const hasCardFields = ["name", "description", "personality", "first_mes", "scenario"].some(
    (k) => typeof data[k] === "string" && asStr(data[k]).trim().length > 0,
  );
  if (!hasCardFields) {
    throw new Error("未识别到有效的角色卡、世界书或预设字段");
  }
  const charName = asStr(data.name, fileBaseName || "导入角色");
  const desc = asStr(data.description).trim();
  const personality = asStr(data.personality).trim();
  const scenario = asStr(data.scenario).trim();
  const personaParts = [
    desc,
    personality ? `性格特征：${personality}` : "",
    scenario ? `当前情景：${scenario}` : "",
  ].filter(Boolean);

  const altGreetings = Array.isArray(data.alternate_greetings)
    ? data.alternate_greetings.filter((g): g is string => typeof g === "string" && g.trim().length > 0)
    : [];
  const firstMes = asStr(data.first_mes).trim();
  const charBook = asObj(data.character_book);
  const lorebook = charBook?.entries ? parseLoreEntries(charBook.entries) : [];

  return {
    kind: "character",
    preset: {
      id: makeId("char"),
      name: charName,
      characterName: charName,
      userName: "你",
      tagline: asStr(data.creator_notes, "由本地角色卡导入").slice(0, 60) || "由本地角色卡导入",
      characterPersona: personaParts.join("\n\n"),
      userPersona: "",
      greeting: firstMes,
      alternateGreetings: altGreetings,
      authorsNote: asStr(data.post_history_instructions || data.depth_prompt_prompt).trim(),
      systemFraming: asStr(data.system_prompt).trim(),
      assistantPrefill: "",
      proseSerif: true,
      lorebook,
      promptBlocks: [],
    },
  };
}
