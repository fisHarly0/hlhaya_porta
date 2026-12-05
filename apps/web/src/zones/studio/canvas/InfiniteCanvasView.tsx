import { useEffect, useMemo, useRef, useState } from "react";
import type { StudioAsset, StudioChannel } from "@hlhaya-porta/contracts";
import type { DaemonConnectionConfig } from "../../../shared/daemon-client";
import { readPortaDragData } from "../../../shared/drag-bus";
import type { StudioClient } from "../../../shared/studio-client";
import { ensurePngDataUrl } from "../studioIngestHelpers";
import { blobToDataUrl } from "../tools/pixelCutTools";
import {
  CanvasGroupAndEdges,
  getNodePortAnchor,
  type DraftWireState,
} from "./CanvasGroupAndEdges";
import { CanvasNodeCard, portsForKind } from "./CanvasNodeCard";
import {
  CanvasRadialSpawnMenu,
  resolveRadialSpawnPlan,
  type RadialSpawnRequest,
} from "./CanvasRadialSpawnMenu";
import { CanvasToolbar, createQuickCanvasCard } from "./CanvasToolbar";
import { makeCanvasId, useInfiniteCanvasState } from "./useInfiniteCanvasState";
import {
  computeVisibleNodeSet,
  fitMediaCardDimensions,
  screenToWorldPoint,
} from "./useCanvasViewport";
import "./studio-canvas.css";

interface InfiniteCanvasViewProps {
  conn: DaemonConnectionConfig;
  api?: StudioClient;
  sid: string;
  assets: StudioAsset[];
  channels: StudioChannel[];
  onRefreshAssets: () => Promise<void> | void;
  onStatusBanner: (msg: string) => void;
}

type DragInteraction =
  | {
      kind: "pan";
      startClientX: number;
      startClientY: number;
      originPanX: number;
      originPanY: number;
    }
  | {
      kind: "move";
      startClientX: number;
      startClientY: number;
      origins: Array<{ id: string; x: number; y: number }>;
    }
  | {
      kind: "resize";
      nodeId: string;
      startClientX: number;
      startClientY: number;
      originW: number;
      originH: number;
    }
  | {
      kind: "marquee";
      startWX: number;
      startWY: number;
      curWX: number;
      curWY: number;
    };

