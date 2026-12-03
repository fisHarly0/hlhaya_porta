import { useState } from "react";
import type { ConversationTreeNode } from "@hlhaya-porta/contracts";
import { Button, Icon, Tag, type TagTone } from "../../../ui";

interface SessionGraphPaneProps {
  nodes: ConversationTreeNode[];
  activeSessionId: string;
  onSelectSession: (sessionId: string) => void;
  onCreateRootSession: () => void;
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
    const pKey = node.parentSessionId && idSet.has(node.parentSessionId)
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
  onSelectSession,
  onCreateRootSession,
}: SessionGraphPaneProps) {
  const [viewMode, setViewMode] = useState<"graph" | "list">("graph");
  const positioned = layoutSessionTree(nodes);
  const rowHeight = 64;

  return (
    <aside className="chat-sidebar" aria-label="会话历史与分叉谱系">
      <div className="chat-sidebar-head">
        <div className="chat-view-toggle" role="group" aria-label="会话视图切换">
          <Button
            size="sm"
            variant={viewMode === "graph" ? "primary" : "default"}
            onClick={() => setViewMode("graph")}
          >
            <Icon name="fork" size={12} />
            拓扑图
          </Button>
          <Button
            size="sm"
            variant={viewMode === "list" ? "primary" : "default"}
            onClick={() => setViewMode("list")}
          >
            列表
          </Button>
        </div>
        <Button size="sm" variant="primary" onClick={onCreateRootSession}>
          <Icon name="plus" size={12} />
          新建
        </Button>
      </div>

      {viewMode === "graph" ? (
        <div className="chat-graph-canvas">
          <svg
            className="chat-graph-svg"
            width={248}
            height={Math.max(180, positioned.length * rowHeight + 16)}
            aria-hidden="true"
          >
            {positioned.map((item) => {
              if (item.parentRow === undefined) return null;
              const parent = positioned[item.parentRow];
              const x1 = 18 + parent.depth * 22;
              const y1 = 26 + parent.row * rowHeight;
              const x2 = 18 + item.depth * 22;
              const y2 = 26 + item.row * rowHeight;
              return (
                <path
                  key={`${parent.node.sessionId}-${item.node.sessionId}`}
                  d={`M ${x1} ${y1 + 8} L ${x1} ${y2} L ${x2 - 7} ${y2}`}
                  fill="none"
                  stroke="var(--term-fg)"
                  strokeWidth={1.5}
                  opacity={0.75}
                />
              );
            })}
            {positioned.map((item) => {
              const cx = 18 + item.depth * 22;
              const cy = 26 + item.row * rowHeight;
              const isSelected = item.node.sessionId === activeSessionId;
              return (
                <circle
                  key={item.node.sessionId}
                  cx={cx}
                  cy={cy}
                  r={isSelected ? 5 : 3.5}
                  fill={isSelected ? "var(--term-fg)" : "var(--term-bg)"}
                  stroke="var(--term-fg)"
                  strokeWidth={1.6}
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
                    top: 6 + item.row * rowHeight,
                    left: 32 + item.depth * 22,
                    width: `calc(100% - ${38 + item.depth * 22}px)`,
                  }}
                  onClick={() => onSelectSession(item.node.sessionId)}
                >
                  <div className="chat-card-title">{item.node.title}</div>
                  <div className="chat-card-meta">
                    <span className="mono">
                      {item.node.origin === "native" ? "本地" : item.node.origin} ·{" "}
                      {item.node.messageCount} 轮
                    </span>
                    <Tag tone={statusTone(item.node.runStatus)}>{item.node.runStatus}</Tag>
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
            return (
              <button
                key={node.sessionId}
                type="button"
                className={`chat-list-row ${active ? "is-active" : ""}`}
                style={{ paddingLeft: `${10 + depth * 14}px` }}
                onClick={() => onSelectSession(node.sessionId)}
              >
                <div className="chat-card-title">{node.title}</div>
                <div className="chat-card-meta">
                  <span className="mono">{node.messageCount} 轮已提交</span>
                  <Tag tone={statusTone(node.runStatus)}>{node.runStatus}</Tag>
                </div>
              </button>
            );
          })}
        </div>
      )}
    </aside>
  );
}
