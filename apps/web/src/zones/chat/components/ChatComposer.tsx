import { useEffect, useRef, type ClipboardEvent, type DragEvent, type RefObject } from "react";
import type {
  ChatDocAttachment,
  ChatImageAttachment,
  GitContextTarget,
  WorkspaceSelection,
} from "@hlhaya-porta/contracts";
import type { DaemonConnectionConfig } from "../../../shared/daemon-client";
import { Button, Icon } from "../../../ui";
import { ComposerContextPopover } from "./ComposerContextPopover";
import { EngineChoice, type useEngineChoice } from "./EngineChoice";
import type { useArenaSession } from "../hooks/useArenaSession";
import type { ContextMenuOption } from "../hooks/useComposerContext";
import "../../../shared/v3-arena-lore-diff.css";

export interface ComposerSessionMeta {
  hasCurrentSession: boolean;
  committedCount: number;
  isBusy: boolean;
  startingFirstTurn: boolean;
  pendingSubmission: boolean;
  isTavernMode?: boolean;
  matchedLoreTitles?: string[];
  estimatedTokens: number;
  useKnowledgeVault?: boolean;
}

export interface ComposerDraftBinding {
  input: string;
  setInput: (v: string) => void;
  selectedModel: string;
  setSelectedModel: (m: string) => void;
  modelChoices: { groups: string[]; models: Array<{ id: string; label: string }> };
  engineChoice: ReturnType<typeof useEngineChoice>;
  arena?: ReturnType<typeof useArenaSession>;
}

export interface ComposerAttachmentBundle {
  quotes: WorkspaceSelection[];
  onRemoveQuote: (index: number) => void;
  gitContexts: GitContextTarget[];
  onRemoveGitContext: (target: GitContextTarget) => void;
  images?: ChatImageAttachment[];
  onRemoveImage?: (sha256: string) => void;
  documents?: ChatDocAttachment[];
  onRemoveDocument?: (fileName: string) => void;
  uploadingAttachment?: boolean;
  onAttachFiles?: (files: File[]) => void;
  onPaste?: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
  onDrop?: (e: DragEvent<HTMLDivElement>) => void;
}

export interface ComposerContextMenuState {
  options: ContextMenuOption[];
  activeIndex: number;
  onHover: (idx: number) => void;
  onSelect: (opt: ContextMenuOption) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => boolean;
}

export interface ComposerActions {
  onToggleKnowledgeVault?: () => void;
  onOpenCompact: () => void;
  onSendTurn: () => void;
  onEnqueue: (sendNow: boolean) => void;
  onStop: () => void;
}

export interface ChatComposerProps {
  conn: DaemonConnectionConfig;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  session: ComposerSessionMeta;
  draft: ComposerDraftBinding;
  attachments: ComposerAttachmentBundle;
  contextMenu: ComposerContextMenuState;
  actions: ComposerActions;
}

