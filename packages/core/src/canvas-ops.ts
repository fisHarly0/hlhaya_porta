/**
 * 028 · 无限画布 13 类确定性语义操作纯函数引擎与逆操作（Undo/Redo）推导
 * 媒体卡片自适应等比缩放数学参考并适配自 basketikun/infinite-canvas (MIT, Copyright (c) 2026 basketikun)
 */

import type {
  CanvasAlignMode,
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  CanvasOp,
  CanvasPortKind,
  CanvasViewport,
} from '@hlhaya-porta/contracts';

export const MIN_CANVAS_ZOOM = 0.1;
export const MAX_CANVAS_ZOOM = 4.0;
export const MIN_NODE_SIZE = 48;
export const MAX_NODE_SIZE = 8192;

export function clampCanvasViewport(vp: CanvasViewport): CanvasViewport {
  const zoom = Number.isFinite(vp.zoom)
    ? Math.max(MIN_CANVAS_ZOOM, Math.min(MAX_CANVAS_ZOOM, vp.zoom))
    : 1;
  const panX = Number.isFinite(vp.panX) ? Math.max(-200_000, Math.min(200_000, vp.panX)) : 0;
  const panY = Number.isFinite(vp.panY) ? Math.max(-200_000, Math.min(200_000, vp.panY)) : 0;
  return { panX, panY, zoom };
}

export function fitMediaNodeSize(
  intrinsicW?: number,
  intrinsicH?: number,
  maxEdge = 420,
  minEdge = 140,
): { width: number; height: number } {
  if (!intrinsicW || !intrinsicH || intrinsicW <= 0 || intrinsicH <= 0) {
    return { width: 320, height: 240 };
  }
  const ratio = intrinsicW / intrinsicH;
  let width: number;
  let height: number;
  if (ratio >= 1) {
    width = Math.min(maxEdge, Math.max(minEdge, intrinsicW));
    height = Math.max(minEdge, Math.round(width / ratio));
  } else {
    height = Math.min(maxEdge, Math.max(minEdge, intrinsicH));
    width = Math.max(minEdge, Math.round(height * ratio));
  }
  return { width: Math.round(width), height: Math.round(height) };
}

export function isCompatibleCanvasPort(source: CanvasPortKind, target: CanvasPortKind): boolean {
  if (source === target) return true;
  if (source === 'persona' && (target === 'image' || target === 'prompt')) return true;
  if (source === 'video' && target === 'image') return true;
  return false;
}

function clampDim(v: number): number {
  if (!Number.isFinite(v)) return 240;
  return Math.max(MIN_NODE_SIZE, Math.min(MAX_NODE_SIZE, Math.round(v * 100) / 100));
}

function clampCoord(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(-100_000, Math.min(100_000, Math.round(v * 100) / 100));
}

function computeAlignedPositions(
  targets: CanvasNode[],
  mode: CanvasAlignMode,
): Array<{ id: string; x: number; y: number }> {
  if (targets.length < 2) return targets.map((n) => ({ id: n.id, x: n.x, y: n.y }));
  const minX = Math.min(...targets.map((n) => n.x));
  const maxX = Math.max(...targets.map((n) => n.x + n.width));
  const minY = Math.min(...targets.map((n) => n.y));
  const maxY = Math.max(...targets.map((n) => n.y + n.height));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  if (mode === 'distribute-h' && targets.length >= 3) {
    const sorted = [...targets].sort((a, b) => a.x - b.x);
    const totalW = sorted.reduce((acc, n) => acc + n.width, 0);
    const span = maxX - minX;
    const gap = (span - totalW) / (sorted.length - 1);
    let cursor = minX;
    return sorted.map((n) => {
      const x = clampCoord(cursor);
      cursor += n.width + gap;
      return { id: n.id, x, y: n.y };
    });
  }
  if (mode === 'distribute-v' && targets.length >= 3) {
    const sorted = [...targets].sort((a, b) => a.y - b.y);
    const totalH = sorted.reduce((acc, n) => acc + n.height, 0);
    const span = maxY - minY;
    const gap = (span - totalH) / (sorted.length - 1);
    let cursor = minY;
    return sorted.map((n) => {
      const y = clampCoord(cursor);
      cursor += n.height + gap;
      return { id: n.id, x: n.x, y };
    });
  }

  return targets.map((n) => {
    switch (mode) {
      case 'left':
        return { id: n.id, x: clampCoord(minX), y: n.y };
      case 'center-x':
        return { id: n.id, x: clampCoord(midX - n.width / 2), y: n.y };
      case 'right':
        return { id: n.id, x: clampCoord(maxX - n.width), y: n.y };
      case 'top':
        return { id: n.id, x: n.x, y: clampCoord(minY) };
      case 'center-y':
        return { id: n.id, x: n.x, y: clampCoord(midY - n.height / 2) };
      case 'bottom':
        return { id: n.id, x: n.x, y: clampCoord(maxY - n.height) };
      default:
        return { id: n.id, x: n.x, y: n.y };
    }
  });
}

