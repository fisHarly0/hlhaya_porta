import type { GitChangedFile, GitFilePatch } from '@hlhaya-porta/contracts';
import { CapabilityFault, isWorkspacePathAllowed } from './workspace.js';

type RunGit = (args: string[], signal: AbortSignal, byteLimit?: number) => Promise<string>;
type Hunk = Extract<GitFilePatch, { kind: 'text' }>['hunks'][number];
const fileBudget = 128 * 1024;
const responseBudget = 512 * 1024;
const fileCountBudget = 40;
const diffOptions = ['--no-color', '--no-ext-diff', '--no-textconv', '--unified=3'];

export function parseHunks(raw: string): GitFilePatch {
  if (raw.includes('\0') || /^Binary files .* differ$|^GIT binary patch$/m.test(raw)) return { kind: 'binary' };
  const hunks: Hunk[] = [];
  for (const line of raw.split('\n')) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (header) {
      hunks.push({ header: line, oldStart: Number(header[1]), newStart: Number(header[2]), lines: [] });
    } else if (/^[ +\\-]/.test(line)) {
      hunks.at(-1)?.lines.push(line);
    }
  }
  return hunks.length ? { kind: 'text', hunks } : { kind: 'empty' };
}

function numstat(raw: string) {
  const entries = raw.split('\0');
  const counts = new Map<string, { additions: number; deletions: number; binary: boolean }>();
  for (let i = 0; i < entries.length && entries[i]; i++) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(entries[i]);
    if (!match) throw new CapabilityFault('INVALID_GIT_DIFF');
    // -z 为重命名输出空路径、旧路径、新路径，展示以目的路径为键。
    const name = match[3] || entries[(i += 2)];
    counts.set(name, {
      additions: Number(match[1]) || 0,
      deletions: Number(match[2]) || 0,
      binary: match[1] === '-' || match[2] === '-',
    });
  }
  return counts;
}

export async function commitFiles(tree: string[], run: RunGit, signal: AbortSignal): Promise<GitChangedFile[]> {
  const base = ['diff-tree', '--root', '--no-commit-id', '-r', '--find-renames', '--no-ext-diff', '--no-textconv'];
  const counts = numstat(await run([...base, '--numstat', '-z', ...tree], signal));
  const entries = (await run([...base, '--raw', '--no-abbrev', '-z', ...tree], signal)).split('\0');
  const files: GitChangedFile[] = [];
  let remaining = responseBudget, requested = 0, redacted = 0;
  for (let i = 0; entries[i];) {
    const [oldMode, newMode, before, after, status] = entries[i++].slice(1).split(' ');
    const oldPath = entries[i++];
    const renamed = status.startsWith('R');
    const name = renamed ? entries[i++] : oldPath;
    const count = counts.get(name);
    if (!count) throw new CapabilityFault('INVALID_GIT_DIFF');
    const safeName = isWorkspacePathAllowed(name) && !name.includes('\uFFFD');
    const regular = [oldMode, newMode].every(m => ['000000', '100644', '100755'].includes(m));
    let patch: GitFilePatch;
    if (!safeName || !isWorkspacePathAllowed(oldPath) || oldPath.includes('\uFFFD') || !regular) {
      patch = { kind: 'restricted' };
    } else if (count.binary) {
      patch = { kind: 'binary' };
    } else if (before === after || (!count.additions && !count.deletions)) {
      patch = { kind: 'empty' };
    } else if (requested >= fileCountBudget || remaining === 0) {
      patch = { kind: 'too_large' };
    } else {
      requested++;
      // blob 对 blob 避免重命名时的双路径筛选卷入其他文件。新增/删除用字面路径对提交树。
      const args = oldMode !== '000000' && newMode !== '000000'
        ? ['diff', ...diffOptions, before, after]
        : ['--literal-pathspecs', ...base, '--no-renames', '-p', ...diffOptions, ...tree, name];
      try {
        const raw = await run(args, signal, Math.min(fileBudget, remaining));
        remaining = Math.max(0, remaining - Buffer.byteLength(raw));
        patch = parseHunks(raw);
      } catch (error) {
        if (!(error instanceof CapabilityFault) || error.code !== 'OUTPUT_LIMIT') throw error;
        patch = { kind: 'too_large' };
      }
    }
    files.push({
      path: safeName ? name : '[受限文件 ' + ++redacted + ']',
      status: renamed ? 'renamed' : status === 'A' ? 'added' : status === 'D' ? 'deleted' : 'modified',
      additions: count.additions,
      deletions: count.deletions,
      patch,
    });
  }
  return files;
}
