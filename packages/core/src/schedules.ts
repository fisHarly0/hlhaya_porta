import { randomUUID } from 'node:crypto';
import type { ScheduleProposal } from '@hlhaya-porta/contracts';
import type { DatabaseSync } from 'node:sqlite';
import type { IncomingMessage } from 'node:http';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import { workspaceAoci } from '@hlhaya-porta/capability-bus';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { z } from 'zod';
import { ApiFault } from './store.js';
import { workspaceId } from './workspace-files.js';
const sessionId = z.uuid(),
  requestId = z.uuid().optional();
const create = z.strictObject({
  sessionId,
  kind: z.enum(['git', 'aoci', 'health', 'quota', 'daily', 'proposal']),
  title: z.string().trim().min(1).max(240),
  intervalMinutes: z.number().int().min(15).max(525600),
  requestId,
});
const action = z.strictObject({ sessionId, action: z.enum(['pause', 'resume', 'run']), requestId });
const decision = z.strictObject({ sessionId, decision: z.enum(['acknowledge', 'dismiss']) });
type Rule = Omit<z.infer<typeof create>, 'requestId'> & {
  id: string;
  paused: boolean;
  failures: number;
  nextAt: string;
  lastAt?: string;
  lastResult?: string;
};
type Parse = <T>(r: IncomingMessage, s: z.ZodType<T>) => Promise<T>;
const due = (minutes: number) => new Date(Date.now() + minutes * 60000).toISOString();
export class Schedules {
  private timer: NodeJS.Timeout;
  private active = new Map<string, Promise<Rule>>();
  private stop = new AbortController();
  constructor(
    private db: DatabaseSync,
    private busFor: (id: string) => CapabilityBus | undefined,
    private gateway: RelayGateway,
    private program?: string,
  ) {
    db.exec(`CREATE TABLE IF NOT EXISTS schedules(id TEXT PRIMARY KEY,session TEXT NOT NULL,workspace TEXT NOT NULL,body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS schedule_ops(id TEXT PRIMARY KEY,signature TEXT NOT NULL,rule TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS schedule_proposals(id TEXT PRIMARY KEY,session TEXT NOT NULL,rule TEXT NOT NULL,body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS schedules_due ON schedules(json_extract(body,'$.paused'),json_extract(body,'$.nextAt'));`);
    this.timer = setInterval(() => {
      try {
        this.tick();
      } catch {
        /* SQLite 暂忙时等下次计时器重新读取。 */
      }
    }, 15000);
    this.timer.unref();
  }
  pendingForWorkspace(workspace: string, limit: number): ScheduleProposal[] {
    return this.db.prepare(`SELECT p.body FROM schedule_proposals p
      JOIN schedules s ON s.id=p.rule AND s.session=p.session
      WHERE s.workspace=? AND json_extract(p.body,'$.status')='pending'
      ORDER BY p.rowid DESC LIMIT ?`).all(workspace, limit)
      .map((row) => JSON.parse(String(row.body)) as ScheduleProposal);
  }
  private bus(session: string) {
    const bus = this.busFor(session);
    if (!bus) throw new ApiFault(403, 'WORKSPACE_NOT_AUTHORIZED');
    return bus;
  }
  private rule(id: string, session: string) {
    const row = this.db
      .prepare('SELECT body,workspace FROM schedules WHERE id=? AND session=?')
      .get(id, session);
    if (!row || row.workspace !== workspaceId(this.bus(session)))
      throw new ApiFault(404, 'SCHEDULE_NOT_FOUND');
    return JSON.parse(String(row.body)) as Rule;
  }
  private put(rule: Rule) {
    this.db.prepare('UPDATE schedules SET body=? WHERE id=?').run(JSON.stringify(rule), rule.id);
    return rule;
  }
  private saved(key: string | undefined, sig: string) {
    if (!key) return;
    const row = this.db.prepare('SELECT signature,rule FROM schedule_ops WHERE id=?').get(key);
    if (row && row.signature !== sig) throw new ApiFault(409, 'IDEMPOTENCY_CONFLICT');
    return row && String(row.rule);
  }
  private mark(key: string | undefined, sig: string, id: string) {
    if (key) this.db.prepare('INSERT INTO schedule_ops VALUES(?,?,?)').run(key, sig, id);
  }
  private tx<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const v = fn();
      this.db.exec('COMMIT');
      return v;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  private tick() {
    if (this.stop.signal.aborted) return;
    const rows = this.db
      .prepare(
        "SELECT id,session FROM schedules WHERE json_extract(body,'$.paused')=0 AND json_extract(body,'$.nextAt')<=? ORDER BY json_extract(body,'$.nextAt') LIMIT 8",
      )
      .all(new Date().toISOString());
    for (const row of rows) {
      const id = String(row.id),
        sid = String(row.session);
      // 旧授权可能还没重新绑定。保留原规则并后移，避免压住其余到期项目。
      try {
        void this.run(this.rule(id, sid)).catch(() => {});
      } catch {
        this.tx(() => {
          const raw = this.db.prepare('SELECT body FROM schedules WHERE id=?').get(id);
          if (!raw) return;
          const rule: Rule = JSON.parse(String(raw.body));
          rule.lastAt = new Date().toISOString();
          rule.lastResult = '工作区授权不可用';
          rule.failures++;
          rule.paused = rule.failures >= 3;
          rule.nextAt = due(rule.intervalMinutes);
          this.put(rule);
        });
      }
    }
  }
  private run(rule: Rule, key?: string, sig = '') {
    const pending = this.active.get(rule.id);
    const old = this.saved(key, sig);
    if (old) return pending ?? Promise.resolve(this.rule(old, rule.sessionId));
    if (pending) {
      this.mark(key, sig, rule.id);
      return pending;
    }
    this.tx(() => {
      rule.nextAt = due(rule.intervalMinutes);
      this.put(rule);
      this.mark(key, sig, rule.id);
    });
    const task = this.perform(rule).finally(() => this.active.delete(rule.id));
    this.active.set(rule.id, task);
    return task;
  }
  private async perform(rule: Rule) {
    let result: string,
      failed = false,
      attention = false;
    try {
      const bus = this.bus(rule.sessionId);
      await bus.workspace.verify();
      this.stop.signal.throwIfAborted();
      if (rule.kind === 'git') {
        const changes = await bus.git.changedFileCount(this.stop.signal);
        attention = changes > 0;
        result = 'Git 改动 ' + changes + ' 项';
      } else if (rule.kind === 'aoci') {
        const view = await workspaceAoci(bus.workspace, workspaceId(bus), this.program, this.stop.signal);
        if (view.status !== 'ok') throw Error('AOCI_UNAVAILABLE');
        const drift = (view.missing ?? 0) + (view.stale ?? 0) + (view.unbaselined ?? 0) + (view.orphan ?? 0);
        attention = drift > 0;
        result = 'AOCI · ' + view.stage + ' · 漂移 ' + drift;
      } else if (rule.kind === 'health') {
        const reach = await this.gateway.connectivity(this.stop.signal);
        attention = reach.unreachable > 0;
        result =
          'HTTP 可达 ' + reach.reachable + '，连接失败 ' + reach.unreachable + '，未探测 ' + reach.unchecked;
      } else if (rule.kind === 'quota') {
        const windows = this.gateway.groups.quotaWindows(),
          cooling = this.gateway.groups.cooldowns();
        attention = windows.some((w) => w.spent >= 90) || cooling.length > 0;
        result =
          '已知配额窗 ' +
          windows.length +
          '，使用率 90% 以上 ' +
          windows.filter((w) => w.spent >= 90).length +
          '，冷却 ' +
          cooling.length;
      } else if (rule.kind === 'daily') {
        const n = this.db
          .prepare('SELECT count(*) AS n FROM runs WHERE session_id=? AND started_at>=?')
          .get(rule.sessionId, new Date(Date.now() - 86400000).toISOString());
        result = '本会话近 24 小时回合 ' + n!.n;
      } else result = '已登记待人工处理建议';
    } catch {
      result = '巡检未完成，请检查工作区授权与只读能力';
      failed = true;
    }
    if (this.stop.signal.aborted) return rule;
    return this.tx(() => {
      const current = this.rule(rule.id, rule.sessionId);
      current.lastAt = new Date().toISOString();
      current.lastResult = result;
      current.failures = failed ? current.failures + 1 : 0;
      if (current.failures >= 3) current.paused = true;
      if (
        !failed &&
        (current.kind === 'proposal' || attention) &&
        !this.db
          .prepare(
            "SELECT 1 FROM schedule_proposals WHERE rule=? AND json_extract(body,'$.status')='pending'",
          )
          .get(rule.id)
      ) {
        const p = {
          id: randomUUID(),
          sessionId: rule.sessionId,
          ruleId: rule.id,
          title: rule.title,
          summary: result,
          status: 'pending',
          createdAt: current.lastAt,
        };
        this.db
          .prepare('INSERT INTO schedule_proposals VALUES(?,?,?,?)')
          .run(p.id, p.sessionId, p.ruleId, JSON.stringify(p));
      }
      return this.put(current);
    });
  }
  async route(req: IncomingMessage, url: URL, parse: Parse) {
    const parts = url.pathname.split('/').slice(3);
    if (parts.length === 0 && req.method === 'GET') {
      const sid = sessionId.safeParse(url.searchParams.get('sessionId'));
      if (!sid.success) throw new ApiFault(400, 'INVALID_REQUEST');
      const ws = workspaceId(this.bus(sid.data));
      return {
        rules: this.db
          .prepare('SELECT body FROM schedules WHERE session=? AND workspace=? ORDER BY rowid DESC')
          .all(sid.data, ws)
          .map((r) => JSON.parse(String(r.body))),
        proposals: this.db
          .prepare(
            'SELECT p.body FROM schedule_proposals p JOIN schedules s ON p.rule=s.id WHERE p.session=? AND s.workspace=? ORDER BY p.rowid DESC',
          )
          .all(sid.data, ws)
          .map((r) => JSON.parse(String(r.body))),
      };
    }
    if (req.method !== 'POST') throw new ApiFault(404, 'NOT_FOUND');
    if (!parts.length) {
      const { requestId, ...v } = await parse(req, create),
        ws = workspaceId(this.bus(v.sessionId)),
        sig = JSON.stringify(v);
      return this.tx(() => {
        const old = this.saved(requestId, sig);
        if (old) return this.rule(old, v.sessionId);
        const r: Rule = {
          ...v,
          id: randomUUID(),
          paused: false,
          failures: 0,
          nextAt: due(v.intervalMinutes),
        };
        this.db
          .prepare('INSERT INTO schedules VALUES(?,?,?,?)')
          .run(r.id, v.sessionId, ws, JSON.stringify(r));
        this.mark(requestId, sig, r.id);
        return r;
      });
    }
    if (parts.length === 2 && parts[1] === 'actions') {
      const v = await parse(req, action),
        r = this.rule(parts[0]!, v.sessionId);
      const signature = JSON.stringify([r.id, v.sessionId, v.action]);
      if (v.action === 'run') return this.run(r, v.requestId, signature);
      return this.tx(() => {
        if (this.saved(v.requestId, signature)) return this.rule(r.id, v.sessionId);
        r.paused = v.action === 'pause';
        if (!r.paused) {
          r.failures = 0;
          r.nextAt = due(r.intervalMinutes);
        }
        this.mark(v.requestId, signature, r.id);
        return this.put(r);
      });
    }
    if (parts.length === 2 && parts[0] === 'proposals') {
      const v = await parse(req, decision),
        row = this.db
          .prepare('SELECT rule,body FROM schedule_proposals WHERE id=? AND session=?')
          .get(parts[1]!, v.sessionId);
      if (!row) throw new ApiFault(404, 'PROPOSAL_NOT_FOUND');
      this.rule(String(row.rule), v.sessionId);
      const p = JSON.parse(String(row.body)),
        next = v.decision === 'acknowledge' ? 'acknowledged' : 'dismissed';
      if (p.status !== 'pending' && p.status !== next) throw new ApiFault(409, 'PROPOSAL_SETTLED');
      p.status = next;
      this.db.prepare('UPDATE schedule_proposals SET body=? WHERE id=?').run(JSON.stringify(p), parts[1]!);
      return p;
    }
    throw new ApiFault(404, 'NOT_FOUND');
  }
  async close() {
    clearInterval(this.timer);
    this.stop.abort();
    await Promise.allSettled(this.active.values());
  }
}
