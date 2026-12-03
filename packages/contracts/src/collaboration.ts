/** 单棵已授权工作树上的任务。策略快照单独保存，历史派单不会跟随界面修改。 */
export type NativeCapability = 'code' | 'review' | 'image' | 'video';
export interface NativeTarget {
  billingFingerprint?: string;
  channelId: string;
  model: string;
}
export type NativeMaterial =
  | { kind: 'file' | 'selection'; path: string; expectedSha256: string; startLine?: number; endLine?: number }
  | { kind: 'diff' | 'check'; sourceStepId: string }
  | { kind: 'asset'; assetId: string; expectedSha256: string; role: 'first_frame' }
  | { kind: 'output'; sourceStepId: string; role: 'first_frame' };
export interface NativeStep {
  id: string;
  capability: NativeCapability;
  /** 有序、封闭的目的地。材料授权针对该步列出的每个目的地。 */
  targets: NativeTarget[];
  materials: NativeMaterial[];
  maxCalls: number;
  width?: number;
  height?: number;
  seconds?: number;
}
export interface NativeTaskSpec {
  requestId: string;
  sessionId: string;
  instruction: string;
  writableDirs: string[];
  checks: string[];
  contractPaths: string[];
  maxCalls: number;
  expiresAt: string;
  steps: NativeStep[];
}
export interface NativeCatalog {
  targets: (NativeTarget & { capability: NativeCapability })[];
  checks: string[];
}
export type NativeTaskAction =
  | { kind: 'start' | 'query' | 'revoke' | 'accept'; specRev: number }
  | { kind: 'rework'; specRev: number; feedbackAttemptId?: string }
  | { kind: 'reconcile'; specRev: number; reason: string }
  | { kind: 'revise'; specRev: number; spec: NativeTaskSpec }
  | { kind: 'ack'; specRev: number; role: 'executor' | 'reviewer' };
export type NativeStatus =
  | 'ready'
  | 'running'
  | 'needs_rework'
  | 'paused'
  | 'submit_uncertain'
  | 'dispatch_uncertain'
  | 'passed'
  | 'stale'
  | 'revoked'
  | 'accepted';
/** 媒体作业在任务卡上的可公开字段，原始材料只在授权派发时组装。 */
export type NativeMediaJob = Pick<
  import('./media.js').MediaJobRecord,
  | 'jobId'
  | 'idempotencyKey'
  | 'requestHash'
  | 'channelId'
  | 'kind'
  | 'status'
  | 'cancelState'
  | 'remoteTaskId'
  | 'references'
>;
export interface NativeAttempt {
  upstreamModel?: string;
  outboundChannel?: string;
  mediaJob?: NativeMediaJob;
  id: string;
  stepId: string;
  attempt: number;
  childRunId: string;
  instanceId: string;
  boundSpecRev: number;
  target: NativeTarget;
  status: string;
  idempotencyKey: string;
  sourceJobId?: string;
  assetId?: string;
  sha256?: string;
  reportedModel?: string;
  reason?: string;
  checks?: { id: string; exitCode: number }[];
  changedFiles?: { relativePath: string; sha256: string | null }[];
}
export interface NativeDelivery {
  specRev: number;
  baseCommit: string;
  deliveryCommit: string;
  contractSha256: string;
  workspaceSha256: string;
  attemptId: string;
  verdict: 'pass' | 'rework';
  reason: string;
}
export interface NativeAudit {
  seq: number;
  at: string;
  event: string;
  stepId?: string;
  attemptId?: string;
  details: Record<string, unknown>;
  prevHash: string;
  hash: string;
}
export interface NativeTask {
  id: string;
  specRev: number;
  spec: NativeTaskSpec;
  status: NativeStatus;
  reason?: string;
  ackSpecRev: { executor: number; reviewer: number };
  budget: { limit: number; held: number; spent: number };
  attempts: NativeAttempt[];
  deliveries: NativeDelivery[];
  audit: NativeAudit[];
}
