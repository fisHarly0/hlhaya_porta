import * as fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { directoryPage } from './workspace-directory.js';
import { setTimeout as delay } from 'node:timers/promises';
import { withFileAccess, withFileLock } from './write-lock.js';
import {
  checkedPreimage,
  CapabilityFault,
  requireOk,
  digest,
  limit,
  decode,
  encodeEdit,
  preview,
  type MutationHooks,
} from './file-data.js';
export { CapabilityFault, requireOk } from './file-data.js';
import type { FileSnapshotRecord, ToolExecutionOutput } from '@hlhaya-porta/contracts';

import { isWorkspacePathAllowed, locateWorkspaceObject, readWorkspaceObject } from './workspace-object.js';
import { applySearchReplaceEdits, type SearchReplaceEdit } from './patch-engine.js';
export { isWorkspacePathAllowed } from './workspace-object.js';

export interface FileProposal {
  kind: 'file-diff';
  file: string;
  replacement: string | null;
  diff: string;
  snapshot: FileSnapshotRecord;
}
export class Workspace {
  private constructor(
    readonly root: string,
    private inode: bigint,
    private device: bigint,
    private blobs: string,
    private birth: bigint,
  ) {}
  get identity() {
    return String(this.device) + ':' + String(this.inode) + ':' + String(this.birth);
  }
  static async open(root: string, blobs: string) {
    const real = await fs.realpath(root),
      stat = await fs.stat(real, { bigint: true });
    requireOk(stat.isDirectory(), 'INVALID_ROOT');
    return new Workspace(
      real,
      stat.ino,
      stat.dev,
      path.resolve(blobs),
      process.platform === 'win32' ? stat.birthtimeNs : 0n,
    );
  }
  async verify() {
    const real = await fs.realpath(this.root),
      s = await fs.stat(real, { bigint: true });
    requireOk(
      real === this.root &&
        s.ino === this.inode &&
        s.dev === this.device &&
        (process.platform !== 'win32' || this.birth === s.birthtimeNs),
      'WORKSPACE_CHANGED',
    );
  }
  async locate(file: string, opts: { missing?: boolean; directory?: boolean } = {}) {
    return locateWorkspaceObject(this, file, opts);
  }
  async readBytes(file: string, missing = false, byteLimit = limit): Promise<Buffer | null> {
    return withFileAccess(path.resolve(this.root, file), 'read', () =>
      this.readUnlocked(file, missing, byteLimit),
    );
  }
  private async readUnlocked(file: string, missing: boolean, byteLimit: number) {
    return readWorkspaceObject(this, file, missing, byteLimit);
  }
  listDirectory(dir: string, cursor?: string, pageSize?: number) {
    return directoryPage(this, dir, cursor, pageSize);
  }
  async readText(file: string) {
    return { relativePath: file, ...decode((await this.readBytes(file))!) };
  }
  async withScratch<T>(work: (directory: string) => Promise<T>) {
    await fs.mkdir(this.blobs, { recursive: true, mode: 0o700 });
    const directory = await fs.mkdtemp(path.join(this.blobs, 'diff-'));
    try {
      return await work(directory);
    } finally {
      await fs.rm(directory, { recursive: true, force: true, maxRetries: 3 });
    }
  }
  private stagePrefix(target: string, after: string | null) {
    const key = process.platform === 'win32' ? target.toLowerCase() : target;
    return '.porta-tmp-' + digest(key + '\0' + after) + '-';
  }
  async recoverHash(file: string, before: string | null, after: string | null) {
    // prepared 记录的恢复也取写锁，可区分另一个仍在写的进程与上次崩溃。
    requireOk(isWorkspacePathAllowed(file), 'PATH_DENIED');
    const parts = file.replaceAll('\\', '/').split('/');
    const leaf = parts.pop()!;
    const parent = parts.length
      ? await this.locate(parts.join('/'), { directory: true })
      : (await this.verify(), this.root);
    const target = path.join(parent, leaf);
    return withFileLock(target, async () => {
      if (before === null && after && /^[a-f0-9]{64}$/.test(after)) {
        const current = await fs.lstat(target, { bigint: true }).catch((e) => {
          if (e.code === 'ENOENT') return null;
          throw e;
        });
        if (current?.isFile() && current.nlink === 2n && current.size <= BigInt(limit)) {
          // 新文件的原子独占发布使用 link。只有两个名字都在本目录、对应同一条 intent 且字节吻合才解链接。
          const prefix = this.stagePrefix(target, after);
          for await (const entry of await fs.opendir(parent)) {
            if (!entry.name.startsWith(prefix) || !entry.isFile()) continue;
            const tmp = path.join(parent, entry.name);
            const other = await fs.lstat(tmp, { bigint: true });
            if (other.dev !== current.dev || other.ino !== current.ino || other.nlink !== 2n) continue;
            requireOk(
              (await fs.realpath(tmp)) === tmp && (await fs.realpath(target)) === target,
              'REDIRECTED_PATH',
            );
            requireOk(digest(await fs.readFile(tmp)) === after, 'PREIMAGE_CONFLICT');
            await fs.unlink(tmp);
            break;
          }
        }
      }
      return this.currentHash(file);
    });
  }
  async currentHash(file: string) {
    const b = await this.readBytes(file, true);
    return b ? digest(b) : null;
  }
  async selection(file: string, start: number, end: number, expectedSha256: string) {
    const doc = await this.readText(file);
    requireOk(doc.sha256 === expectedSha256, 'PREIMAGE_CONFLICT');
    const parts = doc.text.split(/(\r\n|\r|\n)/);
    requireOk(
      Number.isSafeInteger(start) &&
        Number.isSafeInteger(end) &&
        start >= 1 &&
        end >= start &&
        end <= (parts.length + 1) / 2,
      'INVALID_RANGE',
    );
    return parts.slice((start - 1) * 2, (end - 1) * 2 + 1).join('');
  }
  async read(file: string, start = 1, count = 200): Promise<ToolExecutionOutput & { sha256: string }> {
    requireOk(
      Number.isSafeInteger(start) && start >= 1 && Number.isSafeInteger(count) && count >= 1 && count <= 800,
      'INVALID_RANGE',
    );
    const b = (await this.readBytes(file))!,
      lines = decode(b).text.split(/\r\n|\r|\n/);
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
      content: content.slice(0, 46_000),
      truncation: {
        truncated: start > 1 || last < lines.length || content.length > 46_000,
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
    const old = await checkedPreimage(this.readBytes(file, true), expected);
    if (old && decode(old).bom && text.startsWith('\uFEFF')) text = text.slice(1);
    const replacement = encodeEdit(text, old);
    requireOk(!old?.equals(replacement), 'NO_CHANGE');
    const diff = preview(file, old, replacement);
    const base = { worktreeRoot: this.root, path: file, messageId, afterSha256: digest(replacement) };
    let snapshot: FileSnapshotRecord;
    if (old && expected) {
      await this.backup(old, expected);
      snapshot = {
        ...base,
        existedBefore: true,
        beforeSha256: expected,
        backupBlobRef: 'sha256:' + expected,
      };
    } else snapshot = { ...base, existedBefore: false };
    return { kind: 'file-diff', file, replacement: replacement.toString('utf8'), diff, snapshot };
  }
  async proposePatch(
    file: string,
    edits: SearchReplaceEdit[],
    expected: string,
    messageId: string,
  ): Promise<FileProposal> {
    const old = await checkedPreimage(this.readBytes(file, true), expected);
    requireOk(
      old !== null,
      'FILE_NOT_FOUND',
      file,
      '新建文件请使用 propose_file 并传入 expectedHash: null。',
    );
    const decoded = decode(old);
    requireOk(decoded.editable, 'MIXED_LINE_ENDINGS');
    const { text } = applySearchReplaceEdits(decoded.text, edits);
    return this.propose(file, text, expected, messageId);
  }
  async proposeDelete(file: string, expected: string, messageId: string): Promise<FileProposal> {
    const old = await checkedPreimage(this.readBytes(file, true), expected);
    requireOk(old !== null, 'FILE_NOT_FOUND', file);
    decode(old);
    await this.backup(old, expected);
    const diff = preview(file, old, null);
    return {
      kind: 'file-diff',
      file,
      replacement: null,
      diff,
      snapshot: {
        worktreeRoot: this.root,
        path: file,
        messageId,
        existedBefore: true,
        beforeSha256: expected,
        backupBlobRef: 'sha256:' + expected,
        afterSha256: null,
      },
    };
  }
  private async backup(bytes: Buffer, hash: string) {
    await fs.mkdir(this.blobs, { recursive: true, mode: 0o700 });
    const dst = path.join(this.blobs, hash),
      tmp = path.join(this.blobs, '.' + randomUUID());
    await fs.writeFile(tmp, bytes, { flag: 'wx', mode: 0o600, flush: true });
    try {
      await fs.link(tmp, dst).catch((e) => {
        if (e.code !== 'EEXIST') throw e;
      });
      await this.blob(hash);
    } finally {
      await fs.unlink(tmp);
    }
  }
  private async blob(hash: string) {
    requireOk(/^[a-f0-9]{64}$/.test(hash), 'INVALID_SNAPSHOT');
    const bytes = await fs.readFile(path.join(this.blobs, hash));
    requireOk(digest(bytes) === hash, 'SNAPSHOT_CORRUPT');
    return bytes;
  }
  async saveText(
    file: string,
    expected: string | null,
    text: string,
    hooks?: MutationHooks,
    signal?: AbortSignal,
  ) {
    const old = await checkedPreimage(this.readBytes(file, true), expected);
    return this.replaceBytes(file, expected, encodeEdit(text, old), hooks, signal);
  }
  async restoreBlob(
    file: string,
    expected: string | null,
    source: string | null,
    hooks?: MutationHooks,
    signal?: AbortSignal,
  ) {
    return this.replaceBytes(file, expected, source === null ? null : await this.blob(source), hooks, signal);
  }
  private assertProposalIntegrity(p: FileProposal) {
    const s = p.snapshot;
    if (p.replacement === null) {
      requireOk(
        s.worktreeRoot === this.root &&
          s.path === p.file &&
          s.existedBefore === true &&
          s.afterSha256 === null,
        'INVALID_PROPOSAL',
      );
      return;
    }
    requireOk(
      s.worktreeRoot === this.root && s.path === p.file && digest(p.replacement) === s.afterSha256,
      'INVALID_PROPOSAL',
    );
  }
  async verifyProposalUnlocked(p: FileProposal) {
    const s = p.snapshot;
    this.assertProposalIntegrity(p);
    if (s.existedBefore) await this.blob(s.beforeSha256);
    await checkedPreimage(this.readBytes(p.file, true), s.existedBefore ? s.beforeSha256 : null);
  }
  async applyUnlocked(p: FileProposal, signal: AbortSignal, hooks?: MutationHooks) {
    const s = p.snapshot;
    this.assertProposalIntegrity(p);
    if (s.existedBefore) await this.blob(s.beforeSha256);
    return this.replaceBytesUnlocked(
      p.file,
      s.existedBefore ? s.beforeSha256 : null,
      p.replacement === null ? null : Buffer.from(p.replacement),
      hooks,
      signal,
    );
  }
  async restoreBlobUnlocked(file: string, expected: string | null, source: string | null, signal?: AbortSignal) {
    return this.replaceBytesUnlocked(file, expected, source === null ? null : await this.blob(source), undefined, signal);
  }
  async apply(p: FileProposal, signal: AbortSignal, hooks?: MutationHooks) {
    const s = p.snapshot;
    this.assertProposalIntegrity(p);
    if (s.existedBefore) await this.blob(s.beforeSha256);
    return this.replaceBytes(
      p.file,
      s.existedBefore ? s.beforeSha256 : null,
      p.replacement === null ? null : Buffer.from(p.replacement),
      hooks,
      signal,
    );
  }
  async replaceBytes(
    file: string,
    expected: string | null,
    next: Buffer | null,
    hooks?: MutationHooks,
    signal?: AbortSignal,
  ) {
    const target = await this.locate(file, { missing: true });
    return withFileLock(target, () => this.replaceBytesUnlocked(file, expected, next, hooks, signal, target));
  }
  private async replaceBytesUnlocked(
    file: string,
    expected: string | null,
    next: Buffer | null,
    hooks?: MutationHooks,
    signal?: AbortSignal,
    resolvedTarget?: string,
  ) {
    if (next) decode(next);
    const target = resolvedTarget ?? (await this.locate(file, { missing: true }));
    const change = { relativePath: file, beforeSha256: expected, afterSha256: next ? digest(next) : null };
    {
      const old = await checkedPreimage(this.readBytes(file, true), expected);
      requireOk(expected !== change.afterSha256, 'NO_CHANGE');
      if (old && expected) {
        decode(old);
        await this.backup(old, expected);
      }
      const tmp = path.join(
        path.dirname(target),
        this.stagePrefix(target, change.afterSha256) + randomUUID(),
      );
      let staged = false;
      try {
        if (next) {
          const mode = old ? (await fs.stat(target)).mode : 0o600;
          const stage = await fs.open(tmp, 'wx', mode);
          staged = true;
          try {
            await stage.writeFile(next);
            await stage.sync();
          } finally {
            await stage.close();
          }
        }
        await withFileAccess(target, 'publish', async () => {
          const check = async () => {
            await checkedPreimage(this.readUnlocked(file, true, limit), expected);
            signal?.throwIfAborted();
          };
          let prepared = false;
          const pauses = [4, 12, 32, 64];
          for (let n = 0; ; n++) {
            await check();
            const grant = hooks?.authorizeWrite?.();
            if (grant) {
              await grant;
              await check();
            }
            if (!prepared && hooks?.beforeWrite) {
              hooks.beforeWrite(change);
              prepared = true;
              // Persisting the intent takes time. Recheck before publishing over an external edit.
              await check();
            }
            try {
              if (!next) await fs.unlink(target);
              else if (old) {
                await fs.rename(tmp, target);
                staged = false;
              } else {
                await fs.link(tmp, target).catch((e) => {
                  if (e.code === 'EEXIST') throw new CapabilityFault('PREIMAGE_CONFLICT');
                  throw e;
                });
                await fs.unlink(tmp);
                staged = false;
              }
              break;
            } catch (error) {
              const code = (error as NodeJS.ErrnoException).code;
              if (
                process.platform !== 'win32' ||
                !old ||
                n === pauses.length ||
                !['EPERM', 'EBUSY', 'EACCES'].includes(code ?? '')
              )
                throw error;
              // An external reader can have its own handle. Retry only this failed atomic publication,
              // with the same intent, root, preimage and live authorization. Permanent locks surface.
              await delay(pauses[n], undefined, { signal });
            }
          }
        });
        hooks?.afterWrite?.(change);
        return change;
      } finally {
        if (staged)
          await fs.unlink(tmp).catch((e) => {
            if (e.code !== 'ENOENT') throw e;
          });
      }
    }
  }
}
