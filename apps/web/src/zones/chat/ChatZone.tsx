import { useEffect, useRef, useState } from "react";
import type { CheckFailureHandoff, CollaborationOverviewRow } from "@hlhaya-porta/contracts";
import { SessionArchiveModal } from "../../session-archive";
import { TeamPanel } from "./collaboration/TeamPanel";
import { CollaborationOverview } from "./collaboration/CollaborationOverview";
import { CollaborationCard } from "./collaboration/CollaborationCard";
import { PipelinePanel } from "./collaboration/PipelinePanel";
import { useFilePanel } from "../../shared/file-panel";
import { portaClient, type DaemonConnectionConfig } from "../../shared/daemon-client";
import { sameRoot } from "../../workspace-dock/useWorkspaceDock";
import { WorkspaceChoice } from "./components/WorkspaceChoice";
import { dispatchZoneAction } from "../../shared/zone-bus";
import { Button, Icon, InlineNotice, Tag } from "../../ui";
import { ApprovalList } from "./components/ApprovalList";
import { BranchComparePane } from "./components/BranchComparePane";
import { ChatComposer } from "./components/ChatComposer";
import { ChatLaunchpad } from "./components/ChatLaunchpad";
import { PromptTemplatesModal } from "./components/ComposerContextPopover";
import { MessageStream } from "./components/MessageStream";
import { QueueBar } from "./components/QueueBar";
import { RewindModal } from "./components/RewindModal";
import { SessionGraphPane } from "./components/SessionGraphPane";
import {
  CompactSessionModal,
  RenameSessionModal,
  SessionTrashModal,
} from "./components/SessionModals";
import { useAvailableModels } from "./hooks/useAvailableModels";
import { useChatAttachments } from "./hooks/useChatAttachments";
import { useChatWorkspace } from "./hooks/useChatWorkspace";
import { useComposerContext } from "./hooks/useComposerContext";
import { useSessionPro } from "./hooks/useSessionPro";
import "./chat.css";
import "./chat-composer.css";
import "./chat-workbench.css";
import "./chat-context.css";

interface ChatZoneProps {
  conn: DaemonConnectionConfig;
  roots: string[];
  onRootsChange: (roots: string[]) => void;
  highlightMessage?: string;
  initialSessionId?: string;
  onActiveSessionChange?: (sessionId: string) => void;
  pendingCheckHandoff?: CheckFailureHandoff | null;
  onConsumeCheckHandoff?: () => void;
}

