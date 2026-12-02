/**
 * Git 存档可视化契约（对齐 F:\gitviz 的宿主无关数据模型）
 * 核心不变量：节点必须对应真实提交，预览绝不修改工作区，存在未提交改动时禁止切换/恢复。
 */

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
  isClean: boolean;
  stagedCount: number;
  unstagedCount: number;
  untrackedCount: number;
  /** 为 true 时前端必须禁止切换或恢复操作并提示用户先处理工作区 */
  blocksCheckoutOrRestore: boolean;
}

export interface GitGraphSnapshot {
  repoRoot: string;
  currentBranch: string;
  headSha: string;
  guard: GitWorkspaceGuard;
  branches: GitBranchLine[];
  nodes: GitSaveNode[];
  hasMore: boolean;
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
