import type { IncomingMessage } from 'node:http';
import type { z } from 'zod';
import type { CollaborationOverviewRow, NativeStatus } from '@hlhaya-porta/contracts';
import type { NativeLedger } from './native-ledger.js';
import type { NativeService } from './native-service.js';
import type { TeamService } from './team-service.js';
import { teamActionInput, teamSpecInput } from './team-policy.js';
import { ApiFault } from './store.js';
import { deliveryShas } from './team-history.js';
const groups: Record<string, NativeStatus[]> = {
  active: ['ready', 'running'],
  review: ['needs_rework', 'paused', 'stale', 'passed'],
  uncertain: ['submit_uncertain', 'dispatch_uncertain'],
  completed: ['accepted', 'passed'],
  revoked: ['revoked'],
};
type Parse = <T>(req: IncomingMessage, schema: z.ZodType<T>) => Promise<T>;
export async function teamRoute(
  req: IncomingMessage,
  url: URL,
  parse: Parse,
  teams: TeamService,
  native: NativeService,
  ledger: NativeLedger,
) {
  const [, , , name, id, action, run, ...extra] = url.pathname.split('/');
  if (extra.length) throw new ApiFault(404, 'NOT_FOUND');
  if (name === 'overview' && !id && req.method === 'GET') {
    const query = (url.searchParams.get('query') ?? '').trim().toLowerCase(),
      status = url.searchParams.get('status') ?? '',
      workspace = url.searchParams.get('workspaceId') ?? '';
    if (query.length > 256 || workspace.length > 128 || (status && !Object.hasOwn(groups, status)))
      throw new ApiFault(400, 'INVALID_FILTER');
    const rows: CollaborationOverviewRow[] = [];
    const match = (s: string) => !query || s.toLowerCase().includes(query);
    for (const task of ledger.teams.ids()) {
      const row = ledger.teams.get(task),
        workspaceIds = Object.values(row.roots);
      const history = ledger.teams.runs(task).flatMap((l) => {
        const child = ledger.get(l.task);
        return deliveryShas(child).map((sha) => ({
          workspaceId: l.workspace,
          role: l.role,
          runId: l.task,
          sha,
          specRev: l.rev,
        }));
      });
      if (
        (workspace && !workspaceIds.includes(workspace)) ||
        !match([row.spec.title, row.spec.instruction, task, ...history.map((h) => h.sha)].join(' '))
      )
        continue;
      const card = await teams.detail(task);
      rows.push({
        id: task,
        kind: 'team',
        pendingSettlement: card.runs.some((r) => r.pendingSettlement),
        title: row.spec.title,
        sessionId: row.spec.sessionId,
        workspaceIds,
        status: card.status,
        deliveries: history,
      });
    }
    for (const id of ledger.ids()) {
      if (ledger.teams.link(id)) continue;
      const row = ledger.get(id);
      if (
        (workspace && row.workspaceKey !== workspace) ||
        !match([id, row.spec.instruction, ...row.deliveries.map((d) => d.deliveryCommit)].join(' '))
      )
        continue;
      const task = await native.detail(id);
      rows.push({
        id,
        kind: 'single',
        pendingSettlement: row.attempts.some(
          (a) => a.held && ['dispatch_uncertain', 'submit_uncertain'].includes(a.status),
        ),
        title: row.spec.instruction,
        sessionId: row.spec.sessionId,
        status: task.status,
        workspaceIds: [row.workspaceKey],
        deliveries: task.deliveries.map((d) => ({
          workspaceId: row.workspaceKey,
          sha: d.deliveryCommit,
          specRev: d.specRev,
        })),
      });
    }
    return rows.filter(
      (r) => !status || (status === 'uncertain' && r.pendingSettlement) || groups[status]!.includes(r.status),
    );
  }
  if (name === 'teams') {
    if (!id && req.method === 'POST') return teams.create(await parse(req, teamSpecInput));
    if (id && !action && req.method === 'GET') return teams.detail(id);
    if (id && action === 'actions' && !run && req.method === 'POST')
      return teams.act(id, await parse(req, teamActionInput));
    if (id && action === 'delivery' && run && req.method === 'GET')
      return teams.delivery(id, run, url.searchParams.get('sha') ?? undefined);
  }
  throw new ApiFault(404, 'NOT_FOUND');
}
