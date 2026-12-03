import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { dispatchZoneAction } from "../shared/zone-bus";
import type {
  FileChangeAuditRecord,
  WorkspaceDescriptor,
  WorkspaceFsPort,
  WorkspaceSearchHit,
} from "./contracts";
import {
  executeAgentProposalApply,
  executeAuditRevert,
  executeManualSave,
} from "./dockActions";
import { defaultMockWorkspaceFs } from "./mock-fs-port";
import {
  DetachedDraftPool,
  isDocumentEditable,
  isTabDirty,
  makeWorkspaceFileKey,
  type WorkspaceTabRecord,
} from "./tab-draft-store";
import {
  WorkspaceTreeModel,
  countLoadedTreeMatches,
  filterLoadedTreeRows,
} from "./tree-model";

const sharedDetachedDrafts = new DetachedDraftPool();
let tabInstanceCounter = 1;

export function useWorkspaceDock(port: WorkspaceFsPort = defaultMockWorkspaceFs) {
  const [workspaces, setWorkspaces] = useState<WorkspaceDescriptor[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>("wt-web");
  const [treeRevision, setTreeRevision] = useState(0);
  const [filterMode, setFilterMode] = useState<"tree" | "search">("tree");
  const [filterQuery, setFilterQuery] = useState("");
  const [searchHits, setSearchHits] = useState<WorkspaceSearchHit[]>([]);
  const [searching, setSearching] = useState(false);

  const [tabs, setTabs] = useState<WorkspaceTabRecord[]>([]);
  const [activeTabKey, setActiveTabKey] = useState<string | null>(null);
  const [closingDirtyTabKey, setClosingDirtyTabKey] = useState<string | null>(null);
  const [selectionRange, setSelectionRange] = useState<[number, number] | null>(null);
  const [auditLedger, setAuditLedger] = useState<FileChangeAuditRecord[]>([]);
  const [discardedStaleLoads, setDiscardedStaleLoads] = useState(0);
  const [notice, setNotice] = useState<string>("");

  const treeByWorkspaceRef = useRef<Map<string, WorkspaceTreeModel>>(new Map());
  const generationRef = useRef(0);

  const getTreeModel = useCallback((workspaceId: string): WorkspaceTreeModel => {
    let model = treeByWorkspaceRef.current.get(workspaceId);
    if (!model) {
      model = new WorkspaceTreeModel();
      treeByWorkspaceRef.current.set(workspaceId, model);
    }
    return model;
  }, []);

  const bumpTree = () => setTreeRevision((v) => v + 1);

  const loadDirectory = useCallback(
    async (workspaceId: string, dirPath: string, append = false, expectedGen?: number) => {
      const gen = expectedGen ?? generationRef.current;
      const model = getTreeModel(workspaceId);
      const cursor = append ? model.getNextCursor(dirPath) : undefined;
      if (append && !cursor) return;
      if (!model.beginLoad(dirPath, append)) return;
      bumpTree();
      try {
        const res = await port.listDirectory(workspaceId, dirPath, { limit: 4, cursor });
        if (gen !== generationRef.current) {
          model.cancelLoad(dirPath);
          setDiscardedStaleLoads((c) => c + 1);
          bumpTree();
          return;
        }
        model.commitLoad(dirPath, res, append);
      } catch (err) {
        if (gen !== generationRef.current) {
          model.cancelLoad(dirPath);
          setDiscardedStaleLoads((c) => c + 1);
          bumpTree();
          return;
        }
        model.failLoad(dirPath, err instanceof Error ? err.message : String(err));
      }
      bumpTree();
    },
    [getTreeModel, port],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const list = await port.listWorkspaces();
      if (cancelled) return;
      setWorkspaces(list);
      const targetWs = list.find((w) => w.workspaceId === activeWorkspaceId) ?? list[0];
      if (targetWs) {
        generationRef.current += 1;
        const model = getTreeModel(targetWs.workspaceId);
        if (!model.hasLoaded("")) {
          await loadDirectory(targetWs.workspaceId, "", false, generationRef.current);
        } else {
          bumpTree();
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeWorkspaceId, getTreeModel, loadDirectory, port]);

  const switchWorkspace = (nextWorkspaceId: string) => {
    if (nextWorkspaceId === activeWorkspaceId) return;
    generationRef.current += 1;
    setActiveWorkspaceId(nextWorkspaceId);
    setSelectionRange(null);
    setSearchHits([]);
  };

  const openFile = useCallback(
    async (workspaceId: string, relativePath: string, jumpLine?: number) => {
      const tabKey = makeWorkspaceFileKey(workspaceId, relativePath);
      const existing = tabs.find((t) => t.tabKey === tabKey);
      if (existing) {
        setActiveTabKey(tabKey);
        if (jumpLine) setSelectionRange([jumpLine, jumpLine]);
        return;
      }
      try {
        const doc = await port.readFile(workspaceId, relativePath);
        const wsMeta = workspaces.find((w) => w.workspaceId === workspaceId);
        const recovered = sharedDetachedDrafts.takeIfValid(tabKey);
        const hasRecovered = Boolean(recovered && recovered.draftText !== doc.text);
        const created: WorkspaceTabRecord = {
          tabKey,
          workspaceId,
          workspaceLabel: wsMeta?.label ?? workspaceId,
          relativePath,
          name: doc.name,
          instanceId: tabInstanceCounter++,
          document: doc,
          editing: hasRecovered,
          draftText: hasRecovered ? recovered!.draftText : doc.text,
          draftBaseSha256: hasRecovered ? recovered!.draftBaseSha256 : doc.sha256,
          conflictMessage: hasRecovered
            ? "已从限时脱离缓冲池恢复你上次未保存的手改草稿。"
            : undefined,
        };
        setTabs((prev) => [...prev, created]);
        setActiveTabKey(tabKey);
        setSelectionRange(jumpLine ? [jumpLine, jumpLine] : null);
      } catch (err) {
        setNotice(`读取文件失败：${err instanceof Error ? err.message : String(err)}`);
      }
    },
    [port, tabs, workspaces],
  );

  const toggleDirectory = async (dirPath: string) => {
    const model = getTreeModel(activeWorkspaceId);
    if (model.isExpanded(dirPath)) {
      model.setExpanded(dirPath, false);
      bumpTree();
      return;
    }
    model.setExpanded(dirPath, true);
    bumpTree();
    if (!model.hasLoaded(dirPath)) {
      await loadDirectory(activeWorkspaceId, dirPath, false, generationRef.current);
    }
  };

  const runFullSearch = async () => {
    const q = filterQuery.trim();
    if (!q) {
      setSearchHits([]);
      return;
    }
    setSearching(true);
    try {
      setSearchHits(await port.searchText(activeWorkspaceId, q));
    } finally {
      setSearching(false);
    }
  };

  const activeTab = tabs.find((t) => t.tabKey === activeTabKey) ?? null;

  const startEditingTab = (tabKey: string) => {
    setTabs((prev) =>
      prev.map((t) =>
        t.tabKey !== tabKey || !isDocumentEditable(t.document)
          ? t
          : {
              ...t,
              editing: true,
              draftText: t.editing ? t.draftText : t.document.text,
              draftBaseSha256: t.editing ? t.draftBaseSha256 : t.document.sha256,
            },
      ),
    );
  };

  const updateDraftText = (tabKey: string, nextText: string) => {
    setTabs((prev) =>
      prev.map((t) => (t.tabKey === tabKey ? { ...t, draftText: nextText } : t)),
    );
  };

  const saveManualEdit = async (tabKey: string, forceOverwriteBaseSha?: string) => {
    const tab = tabs.find((t) => t.tabKey === tabKey);
    if (!tab) return false;
    const res = await executeManualSave(port, tab, forceOverwriteBaseSha);
    setTabs((prev) => prev.map((t) => (t.tabKey === tabKey ? res.updatedTab : t)));
    setNotice(res.notice);
    if (res.ok) {
      setAuditLedger((prev) => [res.audit, ...prev]);
      getTreeModel(tab.workspaceId).markChange(tab.relativePath, "modified");
      bumpTree();
    }
    return res.ok;
  };

  const applyPendingAgentProposal = async (tabKey: string) => {
    const tab = tabs.find((t) => t.tabKey === tabKey);
    if (!tab) return;
    const res = await executeAgentProposalApply(port, tab);
    if (res.updatedTab) {
      setTabs((prev) => prev.map((t) => (t.tabKey === tabKey ? res.updatedTab! : t)));
    }
    if (res.audit) setAuditLedger((prev) => [res.audit!, ...prev]);
    setNotice(res.notice);
  };

  const revertAuditRecord = async (record: FileChangeAuditRecord) => {
    const res = await executeAuditRevert(port, tabs, record);
    if (res.updatedDoc) {
      setTabs((prev) =>
        prev.map((t) =>
          t.tabKey === res.tabKey
            ? {
                ...t,
                document: res.updatedDoc!,
                editing: false,
                draftText: res.updatedDoc!.text,
                draftBaseSha256: res.updatedDoc!.sha256,
              }
            : t,
        ),
      );
    }
    if (res.audit) setAuditLedger((prev) => [res.audit!, ...prev]);
    setNotice(res.notice);
  };

  const requestCloseTab = (tabKey: string) => {
    const tab = tabs.find((t) => t.tabKey === tabKey);
    if (!tab) return;
    if (isTabDirty(tab)) {
      setClosingDirtyTabKey(tabKey);
      return;
    }
    performCloseTab(tabKey, false);
  };

  const performCloseTab = (tabKey: string, preserveDetached: boolean) => {
    const target = tabs.find((t) => t.tabKey === tabKey);
    if (target && preserveDetached && isTabDirty(target)) {
      sharedDetachedDrafts.preserve({
        tabKey: target.tabKey,
        workspaceId: target.workspaceId,
        relativePath: target.relativePath,
        draftText: target.draftText,
        draftBaseSha256: target.draftBaseSha256,
      });
    }
    setClosingDirtyTabKey(null);
    setTabs((prev) => {
      const next = prev.filter((t) => t.tabKey !== tabKey);
      if (activeTabKey === tabKey) setActiveTabKey(next.at(-1)?.tabKey ?? null);
      return next;
    });
  };

  const acceptDiskVersionOnConflict = (tabKey: string) => {
    setTabs((prev) =>
      prev.map((t) => {
        if (t.tabKey !== tabKey || !t.conflictDiskDocument) return t;
        const disk = t.conflictDiskDocument;
        return {
          ...t,
          document: disk,
          editing: false,
          draftText: disk.text,
          draftBaseSha256: disk.sha256,
          conflictKind: undefined,
          conflictDiskDocument: undefined,
          conflictMessage: undefined,
        };
      }),
    );
    setNotice("已采用最新磁盘版本并退出草稿编辑。");
  };

  const selectLineNumber = (lineNo: number, extendRange: boolean) => {
    setSelectionRange((prev) => {
      if (!extendRange || !prev) return [lineNo, lineNo];
      return [Math.min(prev[0], lineNo), Math.max(prev[1], lineNo)];
    });
  };

  const quoteSelectionToChat = () => {
    if (!activeTab) return;
    const range = selectionRange ?? [1, Math.min(6, activeTab.document.text.split("\n").length)];
    const refTag = `[${activeTab.workspaceId}:${activeTab.relativePath}#L${range[0]}-L${range[1]}@${activeTab.document.sha256.slice(0, 8)}]`;
    try {
      sessionStorage.setItem("hlhaya_porta.pending_file_quote", refTag);
    } catch {
      // 忽略受限存储
    }
    setNotice(`已生成带工作区与版本指纹的选区引用 ${refTag}，正在切回对话区…`);
    dispatchZoneAction({ type: "switch_zone", target: "chat" });
  };

  const simulateExternalChangeOnActiveTab = async () => {
    if (!activeTab) return;
    const mutated = await defaultMockWorkspaceFs.simulateExternalDiskMutation(
      activeTab.workspaceId,
      activeTab.relativePath,
      "// [外部进程手改写入] 模拟保存前的并发磁盘变更",
    );
    if (mutated) {
      setNotice(
        `已模拟外部进程修改磁盘上的 ${activeTab.relativePath}（新哈希 ${mutated.sha256.slice(0, 8)}…）；现在点击保存手改将触发冲突保护！`,
      );
    }
  };

  const simulateStaleDirectorySwitch = async () => {
    defaultMockWorkspaceFs.setArtificialDelayMs(260);
    const other = activeWorkspaceId === "wt-web" ? "wt-main" : "wt-web";
    const staleGen = generationRef.current;
    getTreeModel(activeWorkspaceId).reset();
    const pending = loadDirectory(activeWorkspaceId, "", false, staleGen);
    switchWorkspace(other);
    await pending;
    defaultMockWorkspaceFs.setArtificialDelayMs(0);
    setNotice("已演练慢目录请求期间切换工作树：旧工作树的迟到响应已被 generation 守卫安全丢弃。");
  };

  const rawRows = useMemo(() => {
    void treeRevision;
    return getTreeModel(activeWorkspaceId).flatten(
      Boolean(filterQuery.trim() && filterMode === "tree"),
    );
  }, [activeWorkspaceId, filterMode, filterQuery, getTreeModel, treeRevision]);

  const visibleRows = useMemo(
    () => (filterMode === "tree" ? filterLoadedTreeRows(rawRows, filterQuery) : rawRows),
    [filterMode, filterQuery, rawRows],
  );

  const loadedMatchCount = useMemo(
    () => countLoadedTreeMatches(rawRows, filterQuery),
    [filterQuery, rawRows],
  );

  return {
    workspaces,
    activeWorkspaceId,
    switchWorkspace,
    treeModel: getTreeModel(activeWorkspaceId),
    visibleRows,
    loadedMatchCount,
    filterMode,
    setFilterMode,
    filterQuery,
    setFilterQuery,
    searchHits,
    searching,
    runFullSearch,
    toggleDirectory,
    loadMoreInDirectory: (dirPath: string) =>
      loadDirectory(activeWorkspaceId, dirPath, true, generationRef.current),
    openFile,
    tabs,
    activeTab,
    setActiveTabKey,
    closingDirtyTabKey,
    setClosingDirtyTabKey,
    requestCloseTab,
    performCloseTab,
    startEditingTab,
    updateDraftText,
    saveManualEdit,
    applyPendingAgentProposal,
    acceptDiskVersionOnConflict,
    selectionRange,
    selectLineNumber,
    quoteSelectionToChat,
    auditLedger,
    revertAuditRecord,
    discardedStaleLoads,
    simulateExternalChangeOnActiveTab,
    simulateStaleDirectorySwitch,
    notice,
    setNotice,
  };
}
