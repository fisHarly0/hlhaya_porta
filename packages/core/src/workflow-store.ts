import { type DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type {
  QueuedInputItem,
  ApprovalRequest,
  ApprovalStatus,
  ChatMessagePart,
  RunRecord,
} from '@hlhaya-porta/contracts';
import type { Proposal } from '@hlhaya-porta/capability-bus';
import { ApiFault, type Store } from './store.js';

export const workflowSchema = `
CREATE TABLE IF NOT EXISTS queued_inputs(
 id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),client_id TEXT NOT NULL,text TEXT NOT NULL,
 initial_now INTEGER NOT NULL,send_now INTEGER NOT NULL,held INTEGER NOT NULL DEFAULT 0,state TEXT NOT NULL DEFAULT 'queued',
 run_id TEXT REFERENCES runs(id),created_at TEXT NOT NULL,UNIQUE(session_id,client_id));
CREATE INDEX IF NOT EXISTS queue_session ON queued_inputs(session_id,state,held,send_now);
CREATE TABLE IF NOT EXISTS approvals(
 id TEXT PRIMARY KEY,session_id TEXT NOT NULL REFERENCES sessions(id),run_id TEXT NOT NULL REFERENCES runs(id),
 message_id TEXT NOT NULL,call_id TEXT NOT NULL,status TEXT NOT NULL,public_json TEXT NOT NULL, resolved_at TEXT,
 UNIQUE(run_id,message_id,call_id));
UPDATE queued_inputs SET held=1 WHERE state='queued';
UPDATE approvals SET status='failed',resolved_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE status IN ('pending','approved');`;
const at = () => new Date().toISOString();
function item(r: Record<string, unknown>): QueuedInputItem {
  return {
    id: String(r.id),
    clientTurnId: String(r.client_id),
    text: String(r.text),
    createdAt: String(r.created_at),
    sendNow: !!r.send_now,
    held: !!r.held,
    state: r.state as QueuedInputItem['state'],
    ...(r.run_id ? { runId: String(r.run_id) } : {}),
  };
}
export class WorkflowStore {
  constructor(
    private db: DatabaseSync,
    private store: Store,
  ) {}
  list(session: string) {
    return this.db
      .prepare(
        "SELECT * FROM queued_inputs WHERE session_id=? AND state='queued' ORDER BY send_now DESC,rowid",
      )
      .all(session)
      .map(item);
  }
  private entry(id: string) {
    const r = this.db.prepare('SELECT * FROM queued_inputs WHERE id=?').get(id);
    if (!r) throw new ApiFault(404, 'QUEUE_NOT_FOUND');
    return item(r);
  }
  actionRead(session: string, id: string) {
    const r = this.db.prepare('SELECT * FROM queued_inputs WHERE session_id=? AND id=?').get(session, id);
    if (!r) throw new ApiFault(404, 'QUEUE_NOT_FOUND');
    return item(r);
  }
  enqueue(session: string, clientId: string, text: string, sendNow: boolean) {
    return this.store.write(() => {
      this.store.workbench.assertNotDeleted(session);
      const existing = this.db
        .prepare('SELECT * FROM queued_inputs WHERE session_id=? AND client_id=?')
        .get(session, clientId);
      if (existing) {
        if (existing.text !== text || !!existing.initial_now !== sendNow)
          throw new ApiFault(409, 'IDEMPOTENCY_CONFLICT');
        return item(existing);
      }
      const inArena =
        this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='arena_groups'").get() &&
        this.db.prepare('SELECT 1 FROM arena_groups WHERE session_id=? AND client_turn_id=?').get(session, clientId);
      if (
        inArena ||
        this.db.prepare('SELECT 1 FROM runs WHERE session_id=? AND client_turn_id=?').get(session, clientId)
      )
        throw new ApiFault(409, 'TURN_ID_RESERVED');
      const count = this.db
        .prepare("SELECT count(*) AS n FROM queued_inputs WHERE session_id=? AND state='queued'")
        .get(session)!;
      if (Number(count.n) >= 100) throw new ApiFault(429, 'QUEUE_FULL');
      const id = randomUUID();
      this.db
        .prepare(
          'INSERT INTO queued_inputs(id,session_id,client_id,text,initial_now,send_now,created_at) VALUES(?,?,?,?,?,?,?)',
        )
        .run(id, session, clientId, text, +sendNow, +sendNow, at());
      return this.entry(id);
    });
  }
  action(session: string, id: string, action: 'resume' | 'remove' | 'send-now') {
    return this.store.write(() => {
      const row = this.db.prepare('SELECT * FROM queued_inputs WHERE id=? AND session_id=?').get(id, session);
      if (!row) throw new ApiFault(404, 'QUEUE_NOT_FOUND');
      if (row.state === 'queued') {
        if (action === 'remove')
          this.db.prepare("UPDATE queued_inputs SET state='deleted' WHERE id=?").run(id);
        else
          this.db
            .prepare('UPDATE queued_inputs SET held=0,send_now=? WHERE id=?')
            .run(action === 'send-now' ? 1 : row.send_now, id);
      }
      return this.entry(id);
    });
  }
  next(session: string) {
    return this.store.write(() => {
      if (this.store.session(session).activeRunId) return;
      const arenaBusy =
        this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='arena_candidates'").get() &&
        this.db.prepare("SELECT 1 FROM arena_candidates WHERE session_id=? AND status='running' LIMIT 1").get(session);
      if (arenaBusy) return;
      const row = this.db
        .prepare(
          "SELECT * FROM queued_inputs WHERE session_id=? AND state='queued' AND held=0 ORDER BY send_now DESC,rowid LIMIT 1",
        )
        .get(session);
      if (!row) return;
      const binding=this.db.prepare('SELECT fingerprint FROM engine_queue WHERE entry_id=?').get(row.id);
      const input = { clientTurnId: String(row.client_id), text: String(row.text),
        ...(binding?{engine:'codex-app-server' as const,billingFingerprint:String(binding.fingerprint)}:{}) };
      const run = this.store.accept(session, input, true).run;
      this.db.prepare("UPDATE queued_inputs SET state='consumed',run_id=? WHERE id=?").run(run.runId, row.id);
      return { run, input };
    });
  }
  hold(session: string, id: string) {
    this.db.prepare("UPDATE queued_inputs SET held=1 WHERE session_id=? AND state='queued'").run(session);
    this.db
      .prepare(
        "UPDATE approvals SET status='failed',resolved_at=? WHERE run_id=? AND status IN ('pending','approved')",
      )
      .run(at(), id);
  }
  nextStep(r: RunRecord, results: ChatMessagePart[]) {
    return this.store.write(() => {
      const fresh = this.store.run(r.runId);
      if (fresh.status !== 'running' || fresh.assistantMessageId !== r.assistantMessageId)
        throw new ApiFault(409, 'RUN_NOT_ACTIVE');
      this.db.prepare("UPDATE messages SET commit_state='committed' WHERE id=?").run(r.assistantMessageId);
      this.store.workbench.fts.indexMessage(r.sessionId, r.assistantMessageId);
      let ordinal = Number(
        this.db.prepare('SELECT MAX(ordinal) AS n FROM messages WHERE session_id=?').get(r.sessionId)!.n,
      );
      const add = (role: string, parts: ChatMessagePart[]) => {
        const id = randomUUID();
        this.db
          .prepare('INSERT INTO messages VALUES(?,?,?,?,?,?)')
          .run(
            id,
            r.sessionId,
            ++ordinal,
            role,
            role === 'assistant' ? 'interrupted_partial' : 'committed',
            at(),
          );
        for (const p of parts)
          this.db
            .prepare('INSERT INTO message_parts(message_id,payload) VALUES(?,?)')
            .run(id, JSON.stringify(p));
        return id;
      };
      add('tool', results);
      // 官方引擎条目已绑定费用来源；手动恢复后也只能由独立的官方回合领取。
      const nativeQueue = this.db.prepare(`SELECT id,text FROM queued_inputs q
        WHERE session_id=? AND state='queued' AND send_now=1 AND held=0
        AND NOT EXISTS (SELECT 1 FROM engine_queue e WHERE e.entry_id=q.id) ORDER BY q.rowid`);
      for (const q of nativeQueue.all(r.sessionId)) {
        const umid = add('user', [{ type: 'text', text: String(q.text) }]);
        this.store.workbench.fts.indexMessage(r.sessionId, umid);
        this.db.prepare("UPDATE queued_inputs SET state='consumed',run_id=? WHERE id=?").run(r.runId, q.id);
      }
      this.db.prepare('UPDATE runs SET assistant_message_id=? WHERE id=?').run(add('assistant', []), r.runId);
      return this.store.run(r.runId);
    });
  }
  bindQueuedEngine(session:string,id:string,run:string){
    const target = this.db.prepare(`SELECT e.fingerprint FROM runs r JOIN engine_runs e ON e.run_id=r.id
      WHERE r.session_id=? AND r.id=?`).get(session, run);
    if (!target) throw new ApiFault(409, 'ENGINE_TARGET_MISMATCH');
    this.actionRead(session, id);
    this.db.prepare('INSERT OR IGNORE INTO engine_queue(entry_id,fingerprint) VALUES(?,?)').run(id, target.fingerprint);
    const binding = this.db.prepare('SELECT fingerprint FROM engine_queue WHERE entry_id=?').get(id);
    if (binding?.fingerprint !== target.fingerprint) throw new ApiFault(409, 'BILLING_FINGERPRINT_CHANGED');
  }
  fallbackAfter(session:string,id:string,run:string){
    this.db.prepare(`INSERT OR IGNORE INTO engine_next_turn(entry_id,run_id)
      SELECT q.id,r.id FROM queued_inputs q JOIN engine_queue e ON e.entry_id=q.id
      JOIN runs r ON r.session_id=q.session_id JOIN engine_runs er ON er.run_id=r.id AND er.fingerprint=e.fingerprint
      WHERE q.session_id=? AND q.id=? AND q.state='queued' AND r.id=? AND r.status IN ('running','completed')`).run(session,id,run);
    this.releaseFallbacks(session,run);
  }
  releaseFallbacks(session:string,run:string){
    this.db.prepare(`UPDATE queued_inputs SET held=0 WHERE session_id=? AND state='queued' AND id IN
      (SELECT n.entry_id FROM engine_next_turn n JOIN runs r ON r.id=n.run_id WHERE n.run_id=? AND r.status='completed')`).run(session,run);
  }
  claimSteer(id:string){return !!this.db.prepare('UPDATE engine_queue SET claimed=1 WHERE entry_id=? AND claimed=0').run(id).changes;}
  holdEntry(session:string,id:string){
    this.db.prepare("UPDATE queued_inputs SET held=1 WHERE session_id=? AND id=? AND state='queued'").run(session,id);
  }
  consumeSteer(session:string,id:string,run:string) {
    this.store.write(()=>{
      const q=this.actionRead(session,id);
      if(q.state!=='queued') return;
      this.db.prepare("UPDATE queued_inputs SET state='consumed',run_id=? WHERE id=? AND session_id=?").run(run,id,session);
      const ordinal=Number(this.db.prepare('SELECT max(ordinal) AS n FROM messages WHERE session_id=?').get(session)?.n??0)+1;
      const mid=randomUUID();
      this.db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?)').run(mid,session,ordinal,'user','committed',at());
      this.db.prepare('INSERT INTO message_parts(message_id,payload) VALUES(?,?)').run(mid,JSON.stringify({type:'text',text:q.text}));
      this.store.workbench.fts.indexMessage(session, mid);
    });
  }
  proposeEngine(r:RunRecord,call:string,info:Pick<ApprovalRequest,'kind'|'title'|'summary'|'payload'>){
    return this.store.write(()=>{
      this.phase(r.runId,'running','waiting_approval');
      const a:ApprovalRequest={...info,id:randomUUID(),sessionId:r.sessionId,runId:r.runId,status:'pending',createdAt:at()};
      this.db.prepare("INSERT INTO approvals(id,session_id,run_id,message_id,call_id,status,public_json) VALUES(?,?,?,?,?,'pending',?)")
        .run(a.id,r.sessionId,r.runId,r.assistantMessageId,call,JSON.stringify(a));
      return a;
    });
  }
  private phase(id: string, expected: string, status: string) {
    const changed = this.db
      .prepare('UPDATE runs SET status=? WHERE id=? AND status=?')
      .run(status, id, expected);
    if (!changed.changes) throw new ApiFault(409, 'RUN_NOT_ACTIVE');
    this.db.prepare('UPDATE sessions SET run_status=? WHERE active_run_id=?').run(status, id);
  }
  propose(r: RunRecord, callId: string, p: Proposal) {
    return this.store.write(() => {
      this.phase(r.runId, 'running', 'waiting_approval');
      const file = p.kind === 'file-diff';
      const changeset = p.kind === 'changeset';
      const isDelete = file && p.replacement === null;
      const isAdHocExec = p.kind === 'shell-exec' && Boolean(p.adHoc);
      const approval: ApprovalRequest = {
        id: randomUUID(),
        sessionId: r.sessionId,
        runId: r.runId,
        kind: p.kind,
        title: file
          ? isDelete
            ? '删除文件提案'
            : '应用文件提案'
          : changeset
            ? '应用多文件原子变更集'
            : p.kind === 'mcp-action'
              ? '调用外部 MCP 工具'
              : isAdHocExec
                ? '执行临时命令'
                : '运行检查',
        summary: file
          ? p.file
          : changeset
            ? p.summary
            : p.kind === 'mcp-action'
              ? p.toolName
              : isAdHocExec
                ? (p.commandText ?? p.profile.label).slice(0, 120)
                : p.profile.label,
        payload: file
          ? {
              file: p.file,
              diff: p.diff,
              ...(isDelete ? { deleted: true } : {}),
              proposedText: p.replacement,
              messageId: r.assistantMessageId,
            }
          : changeset
            ? {
                files: p.files.map((f) => ({
                  file: f.file,
                  diff: f.diff,
                  ...(f.replacement === null ? { deleted: true } : {}),
                  proposedText: f.replacement,
                })),
                messageId: r.assistantMessageId,
              }
            : p.kind === 'mcp-action'
              ? {
                  serverId: p.serverId,
                  toolName: p.toolName,
                  arguments: p.arguments,
                  workspaceId: p.workspaceId,
                }
              : {
                  program: p.profile.program,
                  args: p.profile.args,
                  cwd: p.relativeCwd ? path.join(p.root, p.relativeCwd) : p.root,
                  ...(p.adHoc
                    ? {
                        adHoc: true,
                        command: p.commandText,
                        ...(p.reason ? { reason: p.reason } : {}),
                        riskHints: p.riskHints ?? [],
                        ...(p.timeoutMs !== undefined ? { timeoutMs: p.timeoutMs } : {}),
                      }
                    : {}),
                },
        fileSnapshots: file ? [p.snapshot] : changeset ? p.files.map((f) => f.snapshot) : undefined,
        status: 'pending',
        createdAt: at(),
      };
      this.db
        .prepare(
          "INSERT INTO approvals(id,session_id,run_id,message_id,call_id,status,public_json) VALUES(?,?,?,?,?,'pending',?)",
        )
        .run(approval.id, r.sessionId, r.runId, r.assistantMessageId, callId, JSON.stringify(approval));
      return approval;
    });
  }
  approval(id: string) {
    const r = this.db.prepare('SELECT * FROM approvals WHERE id=?').get(id);
    if (!r) throw new ApiFault(404, 'APPROVAL_NOT_FOUND');
    return {
      ...JSON.parse(String(r.public_json)),
      status: r.status,
      resolvedAt: r.resolved_at ?? undefined,
    } as ApprovalRequest;
  }
  pending(session: string) {
    return this.db
      .prepare(
        "SELECT id FROM approvals WHERE session_id=? AND status IN ('pending','approved') ORDER BY rowid",
      )
      .all(session)
      .map((r) => this.approval(String(r.id)));
  }
  decide(id: string, approve: boolean) {
    return this.store.write(() => {
      const a = this.approval(id);
      if (a.status !== 'pending') return { changed: false, approval: a };
      this.phase(a.runId, 'waiting_approval', 'running');
      this.db
        .prepare("UPDATE approvals SET status=?,resolved_at=? WHERE id=? AND status='pending'")
        .run(approve ? 'approved' : 'rejected', at(), id);
      return { changed: true, approval: this.approval(id) };
    });
  }
  settle(id: string, status: ApprovalStatus) {
    this.store.write(() =>
      this.db
        .prepare("UPDATE approvals SET status=?,resolved_at=? WHERE id=? AND status='approved'")
        .run(status, at(), id),
    );
  }
}
