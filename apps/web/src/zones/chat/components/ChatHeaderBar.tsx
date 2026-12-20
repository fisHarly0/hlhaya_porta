import { useEffect, useRef, useState } from "react";
import type { DesignContractSummary } from "@hlhaya-porta/contracts";
import type { DaemonConnectionConfig } from "../../../shared/daemon-client";
import { studioClient } from "../../../shared/studio-client";
import { Button, Icon, Tag } from "../../../ui";
import { dispatchZoneAction } from "../../../shared/zone-bus";

interface ChatHeaderBarProps {
  conn?: DaemonConnectionConfig;
  activeSessionId?: string;
  title: string;
  workspacePath?: string;
  runStatus?: string;
  isBusy?: boolean;
  isTavern: boolean;
  chatMode?: "agent" | "hive" | "tavern";
  hasCurrent: boolean;
  isDesktopOrLive: boolean;
  characterName: string;
  sidebarCollapsed: boolean;
  moreMenuOpen: boolean;
  hasLineagePeers: boolean;
  compareOpen: boolean;
  committedCount: number;
  onToggleSidebar: () => void;
  onSetMode: (mode: "agent" | "hive" | "tavern") => void;
  onOpenTavernSheet: () => void;
  onOpenWorkspaceFiles: () => void;
  onToggleMoreMenu: () => void;
  onToggleCompare: () => void;
  onToggleCollab: () => void;
  onOpenCompact: () => void;
  onOpenArchive: () => void;
}

function compactWorkspaceLabel(workspacePath: string): string {
  const normalized = workspacePath.replace(/[\\/]+$/, "");
  const segments = normalized.split(/[\\/]/).filter(Boolean);
  return segments.at(-1) || workspacePath;
}

function formatRunStatusLabel(status: string): string {
  if (status === "running") return "生成中";
  if (status === "waiting_approval") return "待审批";
  if (status === "interrupted") return "已中断";
  if (status === "failed") return "异常";
  return status;
}

