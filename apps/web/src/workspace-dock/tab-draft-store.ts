/**
 * Adapted from Rice-dog/code-codex@37dae6105b397eb789abb976f1c897a5f6bc0def
 * (`features/preview/tab-store.ts`, `draft-store.ts`, `preview-editing.ts`, MIT License).
 * Upgraded for Porta: composite key `(workspaceId, relativePath)` isolation,
 * BOM + LF/CRLF/MIXED round-trip policy, and side-by-side conflict retention.
 */

import type { LineEndingKind, WorkspaceFileDocument } from "./contracts";

export const MAX_EDITABLE_BYTES = 64 * 1024;
export const MAX_PREVIEW_BYTES = 256 * 1024;
export const DETACHED_DRAFT_TTL_MS = 10 * 60 * 1000;

export function makeWorkspaceFileKey(workspaceId: string, relativePath: string): string {
  return `${workspaceId}::${relativePath}`;
}

export interface WorkspaceTabRecord {
  tabKey: string;
  workspaceId: string;
  workspaceLabel: string;
  relativePath: string;
  name: string;
  instanceId: number;
  document: WorkspaceFileDocument;
  editing: boolean;
  draftText: string;
  /** 草稿起草时锁定的基准磁盘 SHA-256 */
  draftBaseSha256: string;
  /** 当发生版本冲突时，保留对照侧文本与标题（区分手改保存冲突 vs 过期模型提案拦截） */
  conflictKind?: "manual-vs-disk" | "stale-proposal";
  conflictDiskDocument?: WorkspaceFileDocument;
  conflictMessage?: string;
}

export interface DetachedDraftEntry {
  tabKey: string;
  workspaceId: string;
  relativePath: string;
  draftText: string;
  draftBaseSha256: string;
  expiresAt: number;
}

/**
 * 脱离标签页后的限时内存草稿挽留池（源自 code-codex DetachedDraftStore）
 */
export class DetachedDraftPool {
  readonly #entries = new Map<string, DetachedDraftEntry>();

  preserve(entry: Omit<DetachedDraftEntry, "expiresAt">, ttlMs = DETACHED_DRAFT_TTL_MS): void {
    this.#entries.set(entry.tabKey, { ...entry, expiresAt: Date.now() + ttlMs });
  }

  takeIfValid(tabKey: string): DetachedDraftEntry | undefined {
    const item = this.#entries.get(tabKey);
    if (!item) return undefined;
    if (item.expiresAt <= Date.now()) {
      this.#entries.delete(tabKey);
      return undefined;
    }
    this.#entries.delete(tabKey);
    return item;
  }

  clear(tabKey?: string): void {
    if (tabKey) this.#entries.delete(tabKey);
    else this.#entries.clear();
  }
}

export function detectRawTextPolicy(rawContent: string): {
  hasUtf8Bom: boolean;
  lineEnding: LineEndingKind;
  normalizedText: string;
  byteLength: number;
} {
  const hasUtf8Bom = rawContent.startsWith("\uFEFF");
  const withoutBom = hasUtf8Bom ? rawContent.slice(1) : rawContent;
  const crlfMatches = withoutBom.match(/\r\n/g)?.length ?? 0;
  const stripped = withoutBom.replace(/\r\n/g, "");
  const bareLfMatches = stripped.match(/\n/g)?.length ?? 0;
  const bareCrMatches = stripped.match(/\r/g)?.length ?? 0;

  let lineEnding: LineEndingKind = "lf";
  if (crlfMatches > 0 && (bareLfMatches > 0 || bareCrMatches > 0)) {
    lineEnding = "mixed";
  } else if (crlfMatches > 0) {
    lineEnding = "crlf";
  }

  const normalizedText = withoutBom.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const byteLength = new TextEncoder().encode(rawContent).byteLength;
  return { hasUtf8Bom, lineEnding, normalizedText, byteLength };
}

export function serializeNormalizedText(
  normalizedText: string,
  hasUtf8Bom: boolean,
  targetLineEnding: "lf" | "crlf",
): { rawString: string; bytes: Uint8Array } {
  const canonicalLf = normalizedText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const body = targetLineEnding === "crlf" ? canonicalLf.replace(/\n/g, "\r\n") : canonicalLf;
  const rawString = hasUtf8Bom ? `\uFEFF${body}` : body;
  return { rawString, bytes: new TextEncoder().encode(rawString) };
}

export async function computeBytesSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const buf = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buf).set(bytes);
    const digest = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h1 = 0xdeadbeef ^ bytes.byteLength;
  let h2 = 0x41c6ce57 ^ bytes.byteLength;
  for (let i = 0; i < bytes.byteLength; i++) {
    const ch = bytes[i];
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, "0") +
    (h2 >>> 0).toString(16).padStart(8, "0")
  ).repeat(4);
}

export function isTabDirty(tab: WorkspaceTabRecord): boolean {
  return tab.editing && tab.draftText !== tab.document.text;
}

export function isDocumentEditable(doc: WorkspaceFileDocument): boolean {
  if (doc.previewKind !== "text" && doc.previewKind !== "markdown") return false;
  if (doc.readonlyReason) return false;
  return doc.encoding.byteLength <= MAX_EDITABLE_BYTES;
}
