import type { ConversationTreeNode } from "@hlhaya-porta/contracts";

interface ConversationTreePanelProps {
  nodes: ConversationTreeNode[];
  activeSessionId: string;
  onSelectSession: (sessionId: string) => void;
  onCreateRootSession: () => void;
}

interface TreeItem {
  node: ConversationTreeNode;
  depth: number;
}

function buildOrderedTree(nodes: ConversationTreeNode[]): TreeItem[] {
  const byParent = new Map<string | undefined, ConversationTreeNode[]>();
  const idSet = new Set(nodes.map((n) => n.sessionId));

  for (const node of nodes) {
    const parentKey = node.parentSessionId && idSet.has(node.parentSessionId)
      ? node.parentSessionId
      : undefined;
    const list = byParent.get(parentKey) ?? [];
    list.push(node);
    byParent.set(parentKey, list);
  }

  const result: TreeItem[] = [];
  const walk = (parentId: string | undefined, depth: number) => {
    const children = byParent.get(parentId) ?? [];
    for (const child of children) {
      result.push({ node: child, depth });
      walk(child.sessionId, depth + 1);
    }
  };
  walk(undefined, 0);
  return result;
}

export function ConversationTreePanel({
  nodes,
  activeSessionId,
  onSelectSession,
  onCreateRootSession,
}: ConversationTreePanelProps) {
  const ordered = buildOrderedTree(nodes);

  return (
    <aside
      style={{
        borderRight: "1px solid var(--term-line)",
        background: "var(--term-panel)",
        padding: "10px",
        display: "flex",
        flexDirection: "column",
        gap: 8,
        overflowY: "auto",
      }}
      aria-label="对话历史分叉谱系树"
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span style={{ fontSize: 11, color: "var(--term-dim)" }}>SESSION TREE // 会话谱系</span>
        <button type="button" className="btn btn-compact btn-primary" onClick={onCreateRootSession}>
          + 新会话
        </button>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        {ordered.map(({ node, depth }) => {
          const active = node.sessionId === activeSessionId;
          const statusClass =
            node.runStatus === "running"
              ? "warn"
              : node.runStatus === "interrupted" || node.runStatus === "failed"
                ? "danger"
                : "ok";

          return (
            <button
              key={node.sessionId}
              type="button"
              onClick={() => onSelectSession(node.sessionId)}
              style={{
                textAlign: "left",
                padding: "7px 8px",
                paddingLeft: `${8 + depth * 14}px`,
                border: active ? "1px solid var(--term-fg)" : "1px solid var(--term-line-soft)",
                background: active ? "var(--term-wash-strong)" : "var(--term-bg)",
                color: active ? "var(--term-bright)" : "var(--term-text)",
                fontFamily: "inherit",
                cursor: "pointer",
                display: "flex",
                flexDirection: "column",
                gap: 4,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "center" }}>
                <span style={{ fontSize: 11.5, fontWeight: active ? 600 : 400, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {depth > 0 ? "├─ " : "> "}
                  {node.title}
                </span>
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 10.5, color: "var(--term-dim)" }}>
                <span>
                  {node.origin === "native" ? "PORTA" : node.origin.toUpperCase()} · {node.messageCount} 轮已提交
                </span>
                <span className={`term-tag ${statusClass}`}>{node.runStatus.toUpperCase()}</span>
              </div>
              {node.forkedFromMessageId && (
                <div style={{ fontSize: 10, color: "var(--term-faint)" }}>
                  分叉自节点 #{node.forkedFromMessageId}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </aside>
  );
}
