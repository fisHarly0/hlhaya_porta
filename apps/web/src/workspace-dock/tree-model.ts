/**
 * Adapted from Rice-dog/code-codex@37dae6105b397eb789abb976f1c897a5f6bc0def
 * (`packages/explorer-ui/src/tree-model.ts` & `file-filter.ts`, MIT License).
 */

import type {
  FlatWorkspaceRow,
  WorkspaceChangeKind,
  WorkspaceEntry,
  WorkspaceExplorerChange,
  WorkspaceListResult,
} from "./contracts";

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
export const MAX_RENDERER_NODES = 10_000;
export const MAX_LOADED_DIRECTORIES = 128;

export interface TreeModelLimits {
  maxNodes?: number;
  maxLoadedDirectories?: number;
}

function boundedLimit(value: number | undefined, fallback: number): number {
  return Number.isSafeInteger(value) && (value ?? 0) > 0 ? (value as number) : fallback;
}

export function normalizeRelativePath(raw: string): string | null {
  const normalized = raw
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/{2,}/g, "/")
    .replace(/\/$/, "");
  if (normalized === "") return "";
  if (
    normalized.startsWith("/") ||
    normalized.includes(":") ||
    normalized.split("/").some((part) => part === "" || part === "." || part === "..")
  ) {
    return null;
  }
  return normalized;
}

export function parentPath(path: string): string {
  const index = path.lastIndexOf("/");
  return index < 0 ? "" : path.slice(0, index);
}

export function basename(path: string): string {
  const index = path.lastIndexOf("/");
  return index < 0 ? path : path.slice(index + 1);
}

function sortNodes(a: WorkspaceEntry, b: WorkspaceEntry): number {
  if (a.kind === "directory" && b.kind !== "directory") return -1;
  if (a.kind !== "directory" && b.kind === "directory") return 1;
  return collator.compare(a.name, b.name);
}

function sanitizedNode(input: WorkspaceEntry, requestedParent: string): WorkspaceEntry | null {
  const path = normalizeRelativePath(input.relativePath);
  if (
    !path ||
    parentPath(path) !== requestedParent ||
    !["directory", "file", "symlink"].includes(input.kind)
  ) {
    return null;
  }
  const actualName = basename(path);
  if (!actualName || input.name !== actualName) return null;
  return { ...input, id: input.id || path, relativePath: path };
}

export class WorkspaceTreeModel {
  readonly #nodes = new Map<string, WorkspaceEntry>();
  readonly #children = new Map<string, string[]>();
  readonly #expanded = new Set<string>();
  readonly #loading = new Set<string>();
  readonly #errors = new Map<string, string>();
  readonly #nextCursor = new Map<string, string>();
  readonly #directoryAccess = new Map<string, number>();
  readonly #maxNodes: number;
  readonly #maxLoadedDirectories: number;
  #accessClock = 0;

