import { useEffect, useRef, useState } from "react";
import type { CollaborationOverviewRow } from "@hlhaya-porta/contracts";
import { SessionArchiveModal } from "../../session-archive";
import { TeamPanel } from "./collaboration/TeamPanel";
import { CollaborationOverview } from "./collaboration/CollaborationOverview";
import { CollaborationCard } from "./collaboration/CollaborationCard";
import { useFilePanel } from "../../shared/file-panel";
import { portaClient, type DaemonConnectionConfig } from "../../shared/daemon-client";
import { WorkspaceChoice } from "./components/WorkspaceChoice";
import { dispatchZoneAction } from "../../shared/zone-bus";
import { Button, Icon, InlineNotice, Tag } from "../../ui";
import { ApprovalList } from "./components/ApprovalList";
import { BranchComparePane } from "./components/BranchComparePane";
import { ChatLaunchpad } from "./components/ChatLaunchpad";
import { MessageStream } from "./components/MessageStream";
import { QueueBar } from "./components/QueueBar";
import { EngineChoice } from "./components/EngineChoice";
import { SessionGraphPane } from "./components/SessionGraphPane";
import {
  CompactSessionModal,
  RenameSessionModal,
  SessionTrashModal,
} from "./components/SessionModals";
import { useAvailableModels } from "./hooks/useAvailableModels";
import { useChatWorkspace } from "./hooks/useChatWorkspace";
import { useSessionPro } from "./hooks/useSessionPro";
import "./chat.css";
import "./chat-composer.css";
import "./chat-workbench.css";

interface ChatZoneProps {
  conn: DaemonConnectionConfig;
  roots: string[];
  onRootsChange: (roots: string[]) => void;
  highlightMessage?: string;
  initialSessionId?: string;
  onActiveSessionChange?: (sessionId: string) => void;
}

