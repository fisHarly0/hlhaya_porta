import { useEffect, useState } from "react";
import type { ChatMessage } from "@hlhaya-porta/contracts";
import { findFileLocations, toolResultText } from "../../../shared/file-locations";
import { Button, Icon, RichText, Tag } from "../../../ui";

interface MessageStreamProps {
  messages: ChatMessage[];
  isRunning: boolean;
  highlightMessage?: string;
  root?: string;
  onLocation?: (path: string, line: number) => void;
  onForkFromMessage: (msg: ChatMessage) => void;
}

export function MessageStream({ messages, isRunning, highlightMessage, root, onLocation, onForkFromMessage }: MessageStreamProps) {
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (highlightMessage) document.getElementById("message-" + highlightMessage)?.scrollIntoView({block:"nearest"});
  }, [highlightMessage, messages.length]);

  if (messages.length === 0) {
    return (
      <div className="chat-empty-wrap">
        <div className="chat-empty-box">
          <Icon name="chat" size={22} />
          <h3>开始新的工作区会话</h3>
          <p>
            在下方输入需求后按 <code>Enter</code> 即可发送。对话中任意回复节点均可随时分叉出独立试验分支，不影响主线。
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="chat-stream">
      {messages.map((msg) => {
        const toolParts = msg.parts.filter(
          (p) => p.type === "tool_call" || p.type === "tool_result",
        );
        const toolsOpen = expandedTools[msg.id] ?? false;
        const isInterrupted = msg.commitState === "interrupted_partial";

        return (
          <article
            key={msg.id} id={"message-" + msg.id} data-highlighted={highlightMessage === msg.id || undefined}
            className={[
              "chat-turn",
              msg.role === "user" ? "chat-turn--user" : "chat-turn--agent",
              isInterrupted ? "chat-turn--interrupted" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <header className="chat-turn-head">
              <div className="chat-turn-ident">
                <span className="chat-turn-role">
                  {msg.role === "user" ? "你" : "Porta"}
                </span>
                {isInterrupted && (
                  <Tag tone="warn">已中断 · 后续上下文已排除</Tag>
                )}
              </div>

              {msg.commitState === "committed" && (
                <Button size="sm" variant="quiet" className="chat-fork-btn" onClick={() => onForkFromMessage(msg)}>
                  <Icon name="fork" size={12} />
                  从此处分叉
                </Button>
              )}
            </header>

            {msg.parts.map((part, idx) => {
              if (part.type === "reasoning") {
                return (
                  <details key={idx} className="chat-reasoning-fold">
                    <summary>思考过程</summary>
                    <div className="chat-reasoning-row">
                      <span className="chat-reasoning-text">{part.text}</span>
                    </div>
                  </details>
                );
              }
              if (part.type === "text") {
                return (
                  <RichText
                    key={idx}
                    text={part.text} root={root} onLocation={onLocation}
                    streamingCursor={isRunning && msg === messages[messages.length - 1]}
                  />
                );
              }
              return null;
            })}

            {onLocation && findFileLocations(msg.parts.map(p =>
              p.type === "tool_result" ? toolResultText(p.toolResult) : ""
            ).join("\n")).map(location => <Button key={location.label} size="sm"
                data-file-location={location.path} data-line={location.line}
                onClick={() => onLocation(location.path, location.line)}>{location.label}</Button>)}
            {toolParts.length > 0 && (
              <div className="chat-tools-fold">
                <Button
                  size="sm"
                  onClick={() =>
                    setExpandedTools((prev) => ({ ...prev, [msg.id]: !toolsOpen }))
                  }
                >
                  <Icon name={toolsOpen ? "chevronDown" : "chevronRight"} size={12} />
                  {toolsOpen
                    ? "收起工具步骤"
                    : `展开 ${Math.ceil(toolParts.length / 2)} 步工具调用`}
                </Button>
                {toolsOpen && (
                  <pre className="ui-code-block">{JSON.stringify(toolParts, null, 2)}</pre>
                )}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
