import { useEffect, useRef, useState } from "react";
import type { ChatMessage, SessionDetail } from "@hlhaya-porta/contracts";
import { liveDaemonApi, type DaemonConnectionConfig } from "../../../shared/daemon-client";
import { INITIAL_SESSIONS, buildTreeFromSessions } from "../../../shared/mock-data";

let persistedSessionsCache: Record<string, SessionDetail> = INITIAL_SESSIONS;
let persistedActiveSessionId = "sess-root";

export function useChatWorkspace(conn: DaemonConnectionConfig, initialSessionId?: string) {
  const [sessions, setSessionsState] = useState<Record<string, SessionDetail>>(
    () => persistedSessionsCache,
  );
  const [activeId, setActiveIdState] = useState<string>(
    () => initialSessionId ?? persistedActiveSessionId,
  );
  const [input, setInput] = useState("");
  const [selectedModel, setSelectedModel] = useState("gpt-6-astra");
  const [statusNotice, setStatusNotice] = useState("");
  const mockAbortRef = useRef<AbortController | null>(null);
  const liveSubAbortRef = useRef<AbortController | null>(null);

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

  const createRootSession = () => {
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
    if (conn.mode === "live") {
      try {
        const forked = await liveDaemonApi.forkSession(conn, current.id, {
          fromMessageId: msg.id,
          title: `分叉自 #${msg.ordinal}: ${current.title.slice(0, 18)}`,
        });
        setSessions((prev) => ({ ...prev, [forked.id]: forked }));
        setActiveId(forked.id);
        setStatusNotice(`已在 Core Daemon 创建分叉会话 ${forked.id}`);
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

  const sendTurn = async () => {
    const promptText = input.trim();
    if (!promptText || isRunning) return;
    setInput("");
    setStatusNotice("");
    const clientTurnId = crypto.randomUUID();

    if (conn.mode === "live") {
      try {
        const accepted = await liveDaemonApi.createTurn(conn, current.id, {
          clientTurnId,
          text: promptText,
          model: selectedModel,
          enableReasoning: true,
        });
        setStatusNotice(`已占座 Run ${accepted.run.runId}，正在通过鉴权请求头订阅事件流…`);
        const subCtrl = new AbortController();
        liveSubAbortRef.current = subCtrl;
        await liveDaemonApi.subscribeRunEvents(
          conn,
          accepted.run.runId,
          (ev) => {
            if (ev.type === "run_finished") {
              liveDaemonApi.fetchSession(conn, current.id).then((fresh) => {
                setSessions((prev) => ({ ...prev, [fresh.id]: fresh }));
              });
            }
          },
          subCtrl.signal,
        );
      } catch (err) {
        setStatusNotice(`请求未完成：${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    const sid = current.id;
    const nextOrdinal = (current.messages.at(-1)?.ordinal ?? 0) + 1;
    const userMsg: ChatMessage = {
      id: `msg-${Date.now()}-u`,
      ordinal: nextOrdinal,
      role: "user",
      commitState: "committed",
      createdAt: new Date().toISOString(),
      parts: [{ type: "text", text: promptText }],
    };
    const asstId = `msg-${Date.now()}-a`;
    const runId = `run-${Date.now().toString(36)}`;
    const asstMsg: ChatMessage = {
      id: asstId,
      ordinal: nextOrdinal + 1,
      role: "assistant",
      commitState: "interrupted_partial",
      createdAt: new Date().toISOString(),
      parts: [
        { type: "reasoning", text: "连接 ch-hlhaya-main，校验系统静态前缀缓存断点…" },
        { type: "text", text: "" },
      ],
    };

    const ctrl = new AbortController();
    mockAbortRef.current = ctrl;

    setSessions((prev) => ({
      ...prev,
      [sid]: {
        ...prev[sid],
        runStatus: "running",
        activeRunId: runId,
        messages: [...prev[sid].messages, userMsg, asstMsg],
      },
    }));

    const chunks = [
      "已通过 `ch-hlhaya-main` 发出流式响应。\n",
      "关闭页面不会中断后台 `RunRecord`；点击右侧停止按钮会将当前消息标记为 `interrupted_partial` 并在后续轮次自动过滤。\n",
      "可点击 [packages/contracts/src/relay.ts:68](git-vault://c81c1c1) 直接跳转到对应存档补丁。",
    ];

    for (let i = 0; i < chunks.length; i++) {
      await new Promise((r) => setTimeout(r, 420));
      if (ctrl.signal.aborted) return;
      setSessions((prev) => {
        const sess = prev[sid];
        const msgs = sess.messages.map((m) => {
          if (m.id !== asstId) return m;
          const prevText = m.parts.find((p) => p.type === "text")?.text ?? "";
          return {
            ...m,
            parts: [
              {
                type: "reasoning" as const,
                text: "已触发 output_started (TTFT 380ms)，当前渠道已锁定禁止静默切站。",
              },
              { type: "text" as const, text: prevText + chunks[i] },
            ],
          };
        });
        return { ...prev, [sid]: { ...sess, messages: msgs } };
      });
    }

    if (!ctrl.signal.aborted) {
      setSessions((prev) => {
        const sess = prev[sid];
        const msgs = sess.messages.map((m) =>
          m.id === asstId ? { ...m, commitState: "committed" as const } : m,
        );
        return {
          ...prev,
          [sid]: { ...sess, runStatus: "completed", activeRunId: undefined, messages: msgs },
        };
      });
    }
  };

  const stopExplicit = async () => {
    if (!current.activeRunId && !isRunning) return;
    if (conn.mode === "live" && current.activeRunId) {
      try {
        await liveDaemonApi.cancelRun(conn, current.activeRunId);
        liveSubAbortRef.current?.abort();
        setStatusNotice(`已取消运行 ${current.activeRunId}。`);
      } catch (err) {
        setStatusNotice(`取消失败：${err instanceof Error ? err.message : String(err)}`);
      }
      return;
    }

    mockAbortRef.current?.abort();
    setSessions((prev) => ({
      ...prev,
      [current.id]: {
        ...prev[current.id],
        runStatus: "cancelled",
        activeRunId: undefined,
      },
    }));
    setStatusNotice("已停止生成：未完成文本保留展示并标记为已中断，后续模型上下文自动排除。");
  };

  return {
    treeNodes: buildTreeFromSessions(sessions),
    current,
    isRunning,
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
    stopExplicit,
  };
}
