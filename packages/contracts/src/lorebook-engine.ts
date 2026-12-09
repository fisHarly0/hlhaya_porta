/**
 * 031 · 高阶世界书引擎（Lorebook Pro）与气泡仅显示正则纯函数
 * 纯 TypeScript 独立实现，含防 ReDoS 分组栈安全正则校验、最多 3 层防环递归、@Depth 楼层注入与优先级 Token 预算裁剪
 */

import type {
  DepthInjectedMessage,
  LorebookEvaluationResult,
  LorebookInjectedBlock,
} from "./arena.js";
import type { LorebookEntryRecord } from "./persona.js";
import type { ChatMessage } from "./relay.js";

const MAX_SCAN_CHARS = 8000;
const MAX_RECURSION_DEPTH = 3;
const MAX_DISPLAY_REGEX_OUT = 128_000;

export function estimateLoreTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x2e80 && code <= 0x9fff) cjk++;
    else other++;
  }
  return Math.max(1, Math.ceil(cjk * 0.65 + other * 0.28));
}

interface QuantifierSpan {
  len: number;
  repeatsMany: boolean;
  isOptionalOrVar: boolean;
  unsafeBound: boolean;
}

function readQuantifierSpan(pattern: string, idx: number): QuantifierSpan | null {
  const ch = pattern[idx];
  if (ch === "+") {
    const lazy = pattern[idx + 1] === "?" ? 1 : 0;
    return { len: 1 + lazy, repeatsMany: true, isOptionalOrVar: false, unsafeBound: false };
  }
  if (ch === "*") {
    const lazy = pattern[idx + 1] === "?" ? 1 : 0;
    return { len: 1 + lazy, repeatsMany: true, isOptionalOrVar: true, unsafeBound: false };
  }
  if (ch === "?") {
    const lazy = pattern[idx + 1] === "?" ? 1 : 0;
    return { len: 1 + lazy, repeatsMany: false, isOptionalOrVar: true, unsafeBound: false };
  }
  if (ch === "{") {
    const m = /^\{(\d+)(,(\d*))?\}\??/.exec(pattern.slice(idx));
    if (m) {
      const min = Number(m[1]);
      const hasComma = Boolean(m[2]);
      const max = m[3] ? Number(m[3]) : hasComma ? Infinity : min;
      const unsafeBound = min > 64 || (Number.isFinite(max) && max > 64) || max < min;
      return {
        len: m[0].length,
        repeatsMany: max > 1,
        isOptionalOrVar: min !== max || min === 0,
        unsafeBound,
      };
    }
  }
  return null;
}

interface GroupFrame {
  hasRepeater: boolean;
  hasOptionalOrVar: boolean;
  hasAlternation: boolean;
  entryWaitingSep: boolean;
  hadMandatoryLiteral: boolean;
}

