import type { ApprovalRequest } from "./capability.js";
import type { MediaJobRecord } from "./media.js";
import type { ChatMessage, ModelFinishReason } from "./relay.js";

export type RunStatus =
  | "idle"
  | "running"
  | "waiting_approval"
  | "interrupted"
  | "completed"
  | "failed"
  | "cancelled";

export type SessionOrigin =
  | "native"
  | "codex"
  | "claude-code"
  | "gemini-cli"
  | "opencode"
  | "antigravity";

export interface QueuedInputItem {
  id: string;
  clientTurnId: string;
  text: string;
  createdAt: string;
  /** true 表示在下一次模型调用边界优先插入，false 表示等当前 Run 结束后顺序执行 */
  sendNow: boolean;
  held: boolean;
  state: "queued" | "consumed" | "deleted";
  runId?: string;
}

export interface CompactionPolicy {
  triggerInputTokens: number;
  keepRecentTurns: number;
  pinnedInvariantRefs: string[];
}

export interface CompactionRecord {
  id: string;
  sessionId: string;
  compactedUpToMessageId: string;
  fromOrdinal?: number;
  toOrdinal?: number;
  summarySha256?: string;
  summaryMarkdown: string;
  savedTokensEstimate?: number;
  createdAt: string;
}

/**
 * 持久化回合运行实体（RunRecord）：
 * - 同一 sessionId 任一时刻至多一个处于 running / waiting_approval 的活动 Run；
 * - (sessionId, clientTurnId) 唯一绑定幂等：同键同摘要返回原 Run，同键异摘要返回 409 IDEMPOTENCY_CONFLICT；
 * - Daemon 启动恢复时，所有遗留的 running / waiting_approval Run 统一转为 interrupted。
 */
export interface RunRecord {
  engine?: "porta-native" | "codex-app-server";
  runId: string;
  sessionId: string;
  clientTurnId: string;
  requestHash: string;
  model: string;
  userMessageId: string;
  assistantMessageId: string;
  status: Exclude<RunStatus, "idle">;
  finishReason?: ModelFinishReason;
  lastEventSequence: number;
  errorCode?: string;
  errorMessage?: string;
  startedAt: string;
  finishedAt?: string;
}

export interface CreateSessionRequest {
  title?: string;
  model?: string;
  /** 仅作为会话元数据。文件访问授权由能力总线独立判断。 */
  workspacePath?: string;
}

export interface CreateTurnRequest {
  engine?: "porta-native" | "codex-app-server";
  billingFingerprint?: string;
  selections?: import("./workspace-files.js").WorkspaceSelection[];
  gitContexts?: import("./context-engine.js").GitContextTarget[];
  images?: import("./multimodal.js").ChatImageAttachment[];
  documents?: import("./multimodal.js").ChatDocAttachment[];
  useKnowledgeVault?: boolean;
  promptContext?: import("./arena.js").TurnPromptContext;
  /** 客户端生成的幂等键（UUID），网络抖动重发时必须复用同一键 */
  clientTurnId: string;
  text: string;
  model?: string;
  preferredChannelId?: string;
  enableReasoning?: boolean;
  /** 原生工具循环最大步数（1..40，默认 32） */
  maxSteps?: number;
}

export interface EditMessageRequest {
  text: string;
}

export interface SwipeMessageRequest {
  action: "prev" | "next" | "select" | "regenerate";
  index?: number;
  model?: string;
  promptContext?: import("./arena.js").TurnPromptContext;
}

export interface TurnAcceptedResponse {
  run: RunRecord;
  /** true 表示命中幂等重发，直接返回既有 Run 而未重复触发上游调用 */
  deduplicated: boolean;
}

export interface ForkSessionRequest {
  /** 必须属于父会话且 commitState === "committed"；分叉后的子会话包含该目标消息及之前所有已提交消息 */
  fromMessageId: string;
  title?: string;
}

export interface SessionSummary {
  workspaceId?: string;
  id: string;
  title: string;
  origin: SessionOrigin;
  workspacePath?: string;
  model: string;
  runStatus: RunStatus;
  /** 当前活动中的 Run ID（空闲或已终态时为空） */
  activeRunId?: string;
  parentSessionId?: string;
  forkedFromMessageId?: string;
  pinnedAt?: string;
  deletedAt?: string;
  updatedAt: string;
}

export interface SessionDetail extends SessionSummary {
  createdAt: string;
  messages: ChatMessage[];
  runs: RunRecord[];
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
  activeRunId?: string;
  pinnedAt?: string;
  deletedAt?: string;
  updatedAt: string;
}

export interface RewindRequest {
  sessionId: string;
  targetMessageId: string;
  mode: "files-only" | "fork-from-here";
}

/**
 * Run 级 SSE 事件流（GET /api/runs/:runId/events）：
 * - sequence 在单个 runId 范围内从 1 单调递增；
 * - 001 首单断线重连后客户端先调 GET /api/runs/:runId 与会话详情获取权威快照，运行中可继续订阅实时后续帧。
 */
export type DaemonEvent =
  | { sequence: number; at: string; type: "model_step_started"; sessionId: string; runId: string; messageId: string; step: number }
  | {
      sequence: number;
      at: string;
      type: "run_started";
      sessionId: string;
      runId: string;
      userMessageId: string;
      assistantMessageId: string;
    }
  | {
      sequence: number;
      at: string;
      type: "channel_switched";
      sessionId: string;
      runId: string;
      fromChannelId?: string;
      toChannelId: string;
      attempt: number;
      reason?: string;
    }
  | {
      sequence: number;
      at: string;
      type: "stream_reset";
      sessionId: string;
      runId: string;
      messageId: string;
      reason: string;
    }
  | {
      sequence: number;
      at: string;
      type: "reasoning_delta";
      sessionId: string;
      runId: string;
      messageId: string;
      delta: string;
    }
  | {
      sequence: number;
      at: string;
      type: "text_delta";
      sessionId: string;
      runId: string;
      messageId: string;
      delta: string;
    }
  | {
      sequence: number;
      at: string;
      type: "tool_activity";
      sessionId: string;
      runId: string;
      messageId: string;
      toolCallId: string;
      toolName: string;
      status: "requested" | "started" | "completed" | "failed";
      summary: string;
      anchors?: string[];
    }
  | {
      sequence: number;
      at: string;
      type: "approval_requested";
      sessionId: string;
      runId: string;
      approval: ApprovalRequest;
    }
  | {
      sequence: number;
      at: string;
      type: "compaction_completed";
      sessionId: string;
      compaction: CompactionRecord;
    }
  | {
      sequence: number;
      at: string;
      type: "media_job_updated";
      sessionId?: string;
      job: MediaJobRecord;
    }
  | {
      sequence: number;
      at: string;
      type: "run_finished";
      sessionId: string;
      runId: string;
      messageId: string;
      status: Exclude<RunStatus, "idle" | "running" | "waiting_approval">;
      finishReason?: ModelFinishReason;
      errorCode?: string;
      error?: string;
    };
