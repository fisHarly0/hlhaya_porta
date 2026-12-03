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
  supersededById?: string;
  recordedAt: string;
  updatedAt: string;
}

/**
 * 工作区记忆装配策略：
 * 当 mode === "client-isolated"（接单/客户交付仓）时，类型层面直接禁止开启个人全局偏好注入，防止配置互相矛盾。
 */
export type WorkspaceMemoryPolicy =
  | {
      repoRoot: string;
      mode: "client-isolated";
      loadRepoMemory: boolean;
    }
  | {
      repoRoot: string;
      mode: "personal";
      loadGlobalUserPreferences: boolean;
      loadRepoMemory: boolean;
    };