export function ChatComposer({
  conn,
  composerRef,
  session,
  draft,
  attachments,
  contextMenu,
  actions,
}: ChatComposerProps) {
  const {
    hasCurrentSession,
    committedCount,
    isBusy,
    startingFirstTurn,
    pendingSubmission,
    isTavernMode = false,
    matchedLoreTitles = [],
    estimatedTokens,
    useKnowledgeVault = false,
  } = session;
  const {
    input,
    setInput,
    selectedModel,
    setSelectedModel,
    modelChoices,
    engineChoice,
    arena,
  } = draft;
  const {
    quotes,
    onRemoveQuote,
    gitContexts,
    onRemoveGitContext,
    images = [],
    onRemoveImage,
    documents = [],
    onRemoveDocument,
    uploadingAttachment = false,
    onAttachFiles,
    onPaste,
    onDrop,
  } = attachments;

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(180, Math.max(46, el.scrollHeight))}px`;
  }, [composerRef, input]);

  const hasAttachmentOrQuotes =
    quotes.length > 0 || gitContexts.length > 0 || images.length > 0 || documents.length > 0;
  const hasContextChips =
    hasAttachmentOrQuotes || (isTavernMode && matchedLoreTitles.length > 0);

  return (
    <footer className="chat-composer">
      {hasContextChips && (
        <div className="chat-quotes-bar" aria-label="发送选区">
          {isTavernMode &&
            matchedLoreTitles.map((title) => (
              <span key={`lore-${title}`} className="chat-quote-chip chat-quote-chip--lore">
                <Icon name="book" size={11} />
                世界书：{title}
              </span>
            ))}
          {quotes.map((q, i) => (
            <span
              key={`q-${i}`}
              className="chat-quote-chip mono"
              data-selection={q.relativePath}
              title={q.sha256}
            >
              {q.relativePath}:L{q.startLine}–L{q.endLine} · {q.sha256.slice(0, 12)}
              <Button size="sm" variant="quiet" aria-label="移除引用" onClick={() => onRemoveQuote(i)}>
                ×
              </Button>
            </span>
          ))}
          {gitContexts.map((target) => (
            <span key={`git-${target}`} className="chat-quote-chip mono" data-git-context={target}>
              @git:{target}
              <Button
                size="sm"
                variant="quiet"
                aria-label={`移除 @git:${target}`}
                onClick={() => onRemoveGitContext(target)}
              >
                ×
              </Button>
            </span>
          ))}
          {images.map((img) => (
            <span
              key={`img-${img.sha256}`}
              className="chat-quote-chip mono"
              data-image-attachment={img.sha256}
              title={img.sha256}
            >
              <Icon name="image" size={11} />
              {img.fileName ?? img.mimeType} · {img.sha256.slice(0, 10)}
              <Button
                size="sm"
                variant="quiet"
                aria-label="移除图像附件"
                onClick={() => onRemoveImage?.(img.sha256)}
              >
                ×
              </Button>
            </span>
          ))}
          {documents.map((doc) => (
            <span
              key={`doc-${doc.fileName}`}
              className="chat-quote-chip mono"
              data-doc-attachment={doc.fileName}
              title={doc.sha256}
            >
              <Icon name="file" size={11} />
              {doc.fileName} (
              {doc.truncated ? `前${doc.includedLines}/${doc.totalLines}行` : `${doc.includedLines}行`})
              <Button
                size="sm"
                variant="quiet"
                aria-label={`移除文档 ${doc.fileName}`}
                onClick={() => onRemoveDocument?.(doc.fileName)}
              >
                ×
              </Button>
            </span>
          ))}
          {isBusy && hasAttachmentOrQuotes && (
            <span className="chat-quote-hint">带工作区引用或附件的消息须在当前回合结束后发送。</span>
          )}
        </div>
      )}

      <div
        className="chat-composer-box"
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
        }}
        onDrop={onDrop}
      >
        {!isTavernMode && (
          <ComposerContextPopover
            options={contextMenu.options}
            activeIndex={contextMenu.activeIndex}
            onHover={contextMenu.onHover}
            onSelect={contextMenu.onSelect}
          />
        )}
        {arena?.arenaMode && !engineChoice.codex && (
          <div
            className="arena-selector-strip"
            data-arena-selector="true"
            role="group"
            aria-label="多模同屏竞速候选模型"
          >
            <span>同屏竞速（选 2–3 个）：</span>
            {modelChoices.models.map((m) => {
              const checked = arena.arenaModels.includes(m.id);
              return (
                <label key={m.id} className={`arena-selector-pill mono ${checked ? "is-checked" : ""}`}>
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => arena.toggleModel(m.id)}
                  />
                  {m.label}
                </label>
              );
            })}
          </div>
        )}
        <textarea
          ref={composerRef}
          id="porta-chat-input"
          className="ui-textarea chat-composer-input"
          rows={1}
          placeholder={
            isBusy
              ? "补充说明（Enter 加入队列）…"
              : isTavernMode
                ? "输入对白、人物动作或下一段剧情走向…"
                : "输入消息，或按 @ 引用文件与符号…"
          }
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (!isTavernMode && contextMenu.onKeyDown(e)) return;
            const isDirectSend = e.key === "Enter" && !e.shiftKey && !e.altKey;
            const isModSend = e.key === "Enter" && (e.ctrlKey || e.metaKey);
            if (isDirectSend || isModSend) {
              e.preventDefault();
              if (isBusy) {
                actions.onEnqueue(false);
              } else {
                actions.onSendTurn();
              }
            }
          }}
        />

        <div className="chat-composer-bar">
          <div className="chat-composer-tools">
            {!engineChoice.codex && (
              <>
                <select
                  aria-label="选择请求模型"
                  className="ui-select chat-inline-select mono"
                  value={selectedModel}
                  onChange={(e) => setSelectedModel(e.target.value)}
                >
                  {modelChoices.groups.length > 0 && (
                    <optgroup label="路由组">
                      {modelChoices.groups.map((gid) => (
                        <option key={gid} value={gid}>
                          {gid}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  <optgroup label="可用模型">
                    {modelChoices.models.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </optgroup>
                </select>
                {conn.mode !== "mock" && arena && (
                  <Button
                    size="sm"
                    variant={arena.arenaMode ? "primary" : "quiet"}
                    aria-pressed={arena.arenaMode}
                    disabled={isBusy || arena.hasRunning}
                    title="同时勾选 2–3 个模型并行流式竞速对比"
                    onClick={arena.toggleArenaMode}
                  >
                    <Icon name="plus" size={11} />
                    并排对比
                  </Button>
                )}
              </>
            )}

            {!isTavernMode && conn.mode !== "mock" && (
              <EngineChoice model={engineChoice} busy={isBusy || pendingSubmission} />
            )}

            {conn.mode !== "mock" && !engineChoice.codex && onAttachFiles && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,.md,.txt,.json,.csv,.tsv,.log,.html,.htm,.pdf,.docx,.xlsx,.pptx"
                  multiple
                  hidden
                  aria-label="选择图像或文档附件"
                  onChange={(e) => {
                    const list = Array.from(e.target.files ?? []);
                    e.target.value = "";
                    if (list.length) onAttachFiles(list);
                  }}
                />
                <Button
                  size="sm"
                  variant="quiet"
                  disabled={isBusy || uploadingAttachment}
                  title="附加图片或文档（PDF/DOCX/XLSX/PPTX/HTML/CSV/MD）"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Icon name="paperclip" size={13} />
                  {uploadingAttachment ? "读取中" : "附件"}
                </Button>
              </>
            )}

            {!isTavernMode &&
              conn.mode !== "mock" &&
              !engineChoice.codex &&
              actions.onToggleKnowledgeVault && (
                <Button
                  size="sm"
                  variant={useKnowledgeVault ? "primary" : "quiet"}
                  aria-pressed={useKnowledgeVault}
                  disabled={isBusy}
                  title="自动检索本项目知识库"
                  onClick={actions.onToggleKnowledgeVault}
                >
                  挂载知识库
                </Button>
              )}

            {hasCurrentSession && committedCount > 3 && !isBusy && (
              <button
                type="button"
                className="chat-token-quiet mono"
                title={`约 ${estimatedTokens} tok · 点击压缩早期上下文`}
                onClick={actions.onOpenCompact}
              >
                压缩上下文
              </button>
            )}
          </div>

          <div className="chat-composer-btns">
            {isBusy ? (
              <>
                <Button
                  size="sm"
                  variant="quiet"
                  disabled={!input.trim() || pendingSubmission || hasAttachmentOrQuotes}
                  onClick={() => actions.onEnqueue(false)}
                >
                  加入队列
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!input.trim() || pendingSubmission || hasAttachmentOrQuotes}
                  onClick={() => actions.onEnqueue(true)}
                >
                  {engineChoice.codex ? "实时引导当前回合 (Codex Steer)" : "立即插话"}
                </Button>
                <Button size="sm" variant="danger" onClick={actions.onStop}>
                  <Icon name="stop" size={12} />
                  停止生成
                </Button>
              </>
            ) : arena?.arenaMode && !engineChoice.codex ? (
              <Button
                size="sm"
                variant="primary"
                className="chat-send-btn"
                disabled={
                  arena.submitting ||
                  arena.hasRunning ||
                  arena.arenaModels.length < 2 ||
                  startingFirstTurn ||
                  uploadingAttachment ||
                  !input.trim() ||
                  pendingSubmission
                }
                onClick={actions.onSendTurn}
              >
                <Icon name="send" size={12} />
                并发竞速发送
              </Button>
            ) : (
              <Button
                size="sm"
                variant="primary"
                className="chat-send-btn"
                disabled={
                  startingFirstTurn ||
                  uploadingAttachment ||
                  !engineChoice.ready ||
                  !input.trim() ||
                  pendingSubmission
                }
                onClick={actions.onSendTurn}
              >
                <Icon name="send" size={12} />
                发送回合
              </Button>
            )}
          </div>
        </div>
      </div>
    </footer>
  );
}
