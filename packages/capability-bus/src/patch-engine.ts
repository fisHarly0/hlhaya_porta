import { CapabilityFault, requireOk } from './file-data.js';

export interface SearchReplaceEdit {
  target: string;
  replacement: string;
  replaceAll?: boolean;
}

function buildLineStarts(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function offsetToLine(lineStarts: number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid]! <= offset) lo = mid + 1;
    else hi = mid - 1;
  }
  return Math.max(1, hi + 1);
}

function findNearLineHints(lines: string[], target: string): number[] {
  const candidateLine = target
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length >= 3);
  if (!candidateLine) return [];
  const exact: number[] = [];
  const partial: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (!trimmed) continue;
    if (trimmed === candidateLine) {
      exact.push(i + 1);
    } else if (trimmed.includes(candidateLine) || candidateLine.includes(trimmed)) {
      if (trimmed.length >= 3) partial.push(i + 1);
    }
    if (exact.length >= 3) break;
  }
  return (exact.length > 0 ? exact : partial).slice(0, 3);
}

export function applySearchReplaceEdits(
  sourceText: string,
  edits: SearchReplaceEdit[],
): { text: string; replacements: number } {
  requireOk(
    Array.isArray(edits) && edits.length > 0,
    'INVALID_EDIT',
    'edits 数组不能为空。',
    '请至少提供 1 条 { target, replacement } 替换项。',
  );

  const normSource = sourceText.replace(/\r\n/g, '\n');
  const lineStarts = buildLineStarts(normSource);
  const sourceLines = normSource.split('\n');

  interface Span {
    start: number;
    end: number;
    replacement: string;
    editIndex: number;
  }

  const spans: Span[] = [];

  for (let i = 0; i < edits.length; i++) {
    const edit = edits[i]!;
    const normTarget = edit.target.replace(/\r\n/g, '\n');
    const normReplacement = edit.replacement.replace(/\r\n/g, '\n');
    requireOk(
      normTarget.length > 0,
      'INVALID_EDIT',
      `edits[${i}].target 不能为空字符串。`,
      '新建文件或覆盖全文请使用 propose_file，edit_file 仅用于精确替换既有片段。',
    );

    const hits: number[] = [];
    let pos = normSource.indexOf(normTarget);
    while (pos !== -1) {
      hits.push(pos);
      pos = normSource.indexOf(normTarget, pos + normTarget.length);
    }

    if (hits.length === 0) {
      const near = findNearLineHints(sourceLines, normTarget);
      const hintLine = near.length > 0 ? `（相近行参考: ${near.join(', ')}）` : '';
      throw new CapabilityFault(
        'TARGET_NOT_FOUND',
        `edits[${i}] 未在当前文件中找到精确匹配片段${hintLine}`,
        '请先用 read_file 核对目标行原文、缩进与空格后重试，并传入最新 sha256。',
      );
    }

    if (hits.length > 1 && !edit.replaceAll) {
      const matchLines = hits.map((h) => offsetToLine(lineStarts, h));
      const shown = matchLines.slice(0, 10).join(', ') + (matchLines.length > 10 ? ', ...' : '');
      throw new CapabilityFault(
        'AMBIGUOUS_TARGET',
        `edits[${i}] 命中 ${hits.length} 处（行号: ${shown}），无法确定修改哪一处`,
        '请补充更多上下文行确保唯一命中，或显式传入 replaceAll: true。',
      );
    }

    for (const start of hits) {
      spans.push({
        start,
        end: start + normTarget.length,
        replacement: normReplacement,
        editIndex: i,
      });
    }
  }

  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  for (let k = 1; k < spans.length; k++) {
    const prev = spans[k - 1]!;
    const curr = spans[k]!;
    if (curr.start < prev.end) {
      const lineNo = offsetToLine(lineStarts, curr.start);
      throw new CapabilityFault(
        'OVERLAPPING_EDITS',
        `edits[${prev.editIndex}] 与 edits[${curr.editIndex}] 在第 ${lineNo} 行附近区间重叠`,
        '请将相邻或重叠的修改合并为同一条 { target, replacement }。',
      );
    }
  }

  let next = normSource;
  for (let k = spans.length - 1; k >= 0; k--) {
    const s = spans[k]!;
    next = next.slice(0, s.start) + s.replacement + next.slice(s.end);
  }

  requireOk(next !== normSource, 'NO_CHANGE', '替换后文件内容与原文件完全一致。');
  return { text: next, replacements: spans.length };
}
