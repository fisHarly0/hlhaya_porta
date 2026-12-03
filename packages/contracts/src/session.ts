import type { ApprovalRequest } from "./capability.js";
import type { MediaJobRecord } from "./media.js";
import type { ChatMessage } from "./relay.js";

export type RunStatus =
  | "idle"
  | "running"
  | "waiting_approval"
  | "interrupted"
  | "completed"
  | "failed"
  | "cancelled";

/**
 * 会话来源标识：除原生会话外，支持导入本机外部 CLI 历史用于统一可视化复盘（参考 cc-switch session_manager）
 */
export type SessionOrigin =
  | "native"
  | "codex"
  | "claude-code"
  | "gemini-cli"
  | "opencode"
  | "antigravity";

export interface QueuedInputItem {
  id: string;
  text: string;
  createdAt: string;
  /** true 表示立即插入正在运行的回合，false 表示等当前回合结束后执行 */
  sendNow: boolean;
}

/**
 * 安全上下文压缩策略（防御压缩后安全红线静默丢失 Governance Decay）：
 * pinnedInvariantRefs 指向的规则块（AGENTS.md 红线、生效中的记忆约束、工作区边界）严禁参与摘要删减。
 */
export interface CompactionPolicy {
  triggerInputTokens: number;
  keepRecentTurns: number;
  pinnedInvariantRefs: string[];
}

export interface CompactionRecord {
  id: string;
  sessionId: string;
  compactedUpToMessageId: string;
  summaryMarkdown: string;
  savedTokensEstimate?: number;
  createdAt: string;
}

export interface SessionSummary {
  id: string;
  title: string;
  origin: SessionOrigin;
  workspacePath?: string;
  model: string;
  runStatus: RunStatus;
  /** 会话分叉谱系（借鉴 cccodroid Fork / Rewind 历史可视化） */
  parentSessionId?: string;
  forkedFromMessageId?: string;
  /** 非空表示位于回收站，支持 30 天内恢复 */
  deletedAt?: string;
  updatedAt: string;
}

export interface SessionDetail extends SessionSummary {
  createdAt: string;
  messages: ChatMessage[];
  compactions: CompactionRecord[];
  queuedInputs: QueuedInputItem[];
  pendingApprovals: ApprovalRequest[];
  mediaJobs: MediaJobRecord[];
}

export interface ConversationTreeNode {
  sessionId: string;
  title: string;
  origin: SessionOrigin;
  parentSessionId?: string;
  forkedFromMessageId?: string;
  messageCount: number;
  runStatus: RunStatus;
  updatedAt: string;
}

export interface RewindRequest {
  sessionId: string;
  targetMessageId: string;
  /**
   * files-only 仅按 FileSnapshotRecord 前像撤回文件（执行前须检查 GitWorkspaceGuard 未冲突）；
   * fork-from-here 从该点分叉出新会话，保留原会话不动。
   */
  mode: "files-only" | "fork-from-here";
}

export type DaemonEvent =
  | { sequence: number; at: string; type: "run_started"; sessionId: string; runId: string }
  | { sequence: number; at: string; type: "stream_reset"; sessionId: string; runId: string; reason: string }
  | { sequence: number; at: string; type: "reasoning_delta"; sessionId: string; runId: string; delta: string }
  | { sequence: number; at: string; type: "text_delta"; sessionId: string; runId: string; delta: string }
  | {
      sequence: number;
      at: string;
      type: "tool_activity";
      sessionId: string;
      runId: string;
      toolName: string;
      status: "started" | "completed" | "failed";
      summary: string;
      anchors?: string[];
    }
  | { sequence: number; at: string; type: "approval_requested"; sessionId: string; runId: string; approval: ApprovalRequest }
  | { sequence: number; at: string; type: "compaction_completed"; sessionId: string; compaction: CompactionRecord }
  | { sequence: number; at: string; type: "media_job_updated"; sessionId?: string; job: MediaJobRecord }
  | { sequence: number; at: string; type: "run_finished"; sessionId: string; runId: string; status: RunStatus; error?: string };
