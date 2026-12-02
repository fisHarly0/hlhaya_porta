import type { ApprovalRequest } from "./capability.js";
import type { MediaJobRecord } from "./media.js";
import type { ChatMessage } from "./relay.js";

export type RunStatus = "idle" | "running" | "waiting_approval" | "completed" | "failed" | "cancelled";

export interface SessionSummary {
  id: string;
  title: string;
  workspacePath?: string;
  model: string;
  runStatus: RunStatus;
  updatedAt: string;
}

export interface SessionDetail extends SessionSummary {
  createdAt: string;
  messages: ChatMessage[];
  pendingApprovals: ApprovalRequest[];
  mediaJobs: MediaJobRecord[];
}

export type DaemonEvent =
  | { sequence: number; at: string; type: "run_started"; sessionId: string; runId: string }
  | { sequence: number; at: string; type: "reasoning_delta"; sessionId: string; runId: string; delta: string }
  | { sequence: number; at: string; type: "text_delta"; sessionId: string; runId: string; delta: string }
  | { sequence: number; at: string; type: "tool_activity"; sessionId: string; runId: string; toolName: string; status: "started" | "completed" | "failed"; summary: string }
  | { sequence: number; at: string; type: "approval_requested"; sessionId: string; runId: string; approval: ApprovalRequest }
  | { sequence: number; at: string; type: "media_job_updated"; sessionId?: string; job: MediaJobRecord }
  | { sequence: number; at: string; type: "run_finished"; sessionId: string; runId: string; status: RunStatus; error?: string };
