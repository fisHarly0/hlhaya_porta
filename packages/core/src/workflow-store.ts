import { type DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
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
      this.store.session(session);
      const existing = this.db
        .prepare('SELECT * FROM queued_inputs WHERE session_id=? AND client_id=?')
        .get(session, clientId);
      if (existing) {
        if (existing.text !== text || !!existing.initial_now !== sendNow)
          throw new ApiFault(409, 'IDEMPOTENCY_CONFLICT');
        return item(existing);
      }
      if (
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
      const row = this.db
        .prepare(
          "SELECT * FROM queued_inputs WHERE session_id=? AND state='queued' AND held=0 ORDER BY send_now DESC,rowid LIMIT 1",
        )
        .get(session);
      if (!row) return;
      const input = { clientTurnId: String(row.client_id), text: String(row.text) };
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
      for (const q of this.list(r.sessionId).filter((q) => q.sendNow && !q.held)) {
        add('user', [{ type: 'text', text: q.text }]);
        this.db.prepare("UPDATE queued_inputs SET state='consumed',run_id=? WHERE id=?").run(r.runId, q.id);
      }
      this.db.prepare('UPDATE runs SET assistant_message_id=? WHERE id=?').run(add('assistant', []), r.runId);
      return this.store.run(r.runId);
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
      const approval: ApprovalRequest = {
        id: randomUUID(),
        sessionId: r.sessionId,
        runId: r.runId,
        kind: p.kind,
        title: file ? '应用文件提案' : p.kind === 'mcp-action' ? '调用外部 MCP 工具' : '运行检查',
        summary: file ? p.file : p.kind === 'mcp-action' ? p.toolName : p.profile.label,
        payload: file
          ? { file: p.file, diff: p.diff, proposedText: p.replacement, messageId: r.assistantMessageId }
          : p.kind === 'mcp-action'
            ? {
                serverId: p.serverId,
                toolName: p.toolName,
                arguments: p.arguments,
                workspaceId: p.workspaceId,
              }
            : { program: p.profile.program, args: p.profile.args, cwd: p.root },
        fileSnapshots: file ? [p.snapshot] : undefined,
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
