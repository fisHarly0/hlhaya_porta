import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import type { MemoryCommand } from '@hlhaya-porta/contracts';
import { ApiFault } from './store.js';
import { MemoryService, category } from './memory-service.js';
import { UsageLedger } from './usage-ledger.js';
const id = z.uuid(),
  content = z.string().trim().min(1).max(8000),
  mode = z.enum(['failover', 'aggregation']);
export const memoryCommandInput = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('create'),
    operationId: id.optional(),
    scope: z.enum(['repo', 'global-user', 'session']),
    category,
    content,
  }),
  z.strictObject({ action: z.literal('revise'), id, content }),
  z.strictObject({ action: z.literal('delete'), id }),
  z.strictObject({ action: z.literal('status'), id, status: z.enum(['active', 'stale', 'revoked']) }),
  ...(['import', 'export'] as const).map((action) =>
    z.strictObject({
      action: z.literal(action),
      scope: z.enum(['repo', 'global-user']),
      expectedSha256: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .nullable()
        .optional(),
    }),
  ),
]) satisfies z.ZodType<MemoryCommand>;
export const usageQueryInput = z.strictObject({
  hours: z.coerce.number().int().min(1).max(744).optional(),
  role: z.enum(['planner', 'executor', 'reviewer']).optional(),
  channelId: z.string().min(1).max(300).optional(),
  model: z.string().min(1).max(300).optional(),
});
type Parse = <T>(req: IncomingMessage, s: z.ZodType<T>) => Promise<T>;
export function insightRoutes(memory: MemoryService, usage: UsageLedger, gateway: RelayGateway) {
  const previous = mode.safeParse(usage.mode());
  if (previous.success) gateway.setMode(previous.data);
  return async (req: IncomingMessage, u: URL, parse: Parse) => {
    const p = u.pathname.slice('/api/insights/'.length),
      post = req.method === 'POST',
      get = req.method === 'GET',
      query = Object.fromEntries(u.searchParams);
    if (p === 'memory' && post) {
      const b = await parse(req, z.strictObject({ sessionId: id, command: memoryCommandInput }));
      return memory.act(b.sessionId, b.command);
    }
    if (p === 'memory' && get) {
      const q = z
        .strictObject({
          sessionId: id,
          query: z.string().max(512).optional(),
          includeGlobalUser: z.enum(['true', 'false']).optional(),
        })
        .safeParse(query);
      if (!q.success) throw new ApiFault(400, 'INVALID_REQUEST');
      return memory.view(q.data.sessionId, q.data.query, q.data.includeGlobalUser !== 'false');
    }
    if (p === 'routing' && get) return gateway.routing();
    if (p === 'routing' && post) {
      const v = await parse(req, z.strictObject({ mode }));
      usage.save(v.mode);
      gateway.setMode(v.mode);
      return gateway.routing();
    }
    if (p === 'usage' && get) {
      const q = usageQueryInput.safeParse(query);
      if (!q.success) throw new ApiFault(400, 'INVALID_REQUEST');
      return usage.report(q.data);
    }
    if (p === 'cache-savings' && get) {
      const q = z.strictObject({ days: z.coerce.number().int().min(1).max(365).optional() }).safeParse(query);
      if (!q.success) throw new ApiFault(400, 'INVALID_REQUEST');
      return usage.cacheSavings(q.data.days ?? 90);
    }
    if (p === 'balance' && post) {
      const v = await parse(req, z.strictObject({ channelId: z.string().min(1).max(300) }));
      try {
        return await gateway.balance(v.channelId);
      } catch {
        throw new ApiFault(400, 'BALANCE_UNAVAILABLE');
      }
    }
    throw new ApiFault(404, 'NOT_FOUND');
  };
}
