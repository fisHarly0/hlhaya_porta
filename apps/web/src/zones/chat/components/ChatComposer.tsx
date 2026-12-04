import { useEffect, type RefObject } from "react";
import type { GitContextTarget, WorkspaceSelection } from "@hlhaya-porta/contracts";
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
  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(180, Math.max(52, el.scrollHeight))}px`;
  }, [composerRef, input]);

  const hasContextChips = quotes.length > 0 || gitContexts.length > 0;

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
          {isBusy && <span className="chat-quote-hint">带工作区引用的消息须在当前回合结束后发送。</span>}
        </div>
      )}

      <div className="chat-composer-box">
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
              : "输入指令（@ 速引文件/符号/Git，行首 / 套用模板，Enter 发送，Shift+Enter 换行）…"
          }
          value={input}
          onChange={(e) => setInput(e.target.value)}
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
