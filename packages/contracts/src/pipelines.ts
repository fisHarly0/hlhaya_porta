export type PipelineStageKind = 'plan' | 'code' | 'check' | 'review' | 'summary';
export type PipelineStatus = 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';

export interface PipelineModelPin {
  channelId: string;
  model: string;
}

export interface PipelineStageState {
  kind: PipelineStageKind;
  label: string;
  status: 'pending' | 'running' | 'passed' | 'rework' | 'failed';
  attempts: number;
  summary?: string;
  updatedAt?: string;
}

export interface CreatePipelineInput {
  sessionId: string;
  title: string;
  instruction: string;
  targetFiles: string[];
  contractPaths: string[];
  checkProfileId: string;
  planner: PipelineModelPin;
  coder: PipelineModelPin;
  reviewer: PipelineModelPin;
  maxReworks?: number;
  maxCallsBudget?: number;
  maxCostUsd?: number;
}

export interface PipelineRunRecord {
  id: string;
  sessionId: string;
  workspaceId: string;
  title: string;
  instruction: string;
  status: PipelineStatus;
  reason?: string;
  reworkCount: number;
  maxReworks: number;
  callsSpent: number;
  maxCallsBudget: number;
  knownCostUsd: number;
  unknownUsageCount: number;
  maxCostUsd?: number;
  baseCommit?: string;
  contractSha256: string;
  deliverySha256?: string;
  stages: PipelineStageState[];
  logs: Array<{ at: string; stage: PipelineStageKind; round: number; detail: string }>;
  createdAt: string;
  updatedAt: string;
}

export interface EvalCandidateSpec {
  label: string;
  channelId?: string;
  model: string;
}

export interface EvalCaseSpec {
  id: string;
  prompt: string;
  mustInclude?: string[];
  expectJsonKeys?: string[];
}

export interface RunEvalInput {
  title: string;
  candidateA: EvalCandidateSpec;
  candidateB: EvalCandidateSpec;
  cases: EvalCaseSpec[];
}

export interface EvalCandidateMetrics {
  label: string;
  target: string;
  passedCases: number;
  totalCases: number;
  passRate: number;
  avgLatencyMs: number;
  avgTtftMs: number | null;
  cacheHitRatio: number | null;
  knownCostUsd: number | null;
  unknownUsageCount: number;
  caseDetails: Array<{
    caseId: string;
    passed: boolean;
    latencyMs: number;
    outputPreview: string;
    failureReason?: string;
  }>;
}

export interface EvalRunReport {
  id: string;
  title: string;
  candidateA: EvalCandidateMetrics;
  candidateB: EvalCandidateMetrics;
  createdAt: string;
}
