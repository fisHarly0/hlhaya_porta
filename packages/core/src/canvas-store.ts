import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type {
  CanvasApplyRequest,
  CanvasApplyResponse,
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  CanvasOp,
  CanvasStreamEvent,
  CanvasViewport,
} from '@hlhaya-porta/contracts';
import { ApiFault } from './store.js';
import { applyCanvasOperations, CanvasOpFault } from './canvas-ops.js';

const nodeKindEnum = z.enum([
  'text-card',
  'image-card',
  'video-card',
  'generator-card',
  'persona-card',
  'comfy-recipe-card',
  'artifact-card',
  'group',
]);
const portKindEnum = z.enum(['prompt', 'image', 'video', 'persona', 'workflow']);
const idStr = z.string().trim().min(1).max(160);
const finNum = z.number().finite();

export const canvasNodeSchema = z.strictObject({
  id: idStr,
  kind: nodeKindEnum,
  x: finNum,
  y: finNum,
  width: finNum.positive(),
  height: finNum.positive(),
  zIndex: z.number().int(),
  parentId: idStr.optional(),
  locked: z.boolean().optional(),
  label: z.string().max(240).optional(),
  data: z.record(z.string().max(120), z.unknown()),
});

export const canvasEdgeSchema = z.strictObject({
  id: idStr,
  sourceNodeId: idStr,
  sourcePort: portKindEnum,
  targetNodeId: idStr,
  targetPort: portKindEnum,
});

export const canvasViewportSchema = z.strictObject({
  panX: finNum,
  panY: finNum,
  zoom: finNum.positive(),
});

export const canvasOpSchema: z.ZodType<CanvasOp> = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('add_node'), node: canvasNodeSchema }),
  z.strictObject({
    type: z.literal('move_nodes'),
    moves: z.array(z.strictObject({ id: idStr, x: finNum, y: finNum })).min(1).max(500),
  }),
  z.strictObject({
    type: z.literal('resize_node'),
    id: idStr,
    width: finNum.positive(),
    height: finNum.positive(),
    x: finNum.optional(),
    y: finNum.optional(),
  }),
  z.strictObject({
    type: z.literal('update_node_data'),
    id: idStr,
    label: z.string().max(240).optional(),
    locked: z.boolean().optional(),
    zIndex: z.number().int().optional(),
    parentId: idStr.nullable().optional(),
    patch: z.record(z.string().max(120), z.unknown()),
  }),
  z.strictObject({ type: z.literal('delete_nodes'), nodeIds: z.array(idStr).min(1).max(500) }),
  z.strictObject({ type: z.literal('connect_edge'), edge: canvasEdgeSchema }),
  z.strictObject({ type: z.literal('disconnect_edge'), edgeId: idStr }),
  z.strictObject({
    type: z.literal('group_nodes'),
    groupId: idStr,
    nodeIds: z.array(idStr).min(1).max(500),
    label: z.string().max(240).optional(),
    bounds: z
      .strictObject({ x: finNum, y: finNum, width: finNum.positive(), height: finNum.positive() })
      .optional(),
  }),
  z.strictObject({ type: z.literal('ungroup_nodes'), groupId: idStr }),
  z.strictObject({
    type: z.literal('align_nodes'),
    nodeIds: z.array(idStr).min(2).max(500),
    mode: z.enum([
      'left',
      'center-x',
      'right',
      'top',
      'center-y',
      'bottom',
      'distribute-h',
      'distribute-v',
    ]),
  }),
  z.strictObject({
    type: z.literal('z_order'),
    nodeIds: z.array(idStr).min(1).max(500),
    action: z.enum(['front', 'back', 'forward', 'backward']),
  }),
  z.strictObject({ type: z.literal('set_viewport'), viewport: canvasViewportSchema }),
  z.strictObject({ type: z.literal('clear_canvas') }),
]);

export const canvasApplyInputSchema = z.strictObject({
  sessionId: z.uuid().optional(),
  workspaceId: z.string().min(1).max(160).optional(),
  baseRevision: z.number().int().positive().optional(),
  opBatchId: idStr,
  actor: z.enum(['user', 'mcp', 'agent']),
  ops: z.array(canvasOpSchema).min(1).max(500),
});

function sanitizeSummaryData(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (typeof v === 'string' && (v.startsWith('data:') || v.length > 512)) {
      out[k] = v.startsWith('data:') ? '[data-url-omitted]' : v.slice(0, 512) + '…';
    } else {
      out[k] = v;
    }
  }
  return out;
}

export class CanvasStore {
  private readonly listeners = new Map<string, Set<(ev: CanvasStreamEvent) => void>>();

