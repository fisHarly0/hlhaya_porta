import { useEffect, useMemo, useState } from "react";
import type {
  BranchCompareView,
  CompactSessionRequest,
  ConversationTreeNode,
  SessionDetail,
  SessionSearchHit,
  SessionSummary,
} from "@hlhaya-porta/contracts";
import { portaClient, type DaemonConnectionConfig } from "../../../shared/daemon-client";
import { sessionProClient } from "../../../shared/session-pro-client";

interface SessionWorkspaceBridge {
  sessions: Record<string, SessionDetail>;
  treeNodes: ConversationTreeNode[];
  current?: SessionDetail;
  setActiveId: (id: string) => void;
  setSessions: (
    updater:
      | Record<string, SessionDetail>
      | ((prev: Record<string, SessionDetail>) => Record<string, SessionDetail>),
  ) => void;
  refreshRemoteSession: (id: string) => Promise<SessionDetail>;
  setStatusNotice: (msg: string) => void;
}

function rootAncestorOf(sessionId: string, byId: Map<string, ConversationTreeNode>): string {
  const seen = new Set<string>();
  let cur = sessionId;
  while (!seen.has(cur)) {
    seen.add(cur);
    const node = byId.get(cur);
    if (!node?.parentSessionId || !byId.has(node.parentSessionId)) return cur;
    cur = node.parentSessionId;
  }
  return cur;
}

function estimateContextTokens(session?: SessionDetail): number {
  if (!session) return 0;
  const committed = session.messages.filter((m) => m.commitState === "committed");
  if (!committed.length) return 0;
  const latest = session.compactions.at(-1);
  const tail = latest?.toOrdinal
    ? committed.filter((m) => m.ordinal > latest.toOrdinal!)
    : committed;
  const tailChars = tail.reduce(
    (sum, m) =>
      sum +
      m.parts.reduce((acc, p) => acc + (p.type === "text" ? p.text.length : 0), 0),
    0,
  );
  const recapChars = latest ? latest.summaryMarkdown.length : 0;
  return Math.max(1, Math.ceil((tailChars + recapChars) / 3));
}

