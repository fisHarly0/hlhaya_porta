import { withFileLock } from './write-lock.js';
import { requireOk, type MutationHooks } from './file-data.js';
import type { FileProposal, Workspace } from './workspace.js';

export interface ChangesetProposal {
  kind: 'changeset';
  summary: string;
  files: FileProposal[];
}

export interface ChangesetEditInput {
  file: string;
  replacement: string;
  expectedHash: string | null;
}

async function withAllFileLocks<T>(targets: string[], work: () => Promise<T>): Promise<T> {
  const uniqueSorted = [...new Set(targets)].sort((a, b) =>
    (process.platform === 'win32' ? a.toLowerCase() : a).localeCompare(
      process.platform === 'win32' ? b.toLowerCase() : b,
    ),
  );
  const lockAt = async (idx: number): Promise<T> => {
    if (idx >= uniqueSorted.length) return work();
    return withFileLock(uniqueSorted[idx]!, () => lockAt(idx + 1));
  };
  return lockAt(0);
}

export async function proposeChangeset(
  ws: Workspace,
  edits: ChangesetEditInput[],
  messageId: string,
  summary?: string,
): Promise<ChangesetProposal> {
  requireOk(edits.length >= 2 && edits.length <= 12, 'INVALID_CHANGESET_SIZE');
  const normalized = edits.map((e) => e.file.replaceAll('\\', '/'));
  const folded = normalized.map((f) => (process.platform === 'win32' ? f.toLowerCase() : f));
  requireOk(new Set(folded).size === edits.length, 'DUPLICATE_CHANGESET_FILE');

  const files: FileProposal[] = [];
  for (let i = 0; i < edits.length; i++) {
    const e = edits[i]!;
    files.push(await ws.propose(normalized[i]!, e.replacement, e.expectedHash, messageId));
  }

  return {
    kind: 'changeset',
    summary: summary?.trim() || `${files.length} 个文件原子变更集`,
    files,
  };
}

export async function applyChangesetAtomically(
  ws: Workspace,
  proposal: ChangesetProposal,
  signal: AbortSignal,
  runWithLedger?: (
    index: number,
    fp: FileProposal,
    write: (hooks: MutationHooks) => Promise<unknown>,
  ) => Promise<void>,
): Promise<string[]> {
  signal.throwIfAborted();
  await ws.verify();
  requireOk(proposal.files.length >= 2 && proposal.files.length <= 12, 'INVALID_CHANGESET_SIZE');

  const targets = await Promise.all(
    proposal.files.map((fp) => ws.locate(fp.file, { missing: true })),
  );

  return withAllFileLocks(targets, async () => {
    // 第一阶段：在写入任何字节前，一次性复核全部目标文件的当前磁盘前像 SHA-256。
    for (const fp of proposal.files) {
      signal.throwIfAborted();
      await ws.verifyProposalUnlocked(fp);
    }

    // 第二阶段：顺序落盘，若中途发生系统级 I/O 异常则按前像快照逆序回滚已写文件。
    const appliedSoFar: FileProposal[] = [];
    try {
      for (let i = 0; i < proposal.files.length; i++) {
        const fp = proposal.files[i]!;
        if (runWithLedger) {
          await runWithLedger(i, fp, (hooks) => ws.applyUnlocked(fp, signal, hooks));
        } else {
          await ws.applyUnlocked(fp, signal);
        }
        appliedSoFar.push(fp);
      }
      return proposal.files.map((f) => f.file);
    } catch (err) {
      for (let j = appliedSoFar.length - 1; j >= 0; j--) {
        const done = appliedSoFar[j]!;
        const s = done.snapshot;
        await ws
          .restoreBlobUnlocked(done.file, s.afterSha256, s.existedBefore ? s.beforeSha256 : null)
          .catch(() => {});
      }
      throw err;
    }
  });
}
