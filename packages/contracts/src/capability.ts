export type CapabilityRiskLevel =
  | "read"
  | "write-proposal"
  | "exec-approval"
  | "network"
  | "media-paid";

export type CapabilitySource =
  | "builtin"
  | "mcp"
  | "skill"
  | "media-channel"
  | "plugin";

export interface CapabilityDescriptor {
  id: string;
  name: string;
  description: string;
  source: CapabilitySource;
  riskLevel: CapabilityRiskLevel;
  inputSchema: Record<string, unknown>;
  enabled: boolean;
}

export type ApprovalStatus = "pending" | "approved" | "rejected" | "applied" | "failed";

export interface ApprovalRequest {
  id: string;
  sessionId: string;
  runId: string;
  kind: "file-diff" | "shell-exec" | "media-paid" | "mcp-action";
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  status: ApprovalStatus;
  createdAt: string;
  resolvedAt?: string;
}
