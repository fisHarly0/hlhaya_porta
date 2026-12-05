import { z } from 'zod';

const idStr = z.string().trim().min(1).max(160);
const finNum = z.number().finite();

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

const canvasNodeMcpSchema = z.strictObject({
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

const canvasEdgeMcpSchema = z.strictObject({
  id: idStr,
  sourceNodeId: idStr,
  sourcePort: portKindEnum,
  targetNodeId: idStr,
  targetPort: portKindEnum,
});

const canvasViewportMcpSchema = z.strictObject({
  panX: finNum,
  panY: finNum,
  zoom: finNum.positive(),
});

export const mcpCanvasOpSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('add_node'), node: canvasNodeMcpSchema }),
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
  z.strictObject({ type: z.literal('connect_edge'), edge: canvasEdgeMcpSchema }),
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
  z.strictObject({ type: z.literal('set_viewport'), viewport: canvasViewportMcpSchema }),
  z.strictObject({ type: z.literal('clear_canvas') }),
]);

export const mcpCanvasReadShape = {
  summaryOnly: z.boolean().optional(),
};

export const mcpCanvasApplyShape = {
  baseRevision: z.number().int().positive().optional(),
  opBatchId: idStr,
  ops: z.array(mcpCanvasOpSchema).min(1).max(500),
};
