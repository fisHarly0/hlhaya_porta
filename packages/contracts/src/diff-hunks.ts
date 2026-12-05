/**
 * 031 · 工作区文件逐块 Diff Hunk 拆解、Git 补丁前像反推与带上下文一致性校验的单块还原纯函数
 */

import type { DiffHunkItem } from "./arena.js";
import type { GitFilePatch } from "./git.js";

interface ParsedTextLines {
  lines: string[];
  hasTrailingNewline: boolean;
  eol: "\n" | "\r\n";
}

function parseTextLines(text: string): ParsedTextLines {
  const eol: "\n" | "\r\n" = text.includes("\r\n") ? "\r\n" : "\n";
  if (!text) return { lines: [], hasTrailingNewline: false, eol };
  const normalized = text.replace(/\r\n/g, "\n");
  const hasTrailingNewline = normalized.endsWith("\n");
  const body = hasTrailingNewline ? normalized.slice(0, -1) : normalized;
  return {
    lines: body.length === 0 && hasTrailingNewline ? [""] : body ? body.split("\n") : [],
    hasTrailingNewline,
    eol,
  };
}

function joinTextLines(lines: string[], hasTrailingNewline: boolean, eol: "\n" | "\r\n"): string {
  if (lines.length === 0) return "";
  return lines.join(eol) + (hasTrailingNewline ? eol : "");
}

export function reconstructBaseFromGitPatch(currentText: string, patch?: GitFilePatch): string | null {
  if (!patch || patch.kind !== "text" || patch.hunks.length === 0) return null;
  const parsed = parseTextLines(currentText);
  let lines = [...parsed.lines];
  let baseHasTrailingNewline = parsed.hasTrailingNewline;
  // 逆序（从文件底部向上）反演 Unified Diff Hunks，避免行号偏移累积
  const ordered = [...patch.hunks].sort((a, b) => b.newStart - a.newStart);
  for (const h of ordered) {
    const newSlice: string[] = [];
    const oldSlice: string[] = [];
    let lastPrefix = "";
    let oldNoEol = false;
    let newNoEol = false;
    for (const raw of h.lines) {
      if (raw.startsWith("\\")) {
        if (lastPrefix === "-") oldNoEol = true;
        else if (lastPrefix === "+") newNoEol = true;
        else if (lastPrefix === " ") {
          oldNoEol = true;
          newNoEol = true;
        }
        continue;
      }
      const prefix = raw[0] ?? "";
      const body = raw.slice(1);
      lastPrefix = prefix;
      if (prefix === " ") {
        newSlice.push(body);
        oldSlice.push(body);
      } else if (prefix === "+") {
        newSlice.push(body);
      } else if (prefix === "-") {
        oldSlice.push(body);
      }
    }
    const startIdx = newSlice.length === 0 ? h.newStart : Math.max(0, h.newStart - 1);
    if (startIdx < 0 || startIdx + newSlice.length > lines.length) return null;
    for (let k = 0; k < newSlice.length; k++) {
      if (lines[startIdx + k] !== newSlice[k]) return null;
    }
    const touchesEof = startIdx + newSlice.length === lines.length;
    if (touchesEof) {
      if (oldNoEol) baseHasTrailingNewline = false;
      else if (newNoEol && oldSlice.length > 0) baseHasTrailingNewline = true;
      else if (lines.length === 0 && oldSlice.length > 0) baseHasTrailingNewline = !oldNoEol;
    }
    lines = [...lines.slice(0, startIdx), ...oldSlice, ...lines.slice(startIdx + newSlice.length)];
  }
  return joinTextLines(lines, baseHasTrailingNewline, parsed.eol);
}