export function ChatZone({
  conn,
  roots,
  onRootsChange,
  initialSessionId,
  highlightMessage,
  onActiveSessionChange,
}: ChatZoneProps) {
  const ws = useChatWorkspace(conn, initialSessionId, onActiveSessionChange);
  const pro = useSessionPro(conn, ws);
  const modelChoices = useAvailableModels(conn, ws.selectedModel, ws.setSelectedModel);
  const [collaborationSession, setCollaborationSession] = useState("");
  const [overview, setOverview] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [target, setTarget] = useState<{ kind: "single" | "team"; id?: string }>();
  const composerRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const onOpenArchive = () => setArchiveOpen(true);
    window.addEventListener("porta:open-session-archive", onOpenArchive);
    return () => window.removeEventListener("porta:open-session-archive", onOpenArchive);
  }, []);

  useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(180, Math.max(52, el.scrollHeight))}px`;
  }, [ws.input]);

  function openTask(row: CollaborationOverviewRow) {
    setTarget({ kind: row.kind, id: row.id });
    setCollaborationSession(row.sessionId);
    ws.setActiveId(row.sessionId);
    setOverview(false);
  }

  async function quickPickAndStart() {
    try {
      const chosen = await portaClient.pickWorkspace(conn);
      if (!chosen) return;
      const { trustedRoots } = await portaClient.probeStatus(conn);
      onRootsChange(trustedRoots);
      if (!trustedRoots.includes(chosen.path)) throw Error("宿主未确认该目录的授权");
      ws.setWorkspacePath(chosen.path);
      const created = await ws.createRootSession(undefined, chosen.path);
      if (created) composerRef.current?.focus();
    } catch (e) {
      ws.setStatusNotice(e instanceof Error ? e.message : String(e));
    }
  }

  const { current, isRunning, isBusy } = ws;
  const panel = useFilePanel();
  const quotes = panel.quotes[current?.id ?? ""] ?? [];
  const committedCount = current
    ? current.messages.filter((m) => m.commitState === "committed").length
    : 0;
  const effectiveHighlight = pro.jumpMessageId ?? highlightMessage;

  return (
    <div className="zone-chat">
      {overview && (
        <CollaborationOverview conn={conn} open={openTask} close={() => setOverview(false)} />
      )}
      <SessionArchiveModal
        open={archiveOpen}
        allowImport={conn.mode === "mock"}
        currentSession={current}
        onClose={() => setArchiveOpen(false)}
        onImportSession={ws.importLocalSession}
      />
      {pro.renameTarget && (
        <RenameSessionModal
          initialTitle={pro.renameTarget.title}
          busy={pro.busyAction}
          onClose={() => pro.setRenameTarget(null)}
          onSubmit={(t) => void pro.submitRename(t)}
        />
      )}
      {pro.trashOpen && (
        <SessionTrashModal
          items={pro.trashItems}
          busy={pro.busyAction}
          onClose={() => pro.setTrashOpen(false)}
          onRestore={(sid) => void pro.restoreFromTrash(sid)}
          onPurge={(sid) => void pro.purgeFromTrash(sid)}
        />
      )}
      {pro.compactOpen && current && (
        <CompactSessionModal
          session={current}
          busy={pro.busyAction}
          onClose={() => pro.setCompactOpen(false)}
          onSubmit={(req) => void pro.submitCompact(req)}
        />
      )}

      <div className="chat-session-tools">
        <WorkspaceChoice
          conn={conn}
          roots={roots}
          value={ws.workspacePath}
          onSelect={ws.setWorkspacePath}
          onRootsChange={onRootsChange}
        />
        <SessionGraphPane
          nodes={ws.treeNodes}
          activeSessionId={current?.id ?? ""}
          searchQuery={pro.searchQuery}
          searchHits={pro.searchHits}
          searching={pro.searching}
          onSearchQueryChange={pro.setSearchQuery}
          onSelectSearchHit={(hit) => void pro.selectSearchHit(hit)}
          onSelectSession={(sid) => {
            pro.setJumpMessageId(undefined);
            ws.setActiveId(sid);
          }}
          onCreateRootSession={() => void ws.createRootSession()}
          onRenameSession={(node) =>
            pro.setRenameTarget({ sessionId: node.sessionId, title: node.title })
          }
          onTogglePin={(node) => void pro.togglePin(node.sessionId, !node.pinnedAt)}
          onTrashSession={(node) => void pro.moveToTrash(node.sessionId)}
        />
        <div className="chat-sidebar-foot">
          {conn.mode !== "mock" ? (
            <Button size="sm" variant="quiet" onClick={() => setOverview(true)}>
              <Icon name="layers" size={12} />
              全局协作任务
            </Button>
          ) : (
            <Button size="sm" variant="quiet" onClick={() => setArchiveOpen(true)}>
              <Icon name="file" size={12} />
              导入外部日志
            </Button>
          )}
          <Button size="sm" variant="quiet" onClick={() => void pro.openTrash()}>
            <Icon name="trash" size={12} />
            回收站
          </Button>
        </div>
      </div>

      <section className="chat-main">
        {current && (
          <header className="chat-header">
            <div className="chat-header-info">
              <h2 className="chat-header-title">{current.title}</h2>
              <div className="chat-header-sub">
                {current.workspacePath ?? "纯对话（未挂载本地目录）"}
              </div>
            </div>
            <div className="chat-header-actions">
              {pro.lineagePeers.length > 0 && (
                <Button
                  size="sm"
                  variant={pro.compareOpen ? "primary" : "quiet"}
                  aria-expanded={pro.compareOpen}
                  onClick={() => pro.setCompareOpen(!pro.compareOpen)}
                >
                  <Icon name="compare" size={13} />
                  对比分叉
                </Button>
              )}
              {conn.mode !== "mock" && (
                <Button
                  size="sm"
                  variant={collaborationSession === current.id ? "primary" : "quiet"}
                  disabled={!current.workspacePath}
                  aria-expanded={collaborationSession === current.id}
                  onClick={() => {
                    setTarget(undefined);
                    setCollaborationSession(collaborationSession === current.id ? "" : current.id);
                  }}
                >
                  协作任务
                </Button>
              )}
              <Button
                size="sm"
                variant="quiet"
                disabled={!current.workspacePath}
                onClick={() =>
                  dispatchZoneAction({
                    type: "open_repo_in_git_vault",
                    repoPath: current.workspacePath!,
                  })
                }
              >
                <Icon name="git" size={13} />
                查看 Git 存档地图
              </Button>
              <Button size="sm" variant="quiet" onClick={() => setArchiveOpen(true)}>
                <Icon name="file" size={13} />
                导出复盘
              </Button>
              <Tag tone={isBusy ? "warn" : "neutral"}>{current.runStatus}</Tag>
            </div>
          </header>
        )}

        {current && collaborationSession === current.id && current.workspacePath && (
          <div className="chat-collab-drawer">
            {target?.kind === "team" ? (
              <TeamPanel
                key={current.id + (target.id ?? "new")}
                conn={conn}
                sessionId={current.id}
                initialId={target.id}
                single={() => setTarget({ kind: "single" })}
                close={() => setCollaborationSession("")}
              />
            ) : (
              <CollaborationCard
                key={current.id}
                conn={conn}
                sessionId={current.id}
                root={current.workspacePath}
                initialId={target?.id}
                onTeam={() => setTarget({ kind: "team" })}
                onClose={() => setCollaborationSession("")}
              />
            )}
          </div>
        )}

        {ws.statusNotice && (
          <InlineNotice onDismiss={() => ws.setStatusNotice("")}>{ws.statusNotice}</InlineNotice>
        )}

        {ws.submission.pending && (
          <div className="chat-pending-banner" role="status">
            <span>
              {ws.submission.pending.sending ? "正在提交" : "等待确认"} ·{" "}
              {ws.submission.pending.request.payload.text.slice(0, 80)}
            </span>
            {!ws.submission.pending.sending && (
              <Button size="sm" onClick={() => ws.submission.submit()}>
                重试原请求
              </Button>
            )}
          </div>
        )}
        {ws.submission.canRefresh && (
          <Button size="sm" onClick={ws.submission.refresh}>
            重新读取会话
          </Button>
        )}

        {!current ? (
          <ChatLaunchpad
            isDesktop={conn.mode === "desktop"}
            starting={ws.startingFirstTurn}
            onPickAndStart={() => void quickPickAndStart()}
            onStartPureChat={() => void ws.createRootSession(undefined, "")}
          />
        ) : pro.compareOpen ? (
          <BranchComparePane
            peers={pro.lineagePeers}
            selectedPeerId={pro.comparePeerId}
            view={pro.compareView}
            onSelectPeer={pro.setComparePeerId}
            onSwitchActive={(sid) => ws.setActiveId(sid)}
            onClose={() => pro.setCompareOpen(false)}
          />
        ) : (
          <>
            <MessageStream
              messages={current.messages}
              compactions={current.compactions}
              root={current.workspacePath}
              highlightMessage={effectiveHighlight}
              onLocation={
                conn.mode !== "mock" && current.workspacePath
                  ? (path, line) => panel.show(current.workspacePath, path, line)
                  : undefined
              }
              isRunning={isRunning}
              onForkFromMessage={ws.forkFromMessage}
            />

            <ApprovalList
              approvals={current.pendingApprovals}
              root={current.workspacePath}
              decidingId={ws.decidingApprovalId}
              onDecide={ws.decideApproval}
            />

            <QueueBar
              items={ws.queueItems}
              onAction={ws.handleQueueAction}
              codex={ws.engineChoice.codex && isBusy}
            />
          </>
        )}

        <footer className="chat-composer">
          {quotes.length > 0 && current && (
            <div className="chat-quotes-bar" aria-label="发送选区">
              {quotes.map((q, i) => (
                <span key={i} className="chat-quote-chip" data-selection={q.relativePath} title={q.sha256}>
                  {q.relativePath}:L{q.startLine}–L{q.endLine} · {q.sha256.slice(0, 12)}
                  <Button
                    size="sm"
                    variant="quiet"
                    aria-label="移除引用"
                    onClick={() =>
                      panel.setQuotes((all) => ({
                        ...all,
                        [current.id]: (all[current.id] ?? []).filter((_, index) => index !== i),
                      }))
                    }
                  >
                    ×
                  </Button>
                </span>
              ))}
              {isBusy && <span className="chat-quote-hint">带选区的消息须在当前回合结束后发送。</span>}
            </div>
          )}

          <div className="chat-composer-box">
            <textarea
              ref={composerRef}
              id="porta-chat-input"
              className="ui-textarea chat-composer-input"
              rows={2}
              placeholder={
                isBusy
                  ? "补充说明（Enter 加入队列，或点击右侧立即插话）…"
                  : "输入问题或任务指令（Enter 发送，Shift+Enter 换行）…"
              }
              value={ws.input}
              onChange={(e) => ws.setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return;
                const isDirectSend = e.key === "Enter" && !e.shiftKey && !e.altKey;
                const isModSend = e.key === "Enter" && (e.ctrlKey || e.metaKey);
                if (isDirectSend || isModSend) {
                  e.preventDefault();
                  if (isBusy) {
                    void ws.enqueueInput(false);
                  } else {
                    void ws.sendTurn();
                  }
                }
              }}
            />

            <div className="chat-composer-bar">
              <div className="chat-composer-tools">
                {!ws.engineChoice.codex && (
                  <label className="chat-composer-pill">
                    <span>模型</span>
                    <select
                      aria-label="选择请求模型"
                      className="ui-select chat-inline-select mono"
                      value={ws.selectedModel}
                      onChange={(e) => ws.setSelectedModel(e.target.value)}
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
                  <EngineChoice model={ws.engineChoice} busy={isBusy || !!ws.submission.pending} />
                )}
                {current && committedCount > 0 && !isBusy && (
                  <span className="chat-composer-pill mono" title="当前生效上下文体量估算">
                    <span>~{pro.estimatedTokens} tok</span>
                    <Button
                      size="sm"
                      variant="quiet"
                      onClick={() => pro.setCompactOpen(true)}
                    >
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
                      disabled={
                        !ws.input.trim() ||
                        Boolean(ws.submission.pending) ||
                        (isBusy && quotes.length > 0)
                      }
                      onClick={() => ws.enqueueInput(false)}
                    >
                      <Icon name="layers" size={13} />
                      加入队列
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={
                        !ws.input.trim() ||
                        Boolean(ws.submission.pending) ||
                        (isBusy && quotes.length > 0)
                      }
                      onClick={() => ws.enqueueInput(true)}
                    >
                      <Icon name="bolt" size={13} />
                      {ws.engineChoice.codex ? "实时引导当前回合 (Codex Steer)" : "立即插话"}
                    </Button>
                    <Button size="sm" variant="danger" onClick={ws.stopExplicit}>
                      <Icon name="stop" size={13} />
                      停止生成
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={
                      ws.startingFirstTurn ||
                      !ws.engineChoice.ready ||
                      !ws.input.trim() ||
                      Boolean(ws.submission.pending) ||
                      (isBusy && quotes.length > 0)
                    }
                    onClick={ws.sendTurn}
                  >
                    <Icon name="send" size={13} />
                    发送回合
                  </Button>
                )}
              </div>
            </div>
          </div>
        </footer>
      </section>
    </div>
  );
}