  constructor(private readonly db: DatabaseSync) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS studio_canvases (
        workspace_id TEXT PRIMARY KEY,
        revision INTEGER NOT NULL DEFAULT 1,
        viewport_json TEXT NOT NULL,
        nodes_json TEXT NOT NULL,
        edges_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS studio_canvas_ops_log (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        workspace_id TEXT NOT NULL,
        revision INTEGER NOT NULL,
        actor TEXT NOT NULL,
        op_batch_id TEXT NOT NULL,
        ops_json TEXT NOT NULL,
        inverse_ops_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE(workspace_id, op_batch_id)
      );
      CREATE INDEX IF NOT EXISTS idx_canvas_ops_ws_rev
        ON studio_canvas_ops_log(workspace_id, revision DESC);
    `);
  }

  private ensureRow(workspaceId: string): CanvasDocument {
    const row = this.db
      .prepare(
        `SELECT revision, viewport_json, nodes_json, edges_json, updated_at
         FROM studio_canvases WHERE workspace_id = ?`,
      )
      .get(workspaceId) as
      | {
          revision: number;
          viewport_json: string;
          nodes_json: string;
          edges_json: string;
          updated_at: string;
        }
      | undefined;
    if (row) {
      return {
        workspaceId,
        revision: Number(row.revision),
        viewport: JSON.parse(row.viewport_json) as CanvasViewport,
        nodes: JSON.parse(row.nodes_json) as CanvasNode[],
        edges: JSON.parse(row.edges_json) as CanvasEdge[],
        updatedAt: row.updated_at,
      };
    }
    const now = new Date().toISOString();
    const defaultVp: CanvasViewport = { panX: 0, panY: 0, zoom: 1 };
    this.db
      .prepare(
        `INSERT OR IGNORE INTO studio_canvases
         (workspace_id, revision, viewport_json, nodes_json, edges_json, updated_at)
         VALUES (?, 1, ?, '[]', '[]', ?)`,
      )
      .run(workspaceId, JSON.stringify(defaultVp), now);
    return {
      workspaceId,
      revision: 1,
      viewport: defaultVp,
      nodes: [],
      edges: [],
      updatedAt: now,
    };
  }

  readCanvas(workspaceId: string, summaryOnly = false): CanvasDocument {
    const doc = this.ensureRow(workspaceId);
    if (!summaryOnly) return doc;
    return {
      ...doc,
      nodes: doc.nodes.map((n) => ({ ...n, data: sanitizeSummaryData(n.data) })),
    };
  }

  applyOps(
    workspaceId: string,
    req: Omit<CanvasApplyRequest, 'sessionId' | 'workspaceId'>,
  ): CanvasApplyResponse {
    this.db.exec('BEGIN IMMEDIATE');
    let committed = false;
    try {
      const current = this.ensureRow(workspaceId);
      const dup = this.db
        .prepare(
          `SELECT revision, inverse_ops_json FROM studio_canvas_ops_log
           WHERE workspace_id = ? AND op_batch_id = ?`,
        )
        .get(workspaceId, req.opBatchId) as
        | { revision: number; inverse_ops_json: string }
        | undefined;
      if (dup) {
        this.db.exec('COMMIT');
        committed = true;
        return {
          revision: Number(dup.revision),
          deduplicated: true,
          appliedCount: 0,
          inverseOps: JSON.parse(dup.inverse_ops_json) as CanvasOp[],
          canvas: current,
        };
      }

      if (req.baseRevision !== undefined && req.baseRevision !== current.revision) {
        throw new ApiFault(409, 'CANVAS_REVISION_CONFLICT');
      }

      let computed: ReturnType<typeof applyCanvasOperations>;
      try {
        computed = applyCanvasOperations(current, req.ops);
      } catch (e) {
        if (e instanceof CanvasOpFault) {
          throw new ApiFault(400, e.code);
        }
        throw e;
      }

      const { nextDoc, inverseOps } = computed;
      this.db
        .prepare(
          `UPDATE studio_canvases
           SET revision = ?, viewport_json = ?, nodes_json = ?, edges_json = ?, updated_at = ?
           WHERE workspace_id = ?`,
        )
        .run(
          nextDoc.revision,
          JSON.stringify(nextDoc.viewport),
          JSON.stringify(nextDoc.nodes),
          JSON.stringify(nextDoc.edges),
          nextDoc.updatedAt,
          workspaceId,
        );

      this.db
        .prepare(
          `INSERT INTO studio_canvas_ops_log
           (workspace_id, revision, actor, op_batch_id, ops_json, inverse_ops_json, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          workspaceId,
          nextDoc.revision,
          req.actor,
          req.opBatchId,
          JSON.stringify(req.ops),
          JSON.stringify(inverseOps),
          nextDoc.updatedAt,
        );

      this.db.exec('COMMIT');
      committed = true;

      this.emit(workspaceId, {
        type: 'canvas.updated',
        workspaceId,
        revision: nextDoc.revision,
        actor: req.actor,
        opBatchId: req.opBatchId,
        ops: req.ops,
        canvas: nextDoc,
      });

      return {
        revision: nextDoc.revision,
        appliedCount: req.ops.length,
        inverseOps,
        canvas: nextDoc,
      };
    } catch (e) {
      if (!committed) {
        try {
          this.db.exec('ROLLBACK');
        } catch {
          // ignore rollback error
        }
      }
      throw e;
    }
  }

  subscribe(workspaceId: string, fn: (ev: CanvasStreamEvent) => void): () => void {
    let set = this.listeners.get(workspaceId);
    if (!set) {
      set = new Set();
      this.listeners.set(workspaceId, set);
    }
    set.add(fn);
    return () => {
      const cur = this.listeners.get(workspaceId);
      if (!cur) return;
      cur.delete(fn);
      if (cur.size === 0) this.listeners.delete(workspaceId);
    };
  }

  private emit(workspaceId: string, ev: CanvasStreamEvent): void {
    const subs = this.listeners.get(workspaceId);
    if (!subs) return;
    for (const fn of [...subs]) {
      try {
        fn(ev);
      } catch {
        // isolate subscriber error
      }
    }
  }
}
