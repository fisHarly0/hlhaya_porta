export type GitLineKind = "main" | "experiment" | "other";

export interface GitSaveNode {
  sha: string;
  shortSha: string;
  parents: string[];
  subject: string;
  authorName: string;
  authoredAt: string;
  refs: string[];
  isHead: boolean;
}

export interface GitBranchLine {
  name: string;
  kind: GitLineKind;
  headSha: string;
  isCurrent: boolean;
  worktreePath?: string;
}

export interface GitWorkspaceGuard {
  observedHeadSha: string;
  isClean: boolean;
  stagedCount: number;
  unstagedCount: number;
  untrackedCount: number;
  /** 切换分支或回滚历史提交时若存在未提交改动则阻断；单回合自身 FileSnapshotRecord 校验通过的 Rewind 由服务端单独复核后像哈希 */
  blocksBranchCheckoutOrReset: boolean;
}

export interface GitGraphSnapshot {
  repoRoot: string;
  /** 仓库当前引用状态指纹，对齐 gitviz 分页一致性校验 */
  revision: string;
  currentBranch: string;
  headSha: string;
  guard: GitWorkspaceGuard;
  branches: GitBranchLine[];
  nodes: GitSaveNode[];
  hasMore: boolean;
  nextCursor?: string;
}

export interface GitChangedFile {
  path: string;
  status: "added" | "modified" | "deleted" | "renamed";
  additions: number;
  deletions: number;
}

export interface GitCommitDetail {
  node: GitSaveNode;
  body: string;
  files: GitChangedFile[];
}
