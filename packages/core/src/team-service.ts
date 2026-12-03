import { randomUUID } from 'node:crypto';
import { assertTeamClean, teamConflicts, type CapabilityBus } from '@hlhaya-porta/capability-bus';
import type {
  TeamSpec,
  TeamAction,
  TeamRole,
  TeamCard,
  TeamRun,
  NativeTaskSpec,
  NativeStatus,
  CollaborationOverviewRow,
} from '@hlhaya-porta/contracts';
import { NativeLedger, demand } from './native-ledger.js';
import type { NativeService } from './native-service.js';
import { workspaceId } from './file-ledger.js';
import { roles, type TeamRow, type TeamLink } from './team-ledger.js';
import { ApiFault } from './store.js';
import { deliveryShas } from './team-history.js';
export class TeamService {
  constructor(
    private ledger: NativeLedger,
    private native: NativeService,
    private busFor: (id: string) => CapabilityBus | undefined,
  ) {}
  private bus(id: string, expected?: string) {
    const bus = this.busFor(id);
    demand(bus && (!expected || workspaceId(bus) === expected), 'WORKSPACE_GRANT_REQUIRED');
    return bus;
  }
  private async validate(spec: TeamSpec) {
    this.bus(spec.sessionId);
    demand(
      Date.parse(spec.expiresAt) > Date.now() && Date.parse(spec.expiresAt) <= Date.now() + 31 * 86400000,
      'INVALID_EXPIRY',
    );
    const roots = {} as Record<TeamRole, string>;
    for (const role of roles) {
      const slot = spec.slots[role],
        bus = this.bus(slot.sessionId);
      demand(slot.reviewer.channelId!=='codex-app-server' && (role==='engineering'||slot.writer.channelId!=='codex-app-server'),'TARGET_DENIED');
      await bus.workspace.verify();
      roots[role] = workspaceId(bus);
      this.native.validatePolicy(this.childSpec(spec, role));
    }
    demand(roots.engineering !== roots.ui, 'DISTINCT_WORKTREES_REQUIRED');
    teamConflicts(spec.slots, spec.owners);
    return roots;
  }
  private childSpec(spec: TeamSpec, role: TeamRole, requestId = randomUUID()): NativeTaskSpec {
    const s = spec.slots[role];
    return {
      requestId,
      sessionId: s.sessionId,
      instruction: spec.instruction,
      contractPaths: spec.contractPaths,
      expiresAt: spec.expiresAt,
      maxCalls: Math.min(64, spec.maxCalls),
      checks: s.checks,
      writableDirs: ['team-controlled'],
      steps: [
        {
          id: 'edit',
          capability: 'code',
          targets: [s.writer],
          materials: [],
          maxCalls: Math.min(64, spec.maxCalls),
        },
        {
          id: 'check',
          capability: 'review',
          targets: [s.reviewer],
          materials: [{ kind: 'check', sourceStepId: 'edit' }],
          maxCalls: Math.min(64, spec.maxCalls),
        },
      ],
    };
  }
  async create(spec: TeamSpec) {
    const roots = await this.validate(spec);
    return this.detail(this.ledger.teams.create(spec, roots));
  }
  async runView(l: TeamLink): Promise<TeamRun> {
    const child = await this.native.detail(l.task),
      raw = this.ledger.get(l.task);
    const lastCode = raw.attempts.findLast((a) => a.snapshot),
      delivery = child.deliveries.at(-1);
    return {
      id: l.task,
      role: l.role,
      boundSpecRev: l.rev,
      startedContractSha256: l.startedHash,
      workspaceId: l.workspace,
      state: child.status,
      pendingSettlement: raw.attempts.some(
        (a) => a.held && ['dispatch_uncertain', 'submit_uncertain'].includes(a.status),
      ),
      feedback:
        child.status === 'needs_rework' && lastCode?.files && lastCode.round === raw.round
          ? {
              attemptId: lastCode.id,
              targets: raw.spec.steps[0]!.targets,
              reason: child.reason ?? '',
              files: lastCode.files.map((f) => ({ relativePath: f.relativePath, sha256: f.afterSha256 })),
            }
          : undefined,
      reason: child.reason,
      delivery: delivery && { ...delivery, specRev: l.rev },
      deliveryCommit: delivery?.deliveryCommit ?? lastCode?.snapshot?.deliveryCommit,
      deliveredContractSha256: delivery?.contractSha256 ?? lastCode?.snapshot?.contractHash,
      checks: lastCode?.checks ?? [],
    };
  }
  async detail(id: string): Promise<TeamCard> {
    const r = this.ledger.teams.get(id),
      links = this.ledger.teams.runs(id),
      runs = await Promise.all(links.map((l) => this.runView(l)));
    const conflicts = teamConflicts(r.spec.slots, r.spec.owners),
      blockers: TeamCard['blockers'] = [];
    if (conflicts.length) blockers.push({ code: 'TEAM_PATH_CONFLICT' });
    if (r.requests.some((q) => q.specRev === r.specRev && ['open', 'acknowledged'].includes(q.status)))
      blockers.push({ code: 'OPEN_CONNECTION_REQUEST' });
    for (const role of roles) {
      const run = runs.findLast((l) => l.role === role);
      if (r.acks[role].specRev !== r.specRev) blockers.push({ role, code: 'ACK_REQUIRED' });
      if (!run || run.boundSpecRev !== r.specRev) {
        blockers.push({ role, code: run ? 'OLD_DELIVERY_REVISION' : 'DELIVERY_REQUIRED' });
        continue;
      }
      if (
        run.state !== 'passed' ||
        run.delivery?.verdict !== 'pass' ||
        !run.checks.length ||
        run.checks.some((c) => c.exitCode !== 0)
      ) {
        blockers.push({ role, code: run.reason ?? 'REVIEW_REQUIRED' });
        continue;
      }
      try {
        if (!(await assertTeamClean(this.bus(r.spec.slots[role].sessionId, r.roots[role]))))
          blockers.push({ role, code: 'WORKTREE_DIRTY' });
      } catch {
        blockers.push({ role, code: 'WORKSPACE_GRANT_REQUIRED' });
      }
    }
    const eng = runs.findLast((l) => l.boundSpecRev === r.specRev && l.role === 'engineering'),
      ui = runs.findLast((l) => l.boundSpecRev === r.specRev && l.role === 'ui');
    if (
      eng?.deliveredContractSha256 &&
      ui?.deliveredContractSha256 &&
      eng.deliveredContractSha256 !== ui.deliveredContractSha256
    ) {
      for (const role of roles) blockers.push({ role, code: 'CONTRACT_HASH_MISMATCH' });
    }
    const current = [eng, ui],
      budget = { limit: r.spec.maxCalls, ...this.ledger.teams.usage(id) };
    const frozen = runs.find((x) => x.pendingSettlement);
    const unknown =
      frozen &&
      this.ledger
        .get(frozen.id)
        .attempts.find((a) => a.held && ['dispatch_uncertain', 'submit_uncertain'].includes(a.status));
    let status: NativeStatus =
      (unknown?.status as NativeStatus | undefined) ??
      (current.some((x) => x?.state === 'running')
        ? 'running'
        : !blockers.length
          ? r.accepted
            ? 'accepted'
            : 'passed'
          : current.some((x) => x?.state === 'stale') || r.accepted
            ? 'stale'
            : current.some((x) => x?.state === 'needs_rework')
              ? 'needs_rework'
              : runs.length
                ? 'paused'
                : 'ready');
    if (r.revoked) {
      status = 'revoked';
      blockers.push({ code: 'REVOKED' });
    }
    if (!r.revoked && r.accepted && blockers.length) {
      this.ledger.teams.change(id, r.specRev, 'acceptance_invalidated', (row) => {
        delete row.accepted;
        return { blockers };
      });
      status = 'stale';
    }
    return {
      id,
      specRev: r.specRev,
      spec: r.spec,
      acks: r.acks,
      requests: r.requests,
      status,
      conflicts,
      blockers,
      runs,
      budget,
    };
  }
  private async launch(r: TeamRow, role: TeamRole, all: boolean, feedbackAttemptId?: string) {
    this.ledger.teams.authorized(r, role, r.specRev);
    const links = this.ledger.teams.runs(r.id);
    demand(!links.some((l) => l.rev < r.specRev && this.ledger.get(l.task).budget.held), 'UNCERTAIN_HOLD');
    demand(
      !links.some(
        (l) => l.role === role && l.rev < r.specRev && this.ledger.get(l.task).status === 'running',
      ),
      'PREVIOUS_ROLE_ACTIVE',
    );
    demand(
      !links.some(
        (l) =>
          l.role === role &&
          l.rev === r.specRev &&
          this.ledger.get(l.task).attempts.some((a) => a.status === 'reconciled'),
      ),
      'NEW_AUTHORIZATION_REQUIRED',
    );
    const prior = links.findLast((l) => l.role === role && l.rev === r.specRev);
    if (prior) {
      const state = await this.native.detail(prior.task);
      if (
        state.status === 'running' ||
        (all && ['passed', 'accepted', 'needs_rework', 'stale'].includes(state.status))
      )
        return;
      if (['dispatch_uncertain', 'submit_uncertain'].includes(state.status))
        throw new ApiFault(409, 'UNCERTAIN_HOLD');
      if (['ready', 'paused', 'needs_rework', 'stale'].includes(state.status)) {
        if (feedbackAttemptId) demand(state.status === 'needs_rework', 'STALE_FEEDBACK');
        const kind = state.status === 'needs_rework' ? 'rework' : 'start';
        if (state.status !== 'stale' && (state.status !== 'paused' || !state.attempts.length)) {
          await this.native.act(
            prior.task,
            kind === 'rework'
              ? { kind, specRev: state.specRev, feedbackAttemptId }
              : { kind, specRev: state.specRev },
          );
          return;
        }
      }
      if (all) return;
    }
    const child = await this.native.create(this.childSpec(r.spec, role), {
      team: r.id,
      role,
      rev: r.specRev,
      sequence: (prior?.sequence ?? 0) + 1,
    });
    await this.native.act(child.id, { kind: 'start', specRev: child.specRev });
  }
  async act(id: string, op: TeamAction) {
    const r = this.ledger.teams.get(id);
    demand(op.specRev === r.specRev, 'STALE_POLICY');
    if (op.kind === 'revoke') {
      if (!r.revoked)
        this.ledger.teams.change(id, op.specRev, 'team_revoked', (row) => {
          row.revoked = true;
          return { rev: row.specRev };
        });
      for (const l of this.ledger.teams.runs(id)) {
        const child = this.ledger.get(l.task);
        if (child.status === 'running')
          await this.native.act(l.task, { kind: 'revoke', specRev: child.specRev });
      }
      return this.detail(id);
    }
    demand(!r.revoked || op.kind === 'reconcile', 'REVOKED');
    if (op.kind === 'start' || op.kind === 'run') {
      demand(!teamConflicts(r.spec.slots, r.spec.owners).length, 'TEAM_PATH_CONFLICT');
      const selected = 'role' in op ? [op.role] : roles;
      for (const role of selected) this.ledger.teams.authorized(r, role, r.specRev);
      await Promise.all(
        selected.map((role) =>
          this.launch(r, role, op.kind === 'start', op.kind === 'run' ? op.feedbackAttemptId : undefined),
        ),
      );
    } else if (op.kind === 'ack') {
      this.ledger.teams.change(id, op.specRev, 'role_ack', (row) => {
        row.acks[op.role] = { specRev: row.specRev, at: new Date().toISOString() };
        return { role: op.role, rev: row.specRev };
      });
    } else if (op.kind === 'revise') {
      const roots = await this.validate(op.spec);
      demand(
        op.spec.sessionId === r.spec.sessionId &&
          op.spec.requestId === r.spec.requestId &&
          roles.every((role) => roots[role] === r.roots[role]),
        'ROLE_ROOT_CHANGED',
      );
      this.ledger.teams.change(id, op.specRev, 'revised', (row) => {
        const budget = this.ledger.teams.usage(id);
        demand(op.spec.maxCalls >= budget.held + budget.spent, 'ROOT_LIMIT');
        row.specRev++;
        row.spec = op.spec;
        delete row.accepted;
        for (const req of row.requests)
          if (req.status === 'open' || req.status === 'acknowledged') req.status = 'superseded';
        return { rev: row.specRev, inFlight: op.inFlight };
      });
      if (op.inFlight === 'cancel')
        for (const l of this.ledger.teams.runs(id))
          if (l.rev === r.specRev && this.ledger.get(l.task).status === 'running')
            await this.native.act(l.task, { kind: 'revoke', specRev: this.ledger.get(l.task).specRev });
    } else if (op.kind === 'cancel') {
      const link = this.ledger.teams.runs(id).findLast((l) => l.role === op.role);
      demand(link, 'ROLE_RUN_REQUIRED');
      await this.native.act(link.task, { kind: 'revoke', specRev: this.ledger.get(link.task).specRev });
    } else if (op.kind === 'reconcile') {
      const link = this.ledger.teams.link(op.runId);
      demand(link?.team === id, 'RUN_NOT_OWNED');
      await this.native.act(op.runId, {
        kind: 'reconcile',
        specRev: this.ledger.get(op.runId).specRev,
        reason: op.reason,
      });
    } else if (op.kind === 'request') {
      demand(op.from !== op.to && r.spec.contractPaths.includes(op.contractPath), 'CONTRACT_NOT_SHARED');
      const doc = await this.bus(r.spec.slots[op.from].sessionId, r.roots[op.from]).workspace.readText(
        op.contractPath,
      );
      demand(doc.sha256 === op.expectedSha256, 'CONTRACT_CHANGED');
      this.ledger.teams.change(id, op.specRev, 'connection_requested', (row) => {
        const q = {
          id: randomUUID(),
          from: op.from,
          to: op.to,
          contractPath: op.contractPath,
          expectedSha256: op.expectedSha256,
          description: op.description,
          specRev: row.specRev,
          status: 'open' as const,
        };
        row.requests.push(q);
        delete row.accepted;
        return { request: q.id };
      });
    } else if (op.kind === 'requestStatus') {
      const q = r.requests.find((x) => x.id === op.requestId && x.specRev === r.specRev);
      demand(q, 'REQUEST_NOT_CURRENT');
      if (op.status === 'fulfilled') {
        const doc = await this.bus(r.spec.slots[q.to].sessionId, r.roots[q.to]).workspace.readText(
          q.contractPath,
        );
        demand(doc.sha256 === q.expectedSha256, 'CONTRACT_CHANGED');
      }
      this.ledger.teams.change(id, op.specRev, 'connection_updated', (row) => {
        const item = row.requests.find((x) => x.id === op.requestId)!;
        demand(
          (item.status === 'open' && op.status === 'acknowledged') ||
            (item.status === 'acknowledged' && op.status === 'fulfilled'),
          'INVALID_REQUEST_STATE',
        );
        item.status = op.status;
        return { request: item.id, status: op.status };
      });
    } else {
      const card = await this.detail(id);
      demand(card.status === 'passed' && !card.blockers.length, 'TEAM_NOT_CURRENT');
      this.ledger.teams.change(id, op.specRev, 'team_accepted', (row) => {
        demand(row.version === r.version, 'TEAM_CHANGED');
        const ids = roles.map((role) => card.runs.findLast((l) => l.role === role)!.id);
        demand(
          roles.every(
            (role, i) => this.ledger.teams.runs(id).findLast((l) => l.role === role)?.task === ids[i],
          ),
          'TEAM_CHANGED',
        );
        row.accepted = { rev: row.specRev, ids };
        return row.accepted;
      });
    }
    return this.detail(id);
  }
  async delivery(id: string, task: string, sha?: string) {
    const r = this.ledger.teams.get(id),
      link = this.ledger.teams.link(task);
    demand(link?.team === id, 'RUN_NOT_OWNED');
    const history = deliveryShas(this.ledger.get(task)),
      selected = sha ?? history.at(-1);
    demand(selected && history.includes(selected), 'DELIVERY_REQUIRED');
    return this.bus(r.spec.slots[link.role].sessionId, link.workspace).git.detail(selected);
  }
}
