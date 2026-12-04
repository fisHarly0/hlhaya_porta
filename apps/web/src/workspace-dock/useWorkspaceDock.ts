import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ApprovalRequest, ChatArtifactItem, RestorePreview, WorkspaceDescriptor, WorkspaceFileChange, WorkspaceSelection, WorkspaceTextDocument } from "@hlhaya-porta/contracts";
import { type DaemonConnectionConfig } from "../shared/daemon-client";
import { workspaceClient } from "../shared/workspace-client";
import { makeWorkspaceFileKey, DetachedDraftPool, isTabDirty, type WorkspaceTabRecord } from "./tab-draft-store";
import { normalizeRelativePath } from "./tree-model";

interface Binding { id: string; path?: string; approvals: ApprovalRequest[]; status: string }
type WorkingDiff = Awaited<ReturnType<ReturnType<typeof workspaceClient>["workingDiff"]>>;
interface Review { key: string; ledger: WorkspaceFileChange[]; diff?: WorkingDiff; error?: string }
const pathKey = (s: string) => s.replaceAll("\\", "/").replace(/\/$/, "").toLowerCase();
export function sameRoot(a?: string, b?: string) { return Boolean(a && b && pathKey(a) === pathKey(b)); }
export function fileError(cause: unknown) {
  const error = String(cause);
  const labels: Record<string, string> = { FILE_TOO_LARGE: "文件超过 128 KiB 读取上限", BINARY_FILE: "二进制文件无法文本编辑",
    UNSUPPORTED_ENCODING: "此编码暂不支持", PREIMAGE_CONFLICT: "磁盘前像已变化，请比对版本", FILE_NOT_FOUND: "当前磁盘没有此文件" };
  const code = Object.keys(labels).find(k => error.includes(k));
  return code ? labels[code] + " · " + error : error;
}

export type WorkspaceDockMode = "files" | "checks" | "artifact";

