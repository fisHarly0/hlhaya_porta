import { type DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import type {
  BudgetMutation,
  BudgetScope,
  BudgetStatus,
  BudgetView,
  Cooldown,
  CostSummary,
  ModelRate,
  RelayAttemptTelemetry,
} from '@hlhaya-porta/contracts';
import type { BudgetAccess } from '@hlhaya-porta/relay-gateway';
import { budgetMutationInput, builtInRates, estimate, limitUnits, rateSource } from './model-rates.js';
import { ApiFault } from './store.js';

type Row = Record<string, SQLOutputValue>;
type Target = { scope: BudgetScope; id: string };
const tenant = (t: Target) => JSON.stringify([t.scope, t.id]);
const utcDay = (at: Date) => at.toISOString().slice(0, 10);
const targets = (channel: string, group?: string): Target[] => [
  { scope: 'global', id: '*' },
  { scope: 'channel', id: channel },
  ...(group ? [{ scope: 'group' as const, id: group }] : []),
];
const schema = `
CREATE TABLE IF NOT EXISTS budget_rates(channel TEXT,model TEXT,rate TEXT NOT NULL,PRIMARY KEY(channel,model));
CREATE TABLE IF NOT EXISTS budget_limits(scope TEXT,id TEXT,amount REAL NOT NULL,pass_day TEXT,PRIMARY KEY(scope,id));
CREATE TABLE IF NOT EXISTS budget_charges(request TEXT,attempt INTEGER,day TEXT,kind TEXT,amount TEXT,rate TEXT,PRIMARY KEY(request,attempt));
CREATE TABLE IF NOT EXISTS budget_sums(day TEXT,scope TEXT,id TEXT,pico TEXT NOT NULL,priced INTEGER NOT NULL,unknown INTEGER NOT NULL,unpriced INTEGER NOT NULL,partial INTEGER NOT NULL,PRIMARY KEY(day,scope,id));
CREATE TABLE IF NOT EXISTS budget_audit(seq INTEGER PRIMARY KEY,at TEXT NOT NULL,action TEXT NOT NULL,detail TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS budget_allow_request ON budget_audit(json_extract(detail,'$.operationId')) WHERE action='allow-once';`;

export class BudgetBook implements BudgetAccess {
  private active = new Map<string, number>();
  constructor(
    private db: DatabaseSync,
    private write: <T>(fn: () => T) => T,
  ) {
    db.exec(schema);
  }
  recover() {
    const day = utcDay(new Date());
    const rows = this.db
      .prepare(
        `SELECT u.payload FROM usage_logs u LEFT JOIN budget_charges b ON u.request_id=b.request AND u.attempt=b.attempt
      WHERE b.request IS NULL AND json_extract(u.payload,'$.createdAt')>=? AND json_extract(u.payload,'$.status')<>'in_flight'`,
      )
      .iterate(day);
    for (const row of rows) this.record(JSON.parse(String(row.payload)));
  }
  private rate(channel: string, model: string): ModelRate | undefined {
    const row = this.db
      .prepare('SELECT rate FROM budget_rates WHERE channel=? AND model=?')
      .get(channel, model);
    return row ? JSON.parse(String(row.rate)) : builtInRates.find((r) => r.model === model);
  }
  /** Caller holds Store's usage-log transaction, including during crash recovery. */
  record(entry: RelayAttemptTelemetry) {
    if (
      entry.status === 'in_flight' ||
      entry.engine === 'codex-cli' ||
      entry.protocol === 'codex-app-server' ||
      (entry.dispatched === false && entry.errorCode !== 'DAEMON_RESTART')
    )
      return;
    const day = entry.createdAt.slice(0, 10);
    const model = entry.reportedModel ?? entry.upstreamModel;
    const rate = this.rate(entry.channelId, model),
      charge = estimate(entry, rate);
    const pico = charge.pico ?? 0n;
    const inserted = this.db
      .prepare('INSERT OR IGNORE INTO budget_charges VALUES(?,?,?,?,?,?)')
      .run(
        entry.requestId,
        entry.attempt,
        day,
        charge.kind,
        pico.toString(),
        rate ? JSON.stringify(rate) : null,
      );
    if (!inserted.changes) return;
    for (const target of targets(entry.channelId, entry.groupId)) {
      const { scope, id } = target;
      const row = this.sum(target, day);
      this.db
        .prepare('INSERT OR REPLACE INTO budget_sums VALUES(?,?,?,?,?,?,?,?)')
        .run(
          day,
          scope,
          id,
          (BigInt(String(row?.pico ?? 0)) + pico).toString(),
          Number(row?.priced ?? 0) + Number(charge.kind === 'priced'),
          Number(row?.unknown ?? 0) + Number(charge.kind === 'unknown'),
          Number(row?.unpriced ?? 0) + Number(charge.kind === 'unpriced'),
          Number(row?.partial ?? 0) + Number(charge.kind === 'partial'),
        );
    }
  }
  private sum(t: Target, day: string) {
    return this.db
      .prepare('SELECT * FROM budget_sums WHERE day=? AND scope=? AND id=?')
      .get(day, t.scope, t.id);
  }
  private summary(row?: Row): CostSummary {
    const priced = Number(row?.priced ?? 0);
    return {
      priced,
      knownUsd: priced ? Number(row?.pico) / 1e12 : null,
      unknownUsage: Number(row?.unknown ?? 0),
      partialUsage: Number(row?.partial ?? 0),
      unpriced: Number(row?.unpriced ?? 0),
    };
  }
  private rule(target: Target) {
    return this.db.prepare('SELECT * FROM budget_limits WHERE scope=? AND id=?').get(target.scope, target.id);
  }
  private status(rule: Row, day: string): BudgetStatus {
    const scope = String(rule.scope) as BudgetScope,
      id = String(rule.id),
      limitUsd = Number(rule.amount);
    const sum = this.sum({ scope, id }, day),
      units = BigInt(String(sum?.pico ?? 0)),
      limit = limitUnits(limitUsd);
    const state = units >= limit ? 'hard_stop' : units * 5n >= limit * 4n ? 'warn' : 'ok';
    return { scope, id, limitUsd, ...this.summary(sum), state, passAvailable: rule.pass_day === day };
  }
  private statuses(channel: string, group?: string) {
    const day = utcDay(new Date());
    return targets(channel, group).flatMap((t) => {
      const r = this.rule(t);
      return r ? [this.status(r, day)] : [];
    });
  }
  denial(channel: string, group?: string) {
    const rules = this.statuses(channel, group);
    if (rules.some((r) => r.state === 'hard_stop' && !r.passAvailable)) return 'BUDGET_HARD_STOP' as const;
    if (rules.some((r) => (this.active.get(tenant(r)) ?? 0) > 0)) return 'BUDGET_IN_FLIGHT' as const;
  }
  claim(channel: string, group?: string) {
    const deny = this.denial(channel, group);
    if (deny) throw new ApiFault(429, deny);
    const keys = targets(channel, group).map(tenant);
    for (const k of keys) this.active.set(k, (this.active.get(k) ?? 0) + 1);
    let released = false;
    return {
      dispatch: () => {
        if (released) throw new ApiFault(409, 'BUDGET_CLAIM_EXPIRED');
        const day = utcDay(new Date());
        const stops = this.statuses(channel, group).filter((r) => r.state === 'hard_stop');
        if (!stops.length) return;
        this.write(() => {
          for (const r of stops) {
            if (
              !this.db
                .prepare('UPDATE budget_limits SET pass_day=NULL WHERE scope=? AND id=? AND pass_day=?')
                .run(r.scope, r.id, day).changes
            )
              throw new ApiFault(429, 'BUDGET_HARD_STOP');
            this.audit('used-pass', { scope: r.scope, id: r.id, channel, group });
          }
        });
      },
      release: () => {
        if (released) return;
        released = true;
        for (const k of keys) {
          const count = (this.active.get(k) ?? 1) - 1;
          if (count) this.active.set(k, count);
          else this.active.delete(k);
        }
      },
    };
  }
  private audit(action: string, detail: unknown) {
    this.db
      .prepare('INSERT INTO budget_audit(at,action,detail) VALUES(?,?,?)')
      .run(new Date().toISOString(), action, JSON.stringify(detail));
  }
  view(): BudgetView {
    const day = utcDay(new Date());
    const overrides = this.db
      .prepare('SELECT rate FROM budget_rates ORDER BY channel,model')
      .all()
      .map((row) => JSON.parse(String(row.rate)) as ModelRate);
    return {
      day,
      currency: 'USD',
      rateSource,
      rates: [...builtInRates, ...overrides],
      limits: this.db
        .prepare('SELECT * FROM budget_limits ORDER BY scope,id')
        .all()
        .map((r) => this.status(r, day)),
      totals: this.summary(this.sum({ scope: 'global', id: '*' }, day)),
    };
  }
  cooldowns(): Cooldown[] {
    const day = utcDay(new Date()),
      until = Date.parse(day + 'T00:00:00Z') + 86_400_000;
    return this.db
      .prepare('SELECT * FROM budget_limits')
      .all()
      .map((row) => this.status(row, day))
      .filter((r) => r.state === 'hard_stop' && !r.passAvailable)
      .map((r) => ({ channelId: r.scope === 'group' ? 'group/' + r.id : r.id, by: 'budget', until }));
  }
  change(input: unknown, exists: (scope: BudgetScope, id: string) => boolean): BudgetView {
    const parsed = budgetMutationInput.safeParse(input);
    if (!parsed.success) throw new ApiFault(400, 'INVALID_BUDGET');
    const v: BudgetMutation = parsed.data;
    this.write(() => {
      if (v.action === 'rate') {
        const r = v.rate;
        if (!exists('channel', r.channelId)) throw new ApiFault(404, 'UNKNOWN_CHANNEL');
        this.db
          .prepare('INSERT OR REPLACE INTO budget_rates VALUES(?,?,?)')
          .run(r.channelId, r.model, JSON.stringify(r));
      } else {
        const t = v.action === 'limit' ? v.rule : v;
        if (v.action === 'limit') {
          if (!exists(t.scope, t.id)) throw new ApiFault(404, 'UNKNOWN_BUDGET_TARGET');
          this.db
            .prepare('INSERT OR REPLACE INTO budget_limits VALUES(?,?,?,NULL)')
            .run(t.scope, t.id, v.rule.limitUsd);
        } else if (v.action === 'allow-once') {
          const day = utcDay(new Date()),
            r = this.rule(t);
          if (v.day !== day) throw new ApiFault(409, 'BUDGET_DAY_CHANGED');
          const seen = this.db
            .prepare(
              "SELECT detail FROM budget_audit WHERE action='allow-once' AND json_extract(detail,'$.operationId')=?",
            )
            .get(v.operationId);
          if (seen) {
            const prior = JSON.parse(String(seen.detail));
            if (prior.scope !== t.scope || prior.id !== t.id || prior.day !== day)
              throw new ApiFault(409, 'BUDGET_OPERATION_CONFLICT');
            return;
          }
          if (!r || this.status(r, day).state !== 'hard_stop') throw new ApiFault(409, 'BUDGET_NOT_STOPPED');
          this.db.prepare('UPDATE budget_limits SET pass_day=? WHERE scope=? AND id=?').run(day, t.scope, t.id);
        } else this.db.prepare('DELETE FROM budget_limits WHERE scope=? AND id=?').run(t.scope, t.id);
      }
      this.audit(v.action, v);
    });
    return this.view();
  }
}