export class CanvasOpFault extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export function applyCanvasOperations(
  doc: CanvasDocument,
  ops: CanvasOp[],
): { nextDoc: CanvasDocument; inverseOps: CanvasOp[] } {
  let nodes: CanvasNode[] = doc.nodes.map((n) => ({ ...n, data: { ...n.data } }));
  let edges: CanvasEdge[] = doc.edges.map((e) => ({ ...e }));
  let viewport: CanvasViewport = { ...doc.viewport };
  const inverseStack: CanvasOp[][] = [];

  for (const op of ops) {
    const stepInverse: CanvasOp[] = [];
    switch (op.type) {
      case 'add_node': {
        if (nodes.some((n) => n.id === op.node.id)) {
          throw new CanvasOpFault('DUPLICATE_NODE_ID', `节点 ${op.node.id} 已存在`);
        }
        const clean: CanvasNode = {
          ...op.node,
          x: clampCoord(op.node.x),
          y: clampCoord(op.node.y),
          width: clampDim(op.node.width),
          height: clampDim(op.node.height),
          zIndex: Number.isFinite(op.node.zIndex) ? Math.round(op.node.zIndex) : nodes.length + 1,
          data: structuredClone(op.node.data ?? {}),
        };
        nodes.push(clean);
        if (clean.locked) {
          stepInverse.push({ type: 'update_node_data', id: clean.id, locked: false, patch: {} });
        }
        stepInverse.push({ type: 'delete_nodes', nodeIds: [clean.id] });
        break;
      }

      case 'move_nodes': {
        const byId = new Map(nodes.map((n) => [n.id, n]));
        const explicitIds = new Set(op.moves.map((m) => m.id));
        const recordedIds = new Set<string>();
        const priorMoves: Array<{ id: string; x: number; y: number }> = [];
        for (const m of op.moves) {
          const target = byId.get(m.id);
          if (!target || target.locked) continue;
          const nextX = clampCoord(m.x);
          const nextY = clampCoord(m.y);
          const dx = nextX - target.x;
          const dy = nextY - target.y;
          if (!recordedIds.has(target.id)) {
            recordedIds.add(target.id);
            priorMoves.push({ id: target.id, x: target.x, y: target.y });
          }
          target.x = nextX;
          target.y = nextY;
          if (target.kind === 'group' && (dx !== 0 || dy !== 0)) {
            for (const child of nodes) {
              if (child.parentId === target.id && !explicitIds.has(child.id) && !child.locked) {
                if (!recordedIds.has(child.id)) {
                  recordedIds.add(child.id);
                  priorMoves.push({ id: child.id, x: child.x, y: child.y });
                }
                child.x = clampCoord(child.x + dx);
                child.y = clampCoord(child.y + dy);
              }
            }
          }
        }
        if (priorMoves.length > 0) {
          stepInverse.push({ type: 'move_nodes', moves: priorMoves });
        }
        break;
      }

      case 'resize_node': {
        const target = nodes.find((n) => n.id === op.id);
        if (!target || target.locked) break;
        stepInverse.push({
          type: 'resize_node',
          id: target.id,
          width: target.width,
          height: target.height,
          x: target.x,
          y: target.y,
        });
        target.width = clampDim(op.width);
        target.height = clampDim(op.height);
        if (op.x !== undefined) target.x = clampCoord(op.x);
        if (op.y !== undefined) target.y = clampCoord(op.y);
        break;
      }

      case 'update_node_data': {
        const target = nodes.find((n) => n.id === op.id);
        if (!target) throw new CanvasOpFault('NODE_NOT_FOUND', `节点 ${op.id} 不存在`);
        const prevPatch: Record<string, unknown> = {};
        for (const k of Object.keys(op.patch)) {
          prevPatch[k] = k in target.data ? structuredClone(target.data[k]) : null;
          if (op.patch[k] === null || op.patch[k] === undefined) {
            delete target.data[k];
          } else {
            target.data[k] = structuredClone(op.patch[k]);
          }
        }
        const prevLabel = target.label;
        const prevLocked = target.locked;
        const prevZ = target.zIndex;
        const prevParent = target.parentId ?? null;
        if (op.label !== undefined) target.label = op.label;
        if (op.locked !== undefined) target.locked = op.locked;
        if (op.zIndex !== undefined && Number.isFinite(op.zIndex)) target.zIndex = Math.round(op.zIndex);
        if (op.parentId !== undefined) {
          target.parentId = op.parentId === null ? undefined : op.parentId;
        }
        stepInverse.push({
          type: 'update_node_data',
          id: target.id,
          ...(op.label !== undefined ? { label: prevLabel ?? '' } : {}),
          ...(op.locked !== undefined ? { locked: Boolean(prevLocked) } : {}),
          ...(op.zIndex !== undefined ? { zIndex: prevZ } : {}),
          ...(op.parentId !== undefined ? { parentId: prevParent } : {}),
          patch: prevPatch,
        });
        break;
      }

      case 'delete_nodes': {
        const toDelete = new Set(op.nodeIds);
        const removedNodes = nodes.filter((n) => toDelete.has(n.id) && !n.locked);
        if (removedNodes.length === 0) break;
        const removedIds = new Set(removedNodes.map((n) => n.id));
        const ungroupedChildren: Array<{ id: string; parentId: string }> = [];
        for (const n of nodes) {
          if (!removedIds.has(n.id) && n.parentId && removedIds.has(n.parentId)) {
            ungroupedChildren.push({ id: n.id, parentId: n.parentId });
            n.parentId = undefined;
          }
        }
        const removedEdges = edges.filter(
          (e) => removedIds.has(e.sourceNodeId) || removedIds.has(e.targetNodeId),
        );
        nodes = nodes.filter((n) => !removedIds.has(n.id));
        edges = edges.filter(
          (e) => !removedIds.has(e.sourceNodeId) && !removedIds.has(e.targetNodeId),
        );

        for (const rn of removedNodes) {
          stepInverse.push({ type: 'add_node', node: structuredClone(rn) });
        }
        for (const uc of ungroupedChildren) {
          stepInverse.push({
            type: 'update_node_data',
            id: uc.id,
            parentId: uc.parentId,
            patch: {},
          });
        }
        for (const re of removedEdges) {
          stepInverse.push({ type: 'connect_edge', edge: { ...re } });
        }
        break;
      }

      case 'connect_edge': {
        const { edge } = op;
        if (edge.sourceNodeId === edge.targetNodeId) {
          throw new CanvasOpFault('SELF_EDGE_FORBIDDEN', '不允许将节点连接到自身');
        }
        const src = nodes.find((n) => n.id === edge.sourceNodeId);
        const dst = nodes.find((n) => n.id === edge.targetNodeId);
        if (!src || !dst) {
          throw new CanvasOpFault('EDGE_ENDPOINT_MISSING', '连线源节点或目标节点不存在');
        }
        if (!isCompatibleCanvasPort(edge.sourcePort, edge.targetPort)) {
          throw new CanvasOpFault(
            'INCOMPATIBLE_PORTS',
            `端口类型不兼容：${edge.sourcePort} -> ${edge.targetPort}`,
          );
        }
        const dup = edges.find(
          (e) =>
            e.id === edge.id ||
            (e.sourceNodeId === edge.sourceNodeId &&
              e.sourcePort === edge.sourcePort &&
              e.targetNodeId === edge.targetNodeId &&
              e.targetPort === edge.targetPort),
        );
        if (!dup) {
          edges.push({ ...edge });
          stepInverse.push({ type: 'disconnect_edge', edgeId: edge.id });
        }
        break;
      }

      case 'disconnect_edge': {
        const existing = edges.find((e) => e.id === op.edgeId);
        if (existing) {
          edges = edges.filter((e) => e.id !== op.edgeId);
          stepInverse.push({ type: 'connect_edge', edge: { ...existing } });
        }
        break;
      }

      case 'group_nodes': {
        const members = nodes.filter((n) => op.nodeIds.includes(n.id) && n.kind !== 'group');
        if (members.length === 0) break;
        if (nodes.some((n) => n.id === op.groupId)) {
          throw new CanvasOpFault('DUPLICATE_NODE_ID', `编组 ${op.groupId} 已存在`);
        }
        const pad = 28;
        const minX = Math.min(...members.map((n) => n.x)) - pad;
        const minY = Math.min(...members.map((n) => n.y)) - pad - 20;
        const maxX = Math.max(...members.map((n) => n.x + n.width)) + pad;
        const maxY = Math.max(...members.map((n) => n.y + n.height)) + pad;
        const bounds = op.bounds ?? {
          x: clampCoord(minX),
          y: clampCoord(minY),
          width: clampDim(maxX - minX),
          height: clampDim(maxY - minY),
        };
        const minZ = Math.min(...members.map((n) => n.zIndex), 1) - 1;
        const prevParents = members.map((m) => ({ id: m.id, parentId: m.parentId ?? null }));
        nodes.push({
          id: op.groupId,
          kind: 'group',
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
          zIndex: minZ,
          label: op.label ?? '新建编组',
          data: {},
        });
        for (const m of members) m.parentId = op.groupId;
        stepInverse.push({ type: 'delete_nodes', nodeIds: [op.groupId] });
        for (const pp of prevParents) {
          if (pp.parentId !== null) {
            stepInverse.push({
              type: 'update_node_data',
              id: pp.id,
              parentId: pp.parentId,
              patch: {},
            });
          }
        }
        break;
      }

      case 'ungroup_nodes': {
        const grp = nodes.find((n) => n.id === op.groupId && n.kind === 'group');
        if (!grp) break;
        const children = nodes.filter((n) => n.parentId === grp.id);
        const removedEdges = edges.filter(
          (e) => e.sourceNodeId === grp.id || e.targetNodeId === grp.id,
        );
        for (const c of children) c.parentId = undefined;
        nodes = nodes.filter((n) => n.id !== grp.id);
        edges = edges.filter((e) => e.sourceNodeId !== grp.id && e.targetNodeId !== grp.id);
        stepInverse.push({ type: 'add_node', node: structuredClone(grp) });
        for (const c of children) {
          stepInverse.push({ type: 'update_node_data', id: c.id, parentId: grp.id, patch: {} });
        }
        for (const re of removedEdges) {
          stepInverse.push({ type: 'connect_edge', edge: { ...re } });
        }
        break;
      }

      case 'align_nodes': {
        const targets = nodes.filter((n) => op.nodeIds.includes(n.id) && !n.locked);
        if (targets.length < 2) break;
        const targetIdSet = new Set(targets.map((n) => n.id));
        const recordedIds = new Set<string>();
        const prior: Array<{ id: string; x: number; y: number }> = [];
        const aligned = computeAlignedPositions(targets, op.mode);
        for (const next of aligned) {
          const n = nodes.find((item) => item.id === next.id);
          if (!n) continue;
          if (!recordedIds.has(n.id)) {
            recordedIds.add(n.id);
            prior.push({ id: n.id, x: n.x, y: n.y });
          }
          const dx = next.x - n.x;
          const dy = next.y - n.y;
          n.x = next.x;
          n.y = next.y;
          if (n.kind === 'group' && (dx !== 0 || dy !== 0)) {
            for (const child of nodes) {
              if (child.parentId === n.id && !targetIdSet.has(child.id) && !child.locked) {
                if (!recordedIds.has(child.id)) {
                  recordedIds.add(child.id);
                  prior.push({ id: child.id, x: child.x, y: child.y });
                }
                child.x = clampCoord(child.x + dx);
                child.y = clampCoord(child.y + dy);
              }
            }
          }
        }
        if (prior.length > 0) {
          stepInverse.push({ type: 'move_nodes', moves: prior });
        }
        break;
      }

      case 'z_order': {
        const targetSet = new Set(op.nodeIds);
        const targets = nodes.filter((n) => targetSet.has(n.id));
        if (targets.length === 0) break;
        const maxZ = nodes.reduce((m, n) => Math.max(m, n.zIndex), 0);
        const minZ = nodes.reduce((m, n) => Math.min(m, n.zIndex), 0);
        for (const t of targets) {
          const prevZ = t.zIndex;
          if (op.action === 'front') t.zIndex = maxZ + 1;
          else if (op.action === 'back') t.zIndex = minZ - 1;
          else if (op.action === 'forward') t.zIndex += 1;
          else if (op.action === 'backward') t.zIndex -= 1;
          stepInverse.push({ type: 'update_node_data', id: t.id, zIndex: prevZ, patch: {} });
        }
        break;
      }

      case 'set_viewport': {
        const prevVp = { ...viewport };
        viewport = clampCanvasViewport(op.viewport);
        stepInverse.push({ type: 'set_viewport', viewport: prevVp });
        break;
      }

      case 'clear_canvas': {
        if (nodes.length === 0 && edges.length === 0) break;
        for (const n of nodes) {
          stepInverse.push({ type: 'add_node', node: structuredClone(n) });
        }
        for (const e of edges) {
          stepInverse.push({ type: 'connect_edge', edge: { ...e } });
        }
        nodes = [];
        edges = [];
        break;
      }
    }

    if (stepInverse.length > 0) {
      inverseStack.push(stepInverse);
    }
  }

  const inverseOps = inverseStack.reverse().flat();
  return {
    nextDoc: {
      workspaceId: doc.workspaceId,
      revision: doc.revision + 1,
      viewport,
      nodes,
      edges,
      updatedAt: new Date().toISOString(),
    },
    inverseOps,
  };
}
