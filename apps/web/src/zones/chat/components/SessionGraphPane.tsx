import { useState } from "react";
import type { ConversationTreeNode, SessionSearchHit } from "@hlhaya-porta/contracts";
import { Button, Icon, Tag, type TagTone } from "../../../ui";

interface SessionGraphPaneProps {
  nodes: ConversationTreeNode[];
  activeSessionId: string;
  storySessionIds?: Set<string>;
  searchQuery?: string;
  searchHits?: SessionSearchHit[];
  searching?: boolean;
  onSearchQueryChange?: (q: string) => void;
  onSelectSearchHit?: (hit: SessionSearchHit) => void;
  onSelectSession: (sessionId: string) => void;
  onCreateRootSession: () => void;
  onRenameSession?: (node: ConversationTreeNode) => void;
  onTogglePin?: (node: ConversationTreeNode) => void;
  onTrashSession?: (node: ConversationTreeNode) => void;
}

interface PositionedSession {
  node: ConversationTreeNode;
  depth: number;
  row: number;
  parentRow?: number;
}

function layoutSessionTree(nodes: ConversationTreeNode[]): PositionedSession[] {
  const byParent = new Map<string | undefined, ConversationTreeNode[]>();
  const idSet = new Set(nodes.map((n) => n.sessionId));

  for (const node of nodes) {
    const pKey =
      node.parentSessionId && idSet.has(node.parentSessionId)
        ? node.parentSessionId
        : undefined;
    const list = byParent.get(pKey) ?? [];
    list.push(node);
    byParent.set(pKey, list);
  }

  const out: PositionedSession[] = [];
  const walk = (parentId: string | undefined, depth: number, parentRow?: number) => {
    for (const child of byParent.get(parentId) ?? []) {
      const row = out.length;
      out.push({ node: child, depth, row, parentRow });
      walk(child.sessionId, depth + 1, row);
    }
  };
  walk(undefined, 0, undefined);
  return out;
}

function statusTone(status: ConversationTreeNode["runStatus"]): TagTone {
  if (status === "running") return "warn";
  if (status === "interrupted" || status === "failed") return "danger";
  if (status === "completed") return "ok";
  return "neutral";
}

