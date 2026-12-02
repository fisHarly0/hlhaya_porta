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

export interface QueuedInputItem {
  id: string;
  text: string;
  createdAt: string;
  /** true 表示立即插入正在运行的回合，false 表示等当前回合结束后执行 */
  sendNow: boolean;
}

export interface SessionSummary {
  id: string;
  title: string;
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
  queuedInputs: QueuedInputItem[];
  pendingApprovals: ApprovalRequest[];
  mediaJobs: MediaJobRecord[];
}

export interface ConversationTreeNode {
  sessionId: string;
  title: string;
  parentSessionId?: string;
  forkedFromMessageId?: string;
  messageCount: number;
  runStatus: RunStatus;
  updatedAt: string;
}

export interface RewindRequest {
  sessionId: string;
  targetMessageId: string;
  /** files-only 仅撤回该点之后的文件改动；fork-from-here 从该点分叉出新会话 */
  mode: "files-only" | "fork-from-here";
}

export type DaemonEvent =
  | { sequence: number; at: string; type: "run_started"; sessionId: string; runId: string }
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
    }
  | { sequence: number; at: string; type: "approval_requested"; sessionId: string; runId: string; approval: ApprovalRequest }
  | { sequence: number; at: string; type: "media_job_updated"; sessionId?: string; job: MediaJobRecord }
  | { sequence: number; at: string; type: "run_finished"; sessionId: string; runId: string; status: RunStatus; error?: string };
