import { Suspense, lazy, useEffect, useRef, useState } from "react";
import type { CheckFailureHandoff, CollaborationOverviewRow } from "@hlhaya-porta/contracts";
import { TeamPanel } from "./collaboration/TeamPanel";
import { CollaborationCard } from "./collaboration/CollaborationCard";
import { PipelinePanel } from "./collaboration/PipelinePanel";
import { useFilePanel } from "../../shared/file-panel";
import { subscribeZoneCommand } from "../../shared/zone-bus";
import { portaClient, type DaemonConnectionConfig } from "../../shared/daemon-client";
import { sameRoot } from "../../workspace-dock/useWorkspaceDock";
import { WorkspaceChoice } from "./components/WorkspaceChoice";
import { Button, Icon, InlineNotice } from "../../ui";
import { ApprovalList } from "./components/ApprovalList";
import { BranchComparePane } from "./components/BranchComparePane";
import { ChatComposer } from "./components/ChatComposer";
import { ChatHeaderBar } from "./components/ChatHeaderBar";
import { ChatLaunchpad } from "./components/ChatLaunchpad";
import { ChatModalsHost } from "./components/ChatModalsHost";
import { MessageStream } from "./components/MessageStream";
import { QueueBar } from "./components/QueueBar";
import { SessionGraphPane } from "./components/SessionGraphPane";
import {
  buildTavernTurnContext,
  composeTavernPrompt,
  extractRecentSessionTexts,
  findMatchedLore,
  type TavernCardPreset,
} from "./tavern/tavernTypes";
import { useTavernPersonaSync } from "./tavern/useTavernPersonaSync";
import {
  hydrateSessionMessagesWithGreeting,
  loadSessionGreetingText,
  saveSessionGreeting,
} from "./tavern/tavernSessionBridge";
import { useArenaSession } from "./hooks/useArenaSession";
import { useAvailableModels } from "./hooks/useAvailableModels";
import { useChatAttachments } from "./hooks/useChatAttachments";
import { useChatWorkspace } from "./hooks/useChatWorkspace";
import { useComposerContext } from "./hooks/useComposerContext";
import { useSessionPro } from "./hooks/useSessionPro";
import "./chat.css";
import "./chat-header.css";
import "./chat-composer.css";
import "./chat-workbench.css";
import "./chat-context.css";

