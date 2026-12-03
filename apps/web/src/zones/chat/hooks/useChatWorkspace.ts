import { useEffect, useRef, useState } from "react";
import type { ChatMessage, SessionDetail } from "@hlhaya-porta/contracts";
import {
  normalizeQueueItem,
  portaClient,
  type DaemonConnectionConfig,
  type QueueEntryView,
  type QueueOperation,
} from "../../../shared/daemon-client";
import { INITIAL_SESSIONS, buildTreeFromSessions } from "../../../shared/mock-data";
import { applyStreamDeltaToSession, runSimulatedTurn } from "./mockChatEngine";

let persistedSessionsCache: Record<string, SessionDetail> = INITIAL_SESSIONS;
let persistedActiveSessionId = "sess-root";

export function useChatWorkspace(
  conn: DaemonConnectionConfig,
  initialSessionId?: string,
  onActiveSessionChange?: (sessionId: string) => void,
) {
  const [sessions, setSessionsState] = useState<Record<string, SessionDetail>>(
    () => persistedSessionsCache,
  );
  const [activeId, setActiveIdState] = useState<string>(
    () => initialSessionId ?? persistedActiveSessionId,
  );
  const [input, setInput] = useState("");
  const [selectedModel, setSelectedModel] = useState("gpt-6-astra");
  const [statusNotice, setStatusNotice] = useState("");
  const [decidingApprovalId, setDecidingApprovalId] = useState<string | null>(null);
  const mockAbortRef = useRef<AbortController | null>(null);
  const liveSubAbortRef = useRef<AbortController | null>(null);
  const subscribedRunIdRef = useRef<string | null>(null);

  const setSessions = (
    updater:
      | Record<string, SessionDetail>
      | ((prev: Record<string, SessionDetail>) => Record<string, SessionDetail>),
  ) => {
    setSessionsState((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      persistedSessionsCache = next;
      return next;
    });
  };

  const setActiveId = (nextId: string) => {
    persistedActiveSessionId = nextId;
    setActiveIdState(nextId);
  };

  useEffect(() => {
    if (initialSessionId && persistedSessionsCache[initialSessionId]) {
      setActiveId(initialSessionId);
    }
  }, [initialSessionId]);

  const current = sessions[activeId] ?? Object.values(sessions)[0];
  const isRunning = current?.runStatus === "running";
  const isBusy =
    current?.runStatus === "running" || current?.runStatus === "waiting_approval";
  const queueItems: QueueEntryView[] = (current?.queuedInputs ?? []).map(normalizeQueueItem);

  useEffect(() => {
    if (current?.id && onActiveSessionChange) {
      onActiveSessionChange(current.id);
    }
  }, [current?.id, onActiveSessionChange]);

  const refreshRemoteSession = async (sessionId: string) => {
    const fresh = await portaClient.fetchSession(conn, sessionId);
    setSessions((prev) => ({ ...prev, [fresh.id]: fresh }));
    return fresh;
  };

  const attachRemoteRunStream = (sessionId: string, runId: string) => {
    if (subscribedRunIdRef.current === runId) return;
    liveSubAbortRef.current?.abort();
    const subCtrl = new AbortController();
    liveSubAbortRef.current = subCtrl;
    subscribedRunIdRef.current = runId;

    void portaClient
      .subscribeRunEvents(
        conn,
        runId,
        (ev) => {
          if (
            ev.type === "approval_requested" ||
            ev.type === "stream_reset" ||
            ev.type === "run_finished"
          ) {
            void refreshRemoteSession(sessionId).catch(() => {});
          }
          if (ev.type === "text_delta" || ev.type === "reasoning_delta") {
            setSessions((prev) => {
              const sess = prev[sessionId];
              return sess ? { ...prev, [sessionId]: applyStreamDeltaToSession(sess, ev) } : prev;
            });
          }
        },
        subCtrl.signal,
      )
      .finally(() => {
        if (subscribedRunIdRef.current === runId) subscribedRunIdRef.current = null;
      });
  };

  useEffect(() => {
    if (conn.mode === "mock") return;
    let cancelled = false;
    void (async () => {
      try {
        const list = await portaClient.fetchSessions(conn);
        if (cancelled || list.length === 0) return;
        const details = await Promise.all(
          list.slice(0, 12).map((s) => portaClient.fetchSession(conn, s.id)),
        );
        if (cancelled) return;
        setSessions(Object.fromEntries(details.map((d) => [d.id, d])));
        const first = details[0];
        if (first) {
          setActiveId(first.id);
          if (first.activeRunId) attachRemoteRunStream(first.id, first.activeRunId);
        }
      } catch {
        // 窄桥在 003 扩展前保持既有会话状态
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [conn.mode, conn.baseUrl]);

  const createRootSession = async () => {
    if (conn.mode !== "mock") {
      try {
        const created = await portaClient.createSession(conn, {
          title: `新会话 #${Object.keys(sessions).length + 1}`,
          model: selectedModel,
          workspacePath: "D:\\AAA PROJECT\\hlhaya_porta",
        });
        setSessions((prev) => ({ ...prev, [created.id]: created }));
        setActiveId(created.id);
        setStatusNotice(`已创建会话 ${created.id.slice(0, 8)}`);
      } catch (err) {
        setStatusNotice(`创建会话失败：${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    const id = `sess-${Date.now().toString(36)}`;
    const now = new Date().toISOString();
    const created: SessionDetail = {
      id,
      title: `新会话 #${Object.keys(sessions).length + 1}`,
      origin: "native",
      workspacePath: "D:\\AAA PROJECT\\hlhaya_porta",
      model: selectedModel,
      runStatus: "idle",
      createdAt: now,
      updatedAt: now,
      messages: [],
      runs: [],
      compactions: [],
      queuedInputs: [],
      pendingApprovals: [],
      mediaJobs: [],
    };
    setSessions((prev) => ({ ...prev, [id]: created }));
    setActiveId(id);
  };

  const forkFromMessage = async (msg: ChatMessage) => {
    if (msg.commitState !== "committed") return;
    if (conn.mode !== "mock") {
      try {
        const forked = await portaClient.forkSession(conn, current.id, {
          fromMessageId: msg.id,
          title: `分叉自 #${msg.ordinal}: ${current.title.slice(0, 18)}`,
        });
        setSessions((prev) => ({ ...prev, [forked.id]: forked }));
        setActiveId(forked.id);
        setStatusNotice(`已创建分叉会话 ${forked.id}`);
      } catch (err) {
        setStatusNotice(`分叉请求失败：${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    const forkId = `sess-fork-${Date.now().toString(36)}`;
    const now = new Date().toISOString();
    const copied = current.messages
      .filter((m) => m.commitState === "committed" && m.ordinal <= msg.ordinal)
      .map((m) => ({ ...m, parts: [...m.parts] }));

    const nextSession: SessionDetail = {
      id: forkId,
      title: `分叉 #${msg.ordinal} · ${current.title.replace(/^分叉.*?·\s*/, "").slice(0, 14)}`,
      origin: "native",
      workspacePath: current.workspacePath,
      model: selectedModel,
      runStatus: "idle",
      parentSessionId: current.id,
      forkedFromMessageId: msg.id,
      createdAt: now,
      updatedAt: now,
      messages: copied,
      runs: [],
      compactions: [],
      queuedInputs: [],
      pendingApprovals: [],
      mediaJobs: [],
    };
    setSessions((prev) => ({ ...prev, [forkId]: nextSession }));
    setActiveId(forkId);
    setStatusNotice(`已按确定性序号 ordinal <= ${msg.ordinal} 建立分叉会话，原会话不受影响。`);
  };

  const triggerMockTurn = (sid: string, text: string) =>
    runSimulatedTurn(
      sid,
      text,
      (id) => persistedSessionsCache[id],
      setSessions,
      (ctrl) => {
        mockAbortRef.current = ctrl;
      },
    );

  const sendTurn = async () => {
    const promptText = input.trim();
    if (!promptText || isBusy) return;
    setInput("");
    setStatusNotice("");
    const clientTurnId = crypto.randomUUID();

    if (conn.mode !== "mock") {
      try {
        const accepted = await portaClient.createTurn(conn, current.id, {
          clientTurnId,
          text: promptText,
          model: selectedModel,
          enableReasoning: true,
        });
        setStatusNotice(`已占座 Run ${accepted.run.runId}，正在接收实时事件流…`);
        setSessions((prev) => ({
          ...prev,
          [current.id]: {
            ...prev[current.id],
            runStatus: accepted.run.status,
            activeRunId: accepted.run.runId,
          },
        }));
        attachRemoteRunStream(current.id, accepted.run.runId);
      } catch (err) {
        setStatusNotice(`请求未完成：${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    await triggerMockTurn(current.id, promptText);
  };

  const enqueueInput = async (sendNow: boolean) => {
    const promptText = input.trim();
    if (!promptText) return;
    setInput("");
    const clientTurnId = crypto.randomUUID();

    if (conn.mode !== "mock") {
      try {
        await portaClient.enqueueTurn(conn, current.id, {
          clientTurnId,
          text: promptText,
          sendNow,
        });
        const fresh = await refreshRemoteSession(current.id);
        if (fresh.activeRunId) attachRemoteRunStream(fresh.id, fresh.activeRunId);
        setStatusNotice(sendNow ? "已登记下步优先插话 (Send Now)。" : "已加入当前会话排队队列。");
      } catch (err) {
        setStatusNotice(`入队失败：${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    const entry: QueueEntryView = {
      id: `q-${Date.now().toString(36)}`,
      clientTurnId,
      text: promptText,
      createdAt: new Date().toISOString(),
      sendNow,
      held: false,
      state: "queued",
    };
    setSessions((prev) => ({
      ...prev,
      [current.id]: {
        ...prev[current.id],
        queuedInputs: [...prev[current.id].queuedInputs, entry],
      },
    }));
    setStatusNotice(
      sendNow
        ? "已登记 Send Now：将在下一次模型调用边界优先注入。"
        : "已加入顺序队列：当前活动运行结束后自动接续，若中途停止则转为 held 挂起。",
    );
  };

  const handleQueueAction = async (entryId: string, action: QueueOperation) => {
    if (conn.mode !== "mock") {
      try {
        await portaClient.queueAction(conn, current.id, entryId, action);
        const fresh = await refreshRemoteSession(current.id);
        if (fresh.activeRunId) attachRemoteRunStream(fresh.id, fresh.activeRunId);
      } catch (err) {
        setStatusNotice(`队列操作失败：${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    const sid = current.id;
    const target = queueItems.find((q) => q.id === entryId);
    if (!target) return;

    if (action === "remove") {
      setSessions((prev) => ({
        ...prev,
        [sid]: {
          ...prev[sid],
          queuedInputs: prev[sid].queuedInputs
            .map(normalizeQueueItem)
            .map((q) => (q.id === entryId ? { ...q, state: "deleted" as const } : q)),
        },
      }));
      setStatusNotice("已从队列移除该条消息。");
      return;
    }

    if (!isBusy && (action === "resume" || action === "send-now")) {
      setSessions((prev) => ({
        ...prev,
        [sid]: {
          ...prev[sid],
          queuedInputs: prev[sid].queuedInputs
            .map(normalizeQueueItem)
            .map((q) =>
              q.id === entryId ? { ...q, held: false, state: "consumed" as const } : q,
            ),
        },
      }));
      setStatusNotice(`已恢复挂起消息并启动新回合：${target.text.slice(0, 22)}…`);
      await triggerMockTurn(sid, target.text);
      return;
    }

    setSessions((prev) => ({
      ...prev,
      [sid]: {
        ...prev[sid],
        queuedInputs: prev[sid].queuedInputs
          .map(normalizeQueueItem)
          .map((q) =>
            q.id === entryId
              ? { ...q, held: false, sendNow: action === "send-now" ? true : q.sendNow }
              : q,
          ),
      },
    }));
    setStatusNotice(
      action === "send-now" ? "已切换为下步立即插话 (Send Now)。" : "已解除 held 挂起状态。",
    );
  };

  const decideApproval = async (approvalId: string, approve: boolean) => {
    setDecidingApprovalId(approvalId);
    try {
      if (conn.mode !== "mock") {
        await portaClient.decideApproval(conn, approvalId, approve);
        const fresh = await refreshRemoteSession(current.id);
        if (fresh.activeRunId) attachRemoteRunStream(fresh.id, fresh.activeRunId);
        setStatusNotice(approve ? "已批准执行该受控提案。" : "已拒绝该提案，未修改磁盘文件。");
        return;
      }

      const sid = current.id;
      const now = new Date().toISOString();
      setSessions((prev) => {
        const sess = prev[sid];
        const nextApprovals = sess.pendingApprovals.map((a) =>
          a.id === approvalId
            ? {
                ...a,
                status: (approve ? "applied" : "rejected") as "applied" | "rejected",
                resolvedAt: now,
              }
            : a,
        );
        const stillPending = nextApprovals.some((a) => a.status === "pending");
        return {
          ...prev,
          [sid]: {
            ...sess,
            runStatus: stillPending ? "waiting_approval" : "completed",
            activeRunId: stillPending ? sess.activeRunId : undefined,
            pendingApprovals: nextApprovals,
          },
        };
      });
      setStatusNotice(
        approve
          ? "已校验文件前像 SHA-256 并应用提案（并发重复点击按幂等单次生效）。"
          : "已拒绝该受控提案，工作区原文件保持不变。",
      );
    } catch (err) {
      setStatusNotice(`审批提交失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setDecidingApprovalId(null);
    }
  };

  const stopExplicit = async () => {
    if (!current.activeRunId && !isBusy) return;
    if (conn.mode !== "mock" && current.activeRunId) {
      try {
        await portaClient.cancelRun(conn, current.activeRunId);
        liveSubAbortRef.current?.abort();
        await refreshRemoteSession(current.id).catch(() => {});
        setStatusNotice(`已取消运行 ${current.activeRunId}，未消费队列已转为 held 挂起。`);
      } catch (err) {
        setStatusNotice(`取消失败：${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    mockAbortRef.current?.abort();
    setSessions((prev) => {
      const sess = prev[current.id];
      const heldQueue = sess.queuedInputs
        .map(normalizeQueueItem)
        .map((q) => (q.state === "queued" ? { ...q, held: true } : q));
      return {
        ...prev,
        [current.id]: {
          ...sess,
          runStatus: "cancelled",
          activeRunId: undefined,
          queuedInputs: heldQueue,
        },
      };
    });
    setStatusNotice("已停止生成：未完成文本标记为已中断，未消费排队项已转为 held 挂起保护。");
  };

  return {
    treeNodes: buildTreeFromSessions(sessions),
    current,
    isRunning,
    isBusy,
    queueItems,
    decidingApprovalId,
    input,
    setInput,
    selectedModel,
    setSelectedModel,
    statusNotice,
    setStatusNotice,
    setActiveId,
    createRootSession,
    forkFromMessage,
    sendTurn,
    enqueueInput,
    handleQueueAction,
    decideApproval,
    stopExplicit,
  };
}
