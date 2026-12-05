import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CanvasDocument,
  CanvasNode,
  CanvasOp,
  StudioAsset,
} from "@hlhaya-porta/contracts";
import type { DaemonConnectionConfig } from "../../../shared/daemon-client";
import type { StudioClient } from "../../../shared/studio-client";
import { blobToDataUrl } from "../tools/pixelCutTools";
import { useCanvasHistory } from "./useCanvasHistory";
import { useCanvasViewport } from "./useCanvasViewport";

export function makeCanvasId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

interface UseInfiniteCanvasStateOptions {
  conn: DaemonConnectionConfig;
  api?: StudioClient;
  sid: string;
  assets: StudioAsset[];
  onStatusBanner: (msg: string) => void;
}

export function useInfiniteCanvasState({
  conn,
  api,
  sid,
  assets,
  onStatusBanner,
}: UseInfiniteCanvasStateOptions) {
  const [doc, setDoc] = useState<CanvasDocument>(() => ({
    workspaceId: "local",
    revision: 1,
    viewport: { panX: 80, panY: 60, zoom: 1 },
    nodes: [],
    edges: [],
    updatedAt: new Date().toISOString(),
  }));
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [spacePressed, setSpacePressed] = useState(false);
  const [mediaUrls, setMediaUrls] = useState<Record<string, string>>({});
  const { viewport, setViewport, zoomAtClientPoint, fitNodes } = useCanvasViewport(doc.viewport);

  const reloadCanvas = useCallback(
    async (syncViewport = false) => {
      if (!api || !sid) return;
      try {
        const remote = await api.canvasRead(sid, false);
        setDoc(remote);
        if (syncViewport) setViewport(remote.viewport);
      } catch (e) {
        onStatusBanner(`加载画布失败：${String(e)}`);
      }
    },
    [api, onStatusBanner, setViewport, sid],
  );

  const commitOps = useCallback(
    async (ops: CanvasOp[], recordUndo = true, recordFn?: (f: CanvasOp[], inv: CanvasOp[]) => void) => {
      if (ops.length === 0) return;
      const touchesViewport = ops.some((o) => o.type === "set_viewport");
      if (api && sid) {
        try {
          const res = await api.canvasApply({
            sessionId: sid,
            opBatchId: makeCanvasId("ui-op"),
            actor: "user",
            ops,
          });
          setDoc(res.canvas);
          if (touchesViewport) setViewport(res.canvas.viewport);
          if (recordUndo && recordFn) recordFn(ops, res.inverseOps);
        } catch (e) {
          onStatusBanner(`画布操作未生效：${String(e)}`);
          void reloadCanvas(false);
        }
        return;
      }
      setDoc((prev) => {
        let nodes: CanvasNode[] = [...prev.nodes];
        let edges = [...prev.edges];
        let nextVp = prev.viewport;
        for (const op of ops) {
          if (op.type === "add_node") nodes.push(op.node);
          else if (op.type === "delete_nodes") {
            const set = new Set(op.nodeIds);
            nodes = nodes.filter((n) => !set.has(n.id));
            edges = edges.filter((e) => !set.has(e.sourceNodeId) && !set.has(e.targetNodeId));
          } else if (op.type === "move_nodes") {
            const mMap = new Map(op.moves.map((m) => [m.id, m]));
            nodes = nodes.map((n) => (mMap.has(n.id) ? { ...n, x: mMap.get(n.id)!.x, y: mMap.get(n.id)!.y } : n));
          } else if (op.type === "connect_edge") edges.push(op.edge);
          else if (op.type === "disconnect_edge") edges = edges.filter((e) => e.id !== op.edgeId);
          else if (op.type === "update_node_data") {
            nodes = nodes.map((n) => (n.id === op.id ? { ...n, data: { ...n.data, ...op.patch } } : n));
          } else if (op.type === "set_viewport") {
            nextVp = op.viewport;
          }
        }
        if (touchesViewport) setViewport(nextVp);
        return { ...prev, revision: prev.revision + 1, viewport: nextVp, nodes, edges };
      });
    },
    [api, onStatusBanner, reloadCanvas, setViewport, sid],
  );

  const history = useCanvasHistory((invOps) => commitOps(invOps, false));
  const { clearHistory, recordTransaction } = history;

  useEffect(() => {
    clearHistory();
    setSelectedIds(new Set());
    setMediaUrls({});
    void reloadCanvas(true);
  }, [clearHistory, reloadCanvas, sid]);

  useEffect(() => {
    if (!api || !sid) return;
    const syncIncoming = (remote: CanvasDocument) => {
      setDoc((prev) => {
        if (remote.revision === prev.revision) return prev;
        if (
          remote.viewport.panX !== prev.viewport.panX ||
          remote.viewport.panY !== prev.viewport.panY ||
          remote.viewport.zoom !== prev.viewport.zoom
        ) {
          setViewport(remote.viewport);
        }
        return remote;
      });
    };
    if (conn.mode === "live") {
      const ctl = new AbortController();
      void api.subscribeCanvas(
        sid,
        (ev) => {
          if (ev.type === "canvas.snapshot") {
            setDoc(ev.canvas);
            setViewport(ev.canvas.viewport);
          } else {
            syncIncoming(ev.canvas);
          }
        },
        ctl.signal,
      );
      return () => ctl.abort();
    }
    const timer = setInterval(() => {
      void api
        .canvasRead(sid, false)
        .then(syncIncoming)
        .catch(() => {});
    }, 700);
    return () => clearInterval(timer);
  }, [api, conn.mode, setViewport, sid]);

  const objectUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      for (const u of urls) URL.revokeObjectURL(u);
      urls.clear();
    };
  }, [sid]);

  useEffect(() => {
    if (!api || !sid) return;
    const byId = new Map(assets.map((a) => [a.id, a]));
    const ctl = new AbortController();
    for (const n of doc.nodes) {
      const assetId = typeof n.data.assetId === "string" ? n.data.assetId : "";
      if (!assetId || mediaUrls[assetId]) continue;
      const found = byId.get(assetId);
      if (!found) continue;
      void api
        .bytes(sid, found, ctl.signal)
        .then(async (b) => {
          if (found.kind === "video" || found.kind === "audio") {
            const objUrl = URL.createObjectURL(b);
            if (ctl.signal.aborted) {
              URL.revokeObjectURL(objUrl);
              return "";
            }
            objectUrlsRef.current.add(objUrl);
            return objUrl;
          }
          return blobToDataUrl(b);
        })
        .then((url) => {
          if (url && !ctl.signal.aborted) setMediaUrls((prev) => ({ ...prev, [assetId]: url }));
        })
        .catch(() => {});
    }
    return () => ctl.abort();
  }, [api, assets, doc.nodes, mediaUrls, sid]);

  const dispatchOps = useCallback(
    (ops: CanvasOp[]) => commitOps(ops, true, recordTransaction),
    [commitOps, recordTransaction],
  );

  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.code === "Space") {
        e.preventDefault();
        setSpacePressed(true);
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedIds.size > 0) {
        e.preventDefault();
        void dispatchOps([{ type: "delete_nodes", nodeIds: [...selectedIds] }]);
        setSelectedIds(new Set());
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g" && selectedIds.size >= 1) {
        e.preventDefault();
        if (e.shiftKey) {
          const grp = doc.nodes.find((n) => selectedIds.has(n.id) && n.kind === "group");
          if (grp) void dispatchOps([{ type: "ungroup_nodes", groupId: grp.id }]);
        } else {
          void dispatchOps([
            { type: "group_nodes", groupId: makeCanvasId("grp"), nodeIds: [...selectedIds], label: "视觉编组" },
          ]);
        }
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePressed(false);
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
    };
  }, [dispatchOps, doc.nodes, selectedIds]);

  return {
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
  };
}