  constructor(limits: TreeModelLimits = {}) {
    this.#maxLoadedDirectories = boundedLimit(
      limits.maxLoadedDirectories,
      MAX_LOADED_DIRECTORIES,
    );
    this.#maxNodes = Math.max(
      boundedLimit(limits.maxNodes, MAX_RENDERER_NODES),
      this.#maxLoadedDirectories,
    );
  }

  reset(): void {
    this.#nodes.clear();
    this.#children.clear();
    this.#expanded.clear();
    this.#loading.clear();
    this.#errors.clear();
    this.#nextCursor.clear();
    this.#directoryAccess.clear();
    this.#accessClock = 0;
  }

  nodeCount(): number {
    return this.#nodes.size;
  }

  getNode(path: string): WorkspaceEntry | undefined {
    return this.#nodes.get(path);
  }

  hasLoaded(path: string): boolean {
    return this.#children.has(path);
  }

  isExpanded(path: string): boolean {
    return this.#expanded.has(path);
  }

  isLoading(path: string): boolean {
    return this.#loading.has(path);
  }

  getNextCursor(path: string): string | undefined {
    return this.#nextCursor.get(path);
  }

  loadedDirectories(): string[] {
    return [...this.#children.keys()];
  }

  setExpanded(path: string, expanded: boolean): void {
    const normalized = normalizeRelativePath(path);
    if (!normalized) return;
    if (expanded) {
      if (this.#nodes.get(normalized)?.kind !== "directory") return;
      this.#expanded.add(normalized);
      this.#touchDirectory(normalized);
    } else {
      this.#expanded.delete(normalized);
    }
  }

  beginLoad(path: string, append = false): boolean {
    const normalized = normalizeRelativePath(path);
    if (
      normalized === null ||
      (normalized !== "" && this.#nodes.get(normalized)?.kind !== "directory")
    ) {
      return false;
    }
    if (this.#loading.has(normalized)) return false;
    this.#loading.add(normalized);
    this.#errors.delete(normalized);
    if (!append) this.#nextCursor.delete(normalized);
    if (this.#children.has(normalized)) this.#touchDirectory(normalized);
    return true;
  }

  commitLoad(path: string, result: WorkspaceListResult, append = false): void {
    const normalizedParent = normalizeRelativePath(path);
    if (normalizedParent === null) return;
    const accepted = result.entries
      .map((entry) => sanitizedNode(entry, normalizedParent))
      .filter((entry): entry is WorkspaceEntry => Boolean(entry));
    const loadedChildren = this.#children.get(normalizedParent) ?? [];
    const previous = append
      ? loadedChildren
      : loadedChildren.filter((childPath) => this.#nodes.get(childPath)?.change === "deleted");
    const merged = new Map<string, WorkspaceEntry>();
    for (const previousPath of previous) {
      const previousNode = this.#nodes.get(previousPath);
      if (previousNode) merged.set(previousPath, previousNode);
    }
    for (const entry of accepted) {
      const current = this.#nodes.get(entry.relativePath);
      merged.set(
        entry.relativePath,
        current?.change && !entry.change ? { ...entry, change: current.change } : entry,
      );
    }

    const ordered = [...merged.values()].sort(sortNodes);
    if (!append) {
      const retainedPaths = new Set(ordered.map((entry) => entry.relativePath));
      for (const previousPath of loadedChildren) {
        if (!retainedPaths.has(previousPath)) this.#removeNodeAndSubtree(previousPath);
      }
    }
    for (const entry of ordered) this.#nodes.set(entry.relativePath, entry);
    this.#children.set(
      normalizedParent,
      ordered.map((entry) => entry.relativePath),
    );
    this.#loading.delete(normalizedParent);
    this.#errors.delete(normalizedParent);
    if (result.nextCursor) this.#nextCursor.set(normalizedParent, result.nextCursor);
    else this.#nextCursor.delete(normalizedParent);
    this.#touchDirectory(normalizedParent);
    this.#enforceBudgets();
  }

  failLoad(path: string, message: string): void {
    const normalized = normalizeRelativePath(path);
    if (normalized === null) return;
    this.#loading.delete(normalized);
    this.#errors.set(normalized, message);
  }

  cancelLoad(path: string): void {
    const normalized = normalizeRelativePath(path);
    if (normalized !== null) this.#loading.delete(normalized);
  }

  markChange(path: string, change: WorkspaceChangeKind): void {
    const normalized = normalizeRelativePath(path);
    if (!normalized) return;
    const node = this.#nodes.get(normalized);
    if (node) this.#nodes.set(normalized, { ...node, change });
  }

  applyChange(change: WorkspaceExplorerChange): void {
    const path = normalizeRelativePath(change.relativePath);
    if (!path) return;
    const parent = parentPath(path);
    const existing = this.#nodes.get(path);
    if (existing) {
      this.#nodes.set(path, { ...existing, ...(change.node ?? {}), relativePath: path, change: change.kind });
    } else if (change.node) {
      const node = sanitizedNode(change.node, parent);
      if (node) {
        this.#nodes.set(path, { ...node, change: change.kind });
        const children = this.#children.get(parent);
        if (children && !children.includes(path)) {
          children.push(path);
          children.sort((l, r) => {
            const a = this.#nodes.get(l);
            const b = this.#nodes.get(r);
            return a && b ? sortNodes(a, b) : collator.compare(l, r);
          });
        }
      }
    }
  }

  flatten(includeLoadedCollapsed = false): FlatWorkspaceRow[] {
    const rows: FlatWorkspaceRow[] = [];
    this.#appendDirectoryRows("", 0, rows, includeLoadedCollapsed);
    return rows;
  }

  #appendDirectoryRows(
    path: string,
    depth: number,
    rows: FlatWorkspaceRow[],
    includeLoadedCollapsed: boolean,
  ): void {
    for (const childPath of this.#children.get(path) ?? []) {
      const node = this.#nodes.get(childPath);
      if (!node) continue;
      rows.push({
        key: `node:${childPath}`,
        path: childPath,
        node,
        depth,
        kind: "node",
        parentPath: path,
      });
      if (
        node.kind === "directory" &&
        (this.#expanded.has(childPath) || (includeLoadedCollapsed && this.#children.has(childPath)))
      ) {
        this.#appendDirectoryRows(childPath, depth + 1, rows, includeLoadedCollapsed);
      }
    }

    if (this.#loading.has(path)) {
      rows.push({ key: `loading:${path}`, path, depth, kind: "directory-loading", parentPath: path });
    } else if (this.#errors.has(path)) {
      rows.push({
        key: `error:${path}`,
        path,
        depth,
        kind: "directory-error",
        parentPath: path,
        errorMessage: this.#errors.get(path),
      });
    } else if (this.#nextCursor.has(path)) {
      rows.push({ key: `more:${path}`, path, depth, kind: "more", parentPath: path });
    }
  }

  #touchDirectory(path: string): void {
    this.#accessClock += 1;
    this.#directoryAccess.set(path, this.#accessClock);
  }

  #enforceBudgets(): void {
    while (this.#children.size > this.#maxLoadedDirectories || this.#nodes.size > this.#maxNodes) {
      const loaded = [...this.#children.keys()].filter((p) => p !== "");
      const collapsed = loaded.filter((p) => !this.#expanded.has(p));
      const candidates = collapsed.length > 0 ? collapsed : loaded;
      candidates.sort(
        (l, r) => (this.#directoryAccess.get(l) ?? 0) - (this.#directoryAccess.get(r) ?? 0),
      );
      const victim = candidates[0];
      if (!victim) break;
      this.#removeDirectorySubtree(victim, false);
    }
  }

  #removeNodeAndSubtree(path: string): void {
    this.#removeDirectorySubtree(path, true);
    const parent = parentPath(path);
    const children = this.#children.get(parent);
    if (children) {
      this.#children.set(
        parent,
        children.filter((c) => c !== path),
      );
    }
  }

  #removeDirectorySubtree(path: string, removeSelfNode: boolean): void {
    const prefix = `${path}/`;
    for (const nodePath of [...this.#nodes.keys()]) {
      if ((removeSelfNode && nodePath === path) || nodePath.startsWith(prefix)) {
        this.#nodes.delete(nodePath);
      }
    }
    for (const dir of [...this.#children.keys()]) {
      if (dir === path || dir.startsWith(prefix)) this.#children.delete(dir);
    }
    for (const exp of [...this.#expanded]) {
      if (exp === path || exp.startsWith(prefix)) this.#expanded.delete(exp);
    }
    for (const ld of [...this.#loading]) {
      if (ld === path || ld.startsWith(prefix)) this.#loading.delete(ld);
    }
    for (const er of [...this.#errors.keys()]) {
      if (er === path || er.startsWith(prefix)) this.#errors.delete(er);
    }
    for (const cur of [...this.#nextCursor.keys()]) {
      if (cur === path || cur.startsWith(prefix)) this.#nextCursor.delete(cur);
    }
  }
}

export function normalizeTreeFilter(value: string): string {
  return value.trim().toLocaleLowerCase();
}

function rowMatchesQuery(row: FlatWorkspaceRow, query: string): boolean {
  if (row.kind !== "node" || !row.node) return false;
  return (
    row.node.name.toLocaleLowerCase().includes(query) ||
    row.node.relativePath.toLocaleLowerCase().includes(query)
  );
}

export function countLoadedTreeMatches(rows: FlatWorkspaceRow[], value: string): number {
  const query = normalizeTreeFilter(value);
  if (!query) return rows.filter((r) => r.kind === "node").length;
  return rows.filter((r) => rowMatchesQuery(r, query)).length;
}

export function filterLoadedTreeRows(rows: FlatWorkspaceRow[], value: string): FlatWorkspaceRow[] {
  const query = normalizeTreeFilter(value);
  if (!query) return rows;
  const includedPaths = new Set<string>();
  for (const row of rows) {
    if (!rowMatchesQuery(row, query)) continue;
    includedPaths.add(row.path);
    let ancestor = row.parentPath;
    while (ancestor) {
      includedPaths.add(ancestor);
      ancestor = parentPath(ancestor);
    }
  }
  return rows.filter((row) => row.kind === "node" && includedPaths.has(row.path));
}
