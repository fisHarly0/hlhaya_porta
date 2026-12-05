import type { CanvasNode } from "@hlhaya-porta/contracts";
import { Button, Tag } from "../../../ui";
import { makeCanvasId } from "./useInfiniteCanvasState";

interface CanvasToolbarProps {
  zoom: number;
  nodeCount: number;
  revision: number;
  selectedCount: number;
  canUndo: boolean;
  canRedo: boolean;
  onAddQuickCard: (kind: "text-card" | "generator-card") => void;
  onAlignLeft: () => void;
  onGroupSelected: (groupId: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  onFitView: () => void;
}

export function CanvasToolbar({
  zoom,
  nodeCount,
  revision,
  selectedCount,
  canUndo,
  canRedo,
  onAddQuickCard,
  onAlignLeft,
  onGroupSelected,
  onUndo,
  onRedo,
  onFitView,
}: CanvasToolbarProps) {
  return (
    <div className="canvas-toolbar" role="toolbar" aria-label="无限画布工具栏">
      <div className="studio-v3-pills">
        <Button size="sm" variant="primary" onClick={() => onAddQuickCard("text-card")}>
          新建文本卡
        </Button>
        <Button size="sm" onClick={() => onAddQuickCard("generator-card")}>
          新建生成卡
        </Button>
        <Button size="sm" variant="quiet" disabled={selectedCount < 2} onClick={onAlignLeft}>
          左对齐
        </Button>
        <Button
          size="sm"
          variant="quiet"
          disabled={selectedCount < 1}
          onClick={() => onGroupSelected(makeCanvasId("grp"))}
        >
          编组
        </Button>
        <Button size="sm" variant="quiet" disabled={!canUndo} onClick={onUndo}>
          撤销
        </Button>
        <Button size="sm" variant="quiet" disabled={!canRedo} onClick={onRedo}>
          重做
        </Button>
        <Button size="sm" variant="quiet" onClick={onFitView}>
          适配视口
        </Button>
      </div>

      <div className="studio-v3-pills">
        <Tag tone="neutral">
          缩放 {Math.round(zoom * 100)}% · {nodeCount} 节点 · rev {revision}
        </Tag>
      </div>
    </div>
  );
}

export function createQuickCanvasCard(
  kind: "text-card" | "generator-card",
  wx: number,
  wy: number,
  zIndex: number,
): CanvasNode {
  const id = makeCanvasId(kind === "text-card" ? "txt" : "gen");
  if (kind === "text-card") {
    return {
      id,
      kind: "text-card",
      x: wx,
      y: wy,
      width: 260,
      height: 150,
      zIndex,
      label: "提示词卡片",
      data: { text: "" },
    };
  }
  return {
    id,
    kind: "generator-card",
    x: wx + 40,
    y: wy,
    width: 280,
    height: 185,
    zIndex,
    label: "节点生成器",
    data: { mediaKind: "image", prompt: "" },
  };
}
