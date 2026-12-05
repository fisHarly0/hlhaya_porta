/**
 * 028 · 原生无限画布（Infinite Canvas）与前后端/MCP 共享 13 类原子语义操作契约
 */

export type CanvasNodeKind =
  | "text-card"
  | "image-card"
  | "video-card"
  | "generator-card"
  | "persona-card"
  | "comfy-recipe-card"
  | "artifact-card"
  | "group";

export type CanvasPortKind = "prompt" | "image" | "video" | "persona" | "workflow";

export interface CanvasNode {
  id: string;
  kind: CanvasNodeKind;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  parentId?: string;
  locked?: boolean;
  label?: string;
  data: Record<string, unknown>;
}

export interface CanvasEdge {
  id: string;
  sourceNodeId: string;
  sourcePort: CanvasPortKind;
  targetNodeId: string;
  targetPort: CanvasPortKind;
}

export interface CanvasViewport {
  panX: number;
  panY: number;
  zoom: number;
}

export type CanvasAlignMode =
  | "left"
  | "center-x"
  | "right"
  | "top"
  | "center-y"
  | "bottom"
  | "distribute-h"
  | "distribute-v";

export type CanvasZOrderAction = "front" | "back" | "forward" | "backward";

export type CanvasOp =
  | { type: "add_node"; node: CanvasNode }
  | { type: "move_nodes"; moves: Array<{ id: string; x: number; y: number }> }
  | {
      type: "resize_node";
      id: string;
      width: number;
      height: number;
      x?: number;
      y?: number;
    }
  | {
      type: "update_node_data";
      id: string;
      label?: string;
      locked?: boolean;
      zIndex?: number;
      parentId?: string | null;
      patch: Record<string, unknown>;
    }
  | { type: "delete_nodes"; nodeIds: string[] }
  | { type: "connect_edge"; edge: CanvasEdge }
  | { type: "disconnect_edge"; edgeId: string }
  | {
      type: "group_nodes";
      groupId: string;
      nodeIds: string[];
      label?: string;
      bounds?: { x: number; y: number; width: number; height: number };
    }
  | { type: "ungroup_nodes"; groupId: string }
  | { type: "align_nodes"; nodeIds: string[]; mode: CanvasAlignMode }
  | { type: "z_order"; nodeIds: string[]; action: CanvasZOrderAction }
  | { type: "set_viewport"; viewport: CanvasViewport }
  | { type: "clear_canvas" };

export interface CanvasDocument {
  workspaceId: string;
  revision: number;
  viewport: CanvasViewport;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  updatedAt: string;
}

export interface CanvasApplyRequest {
  sessionId?: string;
  workspaceId?: string;
  baseRevision?: number;
  opBatchId: string;
  actor: "user" | "mcp" | "agent";
  ops: CanvasOp[];
}

export interface CanvasApplyResponse {
  revision: number;
  deduplicated?: boolean;
  appliedCount: number;
  inverseOps: CanvasOp[];
  canvas: CanvasDocument;
}

export interface CanvasNodeGenerateRequest {
  sessionId: string;
  channelId?: string;
  model?: string;
}

export interface CanvasNodeGenerateResponse {
  jobId: string;
  status: string;
  outputNodeId?: string;
  assetId?: string;
  revision: number;
}

export type CanvasStreamEvent =
  | {
      type: "canvas.snapshot";
      workspaceId: string;
      revision: number;
      canvas: CanvasDocument;
    }
  | {
      type: "canvas.updated";
      workspaceId: string;
      revision: number;
      actor: "user" | "mcp" | "agent";
      opBatchId: string;
      ops: CanvasOp[];
      canvas: CanvasDocument;
    };
