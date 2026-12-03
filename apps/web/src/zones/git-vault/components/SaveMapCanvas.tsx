import { useRef } from "react";
import { Button, Icon, Tag } from "../../../ui";
import type { PositionedSaveNode, SaveGraphLayout } from "../engine";

interface SaveMapCanvasProps {
  layout: SaveGraphLayout;
  headSha: string;
  selectedSha: string;
  comparing: boolean;
  comparePair: string[];
  matchingShas: Set<string>;
  lineageShas: Set<string>;
  hasQueryOrFocus: boolean;
  horizontal: boolean;
  scale: number;
  onSelectNode: (sha: string, shift: boolean) => void;
  onExpandFold: (group: string) => void;
  onZoom: (delta: number) => void;
  onResetZoom: () => void;
  onLocateHead: () => void;
}

const LANE_VARS = ["var(--term-fg)", "var(--term-warn)", "var(--term-info)"];

export function SaveMapCanvas({
  layout,
  headSha,
  selectedSha,
  comparing,
  comparePair,
  matchingShas,
  lineageShas,
  hasQueryOrFocus,
  horizontal,
  scale,
  onSelectNode,
  onExpandFold,
  onZoom,
  onResetZoom,
  onLocateHead,
}: SaveMapCanvasProps) {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const bySha = new Map(layout.nodes.map((n) => [n.sha, n]));

  const isNodeMatched = (node: PositionedSaveNode) =>
    node.folded
      ? (node.foldMembers ?? []).some((m) => matchingShas.has(m))
      : matchingShas.has(node.sha);

  const isNodeInLineage = (node: PositionedSaveNode) =>
    node.folded
      ? (node.foldMembers ?? []).some((m) => lineageShas.has(m))
      : lineageShas.has(node.sha);

  return (
    <div className="gv-canvas-wrap">
      <div className="gv-canvas-Hud">
        <span className="gv-canvas-hint">
          {horizontal ? "新版本在左 · 祖先在右" : "新版本在上 · 起点在下"} · 拖拽平移 / Shift+点击快速对比
        </span>
        <div className="gv-zoom-controls" role="group" aria-label="地图缩放控制">
          <Button size="sm" onClick={onLocateHead} title="回到当前 HEAD 位置">
            <Icon name="target" size={13} />
            定位 HEAD
          </Button>
          <Button size="sm" aria-label="缩小地图" onClick={() => onZoom(-0.15)}>
            <Icon name="zoomOut" size={13} />
          </Button>
          <Button size="sm" className="mono" onClick={onResetZoom} title="重置为 100%">
            {Math.round(scale * 100)}%
          </Button>
          <Button size="sm" aria-label="放大地图" onClick={() => onZoom(0.15)}>
            <Icon name="zoomIn" size={13} />
          </Button>
        </div>
      </div>

      <div
        ref={viewportRef}
        className="gv-viewport"
        tabIndex={0}
        aria-label="交互式 Git 存档版本地图"
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
          dragRef.current = {
            x: e.clientX,
            y: e.clientY,
            left: e.currentTarget.scrollLeft,
            top: e.currentTarget.scrollTop,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          e.currentTarget.scrollLeft = dragRef.current.left - (e.clientX - dragRef.current.x);
          e.currentTarget.scrollTop = dragRef.current.top - (e.clientY - dragRef.current.y);
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onPointerCancel={() => {
          dragRef.current = null;
        }}
        onKeyDown={(e) => {
          if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
          const selectable = layout.nodes.filter((n) => !n.folded);
          if (!selectable.length) return;
          const idx = selectable.findIndex((n) => n.sha === selectedSha);
          const nextIdx =
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? selectable.length - 1
                : Math.max(0, Math.min(selectable.length - 1, idx + (e.key === "ArrowDown" ? 1 : -1)));
          e.preventDefault();
          onSelectNode(selectable[nextIdx].sha, e.shiftKey);
        }}
      >
        <div
          className="gv-world-sizer"
          style={{ width: layout.width * scale, height: layout.height * scale }}
        >
          <div
            className="gv-world"
            style={{
              width: layout.width,
              height: layout.height,
              transform: `scale(${scale})`,
            }}
          >
            <svg className="gv-edges-svg" width={layout.width} height={layout.height} aria-hidden="true">
              {layout.edges.map((edge) => {
                const from = bySha.get(edge.from);
                const to = bySha.get(edge.to);
                if (!from || !to) return null;

                const path = horizontal
                  ? `M ${from.x + 194} ${from.y + 37} C ${(from.x + 194 + to.x) / 2} ${from.y + 37}, ${(from.x + 194 + to.x) / 2} ${to.y + 37}, ${to.x} ${to.y + 37}`
                  : `M ${from.x + 97} ${from.y + 74} C ${from.x + 97} ${(from.y + 74 + to.y) / 2}, ${to.x + 97} ${(from.y + 74 + to.y) / 2}, ${to.x + 97} ${to.y}`;

                const color = LANE_VARS[from.lane % LANE_VARS.length];
                const activeEdge = isNodeInLineage(from) && isNodeInLineage(to);

                return (
                  <path
                    key={`${edge.from}-${edge.to}`}
                    d={path}
                    fill="none"
                    stroke={color}
                    strokeWidth={activeEdge ? 2 : 1.3}
                    strokeDasharray={edge.merge ? "5 3" : edge.missing ? "2 3" : undefined}
                    opacity={activeEdge ? 0.9 : 0.36}
                  />
                );
              })}
            </svg>

            {layout.nodes.map((node) => {
              const muted =
                !isNodeMatched(node) || (hasQueryOrFocus && !isNodeInLineage(node));
              const laneColor = LANE_VARS[node.lane % LANE_VARS.length];

              if (node.folded && node.foldGroup) {
                return (
                  <button
                    key={node.sha}
                    type="button"
                    className={`gv-node gv-node--folded ${muted ? "is-muted" : ""}`}
                    style={{ left: node.x, top: node.y, borderColor: laneColor }}
                    onClick={() => onExpandFold(node.foldGroup!)}
                  >
                    <div className="gv-node-top">
                      <span className="gv-node-sha">
                        <Icon name="layers" size={12} />
                        {node.subject}
                      </span>
                    </div>
                    <div className="gv-node-subject">点击展开隐藏的线性存档节点</div>
                    <div className="gv-node-meta mono">{node.shortSha}</div>
                  </button>
                );
              }

              const isSelected = node.sha === selectedSha;
              const isHead = node.sha === headSha;
              const compareIdx = comparePair.indexOf(node.sha);

              return (
                <button
                  key={node.sha}
                  type="button"
                  data-oid={node.sha}
                  className={[
                    "gv-node",
                    isSelected ? "is-selected" : "",
                    isHead ? "is-head" : "",
                    muted ? "is-muted" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  style={{
                    left: node.x,
                    top: node.y,
                    borderColor: isSelected ? "var(--term-fg)" : laneColor,
                  }}
                  onClick={(e) => onSelectNode(node.sha, e.shiftKey)}
                >
                  <div className="gv-node-top">
                    <span className="gv-node-sha mono">{node.shortSha}</span>
                    <div className="gv-node-badges">
                      {isHead && <Tag tone="ok">HEAD</Tag>}
                      {!isHead && node.lane > 0 && <Tag tone="warn">试验线</Tag>}
                      {comparing && compareIdx >= 0 && (
                        <Tag tone="info">{compareIdx === 0 ? "A" : "B"}</Tag>
                      )}
                    </div>
                  </div>
                  <div className="gv-node-subject" title={node.subject}>
                    {node.subject}
                  </div>
                  <div className="gv-node-meta">
                    <span>{node.authorName}</span>
                    <span className="mono">{node.authoredAt.slice(5)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
