import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ArenaGroupSummary, ArenaStreamEvent, TurnPromptContext } from "@hlhaya-porta/contracts";
import type { DaemonConnectionConfig } from "../../../shared/daemon-client";
import { formatPortaErrorMessage } from "../../../shared/error-presenter";
import { studioClient } from "../../../shared/studio-client";

export function useArenaSession(opts: {
  conn: DaemonConnectionConfig;
  sessionId?: string;
  availableModels: Array<{ id: string; label: string }>;
  refreshSession: (sid: string) => Promise<unknown>;
  setStatusNotice: (msg: string) => void;
}) {
  const { conn, sessionId, availableModels, refreshSession, setStatusNotice } = opts;
  const connRef = useRef(conn);
  connRef.current = conn;
  const refreshSessionRef = useRef(refreshSession);
  refreshSessionRef.current = refreshSession;
  const api = useMemo(() => studioClient(conn), [conn.mode, conn.baseUrl, conn.bootToken]);

  const [arenaMode, setArenaMode] = useState(false);
  const [arenaModels, setArenaModels] = useState<string[]>([]);
  const [groupsBySession, setGroupsBySession] = useState<Record<string, ArenaGroupSummary[]>>({});
  const [toolBadgeByMsg, setToolBadgeByMsg] = useState<
    Record<string, { toolName: string; status: string; summary: string }>
  >({});
  const [submitting, setSubmitting] = useState(false);
  const [selectingId, setSelectingId] = useState<string | null>(null);

  const groups = sessionId ? (groupsBySession[sessionId] ?? []) : [];
  const activeGroup = groups.find((g) =>
    g.candidates.some((c) => c.status === "running" || c.status === "queued"),
  );
  const activeGroupId = activeGroup?.arenaGroupId;
  const hasRunning = Boolean(activeGroupId);

  const loadGroups = useCallback(
    async (sid: string) => {
      if (connRef.current.mode === "mock" || !sid) return [];
      const list = await api.arenaList(sid);
      setGroupsBySession((prev) => ({ ...prev, [sid]: list }));
      return list;
    },
    [api],
  );

  useEffect(() => {
    setToolBadgeByMsg({});
    if (!sessionId || conn.mode === "mock") return;
    void loadGroups(sessionId).catch(() => {});
  }, [sessionId, conn.mode, loadGroups]);

  useEffect(() => {
    if (!sessionId || !activeGroupId || conn.mode === "mock") return;
    const ctrl = new AbortController();
    const applyEvent = (ev: ArenaStreamEvent) => {
      if (ctrl.signal.aborted) return;
      if (ev.type === "snapshot" || ev.type === "group_done") {
        setGroupsBySession((prev) => ({
          ...prev,
          [sessionId]: (prev[sessionId] ?? []).map((g) =>
            g.arenaGroupId === ev.group.arenaGroupId ? ev.group : g,
          ),
        }));
        if (ev.type === "group_done") {
          void refreshSessionRef.current(sessionId).catch(() => {});
        }
        return;
      }
      if (ev.type === "candidate_tool") {
        setToolBadgeByMsg((prev) => {
          const keys = Object.keys(prev);
          const base =
            keys.length >= 64 && !prev[ev.assistantMessageId]
              ? Object.fromEntries(keys.slice(keys.length - 63).map((k) => [k, prev[k]]))
              : prev;
          return {
            ...base,
            [ev.assistantMessageId]: {
              toolName: ev.toolName,
              status: ev.status,
              summary: ev.summary,
            },
          };
        });
        return;
      }
      setGroupsBySession((prev) => ({
        ...prev,
        [sessionId]: (prev[sessionId] ?? []).map((g) => {
          if (g.arenaGroupId !== ev.arenaGroupId) return g;
          return {
            ...g,
            candidates: g.candidates.map((c) => {
              if (ev.type === "candidate_done") {
                return c.assistantMessageId === ev.candidate.assistantMessageId ? ev.candidate : c;
              }
              if (c.assistantMessageId !== ev.assistantMessageId) return c;
              if (ev.type === "candidate_reset") return { ...c, text: "" };
              if (ev.type === "candidate_delta") {
                return {
                  ...c,
                  text: c.text + ev.delta,
                  ...(ev.ttftMs !== undefined && c.ttftMs === undefined ? { ttftMs: ev.ttftMs } : {}),
                };
              }
              return c;
            }),
          };
        }),
      }));
    };

    void api.subscribeArena(sessionId, activeGroupId, applyEvent, ctrl.signal).catch(() => {
      if (!ctrl.signal.aborted) {
        void loadGroups(sessionId)
          .then(() => refreshSessionRef.current(sessionId))
          .catch(() => {});
      }
    });
    return () => {
      ctrl.abort();
    };
  }, [sessionId, activeGroupId, conn.mode, api, loadGroups]);

  const toggleArenaMode = () => {
    setArenaMode((prev) => {
      const next = !prev;
      if (next && arenaModels.length < 2) {
        const defaults = availableModels.slice(0, 2).map((m) => m.id);
        setArenaModels(defaults.length >= 2 ? defaults : ["gpt-5.4", "gpt-4.1"]);
      }
      return next;
    });
  };

  const toggleModel = (modelId: string) => {
    setArenaModels((prev) => {
      if (prev.includes(modelId)) {
        return prev.length > 2 ? prev.filter((m) => m !== modelId) : prev;
      }
      if (prev.length >= 3) return [...prev.slice(1), modelId];
      return [...prev, modelId];
    });
  };

  const sendArenaTurn = async (
    rawText: string,
    ensureSession: () => Promise<string | undefined>,
    onClearInput: () => void,
    options?: { promptContext?: TurnPromptContext; enableTools?: boolean },
  ) => {
    const trimmed = rawText.trim();
    if (!trimmed || submitting || arenaModels.length < 2) return;
    setSubmitting(true);
    try {
      const sid = sessionId ?? (await ensureSession());
      if (!sid) return;
      const started = await api.arenaStart({
        sessionId: sid,
        clientTurnId: crypto.randomUUID(),
        text: trimmed,
        models: arenaModels.slice(0, 3),
        ...(options?.promptContext ? { promptContext: options.promptContext } : {}),
        ...(options?.enableTools !== undefined ? { enableTools: options.enableTools } : {}),
      });
      onClearInput();
      setGroupsBySession((prev) => {
        const cur = prev[sid] ?? [];
        const without = cur.filter((g) => g.arenaGroupId !== started.arenaGroupId);
        return { ...prev, [sid]: [...without, started] };
      });
      await refreshSession(sid);
    } catch (err) {
      setStatusNotice(formatPortaErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const selectWinner = async (arenaGroupId: string, winnerMessageId: string) => {
    if (!sessionId || selectingId) return;
    setSelectingId(winnerMessageId);
    try {
      const updated = await api.arenaSelectWinner({
        sessionId,
        arenaGroupId,
        winnerMessageId,
      });
      setGroupsBySession((prev) => ({
        ...prev,
        [sessionId]: (prev[sessionId] ?? []).map((g) =>
          g.arenaGroupId === arenaGroupId ? updated : g,
        ),
      }));
      await refreshSession(sessionId);
    } catch (err) {
      setStatusNotice(formatPortaErrorMessage(err));
    } finally {
      setSelectingId(null);
    }
  };

  return {
    arenaMode,
    setArenaMode,
    arenaModels,
    toggleArenaMode,
    toggleModel,
    groups,
    toolBadgeByMsg,
    hasRunning,
    submitting,
    selectingId,
    sendArenaTurn,
    selectWinner,
  };
}
