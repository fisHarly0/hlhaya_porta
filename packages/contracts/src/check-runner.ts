import type { WorkspaceSelection } from "./workspace-files.js";

export type CheckProfileSource = "host" | "workspace";

export interface CheckProfileSummary {
  id: string;
  label: string;
  program: string;
  args: string[];
  timeoutMs: number;
  source: CheckProfileSource;
}

export interface RegisterCheckProfileInput {
  id: string;
  label: string;
  program: string;
  args: string[];
  timeoutMs?: number;
}

export type CheckRunStatus = "running" | "passed" | "failed" | "cancelled" | "timed_out";

export interface CheckDiagnosticLocation {
  relativePath: string;
  line: number;
  column?: number;
  label: string;
  message?: string;
}

export interface CheckRunSnapshot {
  runId: string;
  workspaceId: string;
  profileId: string;
  profileLabel: string;
  status: CheckRunStatus;
  startedAt: string;
  finishedAt?: string;
  durationMs: number;
  exitCode: number | null;
  output: string;
  truncated: boolean;
  locations: CheckDiagnosticLocation[];
}

export interface WorkspaceChecksState {
  profiles: CheckProfileSummary[];
  runs: CheckRunSnapshot[];
}

export interface CheckFailureHandoff {
  runId: string;
  workspaceId: string;
  workspaceRoot: string;
  profileLabel: string;
  promptText: string;
  selections: WorkspaceSelection[];
}
