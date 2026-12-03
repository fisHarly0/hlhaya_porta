export type WorkspaceEntryKind = "directory" | "file" | "symlink";
export type WorkspaceChangeKind = "added" | "modified" | "deleted" | "renamed";
export type LineEndingKind = "lf" | "crlf" | "mixed";
export type FilePreviewKind = "text" | "markdown" | "image" | "binary-readonly" | "oversize-readonly";

export interface WorkspaceDescriptor {
  workspaceId: string;
  label: string;
  rootPath: string;
  branch: string;
  isWorktree?: boolean;
}

export interface WorkspaceEntry {
  id: string;
  name: string;
  relativePath: string;
  kind: WorkspaceEntryKind;
  sizeBytes?: number;
  change?: WorkspaceChangeKind;
}

export interface WorkspaceListResult {
  entries: WorkspaceEntry[];
  nextCursor?: string;
}

export interface WorkspaceExplorerChange {
  kind: WorkspaceChangeKind;
  relativePath: string;
  fromRelativePath?: string;
  node?: WorkspaceEntry;
}

export interface FlatWorkspaceRow {
  key: string;
  path: string;
  parentPath: string;
  depth: number;
  kind: "node" | "directory-loading" | "directory-error" | "more";
  node?: WorkspaceEntry;
  errorMessage?: string;
}

export interface TextEncodingMeta {
  hasUtf8Bom: boolean;
  lineEnding: LineEndingKind;
  byteLength: number;
}

export interface PendingAgentFileProposal {
  approvalId: string;
  runId: string;
  summary: string;
  targetBaseSha256: string;
  proposedText: string;
  diffPreview: string;
}

export interface WorkspaceFileDocument {
  workspaceId: string;
  relativePath: string;
  name: string;
  previewKind: FilePreviewKind;
  /** 完整原始字节计算的 SHA-256（含 BOM 与真实换行符） */
  sha256: string;
  encoding: TextEncodingMeta;
  /** 归一化为 \n 供编辑器渲染的正文（保存时按 encoding 还原 BOM 与 CRLF） */
  text: string;
  imageSvgDataUrl?: string;
  readonlyReason?: string;
  pendingProposal?: PendingAgentFileProposal;
}

export interface WorkspaceSaveRequest {
  workspaceId: string;
  relativePath: string;
  expectedSha256: string;
  normalizedText: string;
  preserveBom: boolean;
  targetLineEnding: "lf" | "crlf";
}

export type WorkspaceSaveOutcome =
  | { ok: true; document: WorkspaceFileDocument }
  | {
      ok: false;
      code: "VERSION_CONFLICT" | "OVERSIZE_LIMIT" | "READ_ONLY";
      message: string;
      latestDiskDocument?: WorkspaceFileDocument;
    };

export interface WorkspaceSearchHit {
  workspaceId: string;
  relativePath: string;
  lineNumber: number;
  linePreview: string;
}

export type FileChangeActor = "manual-save" | "agent-proposal" | "vault-restore";

export interface FileChangeAuditRecord {
  id: string;
  workspaceId: string;
  relativePath: string;
  actor: FileChangeActor;
  actorLabel: string;
  beforeSha256: string;
  afterSha256: string;
  beforeNormalizedText: string;
  linkedApprovalId?: string;
  createdAt: string;
}

/**
 * 共享工作区文件系统端口（004 后端就绪后可直接替换为 capability-bus / window.porta 实现）
 */
export interface WorkspaceFsPort {
  listWorkspaces(): Promise<WorkspaceDescriptor[]>;
  listDirectory(
    workspaceId: string,
    relativePath: string,
    options?: { limit?: number; cursor?: string },
  ): Promise<WorkspaceListResult>;
  readFile(workspaceId: string, relativePath: string): Promise<WorkspaceFileDocument>;
  saveFile(req: WorkspaceSaveRequest): Promise<WorkspaceSaveOutcome>;
  searchText(workspaceId: string, query: string): Promise<WorkspaceSearchHit[]>;
}
