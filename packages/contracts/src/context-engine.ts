import type { SessionDetail } from "./session.js";
import type { WorkspaceFileChange } from "./workspace-files.js";

export type WorkspaceSymbolKind = "function" | "class" | "interface" | "type" | "heading";

export interface WorkspaceFileMatch {
  relativePath: string;
  sha256: string;
  totalLines: number;
}

export interface WorkspaceSymbolMatch {
  relativePath: string;
  name: string;
  kind: WorkspaceSymbolKind;
  startLine: number;
  endLine: number;
  sha256: string;
}

export type GitContextTarget = "unstaged" | "staged" | "head";

export interface GitContextPreview {
  workspaceId: string;
  target: GitContextTarget;
  summary: string;
  redactedPatch: string;
  sha256: string;
}

export interface PromptTemplateItem {
  id: string;
  slug: string;
  title: string;
  description: string;
  body: string;
  builtin?: boolean;
}

export interface ChangesetFileEntry {
  file: string;
  diff: string;
  proposedText: string;
}

export interface RewindPreviewItem {
  changeId: string;
  relativePath: string;
  beforeSha256: string | null;
  afterSha256: string | null;
  currentSha256: string | null;
  conflict: boolean;
  createdAt: string;
}

export interface RewindPreviewResponse {
  sessionId: string;
  fromMessageId: string;
  fromOrdinal: number;
  canRevertFiles: boolean;
  items: RewindPreviewItem[];
}

export interface RewindExecuteRequest {
  fromMessageId: string;
  revertFiles: boolean;
  operationId: string;
  title?: string;
}

export interface RewindExecuteResponse {
  forkedSession: SessionDetail;
  revertedChanges: WorkspaceFileChange[];
}
