import { isAbsolute } from 'node:path';
import { z } from 'zod';
import { category } from './memory-service.js';
import { canvasOpSchema } from './canvas-store.js';

const limit = z.int().min(1).max(50).optional();
const query = z.string().max(512).optional();
const empty = z.strictObject({});
const sessionId = z.uuid().optional();
const relativePath = z.string().min(1).max(1024).refine(value =>
  !value.includes('\\') && !value.includes(':') && !/[\x00-\x1f]/u.test(value) &&
  value.split('/').every(part => part && part !== '.' && part !== '..'));
export const mcpOpen = z.strictObject({
  workspace: z.string().min(1).max(4096).refine(value => isAbsolute(value) && !value.includes('\0')).optional(),
});
export const mcpClose = z.strictObject({bindingId:z.uuid()});
export const inputs = {
  porta_overview: empty,
  porta_list_profiles: empty,
  porta_apply_profile: z.strictObject({name:z.string().trim().min(1).max(64),previewId:z.uuid().optional()}),
  porta_memory_search: z.strictObject({query,sessionId,includeGlobalUser:z.boolean().optional(),limit}),
  porta_memory_write: z.strictObject({scope:z.enum(['repo','session','global-user']),category,
    content:z.string().trim().min(1).max(8000),operationId:z.uuid(),sessionId}),
  porta_git_saves: z.strictObject({limit,cursor:z.string().min(1).max(4096).optional()}),
  porta_file_ledger: z.strictObject({relativePath:relativePath.optional(),limit}),
  porta_workspace_aoci: empty,
  porta_schedules_pending: z.strictObject({limit}),
  porta_session_summaries: z.strictObject({query,limit}),
  porta_canvas_read: z.strictObject({summaryOnly:z.boolean().optional()}),
  porta_canvas_apply: z.strictObject({
    baseRevision:z.number().int().positive().optional(),
    opBatchId:z.string().trim().min(1).max(160),
    ops:z.array(canvasOpSchema).min(1).max(500),
  }),
};
export const mcpCall = z.strictObject({
  bindingId:z.uuid(), tool:z.enum(Object.keys(inputs) as [keyof typeof inputs,...Array<keyof typeof inputs>]),
  args:z.record(z.string(), z.unknown()),
});
