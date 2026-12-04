import type { ChatMessage } from "./relay.js";

export type SessionLifecycleCommand =
  | { action: "rename"; title: string }
  | { action: "pin"; pinned: boolean }
  | { action: "trash" }
  | { action: "restore" }
  | { action: "purge" };

export interface SessionSearchHit {
  sessionId: string;
  sessionTitle: string;
  workspacePath?: string;
  messageId?: string;
  ordinal?: number;
  matchedIn: "title" | "message";
  snippet: string;
  updatedAt: string;
}

export interface CompactSessionRequest {
  upToMessageId?: string;
  customSummary?: string;
  operationId?: string;
}

export interface BranchSideMetrics {
  sessionId: string;
  title: string;
  model: string;
  turns: ChatMessage[];
  runCount: number;
  totalDurationMs: number;
  knownInputTokens: number;
  knownOutputTokens: number;
  unknownUsageRuns: number;
}

export interface BranchCompareView {
  leftSessionId: string;
  rightSessionId: string;
  commonAncestorSessionId: string;
  forkMessageId?: string;
  forkOrdinal: number;
  left: BranchSideMetrics;
  right: BranchSideMetrics;
}
