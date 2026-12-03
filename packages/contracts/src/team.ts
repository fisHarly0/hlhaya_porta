import type { NativeTarget, NativeStatus, NativeDelivery } from './collaboration.js';
export type TeamRole = 'engineering' | 'ui';
export interface TeamSlot {
  sessionId: string;
  writablePaths: string[];
  writableGlobs: string[];
  requestedPaths: string[];
  writer: NativeTarget;
  reviewer: NativeTarget;
  checks: string[];
}
export interface TeamSpec {
  requestId: string;
  sessionId: string;
  title: string;
  instruction: string;
  contractPaths: string[];
  expiresAt: string;
  maxCalls: number;
  slots: Record<TeamRole, TeamSlot>;
  owners: { path: string; ownerRole: TeamRole }[];
}
export interface CrossWorktreeRequest {
  id: string;
  from: TeamRole;
  to: TeamRole;
  contractPath: string;
  expectedSha256: string;
  description: string;
  specRev: number;
  status: 'open' | 'acknowledged' | 'fulfilled' | 'superseded';
}
export interface TeamRun {
  id: string;
  role: TeamRole;
  boundSpecRev: number;
  startedContractSha256: string;
  workspaceId: string;
  state: NativeStatus;
  pendingSettlement: boolean;
  feedback?: {
    attemptId: string;
    files: { relativePath: string; sha256: string | null }[];
    targets: NativeTarget[];
    reason: string;
  };
  reason?: string;
  deliveryCommit?: string;
  deliveredContractSha256?: string;
  delivery?: NativeDelivery;
  checks: { id: string; exitCode: number }[];
}
export interface TeamCard {
  id: string;
  specRev: number;
  spec: TeamSpec;
  status: NativeStatus;
  acks: Record<TeamRole, { specRev: number; at: string }>;
  conflicts: { path: string; roles: TeamRole[] }[];
  blockers: { role?: TeamRole; code: string }[];
  runs: TeamRun[];
  requests: CrossWorktreeRequest[];
  budget: { limit: number; held: number; spent: number };
}
export type TeamAction =
  | { kind: 'start' | 'accept' | 'revoke'; specRev: number }
  | { kind: 'ack' | 'cancel'; specRev: number; role: TeamRole }
  | { kind: 'run'; specRev: number; role: TeamRole; feedbackAttemptId?: string }
  | { kind: 'revise'; specRev: number; spec: TeamSpec; inFlight: 'finish' | 'cancel' }
  | {
      kind: 'request';
      specRev: number;
      from: TeamRole;
      to: TeamRole;
      contractPath: string;
      expectedSha256: string;
      description: string;
    }
  | { kind: 'requestStatus'; specRev: number; requestId: string; status: 'acknowledged' | 'fulfilled' }
  | { kind: 'reconcile'; specRev: number; runId: string; reason: string };
export interface CollaborationOverviewRow {
  id: string;
  kind: 'single' | 'team';
  pendingSettlement?: boolean;
  sessionId: string;
  title: string;
  status: NativeStatus;
  workspaceIds: string[];
  deliveries: { workspaceId: string; role?: TeamRole; runId?: string; sha: string; specRev: number }[];
}
export interface OverviewQuery {
  query?: string;
  status?: string;
  workspaceId?: string;
}
