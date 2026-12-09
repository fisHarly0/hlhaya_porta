import { Fragment, useEffect, useState } from "react";
import {
  applyDisplayRegexRules,
  type ArenaGroupSummary,
  type ChatArtifactItem,
  type ChatMessage,
  type ChatMessagePart,
  type CompactionRecord,
} from "@hlhaya-porta/contracts";
import { parseMessageSegments } from "../../../shared/artifacts";
import { writePortaDragData } from "../../../shared/drag-bus";
import { findFileLocations, toolResultText } from "../../../shared/file-locations";
import { Button, Icon, RichText, Tag } from "../../../ui";
import { ArenaComparisonRow } from "../ArenaComparisonRow";
import { stripTavernEnvelope } from "../tavern/tavernSessionBridge";

interface MessageStreamProps {
  messages: ChatMessage[];
  compactions?: CompactionRecord[];
  arenaGroups?: ArenaGroupSummary[];
  selectingArenaId?: string | null;
  toolBadgeByMsg?: Record<string, { toolName: string; status: string; summary: string }>;
  onSelectArenaWinner?: (arenaGroupId: string, assistantMessageId: string) => void;
  displayRegexRules?: Array<{ id: string; pattern: string; replacement: string; enabled: boolean }>;
  isRunning: boolean;
  swipingMessageId?: string | null;
  highlightMessage?: string;
  root?: string;
  isTavernMode?: boolean;
  assistantLabel?: string;
  userLabel?: string;
  onLocation?: (path: string, line: number) => void;
  onPreviewArtifact?: (artifact: ChatArtifactItem) => void;
  onForkFromMessage: (msg: ChatMessage) => void;
  onRewindFromMessage?: (msg: ChatMessage) => void;
  onEditMessage?: (msgId: string, nextText: string) => void;
  onSwipeMessage?: (msgId: string, action: "prev" | "next" | "regenerate") => void;
}

function coalesceDisplayParts(
  parts: ChatMessagePart[],
  role: ChatMessage["role"],
  displayRegexRules?: Array<{ id: string; pattern: string; replacement: string; enabled: boolean }>,
): ChatMessagePart[] {
  const out: ChatMessagePart[] = [];
  for (const p of parts) {
    const prev = out.at(-1);
    if (p.type === "text" && prev?.type === "text") {
      out[out.length - 1] = { ...prev, text: prev.text + p.text };
    } else {
      out.push(p);
    }
  }
  if (role === "user") {
    return out.map((p) => (p.type === "text" ? { ...p, text: stripTavernEnvelope(p.text) } : p));
  }
  if (role === "assistant" && displayRegexRules?.length) {
    return out.map((p) =>
      p.type === "text" ? { ...p, text: applyDisplayRegexRules(p.text, displayRegexRules) } : p,
    );
  }
  return out;
}

const WINDOW_PAGE_SIZE = 120;