export function useSessionPro(conn: DaemonConnectionConfig, ws: SessionWorkspaceBridge) {
  const [searchQuery, setSearchQuery] = useState("");
  const [searchHits, setSearchHits] = useState<SessionSearchHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [jumpMessageId, setJumpMessageId] = useState<string | undefined>();

  const [renameTarget, setRenameTarget] = useState<{ sessionId: string; title: string } | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [trashItems, setTrashItems] = useState<SessionSummary[]>([]);
  const [compactOpen, setCompactOpen] = useState(false);
  const [busyAction, setBusyAction] = useState(false);

  const [compareOpen, setCompareOpen] = useState(false);
  const [comparePeerId, setComparePeerId] = useState("");
  const [compareView, setCompareView] = useState<BranchCompareView | null>(null);

  // 搜索防抖（真实守护进程走 SQLite FTS5，mock 模式走本地即时匹配）
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchHits([]);
      setSearching(false);
      return;
    }
    if (conn.mode === "mock") {
      const lower = q.replace(/^(?:"(.*)"|“(.*)”)$/u, "$1$2").trim().toLowerCase();
      setSearching(false);
      if (!lower) { setSearchHits([]); return; }
      const hits: SessionSearchHit[] = [];
      for (const s of Object.values(ws.sessions)) {
        if (s.deletedAt) continue;
        if (s.title.toLowerCase().includes(lower)) {
          hits.push({
            sessionId: s.id,
            sessionTitle: s.title,
            workspacePath: s.workspacePath,
            matchedIn: "title",
            snippet: s.title,
            updatedAt: s.updatedAt,
          });
        }
        for (const m of s.messages) {
          if (m.commitState !== "committed" || !["user","assistant"].includes(m.role)) continue;
          const txt = m.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ");
          const at = txt.toLowerCase().indexOf(lower);
          if (at >= 0) {
            hits.push({
              sessionId: s.id,
              sessionTitle: s.title,
              workspacePath: s.workspacePath,
              messageId: m.id,
              ordinal: m.ordinal,
              matchedIn: "message",
              snippet: (at > 24 ? "…" : "") + txt.slice(Math.max(0, at - 24), at + 90),
              updatedAt: s.updatedAt,
            });
          }
        }
      }
      setSearchHits(hits.slice(0, 30));
      return;
    }
    let cancelled = false;
    setSearchHits([]);
    setSearching(true);
    const timer = setTimeout(() => {
      void sessionProClient
        .search(conn, q, 30)
        .then((rows) => {
          if (!cancelled) setSearchHits(rows);
        })
        .catch((err) => {
          if (!cancelled) ws.setStatusNotice(`搜索失败：${err instanceof Error ? err.message : String(err)}`);
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [conn, searchQuery, ws.sessions]);

  const lineagePeers = useMemo(() => {
    if (!ws.current) return [];
    const byId = new Map(ws.treeNodes.map((n) => [n.sessionId, n]));
    if (!byId.has(ws.current.id)) return [];
    const myRoot = rootAncestorOf(ws.current.id, byId);
    return ws.treeNodes.filter(
      (n) => n.sessionId !== ws.current!.id && rootAncestorOf(n.sessionId, byId) === myRoot,
    );
  }, [ws.current, ws.treeNodes]);

  useEffect(() => {
    if (!compareOpen || !ws.current) return;
    const validPeer =
      lineagePeers.find((p) => p.sessionId === comparePeerId)?.sessionId ??
      lineagePeers[0]?.sessionId ??
      "";
    if (!validPeer) {
      setCompareOpen(false);
      setCompareView(null);
      return;
    }
    if (validPeer !== comparePeerId) setComparePeerId(validPeer);
    if (conn.mode === "mock") {
      const peer = ws.sessions[validPeer];
      if (!peer) return;
      setCompareView({
        leftSessionId: ws.current.id,
        rightSessionId: peer.id,
        commonAncestorSessionId: ws.current.parentSessionId ?? ws.current.id,
        forkOrdinal: 2,
        left: {
          sessionId: ws.current.id,
          title: ws.current.title,
          model: ws.current.model,
          turns: ws.current.messages.filter((m) => m.commitState === "committed" && m.ordinal > 2),
          runCount: ws.current.runs.length,
          totalDurationMs: 1200,
          knownInputTokens: 0,
          knownOutputTokens: 0,
          unknownUsageRuns: ws.current.runs.length,
        },
        right: {
          sessionId: peer.id,
          title: peer.title,
          model: peer.model,
          turns: peer.messages.filter((m) => m.commitState === "committed" && m.ordinal > 2),
          runCount: peer.runs.length,
          totalDurationMs: 900,
          knownInputTokens: 0,
          knownOutputTokens: 0,
          unknownUsageRuns: peer.runs.length,
        },
      });
      return;
    }
    let cancelled = false;
    void sessionProClient
      .compare(conn, ws.current.id, validPeer)
      .then((view) => {
        if (!cancelled) setCompareView(view);
      })
      .catch((err) => {
        if (!cancelled) ws.setStatusNotice(`分叉对比读取失败：${err instanceof Error ? err.message : String(err)}`);
      });
    return () => {
      cancelled = true;
    };
  }, [compareOpen, comparePeerId, conn, lineagePeers, ws.current?.id]);

  const selectSearchHit = async (hit: SessionSearchHit) => {
    if (!ws.sessions[hit.sessionId] && conn.mode !== "mock") {
      try {
        const detail = await portaClient.fetchSession(conn, hit.sessionId);
        ws.setSessions((prev) => ({ ...prev, [detail.id]: detail }));
      } catch (err) {
        ws.setStatusNotice(err instanceof Error ? err.message : String(err));
        return;
      }
    }
    ws.setActiveId(hit.sessionId);
    setJumpMessageId(hit.messageId);
    setCompareOpen(false);
  };

  const submitRename = async (nextTitle: string) => {
    if (!renameTarget) return;
    const trimmed = nextTitle.trim();
    if (!trimmed) return;
    setBusyAction(true);
    try {
      if (conn.mode !== "mock") {
        const res = await sessionProClient.lifecycle(conn, renameTarget.sessionId, {
          action: "rename",
          title: trimmed,
        });
        if (res.session) {
          ws.setSessions((prev) =>
            prev[renameTarget.sessionId]
              ? { ...prev, [renameTarget.sessionId]: { ...prev[renameTarget.sessionId], ...res.session } }
              : prev,
          );
        }
      } else {
        ws.setSessions((prev) => ({
          ...prev,
          [renameTarget.sessionId]: {
            ...prev[renameTarget.sessionId],
            title: trimmed,
            updatedAt: new Date().toISOString(),
          },
        }));
      }
      setRenameTarget(null);
    } catch (err) {
      ws.setStatusNotice(`重命名失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyAction(false);
    }
  };

  const togglePin = async (sessionId: string, pinned: boolean) => {
    try {
      if (conn.mode !== "mock") {
        const res = await sessionProClient.lifecycle(conn, sessionId, { action: "pin", pinned });
        if (res.session) {
          ws.setSessions((prev) =>
            prev[sessionId]
              ? {
                  ...prev,
                  [sessionId]: {
                    ...prev[sessionId],
                    pinnedAt: res.session!.pinnedAt,
                    updatedAt: res.session!.updatedAt,
                  },
                }
              : prev,
          );
        }
      } else {
        const stamp = new Date().toISOString();
        ws.setSessions((prev) => ({
          ...prev,
          [sessionId]: {
            ...prev[sessionId],
            pinnedAt: pinned ? stamp : undefined,
            updatedAt: stamp,
          },
        }));
      }
    } catch (err) {
      ws.setStatusNotice(`置顶操作失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const moveToTrash = async (sessionId: string) => {
    try {
      const fallbackNext = ws.treeNodes.find((n) => n.sessionId !== sessionId)?.sessionId ?? "";
      if (conn.mode !== "mock") {
        await sessionProClient.lifecycle(conn, sessionId, { action: "trash" });
        ws.setSessions((prev) => {
          const copy = { ...prev };
          delete copy[sessionId];
          return copy;
        });
      } else {
        const stamp = new Date().toISOString();
        ws.setSessions((prev) => ({
          ...prev,
          [sessionId]: { ...prev[sessionId], deletedAt: stamp, pinnedAt: undefined },
        }));
      }
      if (ws.current?.id === sessionId) {
        ws.setActiveId(fallbackNext);
        setCompareOpen(false);
      }
      ws.setStatusNotice("会话已移入回收站，可随时从左下角回收站恢复或彻底清除。");
    } catch (err) {
      ws.setStatusNotice(`移入回收站失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const openTrash = async () => {
    setTrashOpen(true);
    if (conn.mode === "mock") {
      setTrashItems(Object.values(ws.sessions).filter((s) => Boolean(s.deletedAt)));
      return;
    }
    try {
      setTrashItems(await sessionProClient.listTrash(conn));
    } catch (err) {
      ws.setStatusNotice(`读取回收站失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const restoreFromTrash = async (sessionId: string) => {
    setBusyAction(true);
    try {
      if (conn.mode !== "mock") {
        await sessionProClient.lifecycle(conn, sessionId, { action: "restore" });
        const restored = await portaClient.fetchSession(conn, sessionId);
        ws.setSessions((prev) => ({ ...prev, [restored.id]: restored }));
        setTrashItems((prev) => prev.filter((item) => item.id !== sessionId));
        ws.setActiveId(restored.id);
      } else {
        ws.setSessions((prev) => ({
          ...prev,
          [sessionId]: { ...prev[sessionId], deletedAt: undefined },
        }));
        setTrashItems((prev) => prev.filter((item) => item.id !== sessionId));
        ws.setActiveId(sessionId);
      }
      ws.setStatusNotice("已从回收站恢复该会话。");
    } catch (err) {
      ws.setStatusNotice(`恢复会话失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyAction(false);
    }
  };

  const purgeFromTrash = async (sessionId: string) => {
    setBusyAction(true);
    try {
      if (conn.mode !== "mock") {
        await sessionProClient.lifecycle(conn, sessionId, { action: "purge" });
      } else {
        ws.setSessions((prev) => {
          const copy = { ...prev };
          delete copy[sessionId];
          return copy;
        });
      }
      setTrashItems((prev) => prev.filter((item) => item.id !== sessionId));
      ws.setStatusNotice("已彻底删除该会话消息记录（已结算用量与文件审计账本保留）。");
    } catch (err) {
      ws.setStatusNotice(`彻底删除失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyAction(false);
    }
  };

  const submitCompact = async (req: CompactSessionRequest) => {
    if (!ws.current) return;
    setBusyAction(true);
    try {
      if (conn.mode !== "mock") {
        const rec = await sessionProClient.compact(conn, ws.current.id, req);
        await ws.refreshRemoteSession(ws.current.id);
        setCompactOpen(false);
        ws.setStatusNotice(
          `已完成上下文压缩（#1..#${rec.toOrdinal ?? "?"}，预计节省 ~${rec.savedTokensEstimate ?? 0} tok）。`,
        );
      } else {
        const committed = ws.current.messages.filter((m) => m.commitState === "committed");
        const target = committed.find((m) => m.id === req.upToMessageId) ?? committed.at(-1);
        if (!target) return;
        const rec = {
          id: `cmp-${Date.now().toString(36)}`,
          sessionId: ws.current.id,
          compactedUpToMessageId: target.id,
          fromOrdinal: 1,
          toOrdinal: target.ordinal,
          summarySha256: "mock000000000000",
          summaryMarkdown: req.customSummary?.trim() || `已归档 #1..#${target.ordinal} 历史要点。`,
          savedTokensEstimate: 120,
          createdAt: new Date().toISOString(),
        };
        ws.setSessions((prev) => ({
          ...prev,
          [ws.current!.id]: {
            ...prev[ws.current!.id],
            compactions: [...prev[ws.current!.id].compactions, rec],
          },
        }));
        setCompactOpen(false);
      }
    } catch (err) {
      ws.setStatusNotice(`上下文压缩失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusyAction(false);
    }
  };

  return {
    searchQuery,
    setSearchQuery,
    searchHits,
    searching,
    jumpMessageId,
    setJumpMessageId,
    selectSearchHit,
    renameTarget,
    setRenameTarget,
    submitRename,
    togglePin,
    moveToTrash,
    trashOpen,
    setTrashOpen,
    trashItems,
    openTrash,
    restoreFromTrash,
    purgeFromTrash,
    compactOpen,
    setCompactOpen,
    submitCompact,
    busyAction,
    lineagePeers,
    compareOpen,
    setCompareOpen,
    comparePeerId,
    setComparePeerId,
    compareView,
    estimatedTokens: estimateContextTokens(ws.current),
  };
}