function hasUnsafeRegexStructure(pattern: string): boolean {
  if (/\\[1-9]/.test(pattern) || /\\k</.test(pattern) || /\(\?[<!=]/.test(pattern)) return true;
  const stack: GroupFrame[] = [];
  let inClass = false;
  let prevWasQuantifier = false;
  let waitingForMandatorySep = false;
  let lastAtomWasWildcard = false;
  let totalRepeaters = 0;

  const recordRepeater = (_isWildcard: boolean): boolean => {
    if (waitingForMandatorySep) return false;
    totalRepeaters += 1;
    if (totalRepeaters > 1) return false;
    for (const frame of stack) frame.hasRepeater = true;
    waitingForMandatorySep = true;
    return true;
  };

  const markMandatoryLiteral = () => {
    waitingForMandatorySep = false;
    const top = stack.at(-1);
    if (top && !top.hasAlternation) top.hadMandatoryLiteral = true;
  };

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (inClass) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === "]") {
        inClass = false;
        const q = readQuantifierSpan(pattern, i + 1);
        if (q) {
          if (q.unsafeBound) return true;
          if (q.repeatsMany && !recordRepeater(lastAtomWasWildcard)) return true;
          if (q.isOptionalOrVar) {
            for (const frame of stack) frame.hasOptionalOrVar = true;
          } else if (!q.repeatsMany && !lastAtomWasWildcard) {
            markMandatoryLiteral();
          }
          prevWasQuantifier = true;
          i += q.len;
        } else {
          if (!lastAtomWasWildcard) markMandatoryLiteral();
          prevWasQuantifier = false;
        }
        lastAtomWasWildcard = false;
      }
      continue;
    }
    if (ch === "\\") {
      const next = pattern[i + 1] ?? "";
      const isWildEscape = /^[sSwWdD]$/.test(next);
      const isBoundaryOnly = /^[bBAZzG]$/.test(next);
      const q = readQuantifierSpan(pattern, i + 2);
      if (q) {
        if (q.unsafeBound) return true;
        if (q.repeatsMany && !recordRepeater(next === "S" || next === "W" || next === "D")) return true;
        if (q.isOptionalOrVar) {
          for (const frame of stack) frame.hasOptionalOrVar = true;
        } else if (!q.repeatsMany && !isWildEscape && !isBoundaryOnly) {
          markMandatoryLiteral();
        }
        prevWasQuantifier = true;
        i += 1 + q.len;
      } else {
        if (!isWildEscape && !isBoundaryOnly) markMandatoryLiteral();
        prevWasQuantifier = false;
        i += 1;
      }
      lastAtomWasWildcard = false;
      continue;
    }
    if (ch === "[") {
      inClass = true;
      let closeIdx = i + 1;
      while (closeIdx < pattern.length) {
        if (pattern[closeIdx] === "\\") {
          closeIdx += 2;
          continue;
        }
        if (pattern[closeIdx] === "]") break;
        closeIdx += 1;
      }
      const classBody = closeIdx < pattern.length ? pattern.slice(i + 1, closeIdx) : "";
      lastAtomWasWildcard =
        classBody.startsWith("^") || /\\s.*\\S|\\S.*\\s|\\d.*\\D|\\w.*\\W/.test(classBody);
      continue;
    }
    if (ch === "(") {
      stack.push({
        hasRepeater: false,
        hasOptionalOrVar: false,
        hasAlternation: false,
        entryWaitingSep: waitingForMandatorySep,
        hadMandatoryLiteral: false,
      });
      prevWasQuantifier = false;
      lastAtomWasWildcard = false;
      if (pattern.slice(i + 1, i + 3) === "?:") i += 2;
      continue;
    }
    if (ch === "|") {
      const top = stack.at(-1);
      if (top) {
        top.hasAlternation = true;
        top.hadMandatoryLiteral = false;
        waitingForMandatorySep = top.entryWaitingSep || top.hasRepeater;
      }
      prevWasQuantifier = false;
      lastAtomWasWildcard = false;
      continue;
    }
    if (ch === ")") {
      const popped = stack.pop();
      if (!popped) return true;
      const q = readQuantifierSpan(pattern, i + 1);
      for (const frame of stack) {
        if (popped.hasRepeater) frame.hasRepeater = true;
        if (popped.hasOptionalOrVar) frame.hasOptionalOrVar = true;
        if (popped.hasAlternation) frame.hasAlternation = true;
      }
      if (q) {
        if (
          q.unsafeBound ||
          (q.repeatsMany &&
            (popped.entryWaitingSep ||
              popped.hasRepeater ||
              popped.hasOptionalOrVar ||
              popped.hasAlternation))
        ) {
          return true;
        }
        if (q.repeatsMany) {
          waitingForMandatorySep = popped.entryWaitingSep;
          if (!recordRepeater(false)) return true;
        } else if (q.isOptionalOrVar) {
          for (const frame of stack) frame.hasOptionalOrVar = true;
          waitingForMandatorySep = popped.entryWaitingSep || popped.hasRepeater;
        } else if (popped.hadMandatoryLiteral && !popped.hasAlternation && !popped.hasRepeater) {
          markMandatoryLiteral();
        } else {
          waitingForMandatorySep = popped.entryWaitingSep || popped.hasRepeater;
        }
        i += q.len;
        prevWasQuantifier = true;
      } else {
        if (popped.hasAlternation) {
          waitingForMandatorySep = popped.entryWaitingSep || popped.hasRepeater;
        } else if (popped.hasRepeater) {
          // 保留内部最后的 waitingForMandatorySep 状态（若末尾已有必选字面量则为 false，否则为 true）
        } else if (popped.hadMandatoryLiteral) {
          markMandatoryLiteral();
        } else {
          waitingForMandatorySep = popped.entryWaitingSep;
        }
        prevWasQuantifier = false;
      }
      lastAtomWasWildcard = false;
      continue;
    }
    const q = readQuantifierSpan(pattern, i);
    if (q) {
      if (prevWasQuantifier || q.unsafeBound) return true;
      if (q.repeatsMany && !recordRepeater(lastAtomWasWildcard)) return true;
      if (q.isOptionalOrVar) {
        for (const frame of stack) frame.hasOptionalOrVar = true;
      }
      i += q.len - 1;
      prevWasQuantifier = true;
      lastAtomWasWildcard = false;
      continue;
    }
    const nextQ = readQuantifierSpan(pattern, i + 1);
    lastAtomWasWildcard = ch === ".";
    if (!nextQ && ch !== "." && ch !== "^" && ch !== "$") {
      markMandatoryLiteral();
    }
    prevWasQuantifier = false;
  }
  return inClass || stack.length > 0;
}

