import { createHash } from 'node:crypto';
export class CapabilityFault extends Error {
  constructor(
    readonly code: string,
    readonly detail?: string,
    readonly hint?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
  }
}
export function requireOk(
  test: unknown,
  code: string,
  detail?: string,
  hint?: string,
): asserts test {
  if (!test) throw new CapabilityFault(code, detail, hint);
}
export const limit = 1024 * 1024;
export const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
/** A changing read cannot establish the expected preimage of a write, even if the name still exists. */
export async function checkedPreimage(read: Promise<Buffer | null>, expected: string | null) {
  const bytes = await read.catch((error: unknown) => {
    if (error instanceof CapabilityFault && error.code === 'FILE_CHANGED')
      throw new CapabilityFault('PREIMAGE_CONFLICT');
    throw error;
  });
  requireOk((bytes === null ? null : digest(bytes)) === expected, 'PREIMAGE_CONFLICT');
  return bytes;
}
export interface FileMutation {
  relativePath: string;
  beforeSha256: string | null;
  afterSha256: string | null;
}
export interface MutationHooks {
  authorizeWrite?(): void | Promise<void>;
  beforeWrite?(change: FileMutation): void;
  afterWrite?(change: FileMutation): void;
}
type Newline = 'lf' | 'crlf' | 'cr' | 'mixed' | 'none';
export function decode(bytes: Buffer) {
  requireOk(bytes.length <= limit, 'FILE_TOO_LARGE');
  requireOk(
    !((bytes[0] === 255 && bytes[1] === 254) || (bytes[0] === 254 && bytes[1] === 255)),
    'UNSUPPORTED_ENCODING',
  );
  requireOk(!bytes.some((b) => b < 8 || (b > 13 && b < 32)), 'BINARY_FILE');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new CapabilityFault('UNSUPPORTED_ENCODING');
  }
  const bom = text.startsWith('\uFEFF');
  if (bom) text = text.slice(1);
  const kinds = new Set(text.match(/\r\n|\r|\n/g) ?? []);
  let newline: Newline = 'none';
  if (kinds.size > 1) newline = 'mixed';
  else if (kinds.has('\r\n')) newline = 'crlf';
  else if (kinds.has('\r')) newline = 'cr';
  else if (kinds.has('\n')) newline = 'lf';
  return {
    text,
    bom,
    newline,
    sha256: digest(bytes),
    byteLength: bytes.length,
    encoding: 'utf-8' as const,
    editable: newline !== 'mixed' && newline !== 'cr',
  };
}
export function encodeEdit(text: string, old: Buffer | null) {
  const prior = old && decode(old);
  requireOk(!prior || prior.editable, 'MIXED_LINE_ENDINGS');
  if (prior && prior.newline !== 'none')
    text = text.replace(/\r\n|\r|\n/g, prior.newline === 'crlf' ? '\r\n' : '\n');
  const encoded = Buffer.from((prior?.bom ? '\uFEFF' : '') + text, 'utf8');
  requireOk(encoded.toString('utf8') === (prior?.bom ? '\uFEFF' : '') + text, 'UNSUPPORTED_ENCODING');
  requireOk(decode(encoded).editable, 'MIXED_LINE_ENDINGS');
  return encoded;
}

function appendDiffLines(rows: string[], prefix: string, segment: string[]) {
  for (const line of segment) {
    rows.push(prefix + line.replace(/\n$/, ''));
    if (!line.endsWith('\n')) rows.push('\\ No newline at end of file');
  }
}