export function ChatZone({
  conn, roots, onRootsChange, initialSessionId, highlightMessage,
  onActiveSessionChange, pendingCheckHandoff, onConsumeCheckHandoff,
}: ChatZoneProps) {
  const ws = useChatWorkspace(conn, initialSessionId, onActiveSessionChange);
  const att = useChatAttachments(conn, ws.setStatusNotice);
  const pro = useSessionPro(conn, ws);
  const panel = useFilePanel();
  const modelChoices = useAvailableModels(conn, ws.selectedModel, ws.setSelectedModel);
  const [collaborationSession, setCollaborationSession] = useState("");
  const [overview, setOverview] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [useVault, setUseVault] = useState(false);
  const [target, setTarget] = useState<{ kind: "single" | "team" | "pipeline"; id?: string }>();
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const { current, isRunning, isBusy } = ws;
  const activeWorkspaceId =
    current?.workspaceId ??
    panel.workspaces.find((w) => sameRoot(current?.workspacePath || ws.workspacePath, w.rootPath))
      ?.workspaceId;

  const ctx = useComposerContext({
    conn,
    activeWorkspaceId,
    current,
    input: ws.input,
    setInput: ws.setInput,
    addQuote: (q) => {
      if (!current) return;
      panel.setQuotes((all) => ({
        ...all,
        [current.id]: [...(all[current.id] ?? []), q].slice(0, 8),
      }));
    },
    setSessions: ws.setSessions,
    setActiveId: ws.setActiveId,
    setStatusNotice: ws.setStatusNotice,
  });

  useEffect(() => {
    const onOpenArchive = () => setArchiveOpen(true);
    const onOpenTrash = () => pro.setTrashOpen(true);
    window.addEventListener("porta:open-session-archive", onOpenArchive);
    window.addEventListener("porta:open-session-trash", onOpenTrash);
    return () => { window.removeEventListener("porta:open-session-archive", onOpenArchive); window.removeEventListener("porta:open-session-trash", onOpenTrash); };
  }, []);

  useEffect(() => {
    if (!pendingCheckHandoff) return;
    const handoff = pendingCheckHandoff;
    onConsumeCheckHandoff?.();
    void (async () => {
      let targetSessionId =
        current && sameRoot(current.workspacePath, handoff.workspaceRoot)
          ? current.id
          : Object.values(ws.sessions).find(
              (s) => !s.deletedAt && sameRoot(s.workspacePath, handoff.workspaceRoot),
            )?.id;
      if (!targetSessionId) {
        ws.setWorkspacePath(handoff.workspaceRoot);
        const created = await ws.createRootSession(
          `修复检查: ${handoff.profileLabel}`,
          handoff.workspaceRoot,
        );
        targetSessionId = created?.id;
      } else if (targetSessionId !== current?.id) {
        ws.setActiveId(targetSessionId);
      }
      if (targetSessionId && handoff.selections.length > 0) {
        panel.setQuotes((all) => {
          const existing = all[targetSessionId!] ?? [];
          const merged = [...existing];
          for (const sel of handoff.selections) {
            if (!merged.some((x) => JSON.stringify(x) === JSON.stringify(sel))) {
              merged.push(sel);
            }
          }
          return { ...all, [targetSessionId!]: merged.slice(0, 8) };
        });
      }
      ws.setInput(handoff.promptText);
      panel.setOpen(false);
      setTimeout(() => composerRef.current?.focus(), 0);
    })();
  }, [pendingCheckHandoff]);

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

  const quotes = panel.quotes[current?.id ?? ""] ?? [];
  const committedCount = current
    ? current.messages.filter((m) => m.commitState === "committed").length
    : 0;
  const effectiveHighlight = pro.jumpMessageId ?? highlightMessage;

  const handleSend = () => {
    const gitToSend = ctx.activeGitContexts;
    const imgsToSend = att.images;
    const docsToSend = att.documents;
    if (gitToSend.length > 0) ctx.clearGitContexts();
    if (imgsToSend.length > 0 || docsToSend.length > 0) att.clearAttachments();
    void ws.sendTurn({
      ...(gitToSend.length ? { gitContexts: gitToSend } : {}),
      ...(imgsToSend.length ? { images: imgsToSend } : {}),
      ...(docsToSend.length ? { documents: docsToSend } : {}),
      ...(useVault && current?.workspacePath ? { useKnowledgeVault: true } : {}),
    });
  };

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
      {ctx.templateModalOpen && (
        <PromptTemplatesModal
          initialItems={ctx.templates}
          onClose={() => ctx.setTemplateModalOpen(false)}
          onSave={(items) => void ctx.saveTemplates(items)}
        />
      )}
      {ctx.rewindTarget && (
        <RewindModal
          targetMessage={ctx.rewindTarget}
          preview={ctx.rewindPreview}
          busy={ctx.rewindBusy}
          onClose={() => ctx.setRewindTarget(null)}
          onExecute={(revertFiles) => void ctx.executeRewind(revertFiles)}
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
            ) : target?.kind === "pipeline" ? (
              <PipelinePanel
                key={current.id}
                conn={conn}
                sessionId={current.id}
                workspaceId={activeWorkspaceId}
                root={current.workspacePath}
                onSingle={() => setTarget({ kind: "single" })}
                onTeam={() => setTarget({ kind: "team" })}
                onClose={() => setCollaborationSession("")}
              />
            ) : (
              <CollaborationCard
                key={current.id}
                conn={conn}
                sessionId={current.id}
                root={current.workspacePath}
                initialId={target?.id}
                onTeam={() => setTarget({ kind: "team" })}
                onPipeline={() => setTarget({ kind: "pipeline" })}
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
              onPreviewArtifact={
                conn.mode !== "mock" ? (artifact) => panel.openArtifact(artifact) : undefined
              }
              onForkFromMessage={ws.forkFromMessage}
              onRewindFromMessage={(msg) => void ctx.openRewind(msg)}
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

        <ChatComposer
          conn={conn}
          composerRef={composerRef}
          hasCurrentSession={Boolean(current)}
          committedCount={committedCount}
          isBusy={isBusy}
          startingFirstTurn={ws.startingFirstTurn}
          pendingSubmission={Boolean(ws.submission.pending)}
          input={ws.input}
          setInput={ws.setInput}
          selectedModel={ws.selectedModel}
          setSelectedModel={ws.setSelectedModel}
          modelChoices={modelChoices}
          engineChoice={ws.engineChoice}
          quotes={quotes}
          onRemoveQuote={(index) => {
            if (!current) return;
            panel.setQuotes((all) => ({
              ...all,
              [current.id]: (all[current.id] ?? []).filter((_, idx) => idx !== index),
            }));
          }}
          gitContexts={ctx.activeGitContexts}
          onRemoveGitContext={ctx.removeGitContext}
          images={att.images}
          onRemoveImage={att.removeImage}
          documents={att.documents}
          onRemoveDocument={att.removeDocument}
          uploadingAttachment={att.uploading}
          onAttachFiles={(files) => void att.attachFiles(files)}
          useKnowledgeVault={useVault}
          onToggleKnowledgeVault={current?.workspacePath ? () => setUseVault((v) => !v) : undefined}
          onPaste={att.handlePaste}
          onDrop={att.handleDrop}
          estimatedTokens={pro.estimatedTokens}
          onOpenCompact={() => pro.setCompactOpen(true)}
          ctxOptions={ctx.options}
          ctxActiveIndex={ctx.activeIndex}
          onCtxHover={ctx.setActiveIndex}
          onCtxSelect={ctx.applyOption}
          onCtxKeyDown={ctx.handleComposerKeyDown}
          onSendTurn={handleSend}
          onEnqueue={(sendNow) => void ws.enqueueInput(sendNow)}
          onStop={ws.stopExplicit}
        />
      </section>
    </div>
  );
}
