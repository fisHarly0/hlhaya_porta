import { useState } from "react";
import type { ChatMessage } from "@hlhaya-porta/contracts";

interface MessageListProps {
  messages: ChatMessage[];
  isRunning: boolean;
  onForkFromMessage: (msg: ChatMessage) => void;
}

export function MessageList({ messages, isRunning, onForkFromMessage }: MessageListProps) {
  const [foldedTools, setFoldedTools] = useState<Record<string, boolean>>({});

  if (messages.length === 0) {
    return (
      <div style={{ flex: 1, overflowY: "auto", padding: 14 }}>
        <div className="term-panel" style={{ maxWidth: 640, margin: "28px auto" }}>
          <div className="term-heading">EMPTY SESSION // 等待指令</div>
          <p style={{ margin: 0, color: "var(--term-dim)" }}>
            发送第一条消息将通过 `POST /api/sessions/:id/turns` 原子占座生成 `runId`，任何已提交节点均可一键分叉（Fork）新路线。
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        flex: 1,
        overflowY: "auto",
        padding: 14,
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      {messages.map((msg) => {
        const toolParts = msg.parts.filter(
          (p) => p.type === "tool_call" || p.type === "tool_result",
        );
        const isToolsExpanded = foldedTools[msg.id] ?? false;

        return (
          <article
            key={msg.id}
            className="term-panel"
            style={{
              borderColor:
                msg.commitState === "interrupted_partial"
                  ? "var(--term-warn)"
                  : msg.role === "user"
                    ? "var(--term-fg)"
                    : "var(--term-line)",
              background: msg.role === "user" ? "var(--term-raised)" : "var(--term-panel)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
                fontSize: 11,
                color: "var(--term-dim)",
              }}
            >
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <strong style={{ color: "var(--term-bright)" }}>
                  #{msg.ordinal} {msg.role === "user" ? "USER" : "AGENT"}
                </strong>
                {msg.commitState === "interrupted_partial" ? (
                  <span className="term-tag warn">已中断 · 后续上下文已排除</span>
                ) : (
                  <span className="term-tag ok">COMMITTED</span>
                )}
              </div>
              {msg.commitState === "committed" && (
                <button
                  type="button"
                  className="btn btn-compact"
                  onClick={() => onForkFromMessage(msg)}
                >
                  从此处分叉 [FORK]
                </button>
              )}
            </div>

            {msg.parts.map((part, idx) => {
              if (part.type === "reasoning") {
                return (
                  <div
                    key={idx}
                    style={{
                      borderLeft: "2px solid var(--term-dim)",
                      paddingLeft: 10,
                      marginBottom: 8,
                      color: "var(--term-dim)",
                      fontSize: 12,
                    }}
                  >
                    [THINKING] {part.text}
                    {part.providerMeta && (
                      <span className="term-tag info" style={{ marginLeft: 6 }}>
                        签发隔离: {part.providerMeta.channelId}
                      </span>
                    )}
                  </div>
                );
              }
              if (part.type === "text") {
                return (
                  <div
                    key={idx}
                    style={{
                      whiteSpace: "pre-wrap",
                      maxWidth: "78ch",
                      color: "var(--term-bright)",
                      lineHeight: 1.65,
                    }}
                  >
                    {part.text || (isRunning ? "▍" : "")}
                  </div>
                );
              }
              return null;
            })}

            {toolParts.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <button
                  type="button"
                  className="btn btn-compact"
                  onClick={() =>
                    setFoldedTools((prev) => ({ ...prev, [msg.id]: !isToolsExpanded }))
                  }
                >
                  {isToolsExpanded
                    ? "▼ 收起工具步骤"
                    : `▶ 展开 ${Math.ceil(toolParts.length / 2)} 步工具调用`}
                </button>
                {isToolsExpanded && (
                  <pre
                    style={{
                      marginTop: 6,
                      padding: 8,
                      background: "var(--term-bg)",
                      border: "1px solid var(--term-line-soft)",
                      fontSize: 11,
                      overflowX: "auto",
                    }}
                  >
                    {JSON.stringify(toolParts, null, 2)}
                  </pre>
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