export function preview(
  file: string,
  before: Buffer | null,
  after: Buffer | null,
  maxPreviewChars = 48_000,
) {
  // 保留 BOM、换行、文件结尾和“删除空文件”之间的区别。
  function lines(b: Buffer | null) {
    if (!b?.length) return [];
    decode(b);
    return b.toString('utf8').match(/[^\n]*\n|[^\n]+$/g) ?? [];
  }
  const left = lines(before),
    right = lines(after);
  let a = 0,
    b = 0;
  while (a < Math.min(left.length, right.length) && left[a] === right[a]) a++;
  while (b < Math.min(left.length, right.length) - a && left.at(-1 - b) === right.at(-1 - b)) b++;
  const endL = left.length - b,
    endR = right.length - b;
  const midL = endL - a,
    midR = endR - a;

  const rows = [
    '--- ' + (before === null ? '/dev/null' : file),
    '+++ ' + (after === null ? '/dev/null' : file),
  ];

  const useMultiHunk =
    before !== null &&
    after !== null &&
    (midL > 6 || midR > 6) &&
    midL * midR <= 1_200_000;

  if (!useMultiHunk) {
    const start = Math.max(0, a - 3),
      tail = Math.min(b, 3);
    const span = (size: number) => (size ? start + 1 : 0) + ',' + size;
    rows.push('@@ -' + span(endL - start + tail) + ' +' + span(endR - start + tail) + ' @@');
    appendDiffLines(rows, ' ', left.slice(start, a));
    appendDiffLines(rows, '-', left.slice(a, endL));
    appendDiffLines(rows, '+', right.slice(a, endR));
    appendDiffLines(rows, ' ', left.slice(endL, endL + tail));
  } else {
    type DiffOp = { kind: ' ' | '-' | '+'; line: string; li: number; ri: number };
    const ctxRadius = 3;
    const prefixStart = Math.max(0, a - ctxRadius);
    const suffixEndL = Math.min(left.length, endL + ctxRadius);

    const cols = midR + 1;
    const dp = new Uint32Array((midL + 1) * cols);
    for (let i = midL - 1; i >= 0; i--) {
      for (let j = midR - 1; j >= 0; j--) {
        dp[i * cols + j] =
          left[a + i] === right[a + j]
            ? dp[(i + 1) * cols + (j + 1)]! + 1
            : Math.max(dp[(i + 1) * cols + j]!, dp[i * cols + (j + 1)]!);
      }
    }

    const ops: DiffOp[] = [];
    for (let p = prefixStart; p < a; p++) {
      ops.push({ kind: ' ', line: left[p]!, li: p, ri: p });
    }
    let i = 0,
      j = 0;
    while (i < midL && j < midR) {
      if (left[a + i] === right[a + j]) {
        ops.push({ kind: ' ', line: left[a + i]!, li: a + i, ri: a + j });
        i++;
        j++;
      } else if (dp[(i + 1) * cols + j]! >= dp[i * cols + (j + 1)]!) {
        ops.push({ kind: '-', line: left[a + i]!, li: a + i, ri: a + j });
        i++;
      } else {
        ops.push({ kind: '+', line: right[a + j]!, li: a + i, ri: a + j });
        j++;
      }
    }
    while (i < midL) {
      ops.push({ kind: '-', line: left[a + i]!, li: a + i, ri: a + j });
      i++;
    }
    while (j < midR) {
      ops.push({ kind: '+', line: right[a + j]!, li: a + i, ri: a + j });
      j++;
    }
    for (let s = endL; s < suffixEndL; s++) {
      ops.push({ kind: ' ', line: left[s]!, li: s, ri: endR + (s - endL) });
    }

    let idx = 0;
    while (idx < ops.length) {
      if (ops[idx]!.kind === ' ') {
        idx++;
        continue;
      }
      const hunkStart = Math.max(0, idx - ctxRadius);
      let scan = idx;
      let lastChange = idx;
      while (scan < ops.length) {
        if (ops[scan]!.kind !== ' ') {
          lastChange = scan;
          scan++;
          continue;
        }
        let nextChange = scan;
        while (nextChange < ops.length && ops[nextChange]!.kind === ' ') nextChange++;
        if (nextChange < ops.length && nextChange - lastChange - 1 <= ctxRadius * 2) {
          scan = nextChange;
          continue;
        }
        break;
      }
      const hunkEnd = Math.min(ops.length, lastChange + 1 + ctxRadius);
      const slice = ops.slice(hunkStart, hunkEnd);
      const firstOp = slice[0]!;
      let oldCount = 0;
      let newCount = 0;
      for (const op of slice) {
        if (op.kind === ' ' || op.kind === '-') oldCount++;
        if (op.kind === ' ' || op.kind === '+') newCount++;
      }
      const oldSpan = (oldCount ? firstOp.li + 1 : firstOp.li) + ',' + oldCount;
      const newSpan = (newCount ? firstOp.ri + 1 : firstOp.ri) + ',' + newCount;
      rows.push('@@ -' + oldSpan + ' +' + newSpan + ' @@');
      for (const op of slice) {
        rows.push(op.kind + op.line.replace(/\n$/, ''));
        if (!op.line.endsWith('\n')) rows.push('\\ No newline at end of file');
      }
      idx = hunkEnd;
    }
  }

  const full = rows.join('\n');
  if (full.length <= maxPreviewChars) return full;
  const cut = full.lastIndexOf('\n', maxPreviewChars);
  const head = full.slice(0, cut > 0 ? cut : maxPreviewChars);
  return `${head}\n@@ ... [diff preview truncated: ${full.length} chars; full content verified by sha256] @@`;
}
