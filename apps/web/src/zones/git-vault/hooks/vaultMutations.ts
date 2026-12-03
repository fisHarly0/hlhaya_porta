import type { GitCommitDetail, GitGraphSnapshot } from "@hlhaya-porta/contracts";
import type { GitOperationRecord, RichCommitDetail } from "../fixtures";

export type PendingVaultAction =
  | { kind: "create-worktree"; targetSha: string; defaultName: string }
  | { kind: "create-branch"; targetSha: string; defaultName: string }
  | { kind: "restore-save"; targetSha: string }
  | { kind: "switch-branch"; branchName: string; targetSha: string };

export function mapRemoteDetail(remote: GitCommitDetail): RichCommitDetail {
  return {
    sha: remote.node.sha,
    body: remote.body,
    files: remote.files.map((f) => ({
      path: f.path,
      status: f.status,
      additions: f.additions,
      deletions: f.deletions,
      hunks: [
        `@@ 只读文件统计 (${remote.node.shortSha}) @@`,
        `+${f.additions} 行新增`,
        `-${f.deletions} 行删除`,
      ],
    })),
  };
}

export interface VaultMutationOutcome {
  nextSnapshot: GitGraphSnapshot;
  ledgerEntry?: GitOperationRecord;
  addedDetail?: RichCommitDetail;
  nextSelectedSha?: string;
  notice: string;
}

export function applyMockVaultAction(
  snapshot: GitGraphSnapshot,
  pendingAction: PendingVaultAction,
  inputName?: string,
): VaultMutationOutcome | null {
  const nowTime = new Date().toTimeString().slice(0, 8);
  const opId = `op-${Date.now().toString(36).slice(-4)}`;

  if (pendingAction.kind === "create-worktree") {
    const cleanName = (inputName || pendingAction.defaultName).trim();
    const wtPath = `F:\\hlhaya_porta-worktrees\\${cleanName}`;
    return {
      nextSnapshot: {
        ...snapshot,
        branches: [
          ...snapshot.branches,
          {
            name: `trial/${cleanName}`,
            kind: "experiment",
            headSha: pendingAction.targetSha,
            isCurrent: false,
            worktreePath: wtPath,
          },
        ],
      },
      ledgerEntry: {
        id: opId,
        action: "create-worktree",
        summary: `从 ${pendingAction.targetSha.slice(0, 7)} 创建独立试验工作树 ${wtPath}`,
        beforeBranch: snapshot.currentBranch,
        beforeHead: snapshot.headSha,
        afterBranch: snapshot.currentBranch,
        afterHead: snapshot.headSha,
        worktreePath: wtPath,
        createdAt: nowTime,
      },
      notice: `已就绪独立试验目录 ${wtPath}，主仓当前工作文件未受影响。`,
    };
  }

  if (pendingAction.kind === "create-branch") {
    const branchName = (inputName || pendingAction.defaultName).trim();
    return {
      nextSnapshot: {
        ...snapshot,
        branches: [
          ...snapshot.branches,
          { name: branchName, kind: "experiment", headSha: pendingAction.targetSha, isCurrent: false },
        ],
        nodes: snapshot.nodes.map((n) =>
          n.sha === pendingAction.targetSha ? { ...n, refs: [...n.refs, branchName] } : n,
        ),
      },
      ledgerEntry: {
        id: opId,
        action: "create-branch",
        summary: `在存档 ${pendingAction.targetSha.slice(0, 7)} 新建分支 ${branchName}`,
        beforeBranch: snapshot.currentBranch,
        beforeHead: snapshot.headSha,
        afterBranch: snapshot.currentBranch,
        afterHead: snapshot.headSha,
        createdAt: nowTime,
      },
      notice: `已在 ${pendingAction.targetSha.slice(0, 7)} 创建分支 ${branchName}（未切换当前工作文件）。`,
    };
  }

  if (pendingAction.kind === "switch-branch") {
    if (snapshot.guard.blocksBranchCheckoutOrReset) return null;
    return {
      nextSnapshot: {
        ...snapshot,
        currentBranch: pendingAction.branchName,
        headSha: pendingAction.targetSha,
        guard: { ...snapshot.guard, observedHeadSha: pendingAction.targetSha },
        branches: snapshot.branches.map((b) => ({
          ...b,
          isCurrent: b.name === pendingAction.branchName,
        })),
        nodes: snapshot.nodes.map((n) => ({ ...n, isHead: n.sha === pendingAction.targetSha })),
      },
      nextSelectedSha: pendingAction.targetSha,
      ledgerEntry: {
        id: opId,
        action: "switch-branch",
        summary: `切换工作分支至 ${pendingAction.branchName}`,
        beforeBranch: snapshot.currentBranch,
        beforeHead: snapshot.headSha,
        afterBranch: pendingAction.branchName,
        afterHead: pendingAction.targetSha,
        createdAt: nowTime,
      },
      notice: `已切换当前分支至 ${pendingAction.branchName} (${pendingAction.targetSha.slice(0, 7)})。`,
    };
  }

  if (snapshot.guard.blocksBranchCheckoutOrReset) return null;
  const newSha = `r${Math.random().toString(16).slice(2, 8)}`;
  const target = snapshot.nodes.find((n) => n.sha === pendingAction.targetSha);
  const restoreNode = {
    sha: newSha,
    shortSha: newSha,
    parents: [snapshot.headSha],
    subject: `restore，repo，huifu dao cundang ${pendingAction.targetSha.slice(0, 7)}`,
    authorName: "Harly",
    authoredAt: `2026-12-03 ${nowTime.slice(0, 5)}`,
    refs: [`HEAD -> ${snapshot.currentBranch}`],
    isHead: true,
  };
  return {
    nextSnapshot: {
      ...snapshot,
      headSha: newSha,
      guard: { ...snapshot.guard, observedHeadSha: newSha },
      branches: snapshot.branches.map((b) =>
        b.name === snapshot.currentBranch ? { ...b, headSha: newSha } : b,
      ),
      nodes: [
        restoreNode,
        ...snapshot.nodes.map((n) => ({
          ...n,
          isHead: false,
          refs: n.refs.filter((r) => !r.startsWith("HEAD ->")),
        })),
      ],
    },
    addedDetail: {
      sha: newSha,
      body: `保留全部中间历史，以新提交方式将内容恢复至存档 ${pendingAction.targetSha}（${target?.subject ?? ""}）。恢复前位置已记入操作账本（${snapshot.headSha}）。`,
      files: [
        {
          path: "RESTORE_SUMMARY",
          status: "modified",
          additions: 1,
          deletions: 1,
          hunks: [
            "@@ -1 +1 @@",
            `-HEAD_SNAPSHOT=${snapshot.headSha}`,
            `+RESTORED_FROM=${pendingAction.targetSha}`,
          ],
        },
      ],
    },
    nextSelectedSha: newSha,
    ledgerEntry: {
      id: opId,
      action: "restore-save",
      summary: `保留历史恢复到存档 ${pendingAction.targetSha.slice(0, 7)}，生成新提交 ${newSha}`,
      beforeBranch: snapshot.currentBranch,
      beforeHead: snapshot.headSha,
      afterBranch: snapshot.currentBranch,
      afterHead: newSha,
      createdAt: nowTime,
    },
    notice: `已生成新提交 ${newSha} 恢复至目标存档，原历史链完整保留。`,
  };
}