export function SessionGraphPane({
  nodes,
  activeSessionId,
  storySessionIds,
  searchQuery = "",
  searchHits = [],
  searching = false,
  onSearchQueryChange,
  onSelectSearchHit,
  onSelectSession,
  onCreateRootSession,
  onRenameSession,
  onTogglePin,
  onTrashSession,
}: SessionGraphPaneProps) {
  const [viewMode, setViewMode] = useState<"list" | "graph">("list");
  const [scopeFilter, setScopeFilter] = useState<"all" | "agent" | "story">("all");
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const filteredNodes = nodes.filter((n) => {
    if (scopeFilter === "all") return true;
    const isStory = Boolean(storySessionIds?.has(n.sessionId));
    return scopeFilter === "story" ? isStory : !isStory;
  });
  const positioned = layoutSessionTree(filteredNodes);
  const rowHeight = 58;
  const hasSearch = searchQuery.trim().length > 0;

  return (
    <aside className="chat-sidebar" aria-label="会话历史与分叉谱系">
      <div className="chat-sidebar-head">
        <button type="button" className="chat-new-btn" onClick={() => onCreateRootSession()}>
          <Icon name="plus" size={13} />
          新建
        </button>
        <div className="chat-view-toggle" role="group" aria-label="会话视图切换">
          <Button
            size="sm"
            variant="quiet"
            aria-pressed={viewMode === "list"}
            onClick={() => setViewMode("list")}
          >
            列表
          </Button>
          <Button
            size="sm"
            variant="quiet"
            aria-pressed={viewMode === "graph"}
            title="切换会话分叉谱系视图"
            onClick={() => setViewMode("graph")}
          >
            <Icon name="fork" size={12} />
            谱系
          </Button>
        </div>
      </div>

      {nodes.length > 0 && (
        <div className="chat-scope-pills" role="group" aria-label="会话分组筛选">
          {(
            [
              ["all", "全部"],
              ["agent", "工程"],
              ["story", "故事"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={`chat-scope-pill ${scopeFilter === key ? "is-active" : ""}`}
              onClick={() => setScopeFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {onSearchQueryChange && (nodes.length > 0 || hasSearch) && (
        <div className="chat-sidebar-search">
          <input
            type="search"
            className="ui-input chat-search-input"
            placeholder="搜索会话标题或正文…"
            aria-label="搜索会话标题或正文"
            title="用双引号查找完整短语，例如 “项目计划”"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
          />
        </div>
      )}

      {hasSearch ? (
        <div className="chat-search-hits" role="listbox" aria-label="全文检索结果">
          {searching ? (
            <div className="chat-sidebar-empty">正在检索…</div>
          ) : searchHits.length === 0 ? (
            <div className="chat-sidebar-empty">未找到匹配的会话或消息</div>
          ) : (
            searchHits.map((hit, idx) => (
              <button
                key={`${hit.sessionId}-${hit.messageId ?? "title"}-${idx}`}
                type="button"
                className="chat-hit-card"
                data-hit-session={hit.sessionId}
                data-hit-message={hit.messageId ?? ""}
                onClick={() => onSelectSearchHit?.(hit)}
              >
                <div className="chat-hit-head">
                  <span className="chat-hit-title">{hit.sessionTitle}</span>
                  <Tag tone="neutral">
                    {hit.matchedIn === "title" ? "标题" : `#${hit.ordinal ?? "?"}`}
                  </Tag>
                </div>
                <div className="chat-hit-snippet">{hit.snippet}</div>
              </button>
            ))
          )}
        </div>
      ) : positioned.length === 0 ? (
        <div className="chat-sidebar-empty">暂无历史对话，右侧输入即可开始</div>
      ) : viewMode === "graph" ? (
        <div className="chat-graph-canvas">
          <svg
            className="chat-graph-svg"
            width={248}
            height={Math.max(160, positioned.length * rowHeight + 16)}
            aria-hidden="true"
          >
            {positioned.map((item) => {
              if (item.parentRow === undefined) return null;
              const parent = positioned[item.parentRow];
              const x1 = 16 + parent.depth * 18;
              const y1 = 24 + parent.row * rowHeight;
              const x2 = 16 + item.depth * 18;
              const y2 = 24 + item.row * rowHeight;
              return (
                <path
                  key={`${parent.node.sessionId}-${item.node.sessionId}`}
                  d={`M ${x1} ${y1 + 7} L ${x1} ${y2} L ${x2 - 6} ${y2}`}
                  fill="none"
                  stroke="var(--term-fg)"
                  strokeWidth={1.4}
                  opacity={0.65}
                />
              );
            })}
            {positioned.map((item) => {
              const cx = 16 + item.depth * 18;
              const cy = 24 + item.row * rowHeight;
              const isSelected = item.node.sessionId === activeSessionId;
              return (
                <circle
                  key={item.node.sessionId}
                  cx={cx}
                  cy={cy}
                  r={isSelected ? 4.5 : 3}
                  fill={isSelected ? "var(--term-fg)" : "var(--term-bg)"}
                  stroke="var(--term-fg)"
                  strokeWidth={1.5}
                />
              );
            })}
          </svg>

          <div className="chat-graph-nodes">
            {positioned.map((item) => {
              const active = item.node.sessionId === activeSessionId;
              return (
                <button
                  key={item.node.sessionId}
                  type="button"
                  className={`chat-graph-card ${active ? "is-active" : ""}`}
                  style={{
                    top: 5 + item.row * rowHeight,
                    left: 28 + item.depth * 18,
                    width: `calc(100% - ${34 + item.depth * 18}px)`,
                  }}
                  onClick={() => onSelectSession(item.node.sessionId)}
                >
                  <div className="chat-card-title">{item.node.title}</div>
                  <div className="chat-card-meta">
                    <span className="mono">{item.node.messageCount} 轮</span>
                    {item.node.runStatus !== "idle" && (
                      <Tag tone={statusTone(item.node.runStatus)}>{item.node.runStatus}</Tag>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="chat-session-list">
          {positioned.map(({ node, depth }) => {
            const active = node.sessionId === activeSessionId;
            const menuOpen = openMenuId === node.sessionId;
            const isBusyNode =
              node.runStatus === "running" || node.runStatus === "waiting_approval";
            return (
              <div key={node.sessionId} className="chat-row-shell" data-session-row={node.sessionId}>
                <button
                  type="button"
                  className={`chat-list-row chat-graph-card ${active ? "is-active" : ""}`}
                  style={{ paddingLeft: `${12 + depth * 14}px` }}
                  onClick={() => {
                    setOpenMenuId(null);
                    onSelectSession(node.sessionId);
                  }}
                >
                  <div className="chat-card-title">
                    {node.pinnedAt && (
                      <span className="chat-pin-badge" title="已置顶">
                        <Icon name="pin" size={11} />
                      </span>
                    )}
                    {depth > 0 && !node.title.trimStart().startsWith("↳") ? "↳ " : ""}
                    {node.title}
                  </div>
                  <div className="chat-card-meta">
                    <span className="mono">{node.messageCount} 轮</span>
                    {node.runStatus !== "idle" && node.runStatus !== "completed" && (
                      <Tag tone={statusTone(node.runStatus)}>
                        {node.runStatus === "running"
                          ? "生成中"
                          : node.runStatus === "waiting_approval"
                            ? "待确认"
                            : "已中断"}
                      </Tag>
                    )}
                  </div>
                </button>

                {(onRenameSession || onTogglePin || onTrashSession) && (
                  <Button
                    size="sm"
                    variant="quiet"
                    className="chat-row-more"
                    aria-label={`会话操作：${node.title}`}
                    aria-expanded={menuOpen}
                    onClick={(e) => {
                      e.stopPropagation();
                      setOpenMenuId(menuOpen ? null : node.sessionId);
                    }}
                  >
                    <Icon name="more" size={12} />
                  </Button>
                )}

                {menuOpen && (
                  <div className="chat-row-menu" role="menu">
                    {onRenameSession && (
                      <Button
                        size="sm"
                        variant="quiet"
                        onClick={() => {
                          setOpenMenuId(null);
                          onRenameSession(node);
                        }}
                      >
                        <Icon name="edit" size={11} />
                        重命名
                      </Button>
                    )}
                    {onTogglePin && (
                      <Button
                        size="sm"
                        variant="quiet"
                        onClick={() => {
                          setOpenMenuId(null);
                          onTogglePin(node);
                        }}
                      >
                        <Icon name="pin" size={11} />
                        {node.pinnedAt ? "取消置顶" : "置顶会话"}
                      </Button>
                    )}
                    {onTrashSession && (
                      <Button
                        size="sm"
                        variant="quiet"
                        disabled={isBusyNode}
                        onClick={() => {
                          setOpenMenuId(null);
                          onTrashSession(node);
                        }}
                      >
                        <Icon name="trash" size={11} />
                        移入回收站
                      </Button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </aside>
  );
}
