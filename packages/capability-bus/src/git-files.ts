import * as fs from 'node:fs/promises';
import path from 'node:path';
import type { GitFilePatch } from '@hlhaya-porta/contracts';
import type { Workspace } from './workspace.js';
import {
  CapabilityFault,
  decode,
  digest,
  limit,
  preview,
  requireOk,
  type MutationHooks,
} from './file-data.js';
import { runProcess } from './process.js';
import { parseHunks } from './git-patch.js';
type Run = (args: string[], signal: AbortSignal, budget?: number) => Promise<string>;
type Entry = { mode: string; oid: string };
const shaPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;
export class GitFiles {
  constructor(
    private ws: Workspace,
    private git: string,
    private run: Run,
  ) {}
  private async tree(file: string, sha: string, signal: AbortSignal): Promise<Entry | null> {
    requireOk(shaPattern.test(sha), 'INVALID_COMMIT');
    requireOk((await this.run(['cat-file', '-t', sha], signal)).trim() === 'commit', 'INVALID_COMMIT');
    const raw = await this.run(['--literal-pathspecs', 'ls-tree', '-z', sha, '--', file], signal);
    if (!raw) return null;
    const match = /^(\d{6}) (\w+) ([a-f0-9]+)\t([^\0]+)\0$/.exec(raw);
    requireOk(match && match[4] === file, 'RESTRICTED_FILE');
    return { mode: match[1], oid: match[3] };
  }
  private async blob(entry: Entry | null, signal: AbortSignal) {
    if (!entry) return null;
    requireOk(['100644', '100755'].includes(entry.mode) && shaPattern.test(entry.oid), 'RESTRICTED_FILE');
    const size = Number((await this.run(['cat-file', '-s', entry.oid], signal)).trim());
    requireOk(Number.isSafeInteger(size) && size <= limit, 'FILE_TOO_LARGE');
    const result = await runProcess(
      this.git,
      ['--no-replace-objects', 'cat-file', 'blob', entry.oid],
      this.ws.root,
      signal,
      limit,
      true,
    );
    requireOk(result.code === 0 && result.bytes.length === size, 'INVALID_GIT_BLOB');
    decode(result.bytes);
    return result.bytes;
  }
  private async source(file: string, sha: string, signal: AbortSignal) {
    await this.ws.locate(file, { missing: true });
    return this.blob(await this.tree(file, sha, signal), signal);
  }
  async previewRestore(file: string, commitSha: string, signal: AbortSignal) {
    const before = await this.ws.readBytes(file, true),
      source = await this.source(file, commitSha, signal);
    if (before) decode(before);
    const expectedSha256 = before ? digest(before) : null,
      sourceSha256 = source ? digest(source) : null;
    requireOk(expectedSha256 !== sourceSha256, 'NO_CHANGE');
    return {
      relativePath: file,
      sourceCommitSha: commitSha,
      expectedSha256,
      sourceSha256,
      diff: preview(file, before, source),
    };
  }
  async restoreFile(
    file: string,
    sha: string,
    expected: string | null,
    hooks: MutationHooks | undefined,
    signal: AbortSignal,
  ) {
    return this.ws.replaceBytes(file, expected, await this.source(file, sha, signal), hooks, signal);
  }
  private async patch(
    left: () => Promise<Buffer | null>,
    right: () => Promise<Buffer | null>,
    signal: AbortSignal,
    canonicalize?: (index: Buffer | null, working: Buffer) => Promise<Buffer>,
  ): Promise<GitFilePatch> {
    try {
      const [a, raw] = await Promise.all([left(), right()]);
      if (a) decode(a);
      if (raw) decode(raw);
      const b = raw && canonicalize ? await canonicalize(a, raw) : raw;
      if (a?.equals(b ?? Buffer.alloc(0)) || (!a?.length && !b?.length)) return { kind: 'empty' };
      // 只把已授权的两份原始字节交给 Git，工作树内的 attrs、外部 diff 与 clean 驱动不参与执行。
      return await this.ws.withScratch(async (dir) => {
        const before = path.join(dir, 'before'),
          after = path.join(dir, 'after');
        await Promise.all([
          fs.writeFile(before, a ?? Buffer.alloc(0)),
          fs.writeFile(after, b ?? Buffer.alloc(0)),
        ]);
        const result = await runProcess(
          this.git,
          [
            '--no-pager',
            'diff',
            '--no-index',
            '--no-ext-diff',
            '--no-textconv',
            '--no-color',
            '--unified=3',
            '--',
            before,
            after,
          ],
          dir,
          signal,
          limit,
          true,
        );
        requireOk(result.code === 0 || result.code === 1, 'COMMAND_FAILED');
        return parseHunks(result.bytes.toString('utf8'));
      });
    } catch (e) {
      if (!(e instanceof CapabilityFault)) throw e;
      if (['BINARY_FILE', 'UNSUPPORTED_ENCODING'].includes(e.code)) return { kind: 'binary' };
      if (['OUTPUT_LIMIT', 'FILE_TOO_LARGE'].includes(e.code)) return { kind: 'too_large' };
      if (e.code === 'RESTRICTED_FILE') return { kind: 'restricted' };
      throw e;
    }
  }
  private async workingBytes(file: string, index: Buffer | null, bytes: Buffer, signal: AbortSignal) {
    const names = ['text', 'eol', 'crlf', 'filter', 'working-tree-encoding', 'ident'];
    const fields = (
      await this.run(['--literal-pathspecs', 'check-attr', '-z', ...names, '--', file], signal)
    ).split('\0');
    const attr = new Map<string, string>();
    for (let i = 0; i + 2 < fields.length; i += 3) attr.set(fields[i + 1], fields[i + 2]);
    const disabled = (name: string) => ['unset', 'unspecified'].includes(attr.get(name) ?? 'unspecified');
    // 自定义 clean 和编码驱动可能变换内容；此时无法在只读边界内声称原始字节就是 Git 差异。
    requireOk(disabled('filter') && disabled('working-tree-encoding'), 'RESTRICTED_FILE');
    let value = bytes.toString('utf8');
    if (attr.get('ident') === 'set') value = value.replace(/\$Id:[^$\n]*\$/g, '$Id$');
    if (attr.get('text') !== 'unset' && attr.get('crlf') !== 'unset' && value.includes('\r\n')) {
      const forced =
        attr.get('text') === 'set' ||
        ['crlf', 'lf'].includes(attr.get('eol') ?? '') ||
        ['set', 'input'].includes(attr.get('crlf') ?? '');
      let automatic = attr.get('text') === 'auto';
      if (!forced && !automatic) {
        const cfg = await runProcess(
          this.git,
          ['config', '--get', 'core.autocrlf'],
          this.ws.root,
          signal,
          256,
          true,
        );
        requireOk(cfg.code === 0 || cfg.code === 1, 'COMMAND_FAILED');
        automatic = ['true', 'input', 'yes', 'on', '1'].includes(
          cfg.bytes.toString('ascii').trim().toLowerCase(),
        );
      }
      if (forced || (automatic && !index?.includes(Buffer.from('\r\n')) && !/\r(?!\n)/.test(value))) {
        value = value.replaceAll('\r\n', '\n');
      }
    }
    return Buffer.from(value, 'utf8');
  }
  async workingDiff(file: string, signal: AbortSignal) {
    await this.ws.locate(file, { missing: true });
    const literal = ['--literal-pathspecs'];
    const raw = await this.run([...literal, 'ls-files', '--stage', '-z', '--', file], signal);
    const match = /^(\d{6}) ([a-f0-9]+) 0\t([^\0]+)\0$/.exec(raw);
    requireOk(!raw || (match && match[3] === file), 'UNMERGED_FILE');
    const head = await runProcess(
      this.git,
      ['rev-parse', '--quiet', '--verify', 'HEAD'],
      this.ws.root,
      signal,
      256,
      true,
    );
    requireOk(head.code === 0 || head.code === 1, 'INVALID_COMMIT');
    const headEntry =
      head.code === 0 ? await this.tree(file, head.bytes.toString('ascii').trim(), signal) : null;
    const indexed = match ? { mode: match[1], oid: match[2] } : null;
    const untracked =
      (await this.run(
        [...literal, 'ls-files', '--others', '--exclude-standard', '-z', '--', file],
        signal,
      )) ===
      file + '\0';
    const indexBlob = () => this.blob(indexed, signal),
      disk = () => this.ws.readBytes(file, true);
    const empty = (): GitFilePatch => ({ kind: 'empty' });
    const staged =
      headEntry?.oid === indexed?.oid && headEntry?.mode === indexed?.mode
        ? empty()
        : await this.patch(() => this.blob(headEntry, signal), indexBlob, signal);
    const unstaged = indexed
      ? await this.patch(indexBlob, disk, signal, (index, b) => this.workingBytes(file, index, b, signal))
      : empty();
    return {
      relativePath: file,
      staged,
      unstaged,
      untracked: untracked ? await this.patch(async () => null, disk, signal) : empty(),
    };
  }
}