export function computeDiffHunks(oldText: string, newText: string, contextRadius = 2): DiffHunkItem[] {
  const oldParsed = parseTextLines(oldText);
  const newParsed = parseTextLines(newText);
  const oldLines = oldParsed.lines;
  const newLines = newParsed.lines;
  if (oldText.replace(/\r\n/g, "\n") === newText.replace(/\r\n/g, "\n")) return [];

  const m = oldLines.length;
  const n = newLines.length;
  type EditOp = { type: "equal" | "remove" | "add"; line: string; oldIdx: number; newIdx: number };
  const ops: EditOp[] = [];

  if (m * n <= 1_200_000) {
    const dp = new Uint32Array((m + 1) * (n + 1));
    const cols = n + 1;
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        dp[i * cols + j] =
          oldLines[i] === newLines[j]
            ? dp[(i + 1) * cols + (j + 1)]! + 1
            : Math.max(dp[(i + 1) * cols + j]!, dp[i * cols + (j + 1)]!);
      }
    }
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (oldLines[i] === newLines[j]) {
        ops.push({ type: "equal", line: oldLines[i]!, oldIdx: i, newIdx: j });
        i++;
        j++;
      } else if (dp[(i + 1) * cols + j]! >= dp[i * cols + (j + 1)]!) {
        ops.push({ type: "remove", line: oldLines[i]!, oldIdx: i, newIdx: j });
        i++;
      } else {
        ops.push({ type: "add", line: newLines[j]!, oldIdx: i, newIdx: j });
        j++;
      }
    }
    while (i < m) {
      ops.push({ type: "remove", line: oldLines[i]!, oldIdx: i, newIdx: j });
      i++;
    }
    while (j < n) {
      ops.push({ type: "add", line: newLines[j]!, oldIdx: i, newIdx: j });
      j++;
    }
  } else {
    for (let i = 0; i < m; i++) ops.push({ type: "remove", line: oldLines[i]!, oldIdx: i, newIdx: 0 });
    for (let j = 0; j < n; j++) ops.push({ type: "add", line: newLines[j]!, oldIdx: m, newIdx: j });
  }

  const hunks: DiffHunkItem[] = [];
  let idx = 0;
  let hunkSeq = 0;

  while (idx < ops.length) {
    if (ops[idx]!.type === "equal") {
      idx++;
      continue;
    }
    const changeStart = idx;
    while (idx < ops.length && ops[idx]!.type !== "equal") {
      idx++;
    }
    const changeEnd = idx;

    const ctxBefore: string[] = [];
    for (let b = Math.max(0, changeStart - contextRadius); b < changeStart; b++) {
      if (ops[b]!.type === "equal") ctxBefore.push(ops[b]!.line);
    }
    const ctxAfter: string[] = [];
    for (let a = changeEnd; a < Math.min(ops.length, changeEnd + contextRadius); a++) {
      if (ops[a]!.type === "equal") ctxAfter.push(ops[a]!.line);
    }

    const removedLines: string[] = [];
    const addedLines: string[] = [];
    for (let k = changeStart; k < changeEnd; k++) {
      if (ops[k]!.type === "remove") removedLines.push(ops[k]!.line);
      else if (ops[k]!.type === "add") addedLines.push(ops[k]!.line);
    }

    const firstOp = ops[changeStart]!;
    const oldStart = Math.max(1, firstOp.oldIdx - ctxBefore.length + 1);
    const newStart = Math.max(1, firstOp.newIdx - ctxBefore.length + 1);
    const oldCount = ctxBefore.length + removedLines.length + ctxAfter.length;
    const newCount = ctxBefore.length + addedLines.length + ctxAfter.length;
    hunkSeq += 1;

    hunks.push({
      id: `hunk-${hunkSeq}-${newStart}`,
      header: `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
      oldStart,
      oldCount,
      newStart,
      newCount,
      contextBefore: ctxBefore,
      removedLines,
      addedLines,
      contextAfter: ctxAfter,
    });
  }

  return hunks;
}

export function revertSingleDiffHunk(input: {
  currentText: string;
  hunk: DiffHunkItem;
}): { ok: true; nextText: string } | { ok: false; reason: "HUNK_CONTEXT_DRIFT" } {
  const parsed = parseTextLines(input.currentText);
  const curLines = parsed.lines;
  const { hunk } = input;
  const expectedSlice = [...hunk.contextBefore, ...hunk.addedLines, ...hunk.contextAfter];
  const replacementSlice = [...hunk.contextBefore, ...hunk.removedLines, ...hunk.contextAfter];

  if (expectedSlice.length === 0) {
    if (curLines.length !== 0) {
      return { ok: false, reason: "HUNK_CONTEXT_DRIFT" };
    }
    return { ok: true, nextText: joinTextLines(replacementSlice, true, parsed.eol) };
  }

  const matchesAt = (pos: number): boolean => {
    if (pos < 0 || pos + expectedSlice.length > curLines.length) return false;
    for (let k = 0; k < expectedSlice.length; k++) {
      if (curLines[pos + k] !== expectedSlice[k]) return false;
    }
    return true;
  };

  const approxStart = Math.max(0, hunk.newStart - 1);
  let matchedStart = -1;
  if (matchesAt(approxStart)) {
    matchedStart = approxStart;
  } else if (hunk.contextBefore.length + hunk.contextAfter.length > 0) {
    const maxOffset = Math.min(curLines.length, 48);
    const low = Math.max(0, approxStart - maxOffset);
    const high = Math.min(curLines.length - expectedSlice.length, approxStart + maxOffset);
    const windowHits: number[] = [];
    for (let pos = low; pos <= high; pos++) {
      if (matchesAt(pos)) windowHits.push(pos);
    }
    if (windowHits.length === 1) {
      matchedStart = windowHits[0]!;
    }
  }

  if (matchedStart === -1) {
    return { ok: false, reason: "HUNK_CONTEXT_DRIFT" };
  }

  const nextLines = [
    ...curLines.slice(0, matchedStart),
    ...replacementSlice,
    ...curLines.slice(matchedStart + expectedSlice.length),
  ];
  const nextTrailing = nextLines.length > 0 ? (curLines.length === 0 ? true : parsed.hasTrailingNewline) : false;
  return { ok: true, nextText: joinTextLines(nextLines, nextTrailing, parsed.eol) };
}
