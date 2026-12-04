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
import type { ContextMenuOption } from "../hooks/useComposerContext";

export function ChatComposer({
  conn,
  composerRef,
  hasCurrentSession,
  committedCount,
  isBusy,
  startingFirstTurn,
  pendingSubmission,
  input,
  setInput,
  selectedModel,
  setSelectedModel,
  modelChoices,
  engineChoice,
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
  useKnowledgeVault = false,
  onToggleKnowledgeVault,
  onPaste,
  onDrop,
  estimatedTokens,
  onOpenCompact,
  ctxOptions,
  ctxActiveIndex,
  onCtxHover,
  onCtxSelect,
  onCtxKeyDown,
  onSendTurn,
  onEnqueue,
  onStop,
}: {
  conn: DaemonConnectionConfig;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  hasCurrentSession: boolean;
  committedCount: number;
  isBusy: boolean;
  startingFirstTurn: boolean;
  pendingSubmission: boolean;
  input: string;
  setInput: (v: string) => void;
  selectedModel: string;
  setSelectedModel: (m: string) => void;
  modelChoices: { groups: string[]; models: Array<{ id: string; label: string }> };
  engineChoice: ReturnType<typeof useEngineChoice>;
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
  useKnowledgeVault?: boolean;
  onToggleKnowledgeVault?: () => void;
  onPaste?: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
  onDrop?: (e: DragEvent<HTMLDivElement>) => void;
  estimatedTokens: number;
  onOpenCompact: () => void;
  ctxOptions: ContextMenuOption[];
  ctxActiveIndex: number;
  onCtxHover: (idx: number) => void;
  onCtxSelect: (opt: ContextMenuOption) => void;
  onCtxKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => boolean;
  onSendTurn: () => void;
  onEnqueue: (sendNow: boolean) => void;
  onStop: () => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(180, Math.max(52, el.scrollHeight))}px`;
  }, [composerRef, input]);

  const hasContextChips =
    quotes.length > 0 || gitContexts.length > 0 || images.length > 0 || documents.length > 0;

  return (
    <footer className="chat-composer">
      {hasContextChips && (
        <div className="chat-quotes-bar" aria-label="发送选区">
          {quotes.map((q, i) => (
            <span key={`q-${i}`} className="chat-quote-chip mono" data-selection={q.relativePath} title={q.sha256}>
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
              {doc.fileName} ({doc.truncated ? `前${doc.includedLines}/${doc.totalLines}行` : `${doc.includedLines}行`})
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
          {isBusy && <span className="chat-quote-hint">带工作区引用或附件的消息须在当前回合结束后发送。</span>}
        </div>
      )}

      <div
        className="chat-composer-box"
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes("Files")) e.preventDefault();
        }}
        onDrop={onDrop}
      >
        <ComposerContextPopover
          options={ctxOptions}
          activeIndex={ctxActiveIndex}
          onHover={onCtxHover}
          onSelect={onCtxSelect}
        />
        <textarea
          ref={composerRef}
          id="porta-chat-input"
          className="ui-textarea chat-composer-input"
          rows={2}
          placeholder={
            isBusy
              ? "补充说明（Enter 加入队列，或点击右侧立即插话）…"
              : "输入指令（@ 速引文件/符号/Git，行首 / 套用模板，Ctrl+V 粘贴截图，Enter 发送）…"
          }
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onPaste={onPaste}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (onCtxKeyDown(e)) return;
            const isDirectSend = e.key === "Enter" && !e.shiftKey && !e.altKey;
            const isModSend = e.key === "Enter" && (e.ctrlKey || e.metaKey);
            if (isDirectSend || isModSend) {
              e.preventDefault();
              if (isBusy) {
                onEnqueue(false);
              } else {
                onSendTurn();
              }
            }
          }}
        />

        <div className="chat-composer-bar">
          <div className="chat-composer-tools">
            {!engineChoice.codex && (
              <label className="chat-composer-pill">
                <span>模型</span>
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
              </label>
            )}
            {conn.mode !== "mock" && (
              <EngineChoice model={engineChoice} busy={isBusy || pendingSubmission} />
            )}
            {conn.mode !== "mock" && !engineChoice.codex && onAttachFiles && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,.md,.txt,.json,.csv,.log"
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
                  title="附加图像（PNG/JPEG/WebP ≤10MiB）或本地文本参考文档（.md/.txt/.json/.csv/.log）"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Icon name="plus" size={12} />
                  {uploadingAttachment ? "读取中…" : "附件"}
                </Button>
              </>
            )}
            {conn.mode !== "mock" && !engineChoice.codex && onToggleKnowledgeVault && (
              <Button
                size="sm"
                variant={useKnowledgeVault ? "primary" : "quiet"}
                aria-pressed={useKnowledgeVault}
                disabled={isBusy}
                title="开启后每轮提问自动检索本项目知识库 Top-K 分块并附带可点击来源证言"
                onClick={onToggleKnowledgeVault}
              >
                挂载知识库
              </Button>
            )}
            {hasCurrentSession && committedCount > 0 && !isBusy && (
              <span className="chat-composer-pill mono" title="当前生效上下文体量估算">
                <span>~{estimatedTokens} tok</span>
                <Button size="sm" variant="quiet" onClick={onOpenCompact}>
                  压缩上下文
                </Button>
              </span>
            )}
          </div>

          <div className="chat-composer-btns">
            {isBusy ? (
              <>
                <Button
                  size="sm"
                  disabled={!input.trim() || pendingSubmission || hasContextChips}
                  onClick={() => onEnqueue(false)}
                >
                  <Icon name="layers" size={13} />
                  加入队列
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!input.trim() || pendingSubmission || hasContextChips}
                  onClick={() => onEnqueue(true)}
                >
                  <Icon name="bolt" size={13} />
                  {engineChoice.codex ? "实时引导当前回合 (Codex Steer)" : "立即插话"}
                </Button>
                <Button size="sm" variant="danger" onClick={onStop}>
                  <Icon name="stop" size={13} />
                  停止生成
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="primary"
                disabled={
                  startingFirstTurn ||
                  uploadingAttachment ||
                  !engineChoice.ready ||
                  !input.trim() ||
                  pendingSubmission
                }
                onClick={onSendTurn}
              >
                <Icon name="send" size={13} />
                发送回合
              </Button>
            )}
          </div>
        </div>
      </div>
    </footer>
  );
}
