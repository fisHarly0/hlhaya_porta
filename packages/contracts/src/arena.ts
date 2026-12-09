/**
 * 031 · 对话多模同屏竞技场（Arena）、高阶世界书评估、逐块 Diff Hunk 与网关缓存省钱热力契约
 */

export interface DepthInjectedMessage {
  role: "system" | "user" | "assistant";
  depth: number;
  content: string;
}

export interface TurnPromptContext {
  systemPrefix?: string;
  depthInjections?: DepthInjectedMessage[];
  assistantPrefill?: string;
  temperature?: number;
}

export interface ArenaTurnRequest {
  sessionId: string;
  clientTurnId: string;
  text: string;
  models: string[];
  preferredChannelIds?: Record<string, string>;
  enableReasoning?: boolean;
  promptContext?: TurnPromptContext;
  enableTools?: boolean;
}

export interface ArenaCandidateState {
  runId: string;
  assistantMessageId: string;
  model: string;
  channelId?: string;
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  text: string;
  ttftMs?: number;
  costUsd?: number;
  toolSteps?: number;
  selectedInArena: boolean;
  error?: string;
}

export interface ArenaGroupSummary {
  arenaGroupId: string;
  sessionId: string;
  userMessageId: string;
  promptText: string;
  winnerMessageId?: string;
  candidates: ArenaCandidateState[];
  createdAt: string;
}

export type ArenaStreamEvent =
  | { type: "snapshot"; group: ArenaGroupSummary }
  | {
      type: "candidate_delta";
      arenaGroupId: string;
      runId: string;
      assistantMessageId: string;
      model: string;
      delta: string;
      ttftMs?: number;
    }
  | {
      type: "candidate_reset";
      arenaGroupId: string;
      runId: string;
      assistantMessageId: string;
    }
  | {
      type: "candidate_tool";
      arenaGroupId: string;
      runId: string;
      assistantMessageId: string;
      toolName: string;
      status: "started" | "completed" | "failed";
      summary: string;
    }
  | {
      type: "candidate_done";
      arenaGroupId: string;
      candidate: ArenaCandidateState;
    }
  | { type: "group_done"; group: ArenaGroupSummary };

export interface LorebookInjectedBlock {
  entryId: string;
  title: string;
  position: "before_char" | "after_char" | "at_depth";
  depth: number;
  content: string;
  estimatedTokens: number;
}

export interface LorebookEvaluationResult {
  matchedEntryIds: string[];
  droppedByBudgetIds: string[];
  regexFallbackEntryIds: string[];
  totalEstimatedTokens: number;
  beforeCharBlocks: LorebookInjectedBlock[];
  afterCharBlocks: LorebookInjectedBlock[];
  depthBlocks: LorebookInjectedBlock[];
  authorsNoteBlock?: { depth: number; content: string };
}

export interface DiffHunkItem {
  id: string;
  header: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  contextBefore: string[];
  removedLines: string[];
  addedLines: string[];
  contextAfter: string[];
}

export interface DailyCacheSavingsPoint {
  date: string;
  calls: number;
  totalInputTokens: number;
  cachedInputTokens: number;
  cacheHitRatio: number;
  actualCostUsd: number;
  savedUsd: number;
}

export interface CacheSavingsSummary {
  days: number;
  totalCalls: number;
  totalActualCostUsd: number;
  totalSavedUsd: number;
  overallCacheHitRatio: number;
  points: DailyCacheSavingsPoint[];
}
