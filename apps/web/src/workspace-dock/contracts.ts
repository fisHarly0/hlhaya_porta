import type { WorkspaceDirectoryPage, WorkspaceEntry as CoreEntry } from "@hlhaya-porta/contracts";
export type WorkspaceChangeKind = "added" | "modified" | "deleted" | "renamed";
export type WorkspaceEntry = CoreEntry & { change?: WorkspaceChangeKind };
export type WorkspaceListResult = Pick<WorkspaceDirectoryPage, "nextCursor"> & { entries: WorkspaceEntry[] };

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
