import { createHash } from 'node:crypto';
export class CapabilityFault extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
export function requireOk(test: unknown, code: string): asserts test {
  if (!test) throw new CapabilityFault(code);
}
export const limit = 128 * 1024;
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
export function preview(file: string, before: Buffer | null, after: Buffer | null) {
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
  const start = Math.max(0, a - 3),
    endL = left.length - b,
    endR = right.length - b,
    tail = Math.min(b, 3);
  const span = (size: number) => (size ? start + 1 : 0) + ',' + size;
  const rows = [
    '--- ' + (before === null ? '/dev/null' : file),
    '+++ ' + (after === null ? '/dev/null' : file),
    '@@ -' + span(endL - start + tail) + ' +' + span(endR - start + tail) + ' @@',
  ];
  function add(prefix: string, segment: string[]) {
    for (const line of segment) {
      rows.push(prefix + line.replace(/\n$/, ''));
      if (!line.endsWith('\n')) rows.push('\\ No newline at end of file');
    }
  }
  add(' ', left.slice(start, a));
  add('-', left.slice(a, endL));
  add('+', right.slice(a, endR));
  add(' ', left.slice(endL, endL + tail));
  return rows.join('\n');
}