export function isSafeLorebookRegex(pattern: string, flags = ""): boolean {
  if (!pattern || pattern.length > 256) return false;
  if (!/^[gimsu]*$/.test(flags)) return false;
  if (hasUnsafeRegexStructure(pattern)) return false;
  try {
    new RegExp(pattern, flags);
    return true;
  } catch {
    return false;
  }
}

function matchEntryAgainstCorpus(
  entry: Omit<LorebookEntryRecord, "personaId"> & { personaId?: string },
  corpus: string,
  corpusLower: string,
  regexFallbacks: Set<string>,
): boolean {
  if (!entry.enabled) return false;
  if (entry.constant) return true;
  const rawKeys = entry.keywords
    .split(/[,，\n]+/)
    .map((k) => k.trim())
    .filter(Boolean);
  if (rawKeys.length === 0) return false;

  for (const token of rawKeys) {
    const regexMatch = /^\/(.+)\/([gimsu]*)$/.exec(token);
    if (regexMatch) {
      const pat = regexMatch[1]!;
      const flg = regexMatch[2] || "i";
      if (isSafeLorebookRegex(pat, flg)) {
        const re = new RegExp(pat, flg.replace(/g/g, ""));
        if (re.test(corpus)) return true;
      } else {
        regexFallbacks.add(entry.id);
        if (corpusLower.includes(pat.toLowerCase())) return true;
      }
    } else if (corpusLower.includes(token.toLowerCase())) {
      return true;
    }
  }
  return false;
}

export interface EvaluateLorebookInput {
  messages: Array<{ role: string; text: string }>;
  entries: Array<Omit<LorebookEntryRecord, "personaId"> & { personaId?: string }>;
  authorsNote?: string;
  authorsNoteDepth?: number;
  tokenBudget?: number;
}