export function ChatHeaderBar({
  conn,
  activeSessionId,
  title,
  workspacePath,
  runStatus,
  isBusy = false,
  isTavern,
  chatMode,
  hasCurrent,
  isDesktopOrLive,
  characterName,
  sidebarCollapsed,
  moreMenuOpen,
  hasLineagePeers,
  compareOpen,
  committedCount,
  onToggleSidebar,
  onSetMode,
  onOpenTavernSheet,
  onOpenWorkspaceFiles,
  onToggleMoreMenu,
  onToggleCompare,
  onToggleCollab,
  onOpenCompact,
  onOpenArchive,
}: ChatHeaderBarProps) {
  const [designState, setDesignState] = useState<{
    enabled: boolean;
    contract: DesignContractSummary | null;
  } | null>(null);
  const [designOpen, setDesignOpen] = useState(false);

  useEffect(() => {
    setDesignOpen(false);
    if (!conn || conn.mode === "mock" || !activeSessionId || !workspacePath) {
      setDesignState(null);
      return;
    }
    let cancelled = false;
    void studioClient(conn)
      .sessionDesignContract(activeSessionId)
      .then((res) => {
        if (!cancelled) setDesignState(res);
      })
      .catch(() => {
        if (!cancelled) setDesignState(null);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSessionId, conn, workspacePath]);

  const activeSessionRef = useRef(activeSessionId);
  activeSessionRef.current = activeSessionId;

  const handleToggleDesign = async () => {
    const reqSid = activeSessionId;
    if (!conn || !reqSid || !designState) return;
    try {
      const next = await studioClient(conn).toggleSessionDesignContract(
        reqSid,
        !designState.enabled,
      );
      if (activeSessionRef.current === reqSid) setDesignState(next);
    } catch {
      // ignore
    }
  };

  const activeMode = chatMode ?? (isTavern ? "tavern" : "agent");
  const isHive = activeMode === "hive";

  return (
    <header className="chat-header">
      <div className="chat-header-left">
        <button
          type="button"
          className="chat-icon-trigger"
          title={sidebarCollapsed ? "展开会话侧栏 (Ctrl+B)" : "收起会话侧栏 (Ctrl+B)"}
          aria-label={sidebarCollapsed ? "展开会话栏" : "收起会话栏"}
          onClick={onToggleSidebar}
        >
          <Icon name="sidebar" size={15} />
        </button>

        <div className="chat-header-info">
          <h2 className="chat-header-title" title={title}>{title}</h2>
          {!isTavern && !isHive && workspacePath && (
            <span className="chat-header-sub mono" title={workspacePath}>
              {compactWorkspaceLabel(workspacePath)}
            </span>
          )}
        </div>
      </div>

      <div className="chat-mode-segment" role="tablist" aria-label="对话工作模式">
        <button
          type="button"
          role="tab"
          aria-selected={activeMode === "agent"}
          className={`chat-mode-btn ${activeMode === "agent" ? "is-active" : ""}`}
          onClick={() => onSetMode("agent")}
        >
          工程
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeMode === "hive"}
          className={`chat-mode-btn ${activeMode === "hive" ? "is-active" : ""}`}
          onClick={() => onSetMode("hive")}
        >
          蜂巢协同
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeMode === "tavern"}
          className={`chat-mode-btn ${activeMode === "tavern" ? "is-active" : ""}`}
          onClick={() => onSetMode("tavern")}
        >
          纯聊 · 故事
        </button>
      </div>

      <div className="chat-header-actions" onClick={(e) => e.stopPropagation()}>
        {isHive ? (
          <Tag tone="ok">Hex Hive · MIT 洁净室</Tag>
        ) : (
          <>
        {hasCurrent && hasLineagePeers && (
          <Button
            size="sm"
            variant={compareOpen ? "primary" : "quiet"}
            aria-expanded={compareOpen}
            onClick={onToggleCompare}
          >
            <Icon name="compare" size={13} />
            {compareOpen ? "退出分叉对照" : "对比分叉"}
          </Button>
        )}
        {isTavern ? (
          <Button size="sm" variant="quiet" onClick={onOpenTavernSheet}>
            <Icon name="book" size={13} />
            {characterName} · 设定台
          </Button>
        ) : (
          <>
            {isDesktopOrLive && (
              <Button size="sm" variant="quiet" onClick={onOpenWorkspaceFiles}>
                <Icon name="folder" size={13} />
                工作区文件
              </Button>
            )}
            {designState?.contract && (
              <div className="chat-more-wrap">
                <button
                  type="button"
                  className="canvas-mini-btn"
                  data-design-contract-pill={designState.enabled ? "enabled" : "paused"}
                  data-design-colors={designState.contract.colors.join(",")}
                  onClick={() => setDesignOpen((v) => !v)}
                >
                  {designState.enabled ? "设计契约已生效" : "设计契约已暂停"}
                </button>
                {designOpen && (
                  <div className="chat-more-popover" role="dialog" aria-label="品牌设计契约摘要" style={{ minWidth: 260, padding: 10 }}>
                    <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                      {designState.contract.sourcePath}
                    </div>
                    {designState.contract.colors.length > 0 && (
                      <div style={{ display: "flex", gap: 4, flexWrap: "wrap", marginBottom: 6 }}>
                        {designState.contract.colors.map((c) => (
                          <code key={c} style={{ fontSize: 10.5 }}>
                            {c}
                          </code>
                        ))}
                      </div>
                    )}
                    <Button size="sm" variant="quiet" onClick={() => void handleToggleDesign()}>
                      {designState.enabled ? "临时关闭注入" : "恢复契约注入"}
                    </Button>
                  </div>
                )}
              </div>
            )}
            {hasCurrent && isDesktopOrLive && workspacePath && (
              <Button size="sm" variant="quiet" onClick={onToggleCollab}>
                <Icon name="layers" size={13} />
                协作任务
              </Button>
            )}
            {hasCurrent && workspacePath && (
              <Button
                size="sm"
                variant="quiet"
                onClick={() =>
                  dispatchZoneAction({
                    type: "open_repo_in_git_vault",
                    repoPath: workspacePath,
                  })
                }
              >
                <Icon name="git" size={13} />
                查看 Git 存档地图
              </Button>
            )}
          </>
        )}

        {hasCurrent && runStatus && (
          <>
            <span className="sr-only" data-run-status={runStatus}>
              {runStatus}
            </span>
            {runStatus !== "completed" && runStatus !== "idle" && (
              <Tag tone={isBusy ? "warn" : runStatus === "interrupted" || runStatus === "failed" ? "danger" : "neutral"}>
                {formatRunStatusLabel(runStatus)}
              </Tag>
            )}
          </>
        )}

        {hasCurrent && (
          <div className="chat-more-wrap">
            <Button
              size="sm"
              variant="quiet"
              aria-label="更多会话操作"
              aria-expanded={moreMenuOpen}
              onClick={onToggleMoreMenu}
            >
              <Icon name="more" size={14} />
            </Button>
            {moreMenuOpen && (
              <div className="chat-more-popover" role="menu">
                {hasLineagePeers && (
                  <button
                    type="button"
                    role="menuitem"
                    className="chat-more-item"
                    onClick={onToggleCompare}
                  >
                    <Icon name="compare" size={13} />
                    {compareOpen ? "退出分叉对照" : "对比分叉"}
                  </button>
                )}
                {!isTavern && isDesktopOrLive && workspacePath && (
                  <button
                    type="button"
                    role="menuitem"
                    className="chat-more-item"
                    onClick={onToggleCollab}
                  >
                    <Icon name="layers" size={13} />
                    协作任务与流水线
                  </button>
                )}
                {!isTavern && workspacePath && (
                  <button
                    type="button"
                    role="menuitem"
                    className="chat-more-item"
                    onClick={() => {
                      onToggleMoreMenu();
                      dispatchZoneAction({
                        type: "open_repo_in_git_vault",
                        repoPath: workspacePath,
                      });
                    }}
                  >
                    <Icon name="git" size={13} />
                    查看 Git 存档地图
                  </button>
                )}
                {committedCount > 0 && (
                  <button
                    type="button"
                    role="menuitem"
                    className="chat-more-item"
                    onClick={onOpenCompact}
                  >
                    <Icon name="refresh" size={13} />
                    压缩早期上下文
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className="chat-more-item"
                  onClick={onOpenArchive}
                >
                  <Icon name="file" size={13} />
                  {isTavern ? "导出故事文稿" : "导出复盘"}
                </button>
              </div>
            )}
          </div>
        )}
          </>
        )}
      </div>
    </header>
  );
}
