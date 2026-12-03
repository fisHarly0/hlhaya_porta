import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { z } from 'zod';
import { deliverySnapshot, ManagedExecutors, type CapabilityBus } from '@hlhaya-porta/capability-bus';
import type { NativeTaskSpec, NativeTaskAction, NativeCatalog, NativeStatus } from '@hlhaya-porta/contracts';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { LocalMediaAdapter } from '@hlhaya-porta/media-channels';
import { NativeExecution } from './native-execute.js';
import { recoveryEvidence } from './native-recovery.js';
import { TeamService } from './team-service.js';
import { teamRoute } from './team-routes.js';
import type { NewLink } from './team-ledger.js';
import { NativeLedger, demand, sha, type Attempt, type TaskRow } from './native-ledger.js';
import { nativeSpecInput, nativeActionInput } from './native-policy.js';
import { workspaceId } from './file-ledger.js';
import { ApiFault } from './store.js';
const unknown = (a: Attempt) => a.held && ['dispatch_uncertain', 'submit_uncertain'].includes(a.status);
const reason = (e: unknown) => {
  const code = (e as { code?: unknown })?.code ?? (e instanceof Error ? e.message : '');
  return typeof code === 'string' && /^[A-Z][A-Z_0-9]{1,79}$/.test(code) ? code : 'EXECUTION_FAILED';
};
type Parse = <T>(req: IncomingMessage, schema: z.ZodType<T>) => Promise<T>;
async function taskBaseline(bus: CapabilityBus, spec: NativeTaskSpec) {
  if (spec.contractPaths.length) return deliverySnapshot(bus, null, spec.contractPaths);
  // 媒体授权只涉及已选资产，读取 Git 锚点即可，无需读取工作区文件正文。
  const { headSha } = await bus.git.history(1);
  demand(headSha, 'GIT_HEAD_REQUIRED');
  return {
    baseCommit: headSha,
    deliveryCommit: headSha,
    contractHash: sha('[]'),
    worktreeHash: workspaceId(bus),
  };
}
export class NativeService {
  readonly teams: TeamService;
  private pool = new ManagedExecutors();
  private active = new Map<string, { cancel: AbortController; done: Promise<void> }>();
  private execute: NativeExecution;
  private closing = false;
  private requested = new Set<string>();
  constructor(
    private db: NativeLedger,
    private gateway: RelayGateway,
    private media: LocalMediaAdapter,
    private busFor: (sessionId: string) => CapabilityBus | undefined,
    record?: (
      t: import('@hlhaya-porta/contracts').RelayAttemptTelemetry,
      role: 'executor' | 'reviewer',
    ) => void,
    private engines?:import('./engine-service.js').Engines,
  ) {
    this.teams = new TeamService(db, this, busFor);
    this.execute = new NativeExecution(db, gateway, media, record,engines);
    for (const id of db.ids()) {
      const row = db.get(id);
      if (!row.attempts.some((a) => a.held || a.status === 'processing') && row.status !== 'running')
        continue;
      db.change(id, (r, log) => {
        for (const a of r.attempts) {
          if (a.held) {
            a.status =
              a.crossed && ['image', 'video'].includes(a.capability)
                ? 'submit_uncertain'
                : 'dispatch_uncertain';
            if (a.mediaJob) a.mediaJob.status = 'submit_uncertain';
            log('recovery_hold', recoveryEvidence(a, this.busFor(r.spec.sessionId)), a);
          } else if (a.status === 'processing') {
            a.status = 'interrupted';
            log('local_delivery_interrupted', {}, a);
          }
        }
        const pending = r.attempts.find(unknown);
        r.status = r.revoked
          ? 'revoked'
          : pending?.boundSpecRev === r.specRev
            ? (pending.status as NativeStatus)
            : 'paused';
        if (!pending || pending.boundSpecRev === r.specRev) r.reason = 'DAEMON_RESTART';
      });
    }
  }
  private bus(session: string, key?: string) {
    const bus = this.busFor(session);
    demand(bus && (!key || workspaceId(bus) === key), 'WORKSPACE_GRANT_REQUIRED');
    return bus;
  }
  catalog(session: string): NativeCatalog {
    const bus = this.bus(session);
    const text = this.gateway
      .catalog()
      .flatMap(({ channelId, model }) =>
        (['code', 'review'] as const).map((capability) => ({ channelId, model, capability })),
      );
    if(this.engines?.config) text.push({channelId:'codex-app-server',model:this.engines.config.model,capability:'code'});
    return { targets: [...text, ...this.media.catalog()], checks: bus.checkProfiles().map((p) => p.id) };
  }
  validatePolicy(spec: NativeTaskSpec) {
    const now = Date.now();
    demand(
      Date.parse(spec.expiresAt) > now && Date.parse(spec.expiresAt) <= now + 31 * 86400000,
      'INVALID_EXPIRY',
    );
    const catalog = this.catalog(spec.sessionId);
    demand(
      spec.checks.every((c) => catalog.checks.includes(c)),
      'CHECK_DENIED',
    );
    return spec.steps.map((s) =>
      s.targets.map((t) => {
        demand(
          catalog.targets.some(
            (item) =>
              item.capability === s.capability && item.channelId === t.channelId && item.model === t.model,
          ),
          'TARGET_DENIED',
        );
        if(t.channelId==='codex-app-server'){
          demand(s.capability==='code' && t.billingFingerprint && t.model===this.engines?.config?.model,'TARGET_DENIED');
          return t.model;
        }
        return (['image', 'video'].includes(s.capability) ? this.media : this.gateway).resolvePin(
          t.channelId,
          t.model,
        );
      }),
    );
  }
  async create(spec: NativeTaskSpec, link?: NewLink) {
    const pins = this.validatePolicy(spec),
      bus = this.bus(spec.sessionId);
    const base = await taskBaseline(bus, spec);
    return this.db.view(this.db.create(spec, workspaceId(bus), base, pins, link));
  }
  async detail(id: string) {
    const r = this.db.get(id),
      delivery = r.deliveries.at(-1);
    if (delivery && (r.status === 'passed' || r.status === 'accepted')) {
      let valid = false;
      try {
        const bound = await deliverySnapshot(
          this.bus(r.spec.sessionId, r.workspaceKey),
          delivery.baseCommit,
          r.spec.contractPaths,
        );
        valid =
          r.specRev === delivery.specRev &&
          bound.deliveryCommit === delivery.deliveryCommit &&
          bound.contractHash === delivery.contractSha256 &&
          bound.worktreeHash === delivery.workspaceSha256;
      } catch {
        /* 已删除或失去授权的工作区无法证明旧交付仍有效。 */
      }
      if (!valid)
        this.db.change(id, (current, log) => {
          if (
            current.specRev === r.specRev &&
            current.deliveries.at(-1)?.attemptId === delivery.attemptId &&
            ['passed', 'accepted'].includes(current.status)
          ) {
            current.status = 'stale';
            current.reason = 'DELIVERY_CHANGED';
            log('delivery_invalidated', { attemptId: delivery.attemptId });
          }
        });
    }
    return this.db.view(id);
  }
  async act(id: string, op: NativeTaskAction) {
    const initial = this.db.get(id);
    demand(initial.specRev === op.specRev, 'STALE_POLICY');
    if (op.kind === 'query') {
      const a = initial.attempts.find(unknown);
      demand(a && ['image', 'video'].includes(a.capability), 'NO_QUERYABLE_JOB');
      const s = initial.revisions[a.boundSpecRev - (initial.initialSpecRev ?? 1)]!.steps.find(
        (x) => x.id === a.stepId,
      )!;
      const receipt = await this.media.lookup(
        a.target.channelId,
        a.idempotencyKey,
        a.remoteTaskId,
        undefined,
        {
          kind: s.capability === 'image' ? 'image' : 'video',
          channelId: a.target.channelId,
          prompt: '',
          model: a.upstreamModel,
          idempotencyKey: a.idempotencyKey,
          params:
            s.capability === 'image'
              ? { width: s.width, height: s.height, count: 1 }
              : { durationSec: s.seconds },
        },
      );
      if (this.db.get(id).attempts.find((x) => x.id === a.id)?.held)
        this.execute.mediaReceipt(id, a.id, receipt);
      if (this.db.get(id).status === 'running') this.schedule(id);
      return this.detail(id);
    }
    if (op.kind === 'accept') await this.detail(id);
    const pins = op.kind === 'revise' ? this.validatePolicy(op.spec) : undefined;
    const base =
      op.kind === 'revise'
        ? await taskBaseline(this.bus(initial.spec.sessionId, initial.workspaceKey), op.spec)
        : undefined;
    const schedule = this.db.change(id, (r, log) => {
      demand(r.specRev === op.specRev, 'STALE_POLICY');
      if (op.kind === 'revoke') {
        r.revoked = true;
        r.status = 'revoked';
        r.epoch = randomUUID();
        log('authorization_revoked', { specRev: r.specRev });
        return false;
      }
      if (op.kind === 'reconcile') {
        const a = r.attempts.find(unknown);
        demand(a, 'NO_UNCERTAIN_ATTEMPT');
        this.db.settle(r, a, true);
        a.status = 'reconciled';
        r.status = r.revoked ? 'revoked' : 'paused';
        r.reason = 'SETTLED_AT_UPPER_BOUND';
        log('user_settlement', { basis: op.reason, upperBound: 1 }, a);
        return false;
      }
      demand(!r.revoked, 'REVOKED');
      if (op.kind === 'revise') {
        demand(
          op.spec.sessionId === r.spec.sessionId &&
            op.spec.requestId === r.spec.requestId &&
            op.spec.maxCalls >= r.budget.held + r.budget.spent,
          'INVALID_REVISION',
        );
        r.specRev++;
        r.revisions.push(op.spec);
        r.spec = op.spec;
        r.epoch = randomUUID();
        r.round++;
        r.next = r.candidate = 0;
        r.base = base!;
        r.pins = pins!;
        r.budget.limit = op.spec.maxCalls;
        r.status = 'paused';
        r.reason = 'ACK_REQUIRED';
        log('policy_revised', { specRev: r.specRev, hash: sha(JSON.stringify(op.spec)) });
        return false;
      }
      if (op.kind === 'ack') {
        r.ackSpecRev[op.role] = r.specRev;
        log('revision_ack', { role: op.role, specRev: r.specRev });
        return false;
      }
      if (op.kind === 'accept') {
        demand(r.status === 'passed', 'DELIVERY_NOT_CURRENT');
        r.status = 'accepted';
        log('user_accepted', { specRev: r.specRev });
        return false;
      }
      if (r.status === 'running') return false;
      demand(!r.attempts.some((a) => a.held), 'UNCERTAIN_HOLD');
      demand(
        !r.attempts.some(
          (a) => a.boundSpecRev === r.specRev && a.round === r.round && a.status === 'reconciled',
        ),
        'NEW_AUTHORIZATION_REQUIRED',
      );
      demand(r.ackSpecRev.executor === r.specRev && r.ackSpecRev.reviewer === r.specRev, 'ACK_REQUIRED');
      if (op.kind === 'rework') {
        demand(['needs_rework', 'stale'].includes(r.status), 'INVALID_TASK_STATE');
        if (op.feedbackAttemptId) {
          const source = r.attempts.findLast(
            (a) => a.capability === 'code' && a.boundSpecRev === r.specRev && a.round === r.round,
          );
          demand(
            source?.id === op.feedbackAttemptId && source.files && source.status === 'completed',
            'STALE_FEEDBACK',
          );
          r.feedback = { attemptId: source.id, round: r.round + 1, reason: r.reason ?? '' };
          log(
            'rework_material_approved',
            {
              policyRev: r.specRev,
              sourceAttempt: source.id,
              targets: r.spec.steps[0]!.targets,
              files: source.files.map((f) => ({ path: f.relativePath, sha256: f.afterSha256 })),
              reasonHash: sha(r.feedback.reason),
            },
            source,
          );
        }
        r.round++;
        r.next = r.candidate = 0;
      } else
        demand(['ready', 'paused'].includes(r.status) && r.next < r.spec.steps.length, 'INVALID_TASK_STATE');
      r.status = 'running';
      r.reason = undefined;
      log('execution_requested', { round: r.round, specRev: r.specRev });
      return true;
    });
    if (op.kind === 'revoke' || op.kind === 'revise') this.active.get(id)?.cancel.abort();
    if (schedule) this.schedule(id);
    return this.db.view(id);
  }
  private schedule(id: string) {
    if (this.closing) return;
    if (this.active.has(id)) {
      this.requested.add(id);
      return;
    }
    const cancel = new AbortController();
    const done = this.drive(id, cancel.signal)
      .catch(() => {
        /* audit/storage failure blocks further dispatch */
      })
      .finally(() => {
        this.active.delete(id);
        if (this.requested.delete(id) && !this.closing && this.db.get(id).status === 'running')
          this.schedule(id);
      });
    this.active.set(id, { cancel, done });
  }
  private async drive(id: string, signal: AbortSignal) {
    while (!signal.aborted && !this.closing && this.db.get(id).status === 'running') {
      let slot: Attempt | undefined;
      try {
        const r = this.db.get(id),
          bus = this.bus(r.spec.sessionId, r.workspaceKey);
        slot = this.db.change(id, (row, log) => {
          const s = row.spec.steps[row.next]!;
          const a = this.db.reserve(row, s.targets[row.candidate]!);
          log(
            'launching',
            {
              instance: a.instanceId,
              childRun: a.childRunId,
              attempt: a.attempt,
              policyRev: a.boundSpecRev,
              worktree: row.workspaceKey,
              expiresAt: row.spec.expiresAt,
              idempotencyKey: a.idempotencyKey,
              target: a.target,
            },
            a,
          );
          return a;
        });
        const a = slot;
        await this.pool.run({
          instanceId: a.instanceId,
          attemptId: a.id,
          workspace: bus.workspace,
          signal,
          onReady: async (owner) => {
            this.db.change(id, (row, log) => {
              demand(!row.revoked && row.epoch === a.epoch && this.pool.owns(owner), 'OWNER_MISMATCH');
              const saved = row.attempts.find((x) => x.id === a.id)!;
              saved.owner = { ...owner };
              saved.status = 'registered';
              log('worker_registered', { ...owner }, saved);
            });
          },
          authorize: async (owner, inner) => {
            demand(
              this.pool.owns(owner) &&
                owner.attemptId === a.id &&
                owner.instanceId === a.instanceId &&
                owner.workspaceIdentity === bus.workspace.identity,
              'OWNER_MISMATCH',
            );
            return this.execute.run(id, a, bus, inner);
          },
        });
      } catch (e) {
        const code = reason(e);
        try {
          this.db.change(id, (row, log) => {
            const a = row.attempts.find((x) => x.id === slot?.id);
            if (a && a.held && a.crossed) {
              a.status = ['image', 'video'].includes(a.capability)
                ? 'submit_uncertain'
                : 'dispatch_uncertain';
              a.reason = code;
              if (!row.revoked && row.specRev === a.boundSpecRev) row.status = a.status as NativeStatus;
            } else {
              if (a) {
                this.db.settle(row, a, false);
                if (a.status !== 'completed') a.status = 'rejected';
                a.reason = code;
              }
              if (!row.revoked && (!a || row.specRev === a.boundSpecRev)) row.status = 'paused';
            }
            if (!row.revoked && (!a || a.boundSpecRev === row.specRev)) row.reason = code;
            log('execution_stopped', { reason: code, held: a?.held ?? false }, a);
          });
        } catch {
          this.db.stopWithoutAudit(id, slot?.id);
        }
        return;
      }
    }
  }
  async route(req: IncomingMessage, url: URL, parse: Parse) {
    const [, api, name, resource, id, last, extra] = url.pathname.split('/');
    if (api === 'api' && name === 'collaboration' && ['teams', 'overview'].includes(resource ?? ''))
      return teamRoute(req, url, parse, this.teams, this, this.db);
    if (api !== 'api' || name !== 'collaboration' || extra !== undefined)
      throw new ApiFault(404, 'NOT_FOUND');
    if (resource === 'catalog' && !id && req.method === 'GET')
      return this.catalog(url.searchParams.get('sessionId') ?? '');
    if (resource === 'tasks') {
      if (id && this.db.teams.link(id)) throw new ApiFault(403, 'TEAM_SCOPE_REQUIRED');
      if (!id && req.method === 'POST') return this.create(await parse(req, nativeSpecInput));
      if (!id && req.method === 'GET') {
        const session = url.searchParams.get('sessionId') ?? '';
        this.bus(session);
        return Promise.all(
          this.db
            .ids(session)
            .filter((i) => !this.db.teams.link(i))
            .map((i) => this.detail(i)),
        );
      }
      if (id && !last && req.method === 'GET') return this.detail(id);
      if (id && last === 'actions' && req.method === 'POST')
        return this.act(id, await parse(req, nativeActionInput));
    }
    throw new ApiFault(404, 'NOT_FOUND');
  }
  async close() {
    this.closing = true;
    for (const { cancel } of this.active.values()) cancel.abort();
    await this.pool.close();
    await Promise.allSettled([...this.active.values()].map((x) => x.done));
  }
}