export function InfiniteCanvasView({
  conn,
  api,
  sid,
  assets,
  channels,
  onRefreshAssets,
  onStatusBanner,
}: InfiniteCanvasViewProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [interaction, setInteraction] = useState<DragInteraction | null>(null);
  const [draftWire, setDraftWire] = useState<DraftWireState | null>(null);
  const draftWireRef = useRef<DraftWireState | null>(null);
  const updateDraftWire = (next: DraftWireState | null) => {
    draftWireRef.current = next;
    setDraftWire(next);
  };
  const [radialMenu, setRadialMenu] = useState<RadialSpawnRequest | null>(null);
  const [stageSize, setStageSize] = useState({ width: 1200, height: 760 });

  const {
    doc,
    setDoc,
    selectedIds,
    setSelectedIds,
    spacePressed,
    mediaUrls,
    reloadCanvas,
    dispatchOps,
    history,
    viewport,
    setViewport,
    zoomAtClientPoint,
    fitNodes,
  } = useInfiniteCanvasState({ conn, api, sid, assets, onStatusBanner });

  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) setStageSize({ width: r.width, height: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const visibleSet = useMemo(
    () => computeVisibleNodeSet(doc.nodes, viewport, stageSize.width, stageSize.height, selectedIds),
    [doc.nodes, selectedIds, stageSize.height, stageSize.width, viewport],
  );

  const addQuickCard = (kind: "text-card" | "generator-card") => {
    const wx = Math.round((160 - viewport.panX) / viewport.zoom + doc.nodes.length * 28);
    const wy = Math.round((120 - viewport.panY) / viewport.zoom + doc.nodes.length * 24);
    const node = createQuickCanvasCard(kind, wx, wy, doc.nodes.length + 1);
    void dispatchOps([{ type: "add_node", node }]);
    setSelectedIds(new Set([node.id]));
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return;
    if (draftWireRef.current) {
      const pt = screenToWorldPoint(e.clientX, e.clientY, rect, viewport);
      updateDraftWire({ ...draftWireRef.current, toX: pt.x, toY: pt.y });
      return;
    }
    if (!interaction) return;
    if (interaction.kind === "pan") {
      setViewport((prev) => ({
        ...prev,
        panX: interaction.originPanX + (e.clientX - interaction.startClientX),
        panY: interaction.originPanY + (e.clientY - interaction.startClientY),
      }));
    } else if (interaction.kind === "move") {
      const dx = (e.clientX - interaction.startClientX) / viewport.zoom;
      const dy = (e.clientY - interaction.startClientY) / viewport.zoom;
      const originMap = new Map(interaction.origins.map((o) => [o.id, o]));
      setDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) =>
          originMap.has(n.id)
            ? { ...n, x: Math.round(originMap.get(n.id)!.x + dx), y: Math.round(originMap.get(n.id)!.y + dy) }
            : n,
        ),
      }));
    } else if (interaction.kind === "resize") {
      const dw = (e.clientX - interaction.startClientX) / viewport.zoom;
      const dh = (e.clientY - interaction.startClientY) / viewport.zoom;
      setDoc((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) =>
          n.id === interaction.nodeId
            ? {
                ...n,
                width: Math.max(96, Math.round(interaction.originW + dw)),
                height: Math.max(80, Math.round(interaction.originH + dh)),
              }
            : n,
        ),
      }));
    } else if (interaction.kind === "marquee") {
      const pt = screenToWorldPoint(e.clientX, e.clientY, rect, viewport);
      setInteraction({ ...interaction, curWX: pt.x, curWY: pt.y });
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = stageRef.current?.getBoundingClientRect();
    const activeWire = draftWireRef.current;
    if (activeWire && rect) {
      const pt = screenToWorldPoint(e.clientX, e.clientY, rect, viewport);
      setRadialMenu({
        sourceNodeId: activeWire.sourceNodeId,
        sourcePort: activeWire.sourcePort,
        worldX: pt.x,
        worldY: pt.y,
        screenX: e.clientX - rect.left,
        screenY: e.clientY - rect.top,
      });
      updateDraftWire(null);
      return;
    }
    if (!interaction) return;
    if (interaction.kind === "move") {
      const originById = new Map(interaction.origins.map((o) => [o.id, o]));
      const moves = doc.nodes
        .filter((n) => {
          const orig = originById.get(n.id);
          return orig && (n.x !== orig.x || n.y !== orig.y);
        })
        .map((n) => ({ id: n.id, x: n.x, y: n.y }));
      if (moves.length > 0) void dispatchOps([{ type: "move_nodes", moves }]);
    } else if (interaction.kind === "resize") {
      const target = doc.nodes.find((n) => n.id === interaction.nodeId);
      if (target && (target.width !== interaction.originW || target.height !== interaction.originH)) {
        void dispatchOps([{ type: "resize_node", id: target.id, width: target.width, height: target.height }]);
      }
    } else if (interaction.kind === "marquee") {
      const minX = Math.min(interaction.startWX, interaction.curWX);
      const maxX = Math.max(interaction.startWX, interaction.curWX);
      const minY = Math.min(interaction.startWY, interaction.curWY);
      const maxY = Math.max(interaction.startWY, interaction.curWY);
      const hits = doc.nodes
        .filter((n) => n.x + n.width >= minX && n.x <= maxX && n.y + n.height >= minY && n.y <= maxY)
        .map((n) => n.id);
      setSelectedIds(new Set(hits));
    }
    setInteraction(null);
  };

  return (
    <div className="canvas-shell" data-infinite-canvas="true" data-canvas-revision={doc.revision}>
      <CanvasToolbar
        zoom={viewport.zoom}
        nodeCount={doc.nodes.length}
        revision={doc.revision}
        selectedCount={selectedIds.size}
        canUndo={history.canUndo}
        canRedo={history.canRedo}
        onAddQuickCard={addQuickCard}
        onAlignLeft={() =>
          void dispatchOps([{ type: "align_nodes", nodeIds: [...selectedIds], mode: "left" }])
        }
        onGroupSelected={(groupId) =>
          void dispatchOps([
            { type: "group_nodes", groupId, nodeIds: [...selectedIds], label: "视觉编组" },
          ])
        }
        onUndo={history.undo}
        onRedo={history.redo}
        onFitView={() => {
          const next = fitNodes(doc.nodes, stageSize.width, stageSize.height);
          void dispatchOps([{ type: "set_viewport", viewport: next }]);
        }}
      />

      <div
        ref={stageRef}
        className={`canvas-stage ${spacePressed ? "is-pan-cursor" : ""}`}
        onWheel={(e) => {
          e.preventDefault();
          const rect = stageRef.current?.getBoundingClientRect();
          if (rect) zoomAtClientPoint(e.deltaY, e.clientX, e.clientY, rect);
        }}
        onPointerDown={(e) => {
          setRadialMenu(null);
          const rect = stageRef.current?.getBoundingClientRect();
          if (!rect) return;
          if (e.button === 1 || spacePressed) {
            setInteraction({
              kind: "pan",
              startClientX: e.clientX,
              startClientY: e.clientY,
              originPanX: viewport.panX,
              originPanY: viewport.panY,
            });
            return;
          }
          if (e.button === 0) {
            const pt = screenToWorldPoint(e.clientX, e.clientY, rect, viewport);
            setSelectedIds(new Set());
            setInteraction({ kind: "marquee", startWX: pt.x, startWY: pt.y, curWX: pt.x, curWY: pt.y });
          }
        }}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const rect = stageRef.current?.getBoundingClientRect();
          if (!rect) return;
          const pt = screenToWorldPoint(e.clientX, e.clientY, rect, viewport);
          const ent = readPortaDragData(e.dataTransfer);
          if (ent?.kind === "studio-asset" && (ent.mediaKind === "video" || ent.mediaKind === "image")) {
            void onRefreshAssets();
            void dispatchOps([{ type: "add_node", node: { id: makeCanvasId(ent.mediaKind === "video" ? "vid" : "img"), kind: ent.mediaKind === "video" ? "video-card" : "image-card", x: pt.x, y: pt.y, width: 320, height: 220, zIndex: doc.nodes.length + 1, label: ent.label, data: { assetId: ent.assetId, sha256: ent.sha256, mediaKind: ent.mediaKind } } }]);
            return;
          }
          if (!e.dataTransfer.files?.length) return;
          const file = e.dataTransfer.files[0]!;
          void blobToDataUrl(file).then(async (rawUrl) => {
            const pngUrl = await ensurePngDataUrl(rawUrl).catch(() => rawUrl);
            let assetId = "";
            let sha256 = "";
            if (api && sid && pngUrl.startsWith("data:image/png;base64,")) {
              const saved = await api.uploadMask({ sessionId: sid, bytesBase64: pngUrl });
              assetId = saved.id;
              sha256 = saved.sha256;
              await onRefreshAssets();
            }
            const nat = await new Promise<{ w: number; h: number }>((resolve) => {
              const img = new Image();
              img.onload = () => resolve({ w: img.naturalWidth || 320, h: img.naturalHeight || 240 });
              img.onerror = () => resolve({ w: 320, h: 240 });
              img.src = pngUrl;
            });
            const dims = fitMediaCardDimensions(nat.w, nat.h);
            void dispatchOps([
              {
                type: "add_node",
                node: {
                  id: makeCanvasId("img"),
                  kind: "image-card",
                  x: pt.x,
                  y: pt.y,
                  width: dims.width,
                  height: dims.height,
                  zIndex: doc.nodes.length + 1,
                  label: file.name,
                  data: { assetId, sha256, dataUrl: pngUrl },
                },
              },
            ]);
          });
        }}
      >
        <div
          className="canvas-world"
          style={{
            transform: `translate3d(${viewport.panX}px, ${viewport.panY}px, 0) scale(${viewport.zoom})`,
          }}
        >
          <CanvasGroupAndEdges
            nodes={doc.nodes}
            edges={doc.edges}
            draftWire={draftWire}
            selectedIds={selectedIds}
            onSelectGroup={(gId, multi) =>
              setSelectedIds((prev) => (multi ? new Set([...prev, gId]) : new Set([gId])))
            }
            onStartMoveGroup={(gId, cx, cy) => {
              const g = doc.nodes.find((n) => n.id === gId);
              if (!g) return;
              const origins = doc.nodes
                .filter((n) => n.id === gId || (n.parentId === gId && !n.locked))
                .map((n) => ({ id: n.id, x: n.x, y: n.y }));
              setInteraction({ kind: "move", startClientX: cx, startClientY: cy, origins });
            }}
            onUngroup={(gId) => void dispatchOps([{ type: "ungroup_nodes", groupId: gId }])}
            onDisconnectEdge={(edgeId) => void dispatchOps([{ type: "disconnect_edge", edgeId }])}
          />

          {doc.nodes
            .filter((n) => n.kind !== "group" && visibleSet.has(n.id))
            .map((node) => {
              const assetId = typeof node.data.assetId === "string" ? node.data.assetId : "";
              return (
                <CanvasNodeCard
                  key={node.id}
                  node={node}
                  selected={selectedIds.has(node.id)}
                  resolvedMediaUrl={assetId ? mediaUrls[assetId] : undefined}
                  channels={channels}
                  onSelect={(nId, multi) =>
                    setSelectedIds((prev) => (multi ? new Set([...prev, nId]) : new Set([nId])))
                  }
                  onStartMove={(nId, cx, cy) => {
                    const activeSet = selectedIds.has(nId) ? selectedIds : new Set([nId]);
                    const origins = doc.nodes
                      .filter((n) => activeSet.has(n.id))
                      .map((n) => ({ id: n.id, x: n.x, y: n.y }));
                    setInteraction({ kind: "move", startClientX: cx, startClientY: cy, origins });
                  }}
                  onStartResize={(nId, cx, cy) => {
                    const n = doc.nodes.find((x) => x.id === nId);
                    if (!n) return;
                    setInteraction({
                      kind: "resize",
                      nodeId: nId,
                      startClientX: cx,
                      startClientY: cy,
                      originW: n.width,
                      originH: n.height,
                    });
                  }}
                  onStartWire={(srcId, port, cx, cy) => {
                    const src = doc.nodes.find((x) => x.id === srcId);
                    const rect = stageRef.current?.getBoundingClientRect();
                    if (!src || !rect) return;
                    const outPorts = portsForKind(
                      src.kind,
                      src.data.mediaKind === "video" ? "video" : "image",
                    ).outputs;
                    const anchor = getNodePortAnchor(
                      src,
                      "out",
                      Math.max(0, outPorts.indexOf(port)),
                      Math.max(1, outPorts.length),
                    );
                    const cur = screenToWorldPoint(cx, cy, rect, viewport);
                    updateDraftWire({
                      sourceNodeId: srcId,
                      sourcePort: port,
                      fromX: anchor.x,
                      fromY: anchor.y,
                      toX: cur.x,
                      toY: cur.y,
                    });
                  }}
                  onFinishWireOnPort={(targetId, targetPort) => {
                    const activeWire = draftWireRef.current;
                    if (!activeWire || activeWire.sourceNodeId === targetId) {
                      updateDraftWire(null);
                      return;
                    }
                    void dispatchOps([
                      {
                        type: "connect_edge",
                        edge: {
                          id: makeCanvasId("edge"),
                          sourceNodeId: activeWire.sourceNodeId,
                          sourcePort: activeWire.sourcePort,
                          targetNodeId: targetId,
                          targetPort,
                        },
                      },
                    ]);
                    updateDraftWire(null);
                  }}
                  onPatchData={(nId, patch) =>
                    void dispatchOps([{ type: "update_node_data", id: nId, patch }])
                  }
                  onRunGenerator={(nId) => {
                    if (!api || !sid) return;
                    onStatusBanner("正在执行画布生成器卡片...");
                    void api
                      .canvasGenerateNode(sid, nId)
                      .then(async (res) => {
                        await onRefreshAssets();
                        await reloadCanvas();
                        onStatusBanner(
                          res.assetId
                            ? `画布节点生成完成，已派生结果卡 ${res.outputNodeId ?? ""}`
                            : `画布任务状态：${res.status}`,
                        );
                      })
                      .catch((e) => onStatusBanner(`画布生成失败：${String(e)}`));
                  }}
                />
              );
            })}

          {interaction?.kind === "marquee" && (
            <div
              className="canvas-marquee-box"
              style={{
                left: Math.min(interaction.startWX, interaction.curWX),
                top: Math.min(interaction.startWY, interaction.curWY),
                width: Math.abs(interaction.curWX - interaction.startWX),
                height: Math.abs(interaction.curWY - interaction.startWY),
              }}
            />
          )}
        </div>

        <CanvasRadialSpawnMenu
          request={radialMenu}
          onDismiss={() => setRadialMenu(null)}
          onSpawn={(choice) => {
            if (!radialMenu) return;
            const { node: newNode, targetPort } = resolveRadialSpawnPlan(
              radialMenu,
              choice,
              doc.nodes.length + 1,
            );
            void dispatchOps([
              { type: "add_node", node: newNode },
              {
                type: "connect_edge",
                edge: {
                  id: makeCanvasId("edge"),
                  sourceNodeId: radialMenu.sourceNodeId,
                  sourcePort: radialMenu.sourcePort,
                  targetNodeId: newNode.id,
                  targetPort,
                },
              },
            ]);
            setRadialMenu(null);
            setSelectedIds(new Set([newNode.id]));
          }}
        />
      </div>
    </div>
  );
}