const HexHiveWorkspace = lazy(() =>
  import("./hive/HexHiveWorkspace").then((m) => ({ default: m.HexHiveWorkspace })),
);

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
  conn,
  roots,
  onRootsChange,
  initialSessionId,
  highlightMessage,
  onActiveSessionChange,
  pendingCheckHandoff,
  onConsumeCheckHandoff,
}: ChatZoneProps) {
  const ws = useChatWorkspace(conn, initialSessionId, onActiveSessionChange);
  const att = useChatAttachments(conn, ws.setStatusNotice);
  const pro = useSessionPro(conn, ws);
  const panel = useFilePanel();
  const modelChoices = useAvailableModels(conn, ws.selectedModel, ws.setSelectedModel);

  const { current, isRunning, isBusy } = ws;
  const arena = useArenaSession({
    conn,
    sessionId: current?.id,
    availableModels: modelChoices.models,
    refreshSession: ws.refreshRemoteSession,
    setStatusNotice: ws.setStatusNotice,
  });
  const [tavern, setTavern] = useTavernPersonaSync(conn, current?.id);
  const [tavernSheetOpen, setTavernSheetOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [collaborationSession, setCollaborationSession] = useState("");
  const [overview, setOverview] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [useVault, setUseVault] = useState(false);
  const [target, setTarget] = useState<{ kind: "single" | "team" | "pipeline"; id?: string }>();
  const composerRef = useRef<HTMLTextAreaElement>(null);

  const isTavern = tavern.mode === "tavern";
  const isHive = tavern.mode === "hive";
  const activePreset =
    tavern.presets.find((p) => p.id === tavern.activePresetId) ?? tavern.presets[0];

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
    const onOpenHive = () => setTavern((s) => ({ ...s, mode: "hive" }));
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarCollapsed((v) => !v);
      } else if (e.key === "Escape") {
        setMoreMenuOpen(false);
        setTavernSheetOpen(false);
      }
    };
    const offArchive = subscribeZoneCommand("porta:open-session-archive", onOpenArchive);
    const offTrash = subscribeZoneCommand("porta:open-session-trash", onOpenTrash);
    const offHive = subscribeZoneCommand("porta:open-hive", onOpenHive);
    window.addEventListener("keydown", onKey);
    return () => {
      offArchive();
      offTrash();
      offHive();
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  useEffect(() => {
    if (!pendingCheckHandoff) return;
    const handoff = pendingCheckHandoff;
    onConsumeCheckHandoff?.();
    void (async () => {
      let sid =
        current && sameRoot(current.workspacePath, handoff.workspaceRoot)
          ? current.id
          : Object.values(ws.sessions).find(
              (s) => !s.deletedAt && sameRoot(s.workspacePath, handoff.workspaceRoot),
            )?.id;
      if (!sid) {
        ws.setWorkspacePath(handoff.workspaceRoot);
        sid = (await ws.createRootSession(`修复检查: ${handoff.profileLabel}`, handoff.workspaceRoot))?.id;
      } else if (sid !== current?.id) ws.setActiveId(sid);
      if (sid && handoff.selections.length > 0) {
        panel.setQuotes((all) => {
          const merged = [...(all[sid!] ?? [])];
          for (const sel of handoff.selections) {
            if (!merged.some((x) => JSON.stringify(x) === JSON.stringify(sel))) merged.push(sel);
          }
          return { ...all, [sid!]: merged.slice(0, 8) };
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
      if (await ws.createRootSession(undefined, chosen.path)) composerRef.current?.focus();
    } catch (e) {
      ws.setStatusNotice(e instanceof Error ? e.message : String(e));
    }
  }

  async function startTavernGreetingSession(preset: TavernCardPreset) {
    const created = await ws.createRootSession(preset.name, "");
    if (!created) return undefined;
    const saved = saveSessionGreeting(created.id, preset);
    if (saved) {
      ws.setSessions((prev) => {
        const s = prev[created.id];
        return s ? {
          ...prev,
          [created.id]: {
            ...s,
            messages: [{
              id: saved.id,
              ordinal: 0,
              role: "assistant",
              commitState: "committed",
              createdAt: saved.createdAt,
              parts: [{ type: "text", text: saved.text }],
            }],
          },
        } : prev;
      });
    }
    setTimeout(() => composerRef.current?.focus(), 0);
    return created;
  }

  const quotes = panel.quotes[current?.id ?? ""] ?? [];
  const committedCount = current
    ? current.messages.filter((m) => m.commitState === "committed" && !m.id.startsWith("msg-greet-")).length
    : 0;
  const effectiveHighlight = pro.jumpMessageId ?? highlightMessage;
  const recentLoreHistory = isTavern ? extractRecentSessionTexts(current?.messages) : [];
  const matchedLoreEntries = isTavern && ws.input.trim() ? findMatchedLore(activePreset, ws.input, recentLoreHistory) : [];
  const matchedLoreTitles = matchedLoreEntries.map((l) => l.title);
  const matchedLoreIds = matchedLoreEntries.map((l) => l.id);

  const handleSend = () => {
    const gitToSend = isTavern ? [] : ctx.activeGitContexts;
    const imgsToSend = att.images;
    const docsToSend = att.documents;
    const openingGreeting =
      isTavern && current && committedCount === 0 ? loadSessionGreetingText(current.id) : undefined;
    const promptContext =
      isTavern && ws.input.trim() && conn.mode !== "mock"
        ? buildTavernTurnContext(activePreset, ws.input, openingGreeting, recentLoreHistory)
        : undefined;
    const textOverride =
      isTavern && ws.input.trim() && conn.mode === "mock"
        ? composeTavernPrompt(activePreset, ws.input, openingGreeting, recentLoreHistory)
        : undefined;
    if (arena.arenaMode && !ws.engineChoice.codex && conn.mode !== "mock") {
      void arena.sendArenaTurn(
        ws.input,
        async () =>
          (await (isTavern ? startTavernGreetingSession(activePreset) : ws.createRootSession()))
            ?.id,
        () => ws.setInput(""),
        { promptContext, enableTools: !isTavern },
      );
      return;
    }
    if (gitToSend.length > 0) ctx.clearGitContexts();
    if (imgsToSend.length > 0 || docsToSend.length > 0) att.clearAttachments();
    void ws.sendTurn({
      ...(textOverride ? { textOverride } : {}),
      ...(promptContext ? { promptContext } : {}),
      ...(gitToSend.length ? { gitContexts: gitToSend } : {}),
      ...(imgsToSend.length ? { images: imgsToSend } : {}),
      ...(docsToSend.length ? { documents: docsToSend } : {}),
      ...(!isTavern && useVault && current?.workspacePath ? { useKnowledgeVault: true } : {}),
    });
  };

  return (
    <div
      className={[
        "zone-chat",
        sidebarCollapsed ? "is-sidebar-collapsed" : "",
        isTavern ? "is-tavern-mode" : "",
        isTavern && activePreset.proseSerif ? "is-tavern-serif" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <ChatModalsHost
        conn={conn}
        current={current}
        overview={overview}
        archiveOpen={archiveOpen}
        tavernSheetOpen={tavernSheetOpen}
        tavern={tavern}
        matchedLoreIds={matchedLoreIds}
        pro={pro}
        ctx={ctx}
        onCloseOverview={() => setOverview(false)}
        onOpenTask={openTask}
        onCloseArchive={() => setArchiveOpen(false)}
        onImportSession={ws.importLocalSession}
        onTavernChange={setTavern}
        onStartTavernGreeting={(preset) => void startTavernGreetingSession(preset)}
        onCloseTavernSheet={() => setTavernSheetOpen(false)}
      />

      <div className="chat-session-tools" aria-hidden={sidebarCollapsed || undefined}>
        {!isTavern && (
          <WorkspaceChoice
            conn={conn}
            roots={roots}
            value={ws.workspacePath}
            onSelect={ws.setWorkspacePath}
            onRootsChange={onRootsChange}
          />
        )}
        <SessionGraphPane
          nodes={ws.treeNodes}
          activeSessionId={current?.id ?? ""}
          storySessionIds={
            new Set(
              Object.values(ws.sessions)
                .filter((s) => !s.workspacePath)
                .map((s) => s.id),
            )
          }
          searchQuery={pro.searchQuery}
          searchHits={pro.searchHits}
          searching={pro.searching}
          onSearchQueryChange={pro.setSearchQuery}
          onSelectSearchHit={(hit) => void pro.selectSearchHit(hit)}
          onSelectSession={(sid) => {
            pro.setJumpMessageId(undefined);
            ws.setActiveId(sid);
          }}
          onCreateRootSession={() =>
            isTavern
              ? void startTavernGreetingSession(activePreset)
              : void ws.createRootSession()
          }
          onRenameSession={(node) =>
            pro.setRenameTarget({ sessionId: node.sessionId, title: node.title })
          }
          onTogglePin={(node) => void pro.togglePin(node.sessionId, !node.pinnedAt)}
          onTrashSession={(node) => void pro.moveToTrash(node.sessionId)}
        />
        <div className="chat-sidebar-foot">
          {!isTavern && conn.mode !== "mock" ? (
            <Button size="sm" variant="quiet" onClick={() => setOverview(true)}>
              <Icon name="layers" size={12} />
              全局协作任务
            </Button>
          ) : conn.mode === "mock" ? (
            <Button size="sm" variant="quiet" onClick={() => setArchiveOpen(true)}>
              <Icon name="file" size={12} />
              导入外部日志
            </Button>
          ) : null}
          <Button size="sm" variant="quiet" onClick={() => void pro.openTrash()}>
            <Icon name="trash" size={12} />
            回收站
          </Button>
        </div>
      </div>

      <section className="chat-main" onClick={() => moreMenuOpen && setMoreMenuOpen(false)}>
        <ChatHeaderBar
          conn={conn}
          activeSessionId={current?.id}
          title={isHive ? "Porta Hex Hive" : current ? current.title : isTavern ? activePreset.name : "新对话"}
          workspacePath={current?.workspacePath}
          runStatus={current?.runStatus}
          isBusy={isBusy}
          isTavern={isTavern}
          chatMode={tavern.mode}
          hasCurrent={Boolean(current)}
          isDesktopOrLive={conn.mode !== "mock"}
          characterName={activePreset.characterName || "伴谈者"}
          sidebarCollapsed={sidebarCollapsed}
          moreMenuOpen={moreMenuOpen}
          hasLineagePeers={pro.lineagePeers.length > 0}
          compareOpen={pro.compareOpen}
          committedCount={committedCount}
          onToggleSidebar={() => setSidebarCollapsed((v) => !v)}
          onSetMode={(mode) => setTavern((s) => ({ ...s, mode }))}
          onOpenTavernSheet={() => setTavernSheetOpen(true)}
          onOpenWorkspaceFiles={() => panel.show(panel.binding?.path)}
          onToggleMoreMenu={() => setMoreMenuOpen((v) => !v)}
          onToggleCompare={() => { pro.setCompareOpen(!pro.compareOpen); setMoreMenuOpen(false); }}
          onToggleCollab={() => {
            if (!current) return;
            setTarget(undefined);
            setCollaborationSession(collaborationSession === current.id ? "" : current.id);
            setMoreMenuOpen(false);
          }}
          onOpenCompact={() => { setMoreMenuOpen(false); pro.setCompactOpen(true); }}
          onOpenArchive={() => { setMoreMenuOpen(false); setArchiveOpen(true); }}
        />

        {isHive ? (
          <Suspense fallback={<div className="porta-zone-loading">加载蜂巢协同工作台…</div>}>
            <HexHiveWorkspace
              conn={conn}
              sessionId={current?.id}
              availableModels={modelChoices.models}
            />
          </Suspense>
        ) : (
        <>
        {!isTavern && current && collaborationSession === current.id && current.workspacePath && (
          <div className="chat-collab-drawer">
            {target?.kind === "team" ? (
              <TeamPanel key={current.id + (target.id ?? "new")} conn={conn} sessionId={current.id}
                initialId={target.id} single={() => setTarget({ kind: "single" })} close={() => setCollaborationSession("")} />
            ) : target?.kind === "pipeline" ? (
              <PipelinePanel key={current.id} conn={conn} sessionId={current.id} workspaceId={activeWorkspaceId}
                root={current.workspacePath} onSingle={() => setTarget({ kind: "single" })}
                onTeam={() => setTarget({ kind: "team" })} onClose={() => setCollaborationSession("")} />
            ) : (
              <CollaborationCard key={current.id} conn={conn} sessionId={current.id} root={current.workspacePath}
                initialId={target?.id} onTeam={() => setTarget({ kind: "team" })}
                onPipeline={() => setTarget({ kind: "pipeline" })} onClose={() => setCollaborationSession("")} />
            )}
          </div>
        )}

        {ws.statusNotice && <InlineNotice onDismiss={() => ws.setStatusNotice("")}>{ws.statusNotice}</InlineNotice>}
        {ws.submission.pending && (
          <div className="chat-pending-banner" role="status">
            <span>{ws.submission.pending.sending ? "正在提交" : "等待确认"} · {ws.submission.pending.request.payload.text.slice(0, 80)}</span>
            {!ws.submission.pending.sending && <Button size="sm" onClick={() => ws.submission.submit()}>重试原请求</Button>}
          </div>
        )}
        {ws.submission.canRefresh && <Button size="sm" onClick={ws.submission.refresh}>重新读取会话</Button>}

        {!current ? (
          <ChatLaunchpad
            isDesktop={conn.mode === "desktop"} starting={ws.startingFirstTurn}
            isTavern={isTavern} activePreset={activePreset}
            onPickAndStart={() => void quickPickAndStart()}
            onStartPureChat={() => void ws.createRootSession(undefined, "")}
            onOpenTavernSheet={() => setTavernSheetOpen(true)}
            onStartTavernGreeting={() => void startTavernGreetingSession(activePreset)}
          />
        ) : pro.compareOpen ? (
          <BranchComparePane peers={pro.lineagePeers} selectedPeerId={pro.comparePeerId} view={pro.compareView}
            onSelectPeer={pro.setComparePeerId} onSwitchActive={(sid) => ws.setActiveId(sid)}
            onClose={() => pro.setCompareOpen(false)} />
        ) : (
          <>
            <MessageStream
              messages={hydrateSessionMessagesWithGreeting(current)} compactions={current.compactions}
              arenaGroups={arena.groups} selectingArenaId={arena.selectingId} toolBadgeByMsg={arena.toolBadgeByMsg} onSelectArenaWinner={(gid, mid) => void arena.selectWinner(gid, mid)}
              displayRegexRules={isTavern ? activePreset.displayRegexRules : undefined}
              root={isTavern ? undefined : current.workspacePath} isTavernMode={isTavern}
              assistantLabel={isTavern ? activePreset.characterName || "伴谈者" : "Porta"}
              userLabel={isTavern ? activePreset.userName || "你" : "你"}
              highlightMessage={effectiveHighlight} isRunning={isRunning}
              swipingMessageId={ws.swipingMessageId}
              onLocation={!isTavern && conn.mode !== "mock" && current.workspacePath ? (path, line) => panel.show(current.workspacePath, path, line) : undefined}
              onPreviewArtifact={conn.mode !== "mock" ? (artifact) => panel.openArtifact(artifact) : undefined}
              onForkFromMessage={ws.forkFromMessage}
              onRewindFromMessage={isTavern ? undefined : (msg) => void ctx.openRewind(msg)}
              onEditMessage={(msgId, nextText) => void ws.editMessage(msgId, nextText)}
              onSwipeMessage={conn.mode !== "mock" && !ws.engineChoice.codex ? (msgId, action) =>
                void ws.swipeMessage(msgId, {
                  action,
                  ...(action === "regenerate" && isTavern
                    ? {
                        promptContext: buildTavernTurnContext(
                          activePreset,
                          "",
                          loadSessionGreetingText(current.id),
                          recentLoreHistory,
                        ),
                      }
                    : {}),
                })
              : undefined}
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
          session={{
            hasCurrentSession: Boolean(current),
            committedCount,
            isBusy,
            startingFirstTurn: ws.startingFirstTurn,
            pendingSubmission: Boolean(ws.submission.pending),
            isTavernMode: isTavern,
            matchedLoreTitles,
            estimatedTokens: pro.estimatedTokens,
            useKnowledgeVault: useVault,
          }}
          draft={{
            input: ws.input,
            setInput: ws.setInput,
            selectedModel: ws.selectedModel,
            setSelectedModel: ws.setSelectedModel,
            modelChoices,
            engineChoice: ws.engineChoice,
            arena,
          }}
          attachments={{
            quotes,
            onRemoveQuote: (index) => {
              if (!current) return;
              panel.setQuotes((all) => ({
                ...all,
                [current.id]: (all[current.id] ?? []).filter((_, idx) => idx !== index),
              }));
            },
            gitContexts: ctx.activeGitContexts,
            onRemoveGitContext: ctx.removeGitContext,
            images: att.images,
            onRemoveImage: att.removeImage,
            documents: att.documents,
            onRemoveDocument: att.removeDocument,
            uploadingAttachment: att.uploading,
            onAttachFiles: (files) => void att.attachFiles(files),
            onPaste: att.handlePaste,
            onDrop: att.handleDrop,
          }}
          contextMenu={{
            options: ctx.options,
            activeIndex: ctx.activeIndex,
            onHover: ctx.setActiveIndex,
            onSelect: ctx.applyOption,
            onKeyDown: ctx.handleComposerKeyDown,
          }}
          actions={{
            onToggleKnowledgeVault: current?.workspacePath
              ? () => setUseVault((v) => !v)
              : undefined,
            onOpenCompact: () => pro.setCompactOpen(true),
            onSendTurn: handleSend,
            onEnqueue: (sendNow) => void ws.enqueueInput(sendNow),
            onStop: ws.stopExplicit,
          }}
        />
        </>
        )}
      </section>
    </div>
  );
}
