import { useEffect, useRef, useState } from "react";
import type {
  ChatDocAttachment,
  ChatImageAttachment,
  ChatMessage,
  GitContextTarget,
  SessionDetail,
  SwipeMessageRequest,
  TurnPromptContext,
} from "@hlhaya-porta/contracts";
import {
  normalizeQueueItem,
  portaClient,
  type DaemonConnectionConfig,
  type QueueEntryView,
  type QueueOperation,
} from "../../../shared/daemon-client";
import { INITIAL_SESSIONS, buildTreeFromSessions } from "../../../shared/mock-data";
import { useFilePanel } from "../../../shared/file-panel";
import { sameRoot } from "../../../workspace-dock/useWorkspaceDock";
import { watchRun } from "./watch-run";
import { useSubmission, applyReceipt } from "./use-submission";
import { runSimulatedTurn } from "./mockChatEngine";
import { useEngineChoice } from "../components/EngineChoice";
import { useFirstSend } from "./use-first-send";

let persistedSessionsCache: Record<string, SessionDetail> = INITIAL_SESSIONS;
let persistedActiveSessionId = "sess-root";

export function useChatWorkspace(
  conn: DaemonConnectionConfig,
  initialSessionId?: string,
  onActiveSessionChange?: (sessionId: string) => void,
) {
  const [sessions, setSessionsState] = useState<Record<string, SessionDetail>>(
    () => conn.mode === "mock" ? persistedSessionsCache : {},
  );
  const [activeId, setActiveIdState] = useState<string>(
    () => initialSessionId ?? (conn.mode === "mock" ? persistedActiveSessionId : ""),
  );
  const panel = useFilePanel();
  const [input, setInput] = useState("");
  const [selectedModel, setSelectedModel] = useState("gpt-6-astra");
  const [statusNotice, setStatusNotice] = useState("");
  const [decidingApprovalId, setDecidingApprovalId] = useState<string | null>(null);
  const [swipingMessageId, setSwipingMessageId] = useState<string | null>(null);
  const mockAbortRef = useRef<AbortController | null>(null);
  const selection = useRef(activeId);
  const selectionVersion = useRef(0);
  const readOrder = useRef(0);
  const preparing = useRef(new Set<string>());
  const latestRead = useRef(new Map<string, number>());
  const [workspacePath,setWorkspacePath] = useState("");

  const setSessions = (
    updater:
      | Record<string, SessionDetail>
      | ((prev: Record<string, SessionDetail>) => Record<string, SessionDetail>),
  ) => {
    setSessionsState((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      if (conn.mode === "mock") persistedSessionsCache = next;
      return next;
    });
  };

  const setActiveId = (nextId: string) => {
    selectionVersion.current++;
    selection.current = nextId;
    if (conn.mode === "mock") persistedActiveSessionId = nextId;
    setActiveIdState(nextId);
    onActiveSessionChange?.(nextId);
  };

  useEffect(() => {
    if (!initialSessionId) return;
    if (selection.current !== initialSessionId) setActiveId(initialSessionId);
    if (conn.mode !== "mock" && !sessions[initialSessionId]) void refreshRemoteSession(initialSessionId).catch(() => {});
  }, [initialSessionId]);

  const current = sessions[activeId];
  const activeRun = current?.runs.find(r => r.runId === current.activeRunId);
  const engineChoice = useEngineChoice(conn, current?.id ?? "", activeRun ? activeRun.engine ?? "porta-native" : undefined);
  const quotes = panel.quotes[activeId] ?? [];
  useEffect(() => {
    if (current) panel.setBinding({id: current.id, path: current.workspacePath, approvals: current.pendingApprovals,
      status: current.id + ":" + current.runStatus + ":" + current.pendingApprovals.map(a => a.id + a.status).join(",")});
    else panel.setBinding(undefined);
  }, [current, panel.setBinding]);
  const isRunning = current?.runStatus === "running";
  const isBusy =
    current?.runStatus === "running" || current?.runStatus === "waiting_approval";
  const queueItems: QueueEntryView[] = (current?.queuedInputs ?? []).map(normalizeQueueItem);

  const refreshRemoteSession = async (sessionId: string, signal?: AbortSignal) => {
    const ticket = ++readOrder.current;
    const fresh = await portaClient.fetchSession(conn, sessionId);
    if (!signal?.aborted && ticket > (latestRead.current.get(sessionId) ?? 0)) {
      latestRead.current.set(sessionId, ticket);
      setSessions((prev) => {
        const old = prev[sessionId]?.runs;
        const oldRun = old?.at(-1);
        const newRun = fresh.runs.at(-1);
        if (old && (old.length > fresh.runs.length ||
          (oldRun && newRun?.runId === oldRun.runId && oldRun.lastEventSequence > newRun.lastEventSequence))) return prev;
        return { ...prev, [sessionId]: fresh };
      });
    }
    return fresh;
  };

  useEffect(() => {
    if (conn.mode === "mock" || !current?.activeRunId) return;
    const ctrl = new AbortController();
    void watchRun(conn, current.activeRunId, ctrl.signal,
      () => refreshRemoteSession(current.id, ctrl.signal), setStatusNotice
    ).catch((e) => { if (!ctrl.signal.aborted) setStatusNotice(String(e)); });
    return () => ctrl.abort();
  }, [conn, current?.id, current?.activeRunId]);

  useEffect(() => {
    if (conn.mode === "mock") return;
    let cancelled = false;
    const versionAtStart = selectionVersion.current;
    void (async () => {
      try {
        const list = await portaClient.fetchSessions(conn);
        if (cancelled) return;
        const details = await Promise.all(
          list.map((s) => portaClient.fetchSession(conn, s.id)),
        );
        if (cancelled) return;
        // 列表加载期间可能已新建或已取得更新快照。只补齐当时没有的会话。
        setSessions((prev) => ({ ...Object.fromEntries(details.map((d) => [d.id, d])), ...prev }));
        if (selectionVersion.current === versionAtStart) {
          const first = details.find((d) => d.id === selection.current) ?? details[0];
          if (first) setActiveId(first.id);
        }
      } catch (err) {
        if (!cancelled) setStatusNotice(String(err));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [conn]);

  const createRootSession = async (customTitle?: string, root = workspacePath): Promise<SessionDetail | undefined> => {
    const defaultTitle = customTitle?.trim() || `新会话 #${Object.keys(sessions).length + 1}`;
    if (conn.mode !== "mock") {
      try {
        const version = ++selectionVersion.current;
        const created = await portaClient.createSession(conn, {
          title: defaultTitle,
          model: selectedModel,
          workspacePath: root || undefined,
        });
        setSessions((prev) => ({ ...prev, [created.id]: created }));
        if (selectionVersion.current === version) setActiveId(created.id);
        return created;
      } catch (err) {
        setStatusNotice(`创建会话失败：${err instanceof Error ? err.message : String(err)}`);
        return undefined;
      }
    }

    const id = `sess-${Date.now().toString(36)}`;
    const now = new Date().toISOString();
    const created: SessionDetail = {
      id,
      title: defaultTitle,
      origin: "native",
      workspacePath: root || undefined,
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
    return created;
  };

  const forkFromMessage = async (msg: ChatMessage) => {
    if (msg.commitState !== "committed") return;
    if (conn.mode !== "mock") {
      try {
        const version = ++selectionVersion.current;
        const forked = await portaClient.forkSession(conn, current.id, {
          fromMessageId: msg.id,
          title: `分叉自 #${msg.ordinal}: ${current.title.slice(0, 18)}`,
        });
        setSessions((prev) => ({ ...prev, [forked.id]: forked }));
        if (selectionVersion.current === version) setActiveId(forked.id);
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

  const submission = useSubmission(conn, current?.id ?? "", (id, receipt) => {
    if (receipt.kind === "turn") panel.setQuotes(all => ({...all,[id]:[]}));
    latestRead.current.set(id, ++readOrder.current);
    setSessions(prev => prev[id] ? { ...prev, [id]: applyReceipt(prev[id], receipt) } : prev);
  }, refreshRemoteSession, setStatusNotice, text => setInput(prev => prev || text));

  const firstSend = useFirstSend();
  const sendTurn = (extra?: {
    textOverride?: string;
    promptContext?: TurnPromptContext;
    gitContexts?: GitContextTarget[];
    images?: ChatImageAttachment[];
    documents?: ChatDocAttachment[];
    useKnowledgeVault?: boolean;
  }) => firstSend.submit(!current, async () => {
    const promptText = input.trim();
    const wireText = extra?.textOverride?.trim() || promptText;
    if (!promptText || isBusy || !engineChoice.ready || submission.pending) return;
    let targetSession = current;
    if (!targetSession) {
      const created = await createRootSession(promptText.slice(0, 26));
      if (!created || selection.current !== created.id) return;
      targetSession = created;
    }
    const sid = targetSession.id;
    if (preparing.current.has(sid)) return;
    if (quotes.length) {
      preparing.current.add(sid);
      try {
        for (const q of quotes) {
          const root = panel.workspaces.find(w => w.workspaceId === q.workspaceId);
          if (!sameRoot(targetSession.workspacePath, root?.rootPath)) throw new Error("选区属于另一个工作区。");
          const doc = await panel.api.readText(q.workspaceId, {relativePath:q.relativePath});
          if (doc.sha256 !== q.sha256 || q.endLine > doc.text.split("\n").length) throw new Error("选区版本已变化，请移除引用并从磁盘新版重新选择。");
        }
      } catch (e) { setStatusNotice(String(e)); return; }
      finally { preparing.current.delete(sid); }
      if (selection.current !== sid) return;
    }
    setInput(prev => prev.trim() === promptText ? "" : prev);
    setStatusNotice("");
    if (conn.mode !== "mock") {
      const options = engineChoice.codex
        ? {engine: "codex-app-server" as const, billingFingerprint:engineChoice.info?.billingFingerprint}
        : {model:selectedModel,enableReasoning:true};
      if (engineChoice.codex) engineChoice.confirm(false);
      await submission.submit({
        kind: "turn",
        payload: {
          text: wireText,
          ...options,
          ...(extra?.promptContext ? { promptContext: extra.promptContext } : {}),
          ...(quotes.length ? { selections: quotes } : {}),
          ...(extra?.gitContexts?.length ? { gitContexts: extra.gitContexts } : {}),
          ...(extra?.images?.length ? { images: extra.images } : {}),
          ...(extra?.documents?.length ? { documents: extra.documents } : {}),
          ...(extra?.useKnowledgeVault ? { useKnowledgeVault: true } : {}),
        },
      }, sid);
      return;
    }

    await triggerMockTurn(sid, wireText);
  });

  const enqueueInput = async (sendNow: boolean) => {
    const promptText = input.trim();
    if (!promptText || submission.pending || quotes.length) return;
    setInput("");
    if (conn.mode !== "mock") {
      const expectedRunId = sendNow && engineChoice.codex ? current.activeRunId : undefined;
      await submission.submit({ kind: "queue", payload: { text: promptText, sendNow, expectedRunId } });
      return;
    }
    const clientTurnId = crypto.randomUUID();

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
        const expected = engineChoice.codex && action === "send-now" ? current.activeRunId : undefined;
        await portaClient.queueAction(conn, current.id, entryId, action, expected);
        await refreshRemoteSession(current.id);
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
        const decision = await portaClient.decideApproval(conn, approvalId, approve);
        await refreshRemoteSession(current.id);
        setStatusNotice(decision.status === "failed" ? "提案执行失败，请核对磁盘新版并重新生成提案。" : approve ? "已登记批准，执行结果见消息。" : "已拒绝该提案。");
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
        await refreshRemoteSession(current.id);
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

  const importLocalSession = (imported: SessionDetail) => {
    if (conn.mode !== "mock") return;
    setSessions((prev) => ({ ...prev, [imported.id]: imported }));
    setActiveId(imported.id);
    setStatusNotice(`已导入只读外部会话「${imported.title}」（来源：${imported.origin}）。`);
  };

  const editMessage = async (msgId: string, nextText: string) => {
    if (!current || !nextText.trim()) return;
    if (conn.mode === "mock") {
      setSessions((prev) => {
        const s = prev[current.id];
        if (!s) return prev;
        return {
          ...prev,
          [current.id]: {
            ...s,
            messages: s.messages.map((m) =>
              m.id === msgId
                ? {
                    ...m,
                    parts: [
                      { type: "text" as const, text: nextText },
                      ...m.parts.filter((p) => p.type !== "text"),
                    ],
                  }
                : m,
            ),
          },
        };
      });
      return;
    }
    try {
      const updated = await portaClient.editMessage(conn, current.id, msgId, nextText);
      latestRead.current.set(current.id, ++readOrder.current);
      setSessions((prev) => ({ ...prev, [current.id]: updated }));
      setStatusNotice("已保存消息修改。");
    } catch (err) {
      setStatusNotice(`编辑失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const swipeMessage = async (msgId: string, payload: SwipeMessageRequest) => {
    if (!current || conn.mode === "mock" || swipingMessageId) return;
    setSwipingMessageId(msgId);
    try {
      const updated = await portaClient.swipeMessage(conn, current.id, msgId, {
        ...payload,
        ...(payload.action === "regenerate" && !payload.model ? { model: selectedModel } : {}),
      });
      latestRead.current.set(current.id, ++readOrder.current);
      setSessions((prev) => ({ ...prev, [current.id]: updated }));
    } catch (err) {
      setStatusNotice(`重写/切换失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSwipingMessageId(null);
    }
  };

  return {
    sessions, setSessions, refreshRemoteSession,
    treeNodes: buildTreeFromSessions(sessions),
    current,
    workspacePath,setWorkspacePath,
    isRunning,
    isBusy,
    engineChoice,
    queueItems,
    decidingApprovalId,
    swipingMessageId,
    input,
    setInput,
    selectedModel,
    setSelectedModel,
    statusNotice,
    setStatusNotice,
    setActiveId,
    createRootSession,
    forkFromMessage,
    importLocalSession,
    editMessage,
    swipeMessage,
    submission,
    sendTurn, startingFirstTurn: firstSend.starting,
    enqueueInput,
    handleQueueAction,
    decideApproval,
    stopExplicit,
  };
}