export function useWorkspaceDock(conn: DaemonConnectionConfig, roots: string[]) {
  const api = useMemo(() => workspaceClient(conn), [conn]);
  const [open, setOpen] = useState(false);
  const [dockMode, setDockMode] = useState<WorkspaceDockMode>("files");
  const [activeArtifact, setActiveArtifact] = useState<ChatArtifactItem | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceDescriptor[]>([]);
  const [workspaceId, setWorkspaceId] = useState("");
  const [tabs, setTabs] = useState<WorkspaceTabRecord[]>([]);
  const [tabKey, setTabKey] = useState("");
  const [closeKey, setCloseKey] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [reviews, setReviews] = useState<Record<string,Review>>({});
  const [restore, setRestore] = useState<{key: string; preview: RestorePreview}>();
  const [binding, setBinding] = useState<Binding>();
  const [quotes, setQuotes] = useState<Record<string, WorkspaceSelection[]>>({});
  const detached = useMemo(() => new DetachedDraftPool(), [api]);
  const target = useRef(0);
  const readTickets = useRef(new Map<string, number>());
  const reviewTickets = useRef(new Map<string,number>());
  const listTicket = useRef(0);
  const writeLock = useRef(false);
  const operationIds = useRef(new Map<string, string>());
  const active = tabs.find(t => t.key === tabKey && t.workspaceId === workspaceId);
  const descriptor = workspaces.find(w => w.workspaceId === workspaceId);

  useEffect(() => {
    ++target.current; reviewTickets.current.clear(); readTickets.current.clear(); operationIds.current.clear();
    setReviews({});
    setOpen(false); setDockMode("files"); setActiveArtifact(null); setTabs([]); setWorkspaceId(""); setTabKey(""); setWorkspaces([]); setQuotes({});
    setRestore(undefined); setNotice(""); setBinding(undefined);
  }, [api]);

  const list = useCallback(async () => {
    const version = ++listTicket.current;
    const allowed = await api.listWorkspaces();
    if (listTicket.current === version) setWorkspaces(allowed);
    return allowed;
  }, [api]);
  useEffect(() => {
    if (conn.mode !== "mock") void list().catch(e => setNotice(fileError(e)));
    return () => { ++listTicket.current; };
  }, [conn.mode, list, roots]);

  function select(id: string, key?: string) {
    ++target.current;
    setWorkspaceId(id);
    setTabKey(key ?? (id === workspaceId && active ? active.key : tabs.filter(t => t.workspaceId === id).at(-1)?.key) ?? "");
    setRestore(undefined);
    setNotice("");
  }
  function modify(key: string, update: (t: WorkspaceTabRecord) => WorkspaceTabRecord) {
    setTabs(all => all.map(t => t.key === key ? update(t) : t));
  }
  const read = useCallback(async (id: string, path: string, afterSave?: { baseSha: string; text: string; after: string | null }) => {
    const key = makeWorkspaceFileKey(id, path);
    const ticket = (readTickets.current.get(key) ?? 0) + 1;
    readTickets.current.set(key, ticket);
    let doc: WorkspaceTextDocument | undefined;
    let readError: string | undefined;
    try { doc = await api.readText(id, {relativePath: path}); }
    catch (e) { readError = fileError(e); }
    if (ticket !== readTickets.current.get(key)) return;
    modify(key, tab => {
      let draft = tab.draft;
      if (afterSave && draft?.baseSha === afterSave.baseSha && doc?.sha256 === afterSave.after) {
        draft = draft.text === afterSave.text ? undefined : { ...draft, baseSha: doc.sha256, baseText: afterSave.text };
      }
      return { ...tab, doc, readError, draft };
    });
  }, [api]);

  async function show(root?: string, path?: string, line?: number, commitSha?: string) {
    const ticket = ++target.current;
    setOpen(true);
    setNotice("");
    try {
      const allowed = await list();
      if (target.current !== ticket) return;
      const found = root ? allowed.find(w => sameRoot(w.rootPath, root)) :
        allowed.find(w => w.workspaceId === workspaceId) ?? allowed[0];
      if (!found) { select(""); setNotice(root ? "会话工作区尚未授权。" : "没有已授权的工作区。"); return; }
      if (!path) { select(found.workspaceId); return; }
      await openFile(found.workspaceId, path, line, commitSha);
    } catch (e) { if (ticket === target.current) setNotice(fileError(e)); }
  }

  function openArtifact(item: ChatArtifactItem) {
    setActiveArtifact(item);
    setDockMode("artifact");
    setOpen(true);
    setNotice("");
  }

  async function openChecks(root?: string) {
    const ticket = ++target.current;
    setOpen(true);
    setDockMode("checks");
    setNotice("");
    try {
      const allowed = await list();
      if (target.current !== ticket) return;
      const found = root
        ? allowed.find((w) => sameRoot(w.rootPath, root))
        : allowed.find((w) => w.workspaceId === workspaceId) ?? allowed[0];
      if (!found) {
        select("");
        setNotice(root ? "会话工作区尚未授权。" : "没有已授权的工作区。");
        return;
      }
      select(found.workspaceId);
    } catch (e) {
      if (ticket === target.current) setNotice(fileError(e));
    }
  }

  async function openFile(id: string, input: string, line?: number, commitSha?: string) {
    const path = normalizeRelativePath(input);
    if (!path) { setNotice("文件位置无效。"); return; }
    setDockMode("files");
    const key = makeWorkspaceFileKey(id, path);
    select(id, key);
    const ticket = target.current;
    const recovered = detached.take(key);
    setTabs(all => {
      const t = all.find(t => t.key === key);
      if (t) return line ? all.map(t => t.key === key ? { ...t, range: [line, line] } : t) : all;
      return [...all, {key, path, workspaceId: id, draft:recovered, range: line ? [line, line] : undefined}];
    });
    void read(id, path);
    if (commitSha) {
      try {
        const preview = await api.previewRestore(id, {relativePath: path, commitSha});
        if (target.current === ticket) setRestore({key, preview});
      } catch (e) { if (target.current === ticket) setNotice(fileError(e)); }
    }
  }

  const loadReview = useCallback(async (key: string, id: string, path: string) => {
    const ticket = (reviewTickets.current.get(key) ?? 0) + 1;
    reviewTickets.current.set(key,ticket);
    const [history, patch] = await Promise.allSettled([api.fileChanges(id, {relativePath: path}), api.workingDiff(id, {relativePath: path})]);
    if (ticket !== reviewTickets.current.get(key)) return;
    setReviews(all => ({ ...all, [key]: { key, ledger: history.status === "fulfilled" ? history.value : [], diff: patch.status === "fulfilled" ? patch.value : undefined,
      error: [history, patch].flatMap(v => v.status === "rejected" ? [fileError(v.reason)] : []).join(" · ") }}));
  }, [api]);
  const key = active?.key, path = active?.path;
  useEffect(() => {
    if (open && key && path) {
      void read(workspaceId, path);
      void loadReview(key, workspaceId, path);
    }

  }, [open, key, path, workspaceId, binding?.status, read, loadReview]);

  async function mutate(tab: WorkspaceTabRecord, kind: "save" | "undo" | "restore", data?: WorkspaceFileChange | RestorePreview) {
    if (writeLock.current) return false;
    writeLock.current = true;
    setBusy(true);
    setNotice("");
    const {workspaceId: id, path: relativePath, draft} = tab;
    const fields = { relativePath };
    const identity = JSON.stringify([tab.key, kind, kind === "save" ? draft : data]);
    const operationId = operationIds.current.get(identity) ?? crypto.randomUUID();
    operationIds.current.set(identity, operationId);
    try {
      let result: WorkspaceFileChange;
      if (kind === "save" && draft) result = await api.saveText(id, {...fields, operationId, text: draft.text, expectedSha256: draft.baseSha});
      else if (kind === "undo" && data && "id" in data) result = await api.undoFile(id, {...fields, operationId, changeId: data.id});
      else if (kind === "restore" && data && "sourceCommitSha" in data) result = await api.restoreFile(id,
        {...fields, operationId, commitSha: data.sourceCommitSha, expectedSha256: data.expectedSha256});
      else return false;
      operationIds.current.delete(identity);
      setRestore(undefined);
      setNotice("已记录文件变更 " + result.id);
      await read(id, relativePath, kind === "save" && draft ? {...draft, after: result.afterSha256} : undefined);
      await loadReview(tab.key, id, relativePath);
      return true;
    } catch (e) {
      setNotice(fileError(e));
      if (String(e).includes("PREIMAGE_CONFLICT")) { setRestore(undefined); await read(id, relativePath); }
      await loadReview(tab.key, id, relativePath);
      return false;
    } finally { writeLock.current = false; setBusy(false); }
  }
  function close(tab: WorkspaceTabRecord, discard = false, stash = false) {
    if (stash) detached.preserve(tab);
    if (!discard && isTabDirty(tab)) { setTabKey(tab.key); setCloseKey(tab.key); return; }
    readTickets.current.set(tab.key,(readTickets.current.get(tab.key) ?? 0)+1);
    reviewTickets.current.set(tab.key,(reviewTickets.current.get(tab.key) ?? 0)+1);
    setReviews(all => {const next = {...all}; delete next[tab.key]; return next;});
    setTabs(all => all.filter(t => t.key !== tab.key));
    if (tabKey === tab.key) setTabKey(tabs.filter(t => t.key !== tab.key && t.workspaceId === workspaceId).at(-1)?.key ?? "");
    setCloseKey("");
  }

  function quote() {
    if (!active?.doc || !active.range || !binding || !sameRoot(binding.path, descriptor?.rootPath)) {
      setNotice("请先选择绑定此工作区的会话与原文行。"); return false;
    }
    const [startLine,endLine] = active.range;
    if (endLine > active.doc.text.split("\n").length) { setNotice("行范围已变化，请重新选择。"); return false; }
    const item = { workspaceId, relativePath: active.path, startLine, endLine, sha256: active.doc.sha256 };
    const existing = quotes[binding.id] ?? [];
    if (existing.length >= 8 && !existing.some(s => JSON.stringify(s) === JSON.stringify(item))) {
      setNotice("每次最多引用八段代码，请先移除部分引用。"); return false;
    }
    setQuotes(all => {
      const kept = (all[binding.id] ?? []).filter(s => JSON.stringify(s) !== JSON.stringify(item));
      return {...all, [binding.id]: [...kept, item]};
    });
    return true;
  }
  return { conn, api, available:conn.mode !== "mock", open, setOpen, dockMode, setDockMode, activeArtifact, openArtifact, openChecks, show, select, openFile, modify, read, loadReview, busy, mutate, close, closeKey, setCloseKey, active,
    workspaceId, workspaces, descriptor, tabs, binding, setBinding, quote, quotes, setQuotes, restore, setRestore,
    review: reviews[tabKey], notice, setNotice };
}
