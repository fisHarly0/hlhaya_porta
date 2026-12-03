import { useEffect, useRef, useState } from "react";
import type { ChatMessage, SessionDetail } from "@hlhaya-porta/contracts";
import { liveDaemonApi, type DaemonConnectionConfig } from "../../shared/daemon-client";
import { INITIAL_SESSIONS, buildTreeFromSessions } from "../../shared/mock-data";
import { dispatchZoneAction } from "../../shared/zone-bus";
import { ConversationTreePanel } from "./ConversationTreePanel";
import { MessageList } from "./MessageList";

interface ChatZoneProps {
  conn: DaemonConnectionConfig;
  initialSessionId?: string;
}

// 模块级持久缓存：保证在 6 大功能分区之间来回切换时，已创建的分叉会话与当前选中项不丢失
let persistedSessionsCache: Record<string, SessionDetail> = INITIAL_SESSIONS;
let persistedActiveSessionId = "sess-root";

export function ChatZone({ conn, initialSessionId }: ChatZoneProps) {
  const [sessionsState, setSessionsState] = useState<Record<string, SessionDetail>>(
    () => persistedSessionsCache,
  );
  const [activeId, setActiveIdState] = useState<string>(
    () => initialSessionId ?? persistedActiveSessionId,
  );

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
  const sessions = sessionsState;
  const [input, setInput] = useState("");
  const [selectedModel, setSelectedModel] = useState("gpt-6-astra");
  const [statusNotice, setStatusNotice] = useState<string>("");
  const mockAbortRef = useRef<AbortController | null>(null);
  const liveSubAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (initialSessionId && sessions[initialSessionId]) {
      setActiveId(initialSessionId);
    }
  }, [initialSessionId, sessions]);

  const current = sessions[activeId] ?? Object.values(sessions)[0];
  const isRunning = current?.runStatus === "running";

  const createRootSession = () => {
    const id = `sess-${Date.now().toString(36)}`;
    const now = new Date().toISOString();
    const created: SessionDetail = {
      id,
      title: `新建终端会话 #${Object.keys(sessions).length + 1}`,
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

  const handleForkFromMessage = async (msg: ChatMessage) => {
    if (msg.commitState !== "committed") return;
    if (conn.mode === "live") {
      try {
        const forked = await liveDaemonApi.forkSession(conn, current.id, {
          fromMessageId: msg.id,
          title: `↳ 分叉自 #${msg.ordinal}: ${current.title.slice(0, 18)}`,
        });
        setSessions((prev) => ({ ...prev, [forked.id]: forked }));
        setActiveId(forked.id);
        setStatusNotice(`已在 Core Daemon 创建分叉会话 ${forked.id}`);
      } catch (err) {
        setStatusNotice(`Live 分叉失败: ${err instanceof Error ? err.message : String(err)}`);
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
      title: `↳ 分叉 #${msg.ordinal}: ${current.title.replace(/^↳\s*/, "").slice(0, 16)}`,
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
    setStatusNotice(`已按确定性序号 ordinal <= ${msg.ordinal} 分叉新会话，父会话保持不变。`);
  };

  const handleSend = async () => {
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
        setStatusNotice(`已占座 Run ${accepted.run.runId}，正在通过鉴权 fetch 订阅 SSE…`);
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
        setStatusNotice(`Live 请求报错: ${err instanceof Error ? err.message : String(err)}`);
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
        { type: "reasoning", text: "正在通过 ch-hlhaya-main 建立连接，校验静态前缀缓存断点…" },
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
      "已收到请求，当前通过 `ch-hlhaya-main` (Responses 协议) 流式输出。\n",
      "- 若此时关闭页面，后台 `RunRecord` 继续生成；\n",
      "- 若点击右侧 **[ 停止生成 ]**，本条消息将落盘为 `interrupted_partial`，UI 保留可见但下一轮自动从模型上下文剔除。",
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
                text: "已完成 output_started 首包确认 (TTFT 380ms)，锁定当前渠道禁止中途切站。",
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

  const handleStopExplicit = async () => {
    if (!current.activeRunId && !isRunning) return;
    if (conn.mode === "live" && current.activeRunId) {
      try {
        await liveDaemonApi.cancelRun(conn, current.activeRunId);
        liveSubAbortRef.current?.abort();
        setStatusNotice(`已调用 POST /api/runs/${current.activeRunId}/cancel 显式中止生成。`);
      } catch (err) {
        setStatusNotice(`取消报错: ${err instanceof Error ? err.message : String(err)}`);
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
    setStatusNotice("已显式停止生成：半截回复保留显示并标记为 [已中断]，后续上下文自动排除。");
  };

  return (
    <div style={{ display: "grid", gridTemplateColumns: "272px 1fr", height: "100%", minHeight: 0 }}>
      <ConversationTreePanel
        nodes={buildTreeFromSessions(sessions)}
        activeSessionId={current.id}
        onSelectSession={setActiveId}
        onCreateRootSession={createRootSession}
      />

      <section style={{ display: "flex", flexDirection: "column", height: "100%", minHeight: 0 }}>
        <header
          style={{
            padding: "9px 14px",
            borderBottom: "1px solid var(--term-line)",
            background: "var(--term-panel)",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 10,
          }}
        >
          <div>
            <strong style={{ color: "var(--term-bright)" }}>{current.title}</strong>
            <div style={{ fontSize: 11, color: "var(--term-dim)" }}>
              工作区: {current.workspacePath ?? "未绑定"} · 活动 Run: {current.activeRunId ?? "无"}
            </div>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button
              type="button"
              className="btn btn-compact"
              onClick={() =>
                dispatchZoneAction({
                  type: "open_repo_in_git_vault",
                  repoPath: current.workspacePath ?? "D:\\AAA PROJECT\\hlhaya_porta",
                  focusSha: "d8eb42d",
                })
              }
            >
              打开 Git 存档地图
            </button>
            <span className={`term-tag ${isRunning ? "warn" : "ok"}`}>
              {current.runStatus.toUpperCase()}
            </span>
          </div>
        </header>

        {statusNotice && (
          <div
            role="status"
            style={{
              padding: "6px 14px",
              borderBottom: "1px solid var(--term-line)",
              background: "var(--term-raised)",
              color: "var(--term-fg)",
              fontSize: 11.5,
              display: "flex",
              justifyContent: "space-between",
            }}
          >
            <span>{statusNotice}</span>
            <button type="button" className="btn btn-compact" onClick={() => setStatusNotice("")}>
              关闭
            </button>
          </div>
        )}

        <MessageList
          messages={current.messages}
          isRunning={isRunning}
          onForkFromMessage={handleForkFromMessage}
        />

        <footer
          style={{
            padding: "10px 14px",
            borderTop: "1px solid var(--term-line)",
            background: "var(--term-panel)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <label htmlFor="porta-chat-input" style={{ fontSize: 11, color: "var(--term-dim)" }}>
              PROMPT INPUT // 回合指令输入（关页面不断流，点停止才取消）
            </label>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <span style={{ fontSize: 11, color: "var(--term-dim)" }}>模型:</span>
              <select
                aria-label="选择请求模型"
                className="select"
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                style={{ padding: "3px 7px", fontSize: 11.5 }}
              >
                <option value="gpt-6-astra">gpt-6-astra (Responses)</option>
                <option value="claude-opus-4-6">claude-opus-4-6 (Anthropic)</option>
                <option value="gemini-3.1-pro">gemini-3.1-pro (Gemini Native)</option>
                <option value="deepseek-r1">deepseek-r1 (&lt;think&gt; 拆包)</option>
              </select>
            </div>
          </div>

          <div style={{ display: "flex", gap: 8 }}>
            <textarea
              id="porta-chat-input"
              className="textarea"
              rows={2}
              placeholder="输入任务指令（Ctrl+Enter 发送）…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  handleSend();
                }
              }}
              style={{ flex: 1, resize: "vertical" }}
            />
            {isRunning ? (
              <button type="button" className="btn btn-danger" onClick={handleStopExplicit}>
                停止生成 [STOP]
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={!input.trim()}
                onClick={handleSend}
              >
                发送回合
              </button>
            )}
          </div>
        </footer>
      </section>
    </div>
  );
}
