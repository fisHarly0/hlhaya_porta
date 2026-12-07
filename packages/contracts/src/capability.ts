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

export type CapabilityLoadingMode = "eager" | "deferred";

export interface CapabilityDescriptor {
  id: string;
  name: string;
  oneLineSummary: string;
  description: string;
  source: CapabilitySource;
  riskLevel: CapabilityRiskLevel;
  loadingMode: CapabilityLoadingMode;
  inputSchema: Record<string, unknown>;
  enabled: boolean;
}

export interface ToolExecutionOutput {
  summary: string;
  content: string;
  isError?: boolean;
  truncation?: {
    truncated: boolean;
    totalLines?: number;
    shownLineRange?: [number, number];
  };
  anchors?: string[];
  nextActionHint?: string;
}

/**
 * 统一文件前像快照（区分修改前已存在与新建文件，强制要求恢复时复核 worktreeRoot 与当前后像哈希）
 */
export type FileSnapshotRecord =
  | {
      worktreeRoot: string;
      messageId: string;
      path: string;
      existedBefore: true;
      beforeSha256: string;
      backupBlobRef: string;
      afterSha256: string | null;
    }
  | {
      worktreeRoot: string;
      messageId: string;
      path: string;
      existedBefore: false;
      afterSha256: string;
    };

export type ApprovalStatus = "pending" | "approved" | "rejected" | "applied" | "failed";

export interface ApprovalRequest {
  id: string;
  sessionId: string;
  runId: string;
  kind: "file-diff" | "changeset" | "shell-exec" | "media-paid" | "mcp-action";
  title: string;
  summary: string;
  payload: Record<string, unknown>;
  fileSnapshots?: FileSnapshotRecord[];
  status: ApprovalStatus;
  createdAt: string;
  resolvedAt?: string;
}
