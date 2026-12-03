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

/**
 * 工具装载策略：
 * - eager：核心高频内置工具（总数严格控制在 <=10），直接注入完整 Schema
 * - deferred：MCP / 低频扩展工具，默认只暴露一行摘要，通过 search_capabilities 按需展开完整 Schema，消除 MCP Token 税
 */
export type CapabilityLoadingMode = "eager" | "deferred";

export interface CapabilityDescriptor {
  id: string;
  name: string;
  /** 供懒加载检索与目录展示的一句话紧凑摘要 */
  oneLineSummary: string;
  description: string;
  source: CapabilitySource;
  riskLevel: CapabilityRiskLevel;
  loadingMode: CapabilityLoadingMode;
  inputSchema: Record<string, unknown>;
  enabled: boolean;
}

/**
 * ACI（Agent-Computer Interface）工具标准返回结构（借鉴 SWE-agent）
 * 强制带截断窗口、定位锚点与失败后的下一步可操作提示，减少模型盲目重试轮数。
 */
export interface ToolExecutionOutput {
  summary: string;
  content: string;
  isError?: boolean;
  truncation?: {
    truncated: boolean;
    totalLines?: number;
    shownLineRange?: [number, number];
  };
  /** 关联文件路径与行号锚点，如 ["packages/core/src/server.ts:42"]，前端渲染为可点击直链 */
  anchors?: string[];
  /** 报错或截断时告诉模型下一步该怎么调参数修复 */
  nextActionHint?: string;
}

/**
 * 统一文件前像快照（供 Diff 审批与对话 Rewind 共用同一事实源，避免与 Git 存档区产生双轨冲突）
 */
export interface FileSnapshotRecord {
  path: string;
  existedBefore: boolean;
  beforeSha256?: string;
  afterSha256?: string;
  backupBlobRef?: string;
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
  fileSnapshots?: FileSnapshotRecord[];
  status: ApprovalStatus;
  createdAt: string;
  resolvedAt?: string;
}
