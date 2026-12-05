import { useCallback, useState } from "react";
import type { CanvasNode, CanvasViewport } from "@hlhaya-porta/contracts";

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 4.0;

export function clampViewport(vp: CanvasViewport): CanvasViewport {
  const zoom = Number.isFinite(vp.zoom) ? Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, vp.zoom)) : 1;
  const panX = Number.isFinite(vp.panX) ? Math.max(-200_000, Math.min(200_000, vp.panX)) : 0;
  const panY = Number.isFinite(vp.panY) ? Math.max(-200_000, Math.min(200_000, vp.panY)) : 0;
  return { panX, panY, zoom };
}

export function screenToWorldPoint(
  clientX: number,
  clientY: number,
  stageRect: { left: number; top: number },
  vp: CanvasViewport,
): { x: number; y: number } {
  const sx = clientX - stageRect.left;
  const sy = clientY - stageRect.top;
  return {
    x: Math.round(((sx - vp.panX) / vp.zoom) * 100) / 100,
    y: Math.round(((sy - vp.panY) / vp.zoom) * 100) / 100,
  };
}

export function computeVisibleNodeSet(
  nodes: CanvasNode[],
  vp: CanvasViewport,
  stageWidth: number,
  stageHeight: number,
  selectedIds: ReadonlySet<string>,
  paddingWorld = 360,
): Set<string> {
  if (stageWidth <= 0 || stageHeight <= 0) {
    return new Set(nodes.map((n) => n.id));
  }
  const minWX = -vp.panX / vp.zoom - paddingWorld;
  const minWY = -vp.panY / vp.zoom - paddingWorld;
  const maxWX = (stageWidth - vp.panX) / vp.zoom + paddingWorld;
  const maxWY = (stageHeight - vp.panY) / vp.zoom + paddingWorld;

  const visible = new Set<string>();
  for (const n of nodes) {
    if (selectedIds.has(n.id)) {
      visible.add(n.id);
      continue;
    }
    const nx2 = n.x + n.width;
    const ny2 = n.y + n.height;
    if (nx2 >= minWX && n.x <= maxWX && ny2 >= minWY && n.y <= maxWY) {
      visible.add(n.id);
    }
  }
  return visible;
}

export function fitMediaCardDimensions(
  intrinsicW?: number,
  intrinsicH?: number,
  maxEdge = 420,
  minEdge = 140,
): { width: number; height: number } {
  if (!intrinsicW || !intrinsicH || intrinsicW <= 0 || intrinsicH <= 0) {
    return { width: 320, height: 240 };
  }
  const ratio = intrinsicW / intrinsicH;
  if (ratio >= 1) {
    const width = Math.min(maxEdge, Math.max(minEdge, intrinsicW));
    return { width: Math.round(width), height: Math.max(minEdge, Math.round(width / ratio)) };
  }
  const height = Math.min(maxEdge, Math.max(minEdge, intrinsicH));
  return { width: Math.max(minEdge, Math.round(height * ratio)), height: Math.round(height) };
}

export function useCanvasViewport(initial?: CanvasViewport) {
  const [viewport, setViewportState] = useState<CanvasViewport>(() =>
    clampViewport(initial ?? { panX: 80, panY: 60, zoom: 1 }),
  );

  const setViewport = useCallback((next: CanvasViewport | ((prev: CanvasViewport) => CanvasViewport)) => {
    setViewportState((prev) => clampViewport(typeof next === "function" ? next(prev) : next));
  }, []);

  const zoomAtClientPoint = useCallback(
    (deltaY: number, clientX: number, clientY: number, stageRect: { left: number; top: number }) => {
      setViewportState((prev) => {
        const sx = clientX - stageRect.left;
        const sy = clientY - stageRect.top;
        const factor = deltaY < 0 ? 1.1 : 1 / 1.1;
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(prev.zoom * factor * 1000) / 1000));
        const wx = (sx - prev.panX) / prev.zoom;
        const wy = (sy - prev.panY) / prev.zoom;
        return clampViewport({
          zoom: nextZoom,
          panX: sx - wx * nextZoom,
          panY: sy - wy * nextZoom,
        });
      });
    },
    [],
  );

  const fitNodes = useCallback(
    (nodes: CanvasNode[], stageWidth: number, stageHeight: number) => {
      if (nodes.length === 0 || stageWidth <= 0 || stageHeight <= 0) {
        const reset = { panX: 80, panY: 60, zoom: 1 };
        setViewportState(reset);
        return reset;
      }
      const minX = Math.min(...nodes.map((n) => n.x));
      const minY = Math.min(...nodes.map((n) => n.y));
      const maxX = Math.max(...nodes.map((n) => n.x + n.width));
      const maxY = Math.max(...nodes.map((n) => n.y + n.height));
      const contentW = Math.max(120, maxX - minX);
      const contentH = Math.max(120, maxY - minY);
      const pad = 64;
      const scaleX = Math.max(MIN_ZOOM, (stageWidth - pad * 2) / contentW);
      const scaleY = Math.max(MIN_ZOOM, (stageHeight - pad * 2) / contentH);
      const zoom = Math.max(MIN_ZOOM, Math.min(1.5, Math.min(scaleX, scaleY)));
      const next = clampViewport({
        zoom,
        panX: Math.round((stageWidth - contentW * zoom) / 2 - minX * zoom),
        panY: Math.round((stageHeight - contentH * zoom) / 2 - minY * zoom),
      });
      setViewportState(next);
      return next;
    },
    [],
  );

  return {
    viewport,
    setViewport,
    zoomAtClientPoint,
    fitNodes,
  };
}
