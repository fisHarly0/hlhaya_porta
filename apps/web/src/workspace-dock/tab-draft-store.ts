/**
 * Adapted from Rice-dog/code-codex@37dae6105b397eb789abb976f1c897a5f6bc0def
 * (`features/preview/tab-store.ts`, `draft-store.ts`, `preview-editing.ts`, MIT License).
 * Upgraded for Porta: composite key `(workspaceId, relativePath)` isolation,
 * BOM + LF/CRLF/MIXED round-trip policy, and side-by-side conflict retention.
 */

import type { WorkspaceTextDocument } from "@hlhaya-porta/contracts";

export function makeWorkspaceFileKey(workspaceId: string, relativePath: string): string {
  return `${workspaceId}::${relativePath}`;
}

export interface WorkspaceTabRecord {
  key: string;
  workspaceId: string;
  path: string;
  doc?: WorkspaceTextDocument;
  readError?: string;
  draft?: { text: string; baseText: string; baseSha: string };
  range?: [number, number];
}
export function isTabDirty(tab: WorkspaceTabRecord) {
  return Boolean(tab.draft && tab.draft.text !== tab.draft.baseText);
}
export function isDraftConflict(tab: WorkspaceTabRecord) {
  return Boolean(tab.draft && tab.draft.baseSha !== tab.doc?.sha256);
}
/** A deliberately detached draft survives closing its tab for ten minutes. The pool lives inside one connection. */
export class DetachedDraftPool {
  readonly #entries = new Map<string, { draft: NonNullable<WorkspaceTabRecord["draft"]>; expiresAt: number }>();
  preserve(tab: WorkspaceTabRecord) {
    if (tab.draft) this.#entries.set(tab.key, { draft: tab.draft, expiresAt: Date.now() + 600_000 });
  }
  take(key: string) {
    const entry = this.#entries.get(key);
    this.#entries.delete(key);
    return entry && entry.expiresAt > Date.now() ? entry.draft : undefined;
  }
}
