/**
 * 三层显式记忆与防串味契约（结合 Hermes、LongMemEval、Mem2ActBench 与本地工作空间评审）
 * 核心约束：
 * 1. 显式区分全局用户偏好（USER.md）、单仓工程经验（MEMORY.md）与会话临时笔记；
 * 2. 每条项目记忆必须带来源会话、仓库/分支/提交范围与状态（active / stale / revoked），支持更正覆盖；
 * 3. 开启接单客户隔离（clientProjectIsolated）的工作区禁止注入个人全局口癖与非公开偏好。
 */

export type MemoryScope = "global-user" | "repo" | "session";

export type MemoryCategory =
  | "preference"
  | "environment"
  | "decision"
  | "failed-attempt"
  | "constraint";

export type MemoryStatus = "active" | "stale" | "revoked";

export interface MemoryItem {
  id: string;
  scope: MemoryScope;
  category: MemoryCategory;
  content: string;
  repoRoot?: string;
  branch?: string;
  commitSha?: string;
  sourceSessionId?: string;
  status: MemoryStatus;
  /** 被哪条新记忆替代（处理“用户后来改口”而不留幽灵旧规矩） */
  supersededById?: string;
  recordedAt: string;
  updatedAt: string;
}

export interface WorkspaceMemoryPolicy {
  repoRoot: string;
  /** 接单/客户交付仓设为 true，阻断个人全局文风或无关项目记忆混入 */
  clientProjectIsolated: boolean;
  loadGlobalUserPreferences: boolean;
  loadRepoMemory: boolean;
}
