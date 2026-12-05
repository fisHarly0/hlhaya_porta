import type { CanvasEdge, CanvasNode, CanvasPortKind } from "@hlhaya-porta/contracts";
import { portsForKind } from "./CanvasNodeCard";

export interface DraftWireState {
  sourceNodeId: string;
  sourcePort: CanvasPortKind;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

interface CanvasGroupAndEdgesProps {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  draftWire: DraftWireState | null;
  selectedIds: ReadonlySet<string>;
  onSelectGroup: (groupId: string, multi: boolean) => void;
  onStartMoveGroup: (groupId: string, clientX: number, clientY: number) => void;
  onUngroup: (groupId: string) => void;
  onDisconnectEdge: (edgeId: string) => void;
}

export function getNodePortAnchor(
  node: CanvasNode,
  dir: "in" | "out",
  portIdx = 0,
  portTotal = 1,
): { x: number; y: number } {
  const x = dir === "out" ? node.x + node.width : node.x;
  const step = node.height / (portTotal + 1);
  const y = node.y + step * (portIdx + 1);
  return { x, y };
}

function buildBezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(48, Math.abs(x2 - x1) * 0.45);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

export function CanvasGroupAndEdges({
  nodes,
  edges,
  draftWire,
  selectedIds,
  onSelectGroup,
  onStartMoveGroup,
  onUngroup,
  onDisconnectEdge,
}: CanvasGroupAndEdgesProps) {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const groups = nodes.filter((n) => n.kind === "group").sort((a, b) => a.zIndex - b.zIndex);

  return (
    <>
      {groups.map((grp) => {
        const selected = selectedIds.has(grp.id);
        return (
          <div
            key={grp.id}
            data-canvas-group={grp.id}
            className={`canvas-group-frame ${selected ? "is-selected" : ""}`}
            style={{
              transform: `translate3d(${grp.x}px, ${grp.y}px, 0)`,
              width: grp.width,
              height: grp.height,
              zIndex: grp.zIndex,
            }}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              onSelectGroup(grp.id, e.shiftKey || e.ctrlKey || e.metaKey);
              onStartMoveGroup(grp.id, e.clientX, e.clientY);
            }}
          >
            <div className="canvas-group-bar">
              <span className="canvas-group-title">{grp.label ?? "未命名编组"}</span>
              <button
                type="button"
                className="canvas-mini-btn"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onUngroup(grp.id);
                }}
              >
                解组
              </button>
            </div>
          </div>
        );
      })}

      <svg className="canvas-edges-svg" aria-label="画布节点连线层">
        {edges.map((edge) => {
          const src = byId.get(edge.sourceNodeId);
          const dst = byId.get(edge.targetNodeId);
          if (!src || !dst) return null;
          const srcPorts = portsForKind(
            src.kind,
            src.data.mediaKind === "video" ? "video" : "image",
          ).outputs;
          const dstPorts = portsForKind(
            dst.kind,
            dst.data.mediaKind === "video" ? "video" : "image",
          ).inputs;
          const outIdx = Math.max(0, srcPorts.indexOf(edge.sourcePort));
          const inIdx = Math.max(0, dstPorts.indexOf(edge.targetPort));
          const p1 = getNodePortAnchor(src, "out", outIdx, Math.max(1, srcPorts.length));
          const p2 = getNodePortAnchor(dst, "in", inIdx, Math.max(1, dstPorts.length));
          const d = buildBezierPath(p1.x, p1.y, p2.x, p2.y);
          const midX = (p1.x + p2.x) / 2;
          const midY = (p1.y + p2.y) / 2;
          return (
            <g key={edge.id} data-canvas-edge={edge.id} className={`canvas-edge-g port-${edge.sourcePort}`}>
              <path d={d} className="canvas-edge-hit" onClick={() => onDisconnectEdge(edge.id)} />
              <path d={d} className="canvas-edge-line" />
              <circle
                cx={midX}
                cy={midY}
                r={7}
                className="canvas-edge-cut"
                onClick={(e) => {
                  e.stopPropagation();
                  onDisconnectEdge(edge.id);
                }}
              >
                <title>点击断开连线</title>
              </circle>
            </g>
          );
        })}

        {draftWire && (
          <path
            data-canvas-draft-wire="true"
            d={buildBezierPath(draftWire.fromX, draftWire.fromY, draftWire.toX, draftWire.toY)}
            className="canvas-edge-line is-draft"
          />
        )}
      </svg>
    </>
  );
}
