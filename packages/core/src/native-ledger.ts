import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  NativeTask,
  NativeTaskSpec,
  NativeAttempt,
  NativeTarget,
  NativeAudit,
  NativeCapability,
} from '@hlhaya-porta/contracts';
import { ApiFault } from './store.js';
export const sha = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
export function demand(ok: unknown, code: string): asserts ok {
  if (!ok) throw new ApiFault(409, code);
}
export type FileProof = { relativePath: string; beforeSha256: string | null; afterSha256: string | null };
export type Binding = {
  baseCommit: string;
  deliveryCommit: string;
  contractHash: string;
  worktreeHash: string;
};
export type Attempt = NativeAttempt & {
  capability: NativeCapability;
  upstreamModel: string;
  held: boolean;
  spent: boolean;
  crossed: boolean;
  round: number;
  remoteTaskId?: string;
  owner?: Record<string, unknown>;
  epoch: string;
  workspaceKey: string;
  files?: FileProof[];
  writeIntent?: FileProof & { expectedHead: string; committedHead?: string };
  snapshot?: Binding;
  checkSummary?: string;
};
export interface TaskRow extends Omit<NativeTask, 'attempts' | 'audit'> {
  attempts: Attempt[];
  workspaceKey: string;
  base: Binding;
  round: number;
  next: number;
  epoch: string;
  candidate: number;
  feedback?: { attemptId: string; round: number; reason: string };
  revisions: NativeTaskSpec[];
  initialSpecRev?: number;
  pins: string[][];
  revoked: boolean;
}
type Change<T> = (
  row: TaskRow,
  log: (event: string, details?: Record<string, unknown>, a?: Attempt) => void,
) => T;
import { TeamLedger, type NewLink } from './team-ledger.js';
export class NativeLedger {
  readonly teams: TeamLedger;
  constructor(private db: DatabaseSync) {
    this.teams = new TeamLedger(db);
    db.exec(`CREATE TABLE IF NOT EXISTS native_tasks(id TEXT PRIMARY KEY, request_key TEXT NOT NULL UNIQUE, session TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS native_audit(task TEXT NOT NULL,seq INTEGER NOT NULL,entry TEXT NOT NULL,PRIMARY KEY(task,seq));
      CREATE TRIGGER IF NOT EXISTS native_audit_append_update BEFORE UPDATE ON native_audit BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
      CREATE TRIGGER IF NOT EXISTS native_audit_append_delete BEFORE DELETE ON native_audit BEGIN SELECT RAISE(ABORT,'APPEND_ONLY'); END;
      CREATE TABLE IF NOT EXISTS native_assets(id TEXT PRIMARY KEY,workspace TEXT NOT NULL,job TEXT NOT NULL,digest TEXT NOT NULL,bytes BLOB NOT NULL);`);
  }
  private tx<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  ids(session?: string) {
    const rows = session
      ? this.db.prepare('SELECT id FROM native_tasks WHERE session=? ORDER BY rowid DESC').all(session)
      : this.db.prepare('SELECT id FROM native_tasks').all();
    return rows.map((r) => String(r.id));
  }
  get(id: string): TaskRow {
    const r = this.db.prepare('SELECT body FROM native_tasks WHERE id=?').get(id);
    if (!r) throw new ApiFault(404, 'TASK_NOT_FOUND');
    return JSON.parse(String(r.body));
  }
  private log(id: string, event: string, details: Record<string, unknown>, a?: Attempt) {
    const last = this.db
      .prepare('SELECT entry FROM native_audit WHERE task=? ORDER BY seq DESC LIMIT 1')
      .get(id);
    const prior: NativeAudit | undefined = last && JSON.parse(String(last.entry));
    const entry = {
      seq: (prior?.seq ?? 0) + 1,
      at: new Date().toISOString(),
      event,
      stepId: a?.stepId,
      attemptId: a?.id,
      details,
      prevHash: prior?.hash ?? '',
    };
    this.db
      .prepare('INSERT INTO native_audit VALUES(?,?,?)')
      .run(id, entry.seq, JSON.stringify({ ...entry, hash: sha(id + JSON.stringify(entry)) }));
  }
  private history(id: string): NativeAudit[] {
    let prev = '',
      seq = 0;
    return this.db
      .prepare('SELECT entry FROM native_audit WHERE task=? ORDER BY seq')
      .all(id)
      .map((r) => {
        const audit: NativeAudit = JSON.parse(String(r.entry));
        const { hash, ...entry } = audit;
        demand(
          entry.seq === ++seq && entry.prevHash === prev && hash === sha(id + JSON.stringify(entry)),
          'AUDIT_INTEGRITY',
        );
        prev = hash;
        return audit;
      });
  }
  change<T>(id: string, fn: Change<T>) {
    return this.tx(() => {
      const r = this.get(id);
      this.history(id);
      const result = fn(r, (event, details = {}, a) => this.log(id, event, details, a));
      this.db.prepare('UPDATE native_tasks SET body=? WHERE id=?').run(JSON.stringify(r), id);
      return result;
    });
  }
  create(spec: NativeTaskSpec, key: string, base: Binding, pins: string[][], link?: NewLink) {
    return this.tx(() => {
      const dup = this.db.prepare('SELECT id FROM native_tasks WHERE request_key=?').get(spec.requestId);
      if (dup) {
        const row = this.get(String(dup.id));
        demand(JSON.stringify(row.revisions[0]) === JSON.stringify(spec), 'REQUEST_CONFLICT');
        return row.id;
      }
      const id = randomUUID();
      const r: TaskRow = {
        id,
        specRev: link?.rev ?? 1,
        initialSpecRev: link?.rev ?? 1,
        spec,
        workspaceKey: key,
        base,
        round: 1,
        next: 0,
        candidate: 0,
        revoked: false,
        revisions: [spec],
        pins,
        status: 'ready',
        epoch: randomUUID(),
        ackSpecRev: { executor: link?.rev ?? 1, reviewer: link?.rev ?? 1 },
        budget: { limit: spec.maxCalls, held: 0, spent: 0 },
        attempts: [],
        deliveries: [],
      };
      this.db
        .prepare('INSERT INTO native_tasks VALUES(?,?,?,?)')
        .run(id, spec.requestId, spec.sessionId, JSON.stringify(r));
      if (link) this.teams.attach(link, id, key, base.contractHash);
      this.log(id, 'policy_approved', {
        specRev: link?.rev ?? 1,
        policyHash: sha(JSON.stringify(spec)),
        base,
      });
      return id;
    });
  }
  stopWithoutAudit(id: string, slotId?: string) {
    // 审计库拒写时，仅清理可证明尚未发送的预留，禁止沿用本策略自动调度。
    this.tx(() => {
      const r = this.get(id),
        a = r.attempts.find((x) => x.id === slotId);
      if (a?.held && !a.crossed) {
        this.settle(r, a, false);
        a.status = 'rejected';
        a.reason = 'AUDIT_UNAVAILABLE';
      }
      if (a?.crossed && a.held) {
        a.status = ['image', 'video'].includes(a.capability) ? 'submit_uncertain' : 'dispatch_uncertain';
      }
      r.status = r.revoked ? 'revoked' : a?.held ? (a.status as NativeTask['status']) : 'paused';
      r.reason = 'AUDIT_UNAVAILABLE';
      this.db.prepare('UPDATE native_tasks SET body=? WHERE id=?').run(JSON.stringify(r), id);
    });
  }
  view(id: string): NativeTask {
    const r = this.get(id);
    const attempts = r.attempts.map(
      ({
        id,
        stepId,
        attempt,
        childRunId,
        instanceId,
        boundSpecRev,
        target,
        status,
        idempotencyKey,
        sourceJobId,
        assetId,
        sha256,
        reportedModel,
        reason,
        checks,
        files,
        upstreamModel,
        crossed,
        mediaJob,
      }) => ({
        upstreamModel,
        outboundChannel: crossed ? target.channelId : undefined,
        mediaJob,
        id,
        stepId,
        attempt,
        childRunId,
        instanceId,
        boundSpecRev,
        target,
        status,
        idempotencyKey,
        sourceJobId,
        assetId,
        sha256,
        reportedModel,
        reason,
        checks,
        changedFiles: files?.map((f) => ({ relativePath: f.relativePath, sha256: f.afterSha256 })),
      }),
    );
    return {
      id,
      specRev: r.specRev,
      spec: r.spec,
      status: r.status,
      reason: r.reason,
      ackSpecRev: r.ackSpecRev,
      budget: r.budget,
      attempts,
      deliveries: r.deliveries,
      audit: this.history(id),
    };
  }
  reserve(r: TaskRow, target: NativeTarget, stepIndex = r.next): Attempt {
    this.teams.guard(r, true);
    const s = r.spec.steps[stepIndex];
    const approved = s?.targets[r.candidate];
    demand(
      s && approved && approved.channelId === target.channelId && approved.model === target.model,
      'TARGET_DENIED',
    );
    demand(!r.attempts.some((a) => a.stepId === s.id && a.round === r.round && a.held), 'SLOT_OCCUPIED');
    demand(
      r.status === 'running' &&
        !r.revoked &&
        r.ackSpecRev.executor === r.specRev &&
        r.ackSpecRev.reviewer === r.specRev,
      'STALE_POLICY',
    );
    demand(Date.parse(r.spec.expiresAt) > Date.now(), 'GRANT_EXPIRED');
    demand(r.budget.held + r.budget.spent < r.budget.limit, 'ROOT_LIMIT');
    demand(
      r.attempts.filter((a) => a.stepId === s.id && (a.held || a.spent)).length < s.maxCalls,
      'STEP_LIMIT',
    );
    const attempt = r.attempts.filter((a) => a.stepId === s.id).length + 1;
    const a: Attempt = {
      id: randomUUID(),
      stepId: s.id,
      attempt,
      childRunId: randomUUID(),
      instanceId: randomUUID(),
      boundSpecRev: r.specRev,
      target,
      status: 'launching',
      idempotencyKey: randomUUID(),
      capability: s.capability,
      upstreamModel: r.pins[stepIndex]![r.candidate]!,
      round: r.round,
      held: true,
      spent: false,
      crossed: false,
      epoch: r.epoch,
      workspaceKey: r.workspaceKey,
    };
    r.attempts.push(a);
    r.budget.held++;
    return a;
  }
  settle(r: TaskRow, a: Attempt, spent: boolean) {
    if (!a.held) return;
    a.held = false;
    r.budget.held--;
    a.spent = spent;
    if (spent) r.budget.spent++;
  }
  saveAsset(workspace: string, job: string, bytes: Uint8Array, hash: string) {
    demand(sha(bytes) === hash, 'ASSET_CHANGED');
    const id = randomUUID();
    this.db.prepare('INSERT INTO native_assets VALUES(?,?,?,?,?)').run(id, workspace, job, hash, bytes);
    return id;
  }
  asset(id: string, key: string) {
    const r = this.db
      .prepare('SELECT bytes,digest,job FROM native_assets WHERE id=? AND workspace=?')
      .get(id, key);
    demand(r && r.bytes instanceof Uint8Array, 'ASSET_DENIED');
    const bytes = r.bytes;
    demand(sha(bytes) === r.digest, 'ASSET_CHANGED');
    const source = this.db
      .prepare(
        `SELECT json_extract(a.value,'$.capability') AS kind FROM native_tasks n,
      json_each(n.body,'$.attempts') a WHERE json_extract(n.body,'$.workspaceKey')=? AND
      json_extract(a.value,'$.assetId')=? AND json_extract(a.value,'$.id')=? AND
      json_extract(a.value,'$.status')='completed' AND json_extract(a.value,'$.sha256')=? LIMIT 1`,
      )
      .get(key, id, r.job, r.digest);
    demand(
      source?.kind === 'image' &&
        Buffer.from(bytes.subarray(0, 8)).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
      'INVALID_FIRST_FRAME',
    );
    return { bytes, expectedSha256: String(r.digest), sourceJobId: String(r.job) };
  }
}