export function MessageStream({
  messages,
  compactions = [],
  arenaGroups = [],
  selectingArenaId = null,
  toolBadgeByMsg,
  onSelectArenaWinner,
  displayRegexRules,
  isRunning,
  swipingMessageId = null,
  highlightMessage,
  root,
  isTavernMode = false,
  assistantLabel = "Porta",
  userLabel = "你",
  onLocation,
  onPreviewArtifact,
  onForkFromMessage,
  onRewindFromMessage,
  onEditMessage,
  onSwipeMessage,
}: MessageStreamProps) {
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [visibleCount, setVisibleCount] = useState(WINDOW_PAGE_SIZE);
  const latestCompaction = compactions.at(-1);
  const firstMessageId = messages[0]?.id ?? "";

  useEffect(() => {
    setVisibleCount(WINDOW_PAGE_SIZE);
  }, [firstMessageId]);

  useEffect(() => {
    if (!highlightMessage) return;
    const idx = messages.findIndex((m) => m.id === highlightMessage);
    if (idx >= 0 && idx < messages.length - visibleCount) {
      setVisibleCount(messages.length - idx + 20);
      return;
    }
    document.getElementById("message-" + highlightMessage)?.scrollIntoView({ block: "nearest" });
  }, [highlightMessage, messages, visibleCount]);

  if (messages.length === 0) {
    return (
      <div className="chat-empty-wrap">
        <div className="chat-empty-box">
          <h3>{isTavernMode ? `${assistantLabel} 已就绪` : "开始新的工作区会话"}</h3>
          <p>
            {isTavernMode
              ? "在下方输入第一句对白、动作描写或章节引子即可展开。"
              : "直接输入需求按 Enter 发送；任意节点均可随时分叉试验。"}
          </p>
        </div>
      </div>
    );
  }

  const arenaCandidateIdSet = new Set(
    arenaGroups.flatMap((g) => g.candidates.map((c) => c.assistantMessageId)),
  );
  const arenaByUserMsg = new Map(arenaGroups.map((g) => [g.userMessageId, g]));
  const streamMessages = messages.filter(
    (m) =>
      !arenaCandidateIdSet.has(m.id) &&
      m.commitState !== "arena_candidate" &&
      m.commitState !== "arena_archived",
  );
  const hiddenCount = Math.max(0, streamMessages.length - visibleCount);
  const renderedMessages = hiddenCount > 0 ? streamMessages.slice(hiddenCount) : streamMessages;

  return (
    <div className="chat-stream">
      {hiddenCount > 0 && (
        <div className="chat-window-banner" data-windowed-hidden={hiddenCount}>
          <span>已折叠更早 {hiddenCount} 条消息以保持长会话流畅</span>
          <div className="chat-turn-actions">
            <Button
              size="sm"
              onClick={() =>
                setVisibleCount((prev) => Math.min(streamMessages.length, prev + WINDOW_PAGE_SIZE))
              }
            >
              加载更早 {Math.min(WINDOW_PAGE_SIZE, hiddenCount)} 条
            </Button>
            <Button size="sm" variant="quiet" onClick={() => setVisibleCount(streamMessages.length)}>
              展开全部 ({streamMessages.length})
            </Button>
          </div>
        </div>
      )}
      {renderedMessages.map((msg) => {
        const displayParts = coalesceDisplayParts(
          msg.parts,
          msg.role,
          isTavernMode ? displayRegexRules : undefined,
        );
        const attachedArena = arenaByUserMsg.get(msg.id);
        const toolParts = msg.parts.filter(
          (p) => p.type === "tool_call" || p.type === "tool_result",
        );
        const imageParts = msg.parts.filter(
          (p): p is Extract<ChatMessagePart, { type: "image" }> => p.type === "image",
        );
        const toolsOpen = expandedTools[msg.id] ?? false;
        const isInterrupted = msg.commitState === "interrupted_partial";
        const isCompactionBoundary = latestCompaction?.compactedUpToMessageId === msg.id;
        const isStreamingTail = isRunning && msg === messages[messages.length - 1];

        return (
          <Fragment key={msg.id}>
            <article
              id={"message-" + msg.id}
              data-highlighted={highlightMessage === msg.id || undefined}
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
                    {msg.role === "user" ? userLabel : assistantLabel}
                  </span>
                  {isInterrupted && (
                    <Tag tone="warn">已中断</Tag>
                  )}
                </div>

                {msg.commitState === "committed" && (
                  <div className="chat-turn-actions">
                    <Button
                      size="sm"
                      variant="quiet"
                      onClick={() => {
                        const plain = displayParts
                          .map((p) => (p.type === "text" ? p.text : ""))
                          .filter(Boolean)
                          .join("\n");
                        void navigator.clipboard?.writeText(plain).catch(() => {});
                        setCopiedId(msg.id);
                        setTimeout(() => setCopiedId((cur) => (cur === msg.id ? null : cur)), 1400);
                      }}
                    >
                      <Icon name={copiedId === msg.id ? "check" : "copy"} size={12} />
                      {copiedId === msg.id ? "已复制" : "复制"}
                    </Button>
                    {onEditMessage && !msg.id.startsWith("msg-greet-") && (
                      <Button
                        size="sm"
                        variant="quiet"
                        data-edit-msg={msg.id}
                        onClick={() => {
                          const plain = displayParts
                            .map((p) => (p.type === "text" ? p.text : ""))
                            .filter(Boolean)
                            .join("\n");
                          setEditingId(msg.id);
                          setEditDraft(plain);
                        }}
                      >
                        <Icon name="edit" size={12} />
                        编辑
                      </Button>
                    )}
                    {onSwipeMessage && msg.role === "assistant" && !msg.id.startsWith("msg-greet-") && (
                      <>
                        {(msg.swipeCount ?? 0) > 1 && (
                          <span className="chat-swipe-pager" data-swipe-pager={msg.id}>
                            <Button
                              size="sm"
                              variant="quiet"
                              data-swipe-prev={msg.id}
                              disabled={isRunning || swipingMessageId === msg.id || (msg.activeSwipeIndex ?? 0) <= 0}
                              onClick={() => onSwipeMessage(msg.id, "prev")}
                            >
                              ‹
                            </Button>
                            <span className="mono" data-swipe-count={msg.id}>
                              {(msg.activeSwipeIndex ?? 0) + 1}/{msg.swipeCount}
                            </span>
                            <Button
                              size="sm"
                              variant="quiet"
                              data-swipe-next={msg.id}
                              disabled={
                                isRunning ||
                                swipingMessageId === msg.id ||
                                (msg.activeSwipeIndex ?? 0) >= (msg.swipeCount ?? 1) - 1
                              }
                              onClick={() => onSwipeMessage(msg.id, "next")}
                            >
                              ›
                            </Button>
                          </span>
                        )}
                        <Button
                          size="sm"
                          variant="quiet"
                          data-swipe-regen={msg.id}
                          disabled={isRunning || swipingMessageId === msg.id}
                          onClick={() => onSwipeMessage(msg.id, "regenerate")}
                        >
                          <Icon name="refresh" size={12} />
                          {swipingMessageId === msg.id ? "重写中" : "重写"}
                        </Button>
                      </>
                    )}
                    {onRewindFromMessage && !isTavernMode && (
                      <Button
                        size="sm"
                        variant="quiet"
                        className="chat-rewind-btn"
                        onClick={() => onRewindFromMessage(msg)}
                      >
                        <Icon name="history" size={12} />
                        回溯
                      </Button>
                    )}
                    {!msg.id.startsWith("msg-greet-") && (
                      <Button size="sm" variant="quiet" className="chat-fork-btn" onClick={() => onForkFromMessage(msg)}>
                        <Icon name="fork" size={12} />
                        {isTavernMode ? "分支重写" : "从此处分叉"}
                      </Button>
                    )}
                  </div>
                )}
              </header>

              {editingId === msg.id ? (
                <div className="chat-inline-editor">
                  <textarea
                    className="ui-textarea"
                    rows={4}
                    aria-label="编辑消息正文"
                    value={editDraft}
                    onChange={(e) => setEditDraft(e.target.value)}
                  />
                  <div className="chat-inline-editor-foot">
                    <Button size="sm" variant="quiet" onClick={() => setEditingId(null)}>
                      取消
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        onEditMessage?.(msg.id, editDraft);
                        setEditingId(null);
                      }}
                    >
                      保存修改
                    </Button>
                  </div>
                </div>
              ) : null}

              {imageParts.length > 0 && (
                <div className="chat-msg-images" aria-label="附带的视觉输入">
                  {imageParts.map((img) => (
                    <span
                      key={img.sha256}
                      className="chat-msg-image-badge mono"
                      data-msg-image={img.sha256}
                      draggable
                      title="按住拖至左轨「创作工坊」可自动切页并挂载为参考图"
                      onDragStart={(e) =>
                        writePortaDragData(e.dataTransfer, {
                          kind: "chat-image",
                          sha256: img.sha256,
                          mimeType: img.mimeType,
                          label: img.fileName ?? img.mimeType,
                        })
                      }
                    >
                      <Icon name="image" size={12} />
                      <span>{img.fileName ?? img.mimeType}</span>
                      <span>sha256:{img.sha256.slice(0, 12)}</span>
                    </span>
                  ))}
                </div>
              )}

              {editingId !== msg.id && displayParts.map((part, idx) => {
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
                  if (msg.role === "assistant" && onPreviewArtifact && part.text.includes("```")) {
                    const segs = parseMessageSegments(msg.id, part.text);
                    return (
                      <Fragment key={idx}>
                        {segs.map((seg, sIdx) => {
                          if (seg.kind === "artifact") {
                            return (
                              <div
                                key={seg.artifact.id}
                                className="chat-artifact-card"
                                data-artifact-card={seg.artifact.kind}
                              >
                                <div className="chat-artifact-info">
                                  <Tag tone="info">{seg.artifact.kind.toUpperCase()}</Tag>
                                  <strong>{seg.artifact.title}</strong>
                                  <span className="chat-artifact-sub mono">
                                    {seg.artifact.lineCount} 行 · {seg.artifact.byteLength} B
                                  </span>
                                </div>
                                <Button
                                  size="sm"
                                  variant="primary"
                                  onClick={() => onPreviewArtifact(seg.artifact)}
                                >
                                  <Icon name="layers" size={12} />
                                  预览产物
                                </Button>
                              </div>
                            );
                          }
                          if (seg.kind === "code") {
                            return (
                              <pre key={sIdx} className="ui-code-block mono">
                                {seg.code}
                              </pre>
                            );
                          }
                          return (
                            <RichText
                              key={sIdx}
                              text={seg.text}
                              root={root}
                              onLocation={onLocation}
                              streamingCursor={isStreamingTail && sIdx === segs.length - 1}
                            />
                          );
                        })}
                      </Fragment>
                    );
                  }
                  return (
                    <RichText
                      key={idx}
                      text={part.text}
                      root={root}
                      onLocation={onLocation}
                      streamingCursor={isStreamingTail}
                    />
                  );
                }
                return null;
              })}

              {onLocation &&
                findFileLocations(
                  msg.parts
                    .map((p) => (p.type === "tool_result" ? toolResultText(p.toolResult) : ""))
                    .join("\n"),
                ).map((location) => (
                  <Button
                    key={location.label}
                    size="sm"
                    data-file-location={location.path}
                    data-line={location.line}
                    onClick={() => onLocation(location.path, location.line)}
                  >
                    {location.label}
                  </Button>
                ))}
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
              {msg.knowledgeCitations && msg.knowledgeCitations.length > 0 && (
                <details
                  className="chat-rag-citations"
                  data-rag-citations={msg.knowledgeCitations.length}
                >
                  <summary>项目知识库引用证言（{msg.knowledgeCitations.length} 处）</summary>
                  <div className="chat-rag-list">
                    {msg.knowledgeCitations.map((c) => (
                      <div key={c.chunkId} className="chat-rag-item">
                        <div className="chat-rag-head">
                          <Button
                            size="sm"
                            data-rag-cite={`${c.relativePath}:${c.startLine}`}
                            onClick={() => onLocation?.(c.relativePath, c.startLine)}
                          >
                            {c.relativePath}:{c.startLine}–{c.endLine}
                          </Button>
                          <span className="mono">
                            {c.heading} · 命中度 {c.score}
                          </span>
                        </div>
                        <p className="chat-rag-snippet">{c.snippet}</p>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </article>

            {attachedArena && onSelectArenaWinner && (
              <ArenaComparisonRow
                group={attachedArena}
                selectingId={selectingArenaId}
                toolBadgeByMsg={toolBadgeByMsg}
                onSelectWinner={onSelectArenaWinner}
                onForkCandidate={(candMsgId) => {
                  const candMsg = messages.find((m) => m.id === candMsgId);
                  if (candMsg) onForkFromMessage(candMsg);
                }}
              />
            )}

            {isCompactionBoundary && latestCompaction && (
              <div
                className="chat-compaction-bar"
                data-compaction-id={latestCompaction.id}
                role="region"
                aria-label="上下文压缩检查点"
              >
                <div className="chat-compaction-head">
                  <span>
                    上下文已压缩至 #{latestCompaction.toOrdinal ?? msg.ordinal}
                  </span>
                  <span className="mono">
                    {latestCompaction.savedTokensEstimate
                      ? `约省 ${latestCompaction.savedTokensEstimate} tok · `
                      : ""}
                    {latestCompaction.summarySha256
                      ? `sha256:${latestCompaction.summarySha256.slice(0, 12)}`
                      : ""}
                  </span>
                </div>
                <details className="chat-compaction-details">
                  <summary>查看生效压缩摘要（原历史消息仍保留并支持任意节点分叉）</summary>
                  <div className="chat-compaction-summary">{latestCompaction.summaryMarkdown}</div>
                </details>
              </div>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
