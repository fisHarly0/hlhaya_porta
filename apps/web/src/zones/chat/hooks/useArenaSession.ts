import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ArenaGroupSummary } from "@hlhaya-porta/contracts";
import type { DaemonConnectionConfig } from "../../../shared/daemon-client";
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
  const api = useMemo(() => studioClient(conn), [conn.mode, conn.baseUrl, conn.bootToken]);

  const [arenaMode, setArenaMode] = useState(false);
  const [arenaModels, setArenaModels] = useState<string[]>([]);
  const [groupsBySession, setGroupsBySession] = useState<Record<string, ArenaGroupSummary[]>>({});
  const [submitting, setSubmitting] = useState(false);
  const [selectingId, setSelectingId] = useState<string | null>(null);

  const groups = sessionId ? (groupsBySession[sessionId] ?? []) : [];
  const hasRunning = groups.some((g) =>
    g.candidates.some((c) => c.status === "running" || c.status === "queued"),
  );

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
    if (!sessionId || conn.mode === "mock") return;
    void loadGroups(sessionId).catch(() => {});
  }, [sessionId, conn.mode, loadGroups]);

  useEffect(() => {
    if (!sessionId || !hasRunning || conn.mode === "mock") return;
    let cancelled = false;
    const timer = setInterval(() => {
      void loadGroups(sessionId)
        .then((next) => {
          if (cancelled) return;
          const stillActive = next.some((g) =>
            g.candidates.some((c) => c.status === "running" || c.status === "queued"),
          );
          if (!stillActive) {
            void refreshSession(sessionId).catch(() => {});
          }
        })
        .catch(() => {});
    }, 180);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [sessionId, hasRunning, conn.mode, loadGroups, refreshSession]);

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
  ) => {
    const trimmed = rawText.trim();
    if (!trimmed || submitting || arenaModels.length < 2) return;
    setSubmitting(true);
    try {
      const sid = sessionId ?? (await ensureSession());
      if (!sid) return;
      onClearInput();
      const started = await api.arenaStart({
        sessionId: sid,
        clientTurnId: crypto.randomUUID(),
        text: trimmed,
        models: arenaModels.slice(0, 3),
      });
      setGroupsBySession((prev) => {
        const cur = prev[sid] ?? [];
        const without = cur.filter((g) => g.arenaGroupId !== started.arenaGroupId);
        return { ...prev, [sid]: [...without, started] };
      });
      await refreshSession(sid);
    } catch (err) {
      setStatusNotice(err instanceof Error ? err.message : String(err));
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
      setStatusNotice(err instanceof Error ? err.message : String(err));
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
    hasRunning,
    submitting,
    selectingId,
    sendArenaTurn,
    selectWinner,
  };
}
