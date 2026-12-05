import type { CanvasNode, CanvasPortKind } from "@hlhaya-porta/contracts";
import { makeCanvasId } from "./useInfiniteCanvasState";

export interface RadialSpawnRequest {
  sourceNodeId: string;
  sourcePort: CanvasPortKind;
  worldX: number;
  worldY: number;
  screenX: number;
  screenY: number;
}

export type RadialSpawnChoice = "gen-image" | "gen-video" | "text-card";

export function canSpawnTextCardFromPort(sourcePort: CanvasPortKind): boolean {
  return sourcePort === "prompt" || sourcePort === "persona";
}

export function resolveRadialSpawnPlan(
  request: RadialSpawnRequest,
  choice: RadialSpawnChoice,
  nextZIndex: number,
): { node: CanvasNode; targetPort: CanvasPortKind } {
  const newId = makeCanvasId(choice === "text-card" ? "txt" : "gen");
  if (choice === "text-card") {
    return {
      node: {
        id: newId,
        kind: "text-card",
        x: request.worldX,
        y: request.worldY - 60,
        width: 260,
        height: 150,
        zIndex: nextZIndex,
        label: "派生提示词卡",
        data: { text: "" },
      },
      targetPort: "prompt",
    };
  }
  const targetPort: CanvasPortKind =
    request.sourcePort === "image" ||
    request.sourcePort === "persona" ||
    request.sourcePort === "video"
      ? "image"
      : request.sourcePort === "workflow"
        ? "workflow"
        : "prompt";
  return {
    node: {
      id: newId,
      kind: "generator-card",
      x: request.worldX,
      y: request.worldY - 80,
      width: 280,
      height: 185,
      zIndex: nextZIndex,
      label: choice === "gen-video" ? "派生视频生成卡" : "派生图像生成卡",
      data: { mediaKind: choice === "gen-video" ? "video" : "image", prompt: "" },
    },
    targetPort,
  };
}

interface CanvasRadialSpawnMenuProps {
  request: RadialSpawnRequest | null;
  onSpawn: (choice: RadialSpawnChoice) => void;
  onDismiss: () => void;
}

export function CanvasRadialSpawnMenu({
  request,
  onSpawn,
  onDismiss,
}: CanvasRadialSpawnMenuProps) {
  if (!request) return null;
  const allowText = canSpawnTextCardFromPort(request.sourcePort);

  return (
    <div
      className="canvas-radial-menu"
      data-canvas-radial-menu="true"
      role="menu"
      aria-label="松手快速派生节点菜单"
      style={{
        left: Math.max(12, request.screenX - 16),
        top: Math.max(12, request.screenY - 16),
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="canvas-radial-head">
        <span>从 {request.sourcePort} 派生下游节点</span>
        <button type="button" className="canvas-mini-btn" onClick={onDismiss}>
          取消
        </button>
      </div>
      <button
        type="button"
        role="menuitem"
        className="canvas-radial-item"
        onClick={() => onSpawn("gen-image")}
      >
        派生图像生成卡
      </button>
      <button
        type="button"
        role="menuitem"
        className="canvas-radial-item"
        onClick={() => onSpawn("gen-video")}
      >
        派生视频生成卡
      </button>
      {allowText && (
        <button
          type="button"
          role="menuitem"
          className="canvas-radial-item"
          onClick={() => onSpawn("text-card")}
        >
          派生补充提示词卡
        </button>
      )}
    </div>
  );
}
