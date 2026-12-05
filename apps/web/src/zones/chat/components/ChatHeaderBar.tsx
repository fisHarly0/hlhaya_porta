import { Button, Icon, Tag } from "../../../ui";
import { dispatchZoneAction } from "../../../shared/zone-bus";

interface ChatHeaderBarProps {
  title: string;
  workspacePath?: string;
  runStatus?: string;
  isBusy?: boolean;
  isTavern: boolean;
  hasCurrent: boolean;
  isDesktopOrLive: boolean;
  characterName: string;
  sidebarCollapsed: boolean;
  moreMenuOpen: boolean;
  hasLineagePeers: boolean;
  compareOpen: boolean;
  committedCount: number;
  onToggleSidebar: () => void;
  onSetMode: (mode: "agent" | "tavern") => void;
  onOpenTavernSheet: () => void;
  onOpenWorkspaceFiles: () => void;
  onToggleMoreMenu: () => void;
  onToggleCompare: () => void;
  onToggleCollab: () => void;
  onOpenCompact: () => void;
  onOpenArchive: () => void;
}

export function ChatHeaderBar({
  title,
  workspacePath,
  runStatus,
  isBusy = false,
  isTavern,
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
          <h2 className="chat-header-title">{title}</h2>
          {!isTavern && workspacePath && (
            <span className="chat-header-sub" title={workspacePath}>
              {workspacePath}
            </span>
          )}
        </div>
      </div>

      <div className="chat-mode-segment" role="tablist" aria-label="对话工作模式">
        <button
          type="button"
          role="tab"
          aria-selected={!isTavern}
          className={`chat-mode-btn ${!isTavern ? "is-active" : ""}`}
          onClick={() => onSetMode("agent")}
        >
          工程
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={isTavern}
          className={`chat-mode-btn ${isTavern ? "is-active" : ""}`}
          onClick={() => onSetMode("tavern")}
        >
          纯聊 · 故事
        </button>
      </div>

      <div className="chat-header-actions" onClick={(e) => e.stopPropagation()}>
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
          <Tag tone={isBusy ? "warn" : "neutral"}>{runStatus}</Tag>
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
      </div>
    </header>
  );
}
