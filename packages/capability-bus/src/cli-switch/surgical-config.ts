import { createHash } from 'node:crypto';

export type CliId = 'codex' | 'claude' | 'gemini' | 'opencode' | 'continue' | 'aider';
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export interface CliChange {
  client: CliId;
  mode: 'gateway' | 'native';
  model?: string;
  effort?: Effort;
  supportedReasoningLevels?: string[];
}
type Anchor = { size: number; mark: number; hash: string };
export type Undo = {
  offset: number;
  size: number;
  afterHash: string;
  original: string;
  probe: number;
  left: Anchor;
  right: Anchor;
};
export type FileStash = { existed: boolean; originHash: string | null; appliedHash: string; undo: Undo[] };
export interface CliStash {
  version: 1;
  files: Record<string, FileStash>;
}
export interface CliOptions {
  home: string;
  endpoint: string;
  token: string;
  changes: CliChange[];
  stashes?: Partial<Record<CliId, CliStash>>;
}
export type KeyEdit = { key: string; before: string; after: string };
export type PreviewFile = {
  client: CliId;
  path: string;
  beforeSha256: string | null;
  afterSha256: string | null;
  edits: KeyEdit[];
};
export function requireSwitch(test: unknown, code: string): asserts test {
  if (!test) throw new Error(code);
}
export const hashText = (value: string) => createHash('sha256').update(value).digest('hex');
export const digest = (value: string | null) => (value === null ? null : hashText(value));
// Small fingerprints prune candidate offsets. Only full SHA-256 and adjacent context authorize a reversal.
function mark(text: string, start: number, count: number) {
  let n = 2166136261;
  for (let i = 0; i < count; i++) n = Math.imul(n ^ text.charCodeAt(start + i), 16777619);
  return n;
}
function anchor(text: string): Anchor {
  return { size: text.length, mark: mark(text, 0, text.length), hash: hashText(text) };
}
function matches(text: string, start: number, a: Anchor) {
  return (
    start >= 0 &&
    start + a.size <= text.length &&
    mark(text, start, a.size) === a.mark &&
    hashText(text.slice(start, start + a.size)) === a.hash
  );
}
function locateInverse(text: string, u: Undo) {
  const probeSize = Math.min(12, u.size);
  let best = -1,
    bestScore = 0,
    duplicate = false;
  for (let at = 0; at <= text.length - u.size; at++) {
    if (probeSize && mark(text, at, probeSize) !== u.probe) continue;
    const end = at + u.size;
    const left = u.left.size ? matches(text, at - u.left.size, u.left) : at === 0;
    const right = u.right.size ? matches(text, end, u.right) : end === text.length;
    const score = Number(left) + Number(right);
    if (!score || score < bestScore || hashText(text.slice(at, end)) !== u.afterHash) continue;
    if (score > bestScore) {
      bestScore = score;
      best = at;
      duplicate = false;
    } else duplicate = true;
  }
  requireSwitch(best >= 0 && !duplicate, 'CLI_FILE_CHANGED_SINCE_SWITCH');
  return best;
}
export class ConfigText {
  readonly undo: Undo[] = [];
  readonly edits: KeyEdit[] = [];
  constructor(public text: string) {}
  splice(start: number, end: number, replacement: string) {
    const original = this.text.slice(start, end);
    if (original === replacement) return;
    this.undo.push({
      offset: start,
      size: replacement.length,
      afterHash: hashText(replacement),
      original,
      probe: mark(replacement, 0, Math.min(12, replacement.length)),
      left: anchor(this.text.slice(Math.max(0, start - 24), start)),
      right: anchor(this.text.slice(end, end + 24)),
    });
    this.text = this.text.slice(0, start) + replacement + this.text.slice(end);
  }
  note(key: string, present: boolean, next: unknown) {
    // Never expose values read from disk: even a field named 'model' can contain a pasted secret.
    const secret = /token|key|auth_token/i.test(key);
    const allowed = typeof next === 'string' && !secret && !/porta-gw-|Bearer\s|sk-[a-zA-Z0-9]/i.test(next);
    this.edits.push({
      key,
      before: present ? '已设置' : '未设置',
      after: allowed ? next : next === null ? '移除' : secret ? '凭据已遮蔽' : '更新',
    });
  }
}
export function nativeSource(raw: string | null, stash: FileStash | undefined) {
  if (!stash) return raw;
  requireSwitch(raw !== null, 'CLI_FILE_CHANGED_SINCE_SWITCH');
  const changed = digest(raw) !== stash.appliedHash;
  let text = raw;
  for (const undo of [...stash.undo].reverse()) {
    const at = changed ? locateInverse(text, undo) : undo.offset;
    requireSwitch(
      Number.isSafeInteger(at) &&
        Number.isSafeInteger(undo.size) &&
        at >= 0 &&
        undo.size >= 0 &&
        at + undo.size <= text.length &&
        hashText(text.slice(at, at + undo.size)) === undo.afterHash,
      'CLI_STASH_CORRUPT',
    );
    text = text.slice(0, at) + undo.original + text.slice(at + undo.size);
  }
  if (!changed)
    requireSwitch(
      digest(stash.existed ? text : null) === stash.originHash && (stash.existed || text === ''),
      'CLI_STASH_CORRUPT',
    );
  return stash.existed || text.length ? text : null;
}
