import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import { ApiFault, Store } from './store.js';
import { Runs } from './runs.js';
const queue = z.strictObject({
  clientTurnId: z.uuid(),
  text: z.string().min(1).max(256000),
  sendNow: z.boolean().default(false),
  expectedRunId:z.uuid().optional(),
});
const decision = z.strictObject({ approve: z.boolean() });
type Parse = <T>(req: IncomingMessage, schema: z.ZodType<T>) => Promise<T>;
export async function workflowRoute(
  req: IncomingMessage,
  url: URL,
  store: Store,
  runs: Runs,
  busFor: (id: string) => CapabilityBus | undefined,
  parse: Parse,
) {
  const [, api, resource, id, action, entry, operation, ...extra] = url.pathname.split('/');
  if (api !== 'api' || !id || extra.length) return;
  if (resource === 'approvals' && !entry) {
    if (req.method === 'GET' && !action) return { status: 200, data: store.workflow.approval(id) };
    if (req.method === 'POST' && action === 'decision')
      return { status: 200, data: runs.loop.decision(id, (await parse(req, decision)).approve) };
  }
  if (resource !== 'sessions') return;
  if (action === 'queue') {
    store.session(id);
    if (!entry && req.method === 'GET') return { status: 200, data: store.workflow.list(id) };
    if (!entry && req.method === 'POST') {
      const q = await parse(req, queue);
      const active = store.session(id).activeRunId;
      const target = q.expectedRunId ?? (active && store.run(active).engine === 'codex-app-server' ? active : undefined);
      const result = store.write(() => {
        const item = store.workflow.enqueue(id, q.clientTurnId, q.text, q.sendNow);
        if (target) {
          store.workflow.bindQueuedEngine(id, item.id, target);
          store.workflow.holdEntry(id, item.id);
        }
        return item;
      });
      if (q.sendNow && q.expectedRunId) await runs.engines?.steer(id, result.id, q.expectedRunId);
      runs.pump(id);
      return { status: 200, data: store.workflow.actionRead(id, result.id) };
    }
    if (
      entry &&
      req.method === 'POST' &&
      (operation === 'resume' || operation === 'send-now' || operation === 'remove')
    ) {
      if(operation==='send-now'){
        const q=await parse(req,z.strictObject({expectedRunId:z.uuid().optional()}));
        const active=store.session(id).activeRunId;
        if(q.expectedRunId || (active && store.run(active).engine==='codex-app-server')){
          if(q.expectedRunId || active) store.workflow.bindQueuedEngine(id,entry,(q.expectedRunId??active)!);
          store.workflow.holdEntry(id,entry);
          if(q.expectedRunId){await runs.engines?.steer(id,entry,q.expectedRunId);runs.pump(id);}
          return {status:200,data:store.workflow.actionRead(id,entry)};
        }
      }
      store.workflow.action(id, entry, operation);
      runs.pump(id);
      return { status: 200, data: store.workflow.actionRead(id, entry) };
    }
  }
  if (action === 'git' && req.method === 'GET') {
    const bus = busFor(id);
    if (!bus) throw new ApiFault(403, 'WORKSPACE_NOT_AUTHORIZED');
    if (entry === 'history' && !operation) {
      const limit = z.coerce
        .number()
        .int()
        .min(1)
        .max(100)
        .safeParse(url.searchParams.get('limit') ?? 50);
      if (!limit.success) throw new ApiFault(400, 'INVALID_PAGE');
      return {
        status: 200,
        data: await bus.git.history(limit.data, url.searchParams.get('cursor') ?? undefined),
      };
    }
    if (entry === 'commits' && operation) return { status: 200, data: await bus.git.detail(operation) };
  }
}
