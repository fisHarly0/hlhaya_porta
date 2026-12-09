import type { GitFilePatch } from './git.js';

export interface WorkspaceDescriptor {
  workspaceId: string;
  label: string;
  rootPath: string;
  branch: string;
}
export interface WorkspaceSelection {
  workspaceId: string;
  relativePath: string;
  startLine: number;
  endLine: number;
  sha256: string;
}
export interface WorkspaceEntry {
  id: string;
  relativePath: string;
  name: string;
  kind: 'directory' | 'file';
}
export interface WorkspaceDirectoryPage {
  entries: WorkspaceEntry[];
  nextCursor?: string;
  revision: string;
}
export interface WorkspaceTextDocument {
  workspaceId: string;
  relativePath: string;
  name: string;
  previewKind: 'text' | 'markdown';
  sha256: string;
  /** LF 归一化的编辑器正文。sourceText 保留磁盘的 BOM 与所有原始行分隔符。 */
  text: string;
  sourceText: string;
  encoding: {
    charset: 'utf-8';
    hasUtf8Bom: boolean;
    lineEnding: 'lf' | 'crlf' | 'mixed' | 'cr' | 'none';
    byteLength: number;
  };
  readonlyReason?: string;
  pendingProposal?: {
    approvalId: string;
    runId: string;
    summary: string;
    targetBaseSha256: string;
    proposedText: string;
    diffPreview: string;
  };
}
export interface WorkspaceFileChange {
  id: string;
  workspaceId: string;
  relativePath: string;
  operationId: string;
  beforeSha256: string | null;
  afterSha256: string | null;
  actor: 'manual-save' | 'agent-proposal' | 'vault-restore' | 'undo';
  createdAt: string;
  approvalId?: string;
  runId?: string;
  messageId?: string;
  sessionId?: string;
  commitSha?: string;
  revertsChangeId?: string;
}
export type WorkspaceFilePath = { relativePath: string };
export type DirectoryInput = WorkspaceFilePath & { cursor?: string; limit?: number };
export type SaveTextInput = WorkspaceFilePath & {
  expectedSha256: string | null;
  text: string;
  operationId: string;
};
export type UndoFileInput = WorkspaceFilePath & { changeId: string; operationId: string };
export type RestorePreviewInput = WorkspaceFilePath & { commitSha: string };
export type RestoreFileInput = RestorePreviewInput & { expectedSha256: string | null; operationId: string };
export interface RestorePreview {
  relativePath: string;
  sourceCommitSha: string;
  expectedSha256: string | null;
  sourceSha256: string | null;
  diff: string;
}
export interface WorkspaceFileBridge {
  listWorkspaces(): Promise<WorkspaceDescriptor[]>;
  listDirectory(id: string, payload: DirectoryInput): Promise<WorkspaceDirectoryPage>;
  readText(id: string, payload: WorkspaceFilePath): Promise<WorkspaceTextDocument>;
  workingDiff(
    id: string,
    payload: WorkspaceFilePath,
  ): Promise<{ relativePath: string; staged: GitFilePatch; unstaged: GitFilePatch; untracked: GitFilePatch }>;
  fileChanges(id: string, payload: WorkspaceFilePath): Promise<WorkspaceFileChange[]>;
  previewRestore(id: string, payload: RestorePreviewInput): Promise<RestorePreview>;
  saveText(id: string, payload: SaveTextInput): Promise<WorkspaceFileChange>;
  undoFile(id: string, payload: UndoFileInput): Promise<WorkspaceFileChange>;
  restoreFile(id: string, payload: RestoreFileInput): Promise<WorkspaceFileChange>;
}

export interface WorkspaceReferenceMatch {
  path: string;
  line: number;
  column: number;
  preview: string;
  isDeclaration?: boolean;
}

export type WorkspaceDiagnosticSeverity = 'error' | 'warning' | 'info';

export interface WorkspaceDiagnosticItem {
  path: string;
  line: number;
  column: number;
  severity: WorkspaceDiagnosticSeverity;
  source: 'json' | 'tsc';
  code?: string;
  message: string;
}

export interface WorkspaceDiagnosticsReport {
  workspaceId?: string;
  scannedAt: string;
  sources: Array<'json' | 'tsc'>;
  truncated: boolean;
  durationMs: number;
  items: WorkspaceDiagnosticItem[];
}