export function evaluateLorebook(input: EvaluateLorebookInput): LorebookEvaluationResult {
  const budget = Math.max(64, Math.min(32768, input.tokenBudget ?? 2048));
  const combinedHistory = input.messages
    .map((m) => m.text)
    .join("\n")
    .slice(-MAX_SCAN_CHARS);

  const visitedIds = new Set<string>();
  const regexFallbacks = new Set<string>();
  const activated: Array<Omit<LorebookEntryRecord, "personaId"> & { personaId?: string }> = [];

  let currentWaveCorpus = combinedHistory;
  for (let depth = 0; depth <= MAX_RECURSION_DEPTH; depth++) {
    if (!currentWaveCorpus && depth > 0) break;
    const waveLower = currentWaveCorpus.toLowerCase();
    const newlyMatched: Array<Omit<LorebookEntryRecord, "personaId"> & { personaId?: string }> = [];

    for (const entry of input.entries) {
      if (visitedIds.has(entry.id) || !entry.enabled) continue;
      if (depth > 0 && entry.constant) continue;
      if (matchEntryAgainstCorpus(entry, currentWaveCorpus, waveLower, regexFallbacks)) {
        visitedIds.add(entry.id);
        activated.push(entry);
        if (entry.recursive) {
          newlyMatched.push(entry);
        }
      }
    }
    if (newlyMatched.length === 0) break;
    currentWaveCorpus = newlyMatched
      .map((e) => e.content)
      .join("\n")
      .slice(0, MAX_SCAN_CHARS);
  }

  const sorted = [...activated].sort((a, b) => (a.priorityOrder ?? 100) - (b.priorityOrder ?? 100));
  const kept: LorebookInjectedBlock[] = [];
  const droppedByBudgetIds: string[] = [];
  let usedTokens = 0;

  for (const item of sorted) {
    const cleanText = item.content.trim();
    if (!cleanText) continue;
    const est = estimateLoreTokens(cleanText);
    if (usedTokens + est > budget) {
      droppedByBudgetIds.push(item.id);
      continue;
    }
    usedTokens += est;
    kept.push({
      entryId: item.id,
      title: item.title,
      position: item.position ?? "before_char",
      depth: Math.max(0, Math.min(64, item.depth ?? 4)),
      content: cleanText,
      estimatedTokens: est,
    });
  }

  const note = input.authorsNote?.trim() ?? "";
  return {
    matchedEntryIds: kept.map((k) => k.entryId),
    droppedByBudgetIds,
    regexFallbackEntryIds: [...regexFallbacks],
    totalEstimatedTokens: usedTokens,
    beforeCharBlocks: kept.filter((k) => k.position === "before_char"),
    afterCharBlocks: kept.filter((k) => k.position === "after_char"),
    depthBlocks: kept.filter((k) => k.position === "at_depth"),
    ...(note
      ? {
          authorsNoteBlock: {
            depth: Math.max(0, Math.min(32, input.authorsNoteDepth ?? 2)),
            content: note,
          },
        }
      : {}),
  };
}

export function applyDisplayRegexRules(
  rawText: string,
  rules?: Array<{ id: string; pattern: string; replacement: string; enabled: boolean }>,
): string {
  if (!rawText || !rules || rules.length === 0) return rawText;
  let out = rawText.slice(0, MAX_SCAN_CHARS);
  const tail = rawText.length > MAX_SCAN_CHARS ? rawText.slice(MAX_SCAN_CHARS) : "";
  for (const r of rules) {
    if (!r.enabled || !r.pattern) continue;
    if (!isSafeLorebookRegex(r.pattern, "gm")) continue;
    try {
      const re = new RegExp(r.pattern, "gm");
      const candidate = out.replace(re, r.replacement ?? "");
      if (candidate.length <= MAX_DISPLAY_REGEX_OUT) {
        out = candidate;
      }
    } catch {
      // 忽略异常规则，保持原始气泡文本完整
    }
  }
  return out + tail;
}

export function applyDepthInjections(
  messages: ChatMessage[],
  injections?: DepthInjectedMessage[],
  assistantPrefill?: string,
): ChatMessage[] {
  const activeInjections = (injections ?? []).filter((inj) => inj.content.trim().length > 0);
  const prefill = assistantPrefill?.trim() ?? "";
  if (activeInjections.length === 0 && !prefill) return messages;

  const baseLen = messages.length;
  const buckets = new Map<number, ChatMessage[]>();
  activeInjections.forEach((inj, idx) => {
    const rawDepth = Number.isFinite(inj.depth) ? Math.trunc(inj.depth) : 0;
    const clamped = Math.max(0, Math.min(baseLen, rawDepth));
    const slot = baseLen - clamped;
    const list = buckets.get(slot) ?? [];
    list.push({
      id: `depth-inj-${idx}`,
      ordinal: 0,
      role: inj.role,
      commitState: "committed",
      createdAt: "",
      parts: [{ type: "text", text: inj.content.trim() }],
    });
    buckets.set(slot, list);
  });

  const out: ChatMessage[] = [];
  for (let i = 0; i <= baseLen; i++) {
    const slotted = buckets.get(i);
    if (slotted) out.push(...slotted);
    if (i < baseLen) out.push(messages[i]!);
  }
  if (prefill) {
    out.push({
      id: "depth-inj-prefill",
      ordinal: 0,
      role: "user",
      commitState: "committed",
      createdAt: "",
      parts: [{ type: "text", text: `[回复起始引导]\n请自然承接以下开头展开：${prefill}` }],
    });
  }
  return out;
}
