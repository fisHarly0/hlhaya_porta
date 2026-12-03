import * as fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { FileSnapshotRecord, ToolExecutionOutput } from '@hlhaya-porta/contracts';

export class CapabilityFault extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
export function requireOk(test: unknown, code: string): asserts test {
  if (!test) throw new CapabilityFault(code);
}
const digest = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const protectedName =
  /^(?:\.git(?:modules|config|credentials)?|\.hg|\.svn|\.aoci|node_modules|\.env(?:[._-].*)?|\.ssh|\.aws|\.npmrc|\.netrc|\.pypirc|con|prn|aux|nul|(?:com|lpt)[1-9¹²³](?:\..*)?)$|\.(?:pem|key|pfx|p12|kdbx)$/i;
export function isWorkspacePathAllowed(file: string): boolean {
  const parts = file.replaceAll('\\', '/').split('/');
  return file.length <= 1024 &&
    parts.every(
      (s) =>
        s &&
        s !== '.' &&
        s !== '..' &&
        !/[<>:"|?*~\x00-\x1f]/.test(s) &&
        !/[. ]$/.test(s) &&
        !protectedName.test(s) &&
        !s.startsWith('.porta-tmp-'),
    );
}
const limit = 128 * 1024;
export interface FileProposal {
  kind: 'file-diff';
  file: string;
  replacement: string;
  diff: string;
  snapshot: FileSnapshotRecord;
}
function preview(file: string, before: string | null, after: string) {
  const left = before === null ? [] : before.split(/\r?\n/),
    right = after.split(/\r?\n/);
  let a = 0,
    b = 0;
  while (a < Math.min(left.length, right.length) && left[a] === right[a]) a++;
  while (b < Math.min(left.length, right.length) - a && left.at(-1 - b) === right.at(-1 - b)) b++;
  const from = Math.max(0, a - 3),
    endL = left.length - b,
    endR = right.length - b,
    tail = Math.min(b, 3);
  const result = [
    '--- ' + (before === null ? '/dev/null' : file),
    '+++ ' + file,
    '@@ -' +
      (before === null ? 0 : from + 1) +
      ',' +
      (endL - from + tail) +
      ' +' +
      (from + 1) +
      ',' +
      (endR - from + tail) +
      ' @@',
    ...left.slice(from, a).map((s) => ' ' + s),
    ...left.slice(a, endL).map((s) => '-' + s),
    ...right.slice(a, endR).map((s) => '+' + s),
    ...left.slice(endL, endL + tail).map((s) => ' ' + s),
  ].join('\n');
  requireOk(result.length <= 48000, 'DIFF_TOO_LARGE');
  return result;
}
export class Workspace {
  private constructor(
    readonly root: string,
    private identity: bigint,
    private device: bigint,
    private blobs: string,
  ) {}
  static async open(root: string, blobs: string) {
    const real = await fs.realpath(root),
      stat = await fs.stat(real, { bigint: true });
    requireOk(stat.isDirectory(), 'INVALID_ROOT');
    return new Workspace(real, stat.ino, stat.dev, path.resolve(blobs));
  }
  async verify() {
    const real = await fs.realpath(this.root),
      s = await fs.stat(real, { bigint: true });
    requireOk(real === this.root && s.ino === this.identity && s.dev === this.device, 'WORKSPACE_CHANGED');
  }
  async locate(file: string, opts: { missing?: boolean; directory?: boolean } = {}) {
    await this.verify();
    const parts = file.replaceAll('\\', '/').split('/');
    requireOk(isWorkspacePathAllowed(file), 'PATH_DENIED');
    let target = this.root;
    for (const [i, p] of parts.entries()) {
      target = path.join(target, p);
      const last = i === parts.length - 1;
      const info = await fs.lstat(target).catch((e) => {
        if (e.code === 'ENOENT' && last && opts.missing) return null;
        throw e;
      });
      if (!info) return target;
      requireOk(!info.isSymbolicLink() && (await fs.realpath(target)) === target, 'REDIRECTED_PATH');
      requireOk(
        !last || opts.directory ? info.isDirectory() : info.isFile() && info.nlink === 1,
        'UNSUPPORTED_FILE',
      );
    }
    return target;
  }
  private async bytes(file: string, missing = false): Promise<Buffer | null> {
    const target = await this.locate(file, { missing });
    const h = await fs.open(target, 'r').catch((e) => {
      if (missing && e.code === 'ENOENT') return null;
      throw e;
    });
    if (!h) return null;
    try {
      const st = await h.stat({ bigint: true }),
        live = await fs.lstat(await this.locate(file), { bigint: true });
      requireOk(
        st.isFile() &&
          st.nlink === 1n &&
          st.ino === live.ino &&
          st.dev === live.dev &&
          st.size <= BigInt(limit),
        'FILE_CHANGED_OR_TOO_LARGE',
      );
      const bytes = Buffer.alloc(limit + 1);
      let n = 0;
      while (n <= limit) {
        const part = await h.read(bytes, n, bytes.length - n);
        if (!part.bytesRead) break;
        n += part.bytesRead;
      }
      requireOk(n <= limit, 'FILE_TOO_LARGE');
      return bytes.subarray(0, n);
    } finally {
      await h.close();
    }
  }
  private decode(b: Buffer) {
    requireOk(!b.includes(0), 'NOT_UTF8_TEXT');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b);
  }
  async read(file: string, start = 1, count = 100): Promise<ToolExecutionOutput & { sha256: string }> {
    requireOk(
      Number.isSafeInteger(start) && start >= 1 && Number.isSafeInteger(count) && count >= 1 && count <= 200,
      'INVALID_RANGE',
    );
    const b = (await this.bytes(file))!,
      lines = this.decode(b).split(/\r?\n/);
    requireOk(start <= lines.length, 'INVALID_RANGE');
    const last = Math.min(lines.length, start + count - 1);
    const content = lines
      .slice(start - 1, last)
      .map((s, i) => start + i + '\t' + s)
      .join('\n');
    const sha256 = digest(b);
    return {
      summary: file + ' sha256=' + sha256,
      sha256,
      content: content.slice(0, 24000),
      truncation: {
        truncated: start > 1 || last < lines.length || content.length > 24000,
        totalLines: lines.length,
        shownLineRange: [start, last],
      },
      anchors: [file + ':' + start],
    };
  }
  async propose(
    file: string,
    text: string,
    expected: string | null,
    messageId: string,
  ): Promise<FileProposal> {
    requireOk(!text.includes('\0') && Buffer.byteLength(text) <= limit, 'INVALID_TEXT');
    const old = await this.bytes(file, true),
      hash = old ? digest(old) : null;
    requireOk(expected === hash, 'PREIMAGE_CONFLICT');
    const before = old ? this.decode(old) : null;
    if (before?.startsWith('\uFEFF') && !text.startsWith('\uFEFF')) text = '\uFEFF' + text;
    if (before?.includes('\r\n') && !before.replaceAll('\r\n', '').includes('\n'))
      text = text.replace(/\r?\n/g, '\r\n');
    requireOk(text !== before && Buffer.byteLength(text) <= limit, 'INVALID_CHANGE');
    const diff = preview(file, before, text);
    const base = { worktreeRoot: this.root, path: file, messageId, afterSha256: digest(text) };
    let snapshot: FileSnapshotRecord;
    if (old && hash) {
      await fs.mkdir(this.blobs, { recursive: true, mode: 0o700 });
      const dst = path.join(this.blobs, hash);
      const tmp = path.join(this.blobs, '.' + randomUUID());
      await fs.writeFile(tmp, old, { flag: 'wx', mode: 0o600 });
      try {
        await fs.link(tmp, dst).catch((e) => {
          if (e.code !== 'EEXIST') throw e;
        });
        requireOk(digest(await fs.readFile(dst)) === hash, 'SNAPSHOT_CORRUPT');
      } finally {
        await fs.unlink(tmp);
      }
      snapshot = { ...base, existedBefore: true, beforeSha256: hash, backupBlobRef: 'sha256:' + hash };
    } else snapshot = { ...base, existedBefore: false };
    return { kind: 'file-diff', file, replacement: text, diff, snapshot };
  }
  private readonly writing = new Set<string>();
  async apply(p: FileProposal, signal: AbortSignal) {
    const s = p.snapshot;
    requireOk(
      s.worktreeRoot === this.root && s.path === p.file && digest(p.replacement) === s.afterSha256,
      'INVALID_PROPOSAL',
    );
    const target = await this.locate(p.file, { missing: true }),
      key = process.platform === 'win32' ? target.toLowerCase() : target;
    requireOk(!this.writing.has(key), 'WRITE_BUSY');
    this.writing.add(key);
    const tmp = path.join(path.dirname(target), '.porta-tmp-' + randomUUID());
    let created = false;
    try {
      const current = await this.bytes(p.file, true);
      requireOk(
        (current ? digest(current) : null) === (s.existedBefore ? s.beforeSha256 : null),
        'PREIMAGE_CONFLICT',
      );
      if (s.existedBefore)
        requireOk(
          digest(await fs.readFile(path.join(this.blobs, s.beforeSha256))) === s.beforeSha256,
          'SNAPSHOT_CORRUPT',
        );
      signal.throwIfAborted();
      const mode = current ? (await fs.stat(target)).mode : 0o600;
      await fs.writeFile(tmp, p.replacement, { flag: 'wx', mode });
      created = true;
      const final = await this.bytes(p.file, true);
      requireOk(
        (final ? digest(final) : null) === (s.existedBefore ? s.beforeSha256 : null),
        'PREIMAGE_CONFLICT',
      );
      signal.throwIfAborted();
      if (s.existedBefore) await fs.rename(tmp, target);
      else await fs.link(tmp, target);
    } finally {
      try {
        if (created)
          await fs.unlink(tmp).catch((e) => {
            if (e.code !== 'ENOENT') throw e;
          });
      } finally {
        this.writing.delete(key);
      }
    }
  }
}
