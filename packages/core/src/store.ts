import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { openSwitchboard,type SwitchOptions } from './switchboard.js';
import type {RelayGateway} from '@hlhaya-porta/relay-gateway';
import { BudgetBook } from './budget-book.js';
import { Diagnostics } from './diagnostics.js';
import { Schedules } from './schedules.js';
import { NativeLedger } from './native-ledger.js';
import { ExtensionSettings } from './extension-settings.js';
import { settingsInput, type EnginePreference } from './engine-settings.js';
import { MemoryLedger } from './memory-ledger.js';
import { UsageLedger } from './usage-ledger.js';
import { createHash, randomUUID } from 'node:crypto';
import type {
  UsageRole, ChatMessage, ChatMessagePart, SessionSummary, SessionDetail, RunRecord,
  CreateTurnRequest, TurnAcceptedResponse, ForkSessionRequest, CompactionRecord,
  RelayAttemptTelemetry, ModelFinishReason, ConversationTreeNode,
} from '@hlhaya-porta/contracts';
import { WorkflowStore, workflowSchema } from './workflow-store.js';
import { FileLedger, fileLedgerSchema } from './file-ledger.js';
import { runFields, sessionFields, schema } from './schema.js';
export class ApiFault extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}
const now = () => new Date().toISOString();
const active = "status IN ('running','waiting_approval')";
function compact<T>(row: object): T {
  return Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)) as T;
}
export type Terminal = 'completed' | 'cancelled' | 'failed' | 'interrupted';

import { trayActivity } from './tray-activity.js';
import { StudioStore } from './studio-store.js';
import { SessionWorkbench } from './session-workbench.js';
import { ContextService } from './context-service.js';
import { CheckService } from './check-service.js';
import { KnowledgeVaultService } from './knowledge-vault.js';
export class Store {
  readonly studio: StudioStore;
  readonly native: NativeLedger;
  readonly files: FileLedger;
  readonly extensionSettings: ExtensionSettings;
  readonly memories: MemoryLedger;
  readonly usage: UsageLedger;
  readonly budgets: BudgetBook;
  readonly workflow: WorkflowStore;
  readonly workbench: SessionWorkbench;
  openSwitchboard(dir:string, gateway:RelayGateway, options:SwitchOptions){
    return openSwitchboard(this.db,dir,gateway,options,t=>this.log(t),this.budgets);
  }
  diagnostics(...args:ConstructorParameters<typeof Diagnostics> extends [unknown,...infer A]?A:never) {
    return new Diagnostics(this.db,...args);
  }
  schedules(...args:ConstructorParameters<typeof Schedules> extends [unknown,...infer A]?A:never) {
    return new Schedules(this.db,...args);
  }
  context(...args:ConstructorParameters<typeof ContextService> extends [unknown,unknown,...infer A]?A:never) {
    return new ContextService(this.db,this,...args);
  }
  checks(...args:ConstructorParameters<typeof CheckService> extends [unknown,unknown,...infer A]?A:never) {
    return new CheckService(this.db,this,...args);
  }
  knowledge(...args:ConstructorParameters<typeof KnowledgeVaultService> extends [unknown,...infer A]?A:never) {
    return new KnowledgeVaultService(this.db,...args);
  }
  trayActivity() { return trayActivity(this.db); }
  rawDb() { return this.db; }
  enginePreference(): EnginePreference | null | undefined {
    const row = this.db.prepare("SELECT value FROM host_settings WHERE key='engine'").get();
    if (!row) return undefined;
    try { return settingsInput.parse(JSON.parse(String(row.value))); }
    catch { return null; }
  }
  saveEnginePreference(value: EnginePreference) {
    this.db.prepare("INSERT INTO host_settings(key,value) VALUES('engine',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(JSON.stringify(value));
  }
  private db: DatabaseSync;
  private owner: DatabaseSync;
  constructor(file: string, timeout = 500) {
    // 只占用独立的所有者文件。第二个 Daemon 不能把活着的 Run 当作崩溃残留。
    this.owner = new DatabaseSync(file + '.owner.sqlite', { timeout: 0 });
    try {
      this.owner.exec(
        'PRAGMA locking_mode=EXCLUSIVE; BEGIN EXCLUSIVE; CREATE TABLE IF NOT EXISTS owner(id INTEGER); COMMIT;',
      );
      this.db = new DatabaseSync(file, { timeout });
      try {
        const schemaVersion = Number(this.db.prepare('PRAGMA user_version').get()!.user_version);
        if (schemaVersion !== 0 && schemaVersion !== 1) throw new Error('UNSUPPORTED_DATABASE_VERSION');
        // Set the journal mode before opening one transaction for all first-run DDL and recovery.
        this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
        this.budgets = new BudgetBook(this.db, fn=>this.write(fn));
        this.workflow = new WorkflowStore(this.db, this);
        this.files = new FileLedger(this.db);
        this.memories = new MemoryLedger(this.db);
        this.usage = new UsageLedger(this.db);
        this.extensionSettings = new ExtensionSettings(this.db);
        this.native = new NativeLedger(this.db);
        this.studio = new StudioStore(this.db);
        this.workbench = new SessionWorkbench(this.db, this);
        this.db.exec(schema);
        this.db.exec('CREATE TABLE IF NOT EXISTS host_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL)');
        if (schemaVersion === 0) this.db.exec('PRAGMA user_version=1');
        this.db.exec(workflowSchema);
        this.db.exec('CREATE TABLE IF NOT EXISTS schedule_proposals(id TEXT PRIMARY KEY,session TEXT NOT NULL,rule TEXT NOT NULL,body TEXT NOT NULL)');
        this.db.exec(fileLedgerSchema);
        this.workbench.migrate();
        // 文件后像已提交但进程在审批回执前退出时，通过同一笔变更认回已落盘的提案。
        this.db.exec(`UPDATE approvals SET status='applied' WHERE status='failed' AND id IN
          (SELECT json_extract(record,'$.approvalId') FROM file_changes WHERE phase='applied')`);
        // 已经发出请求但进程未收到最终用量时，保留尝试身份和不确定计费状态供核对。
        this.db
          .exec(`UPDATE usage_logs SET payload=json_set(payload,'$.status','failed','$.errorCode','DAEMON_RESTART',
          '$.usage',json('{"usageKnown":false,"billingUncertain":true}'))
          WHERE json_extract(payload,'$.status')='in_flight'`);
        this.budgets.recover();
        this.db
          .prepare(
            `UPDATE runs SET status='interrupted',error_code='DAEMON_RESTART',finished_at=?,last_event_sequence=last_event_sequence+1 WHERE ${active}`,
          )
          .run(now());
        this.db
          .prepare(
            "UPDATE sessions SET run_status='interrupted',active_run_id=NULL,updated_at=? WHERE active_run_id IS NOT NULL",
          )
          .run(now());
        this.db.exec('COMMIT');
      } catch (e) {
        if (this.db.isTransaction) this.db.exec('ROLLBACK');
        this.db.close();
        throw e;
      }
    } catch (e) {
      this.owner.close();
      throw e;
    }
  }
  close() {
    try {
      this.db.close();
    } finally {
      this.owner.close();
    }
  }
  // 这个连接只在同一个 JS 线程使用。回调全部同步，事务之间按调用顺序串行。
  write<T>(fn: () => T): T {
    if (this.db.isTransaction) return fn();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
  private one<T>(sql: string, args: SQLInputValue[], missing = 'NOT_FOUND'): T {
    const row = this.db.prepare(sql).get(...args);
    if (!row) throw new ApiFault(404, missing);
    return compact<T>(row);
  }
  private all<T>(sql: string, ...args: SQLInputValue[]): T[] {
    return this.db
      .prepare(sql)
      .all(...args)
      .map((row) => compact<T>(row));
  }
  private addSession(title: string, model: string, workspacePath?: string, parent?: string, source?: string) {
    const id = randomUUID(),
      at = now();
    this.db
      .prepare(
        'INSERT INTO sessions(id,title,model,workspace_path,parent_session_id,forked_from_message_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',
      )
      .run(id, title, model, workspacePath ?? null, parent ?? null, source ?? null, at, at);
    return id;
  }
  session(id: string) {
    return this.one<SessionSummary>(`SELECT ${sessionFields} FROM sessions WHERE id=?`, [id]);
  }
  hasWorkspaceSession(workspace:string, session:string) {
    return !!this.db.prepare(`SELECT 1 FROM sessions s JOIN session_workspaces w ON s.id=w.session_id
      WHERE w.workspace_id=? AND s.id=? AND s.deleted_at IS NULL`).get(workspace,session);
  }
  workspaceSummaries(workspace: string, term: string, limit: number) {
    // Share only the saved recap and structured activity. Raw turns can contain private pasted input.
    const rows = this.db.prepare(`WITH scoped AS (
      SELECT s.id,s.title,s.updated_at AS updatedAt,s.run_status AS status,
        (SELECT count(*) FROM messages WHERE session_id=s.id AND commit_state='committed') AS committed,
        (SELECT summary FROM compactions WHERE session_id=s.id ORDER BY created_at DESC,rowid DESC LIMIT 1) AS recap,
        (SELECT json_extract(n.body,'$.deliveries[#-1].verdict')||' · '||coalesce(json_extract(n.body,'$.deliveries[#-1].reason'),'')
         FROM native_tasks n WHERE n.session=s.id AND json_extract(n.body,'$.workspaceKey')=w.workspace_id
         AND json_array_length(n.body,'$.deliveries')>0 ORDER BY n.rowid DESC LIMIT 1) AS review
      FROM sessions s JOIN session_workspaces w ON w.session_id=s.id
      WHERE w.workspace_id=? AND s.deleted_at IS NULL)
      SELECT * FROM scoped WHERE instr(lower(title||' '||coalesce(recap,'')||' '||coalesce(review,'')),lower(?))>0
      ORDER BY updatedAt DESC,id LIMIT ?`).all(workspace, term, limit);
    return rows.map((r) => ({id:String(r.id),title:String(r.title),updatedAt:String(r.updatedAt),
      summary:r.recap ? String(r.recap) : `已提交 ${r.committed} 条消息，最近状态 ${r.status}`,
      review:r.review ? String(r.review) : undefined}));
  }
  sessions() {
    return this.all<SessionSummary>(
      `SELECT ${sessionFields} FROM sessions WHERE deleted_at IS NULL ORDER BY pinned_at IS NOT NULL DESC, pinned_at DESC, updated_at DESC, id`,
    );
  }
  bindWorkspace(id: string, workspace: string) {
    this.db
      .prepare('INSERT OR IGNORE INTO session_workspaces(session_id,workspace_id) VALUES(?,?)')
      .run(id, workspace);
  }
  create(title: string, model: string, workspacePath?: string, workspace?: string) {
    return this.write(() => {
      const id = this.addSession(title, model, workspacePath);
      if (workspace) this.bindWorkspace(id, workspace);
      this.workbench.fts.indexTitle(id, title);
      return this.session(id);
    });
  }
  tree() {
    return this
      .all<ConversationTreeNode>(`SELECT id AS sessionId,title,origin,parent_session_id AS parentSessionId,forked_from_message_id AS forkedFromMessageId,
    (SELECT count(*) FROM messages WHERE session_id=sessions.id) AS messageCount,run_status AS runStatus,active_run_id AS activeRunId,pinned_at AS pinnedAt,updated_at AS updatedAt FROM sessions WHERE deleted_at IS NULL ORDER BY pinned_at IS NOT NULL DESC,created_at,id`);
  }
  run(id: string) {
    return this.one<RunRecord>(`SELECT ${runFields} FROM runs WHERE id=?`, [id]);
  }
  private append(id: string, part: ChatMessagePart) {
    this.db
      .prepare('INSERT INTO message_parts(message_id,payload) VALUES(?,?)')
      .run(id, JSON.stringify(part));
  }
  messages(id: string, committedOnly = false): ChatMessage[] {
    const filter = committedOnly ? " AND m.commit_state='committed'" : '';
    const rows = this.all<Omit<ChatMessage, 'parts'>>(
      `SELECT m.id,m.ordinal,m.role,m.commit_state AS commitState,m.created_at AS createdAt
       FROM messages m WHERE m.session_id=?${filter} ORDER BY m.ordinal`,
      id,
    );
    const swipeMeta = new Map<string, { count: number; activeIndex: number }>();
    for (const r of this.db
      .prepare(
        'SELECT message_id, COUNT(*) AS cnt, MAX(CASE WHEN is_active = 1 THEN swipe_index ELSE 0 END) AS activeIdx FROM message_swipes WHERE session_id = ? GROUP BY message_id',
      )
      .all(id) as Array<{ message_id: string; cnt: number; activeIdx: number }>) {
      swipeMeta.set(String(r.message_id), { count: Number(r.cnt), activeIndex: Number(r.activeIdx) });
    }
    const messages = rows.map((m) => {
      const sw = swipeMeta.get(m.id);
      return {
        ...m,
        ...(sw && sw.count > 0 ? { swipeCount: sw.count, activeSwipeIndex: sw.activeIndex } : {}),
        parts: [] as ChatMessagePart[],
      };
    });
    const byId = new Map(messages.map((m) => [m.id, m]));
    const parts = this.db
      .prepare(
        `SELECT p.message_id,p.payload FROM message_parts p JOIN messages m ON m.id=p.message_id WHERE m.session_id=?${filter} ORDER BY m.ordinal,p.n`,
      )
      .iterate(id);
    for (const row of parts) {
      const m = byId.get(String(row.message_id))!;
      const part = JSON.parse(String(row.payload)) as ChatMessagePart,
        prev = m.parts.at(-1);
      if (part.type === 'text' && prev?.type === 'text' && !prev.providerMeta && !part.providerMeta)
        prev.text += part.text;
      else if (part.type === 'reasoning' && prev?.type === 'reasoning' && !prev.providerMeta) {
        prev.text += part.text;
        if (part.providerMeta) prev.providerMeta = part.providerMeta;
      } else m.parts.push(part);
    }
    return messages;
  }
  detail(id: string): SessionDetail {
    const s = this.session(id);
    return {
      ...s,
      ...this.one<{ createdAt: string }>('SELECT created_at AS createdAt FROM sessions WHERE id=?', [id]),
      messages: this.messages(id),
      runs: this.all<RunRecord>(`SELECT ${runFields} FROM runs WHERE session_id=? ORDER BY rowid`, id),
      compactions: this.all<CompactionRecord>(
        'SELECT id,session_id AS sessionId,boundary AS compactedUpToMessageId,from_ordinal AS fromOrdinal,to_ordinal AS toOrdinal,summary_sha256 AS summarySha256,summary AS summaryMarkdown,saved AS savedTokensEstimate,created_at AS createdAt FROM compactions WHERE session_id=? ORDER BY rowid',
        id,
      ),
      pendingApprovals: this.workflow.pending(id),
      queuedInputs: this.workflow.list(id),
      mediaJobs: [],
    };
  }
  addCompaction(c: CompactionRecord) {
    this.write(() => {
      this.one("SELECT id FROM messages WHERE id=? AND session_id=? AND commit_state='committed'", [
        c.compactedUpToMessageId,
        c.sessionId,
      ]);
      this.db
        .prepare(
          'INSERT INTO compactions(id,session_id,boundary,summary,saved,created_at,from_ordinal,to_ordinal,summary_sha256) VALUES(?,?,?,?,?,?,?,?,?)',
        )
        .run(
          c.id,
          c.sessionId,
          c.compactedUpToMessageId,
          c.summaryMarkdown,
          c.savedTokensEstimate ?? null,
          c.createdAt,
          c.fromOrdinal ?? null,
          c.toOrdinal ?? null,
          c.summarySha256 ?? null,
        );
    });
  }
  fork(id: string, req: ForkSessionRequest) {
    return this.write(() => {
      const parent = this.workbench.assertNotDeleted(id);
      const target = this.one<{ ordinal: number }>(
        "SELECT ordinal FROM messages WHERE id=? AND session_id=? AND commit_state IN ('committed','arena_archived')",
        [req.fromMessageId, id], 'INVALID_FORK_POINT',
      );
      const skip = new Set<string>();
      try {
        const g = this.db.prepare('SELECT arena_group_id FROM arena_candidates WHERE assistant_message_id=? AND session_id=?').get(req.fromMessageId, id) as { arena_group_id?: string } | undefined;
        if (g?.arena_group_id) for (const s of this.db.prepare('SELECT assistant_message_id FROM arena_candidates WHERE arena_group_id=? AND assistant_message_id<>?').all(g.arena_group_id, req.fromMessageId)) skip.add(String(s.assistant_message_id));
      } catch {}
      const childTitle = req.title ?? parent.title;
      const child = this.addSession(childTitle, parent.model, parent.workspacePath, id, req.fromMessageId);
      this.workbench.fts.indexTitle(child, childTitle);
      if (parent.workspaceId) this.bindWorkspace(child, parent.workspaceId);
      for (const m of this.all<{ id: string; ordinal: number; role: string; at: string }>(
        "SELECT id,ordinal,role,created_at AS at FROM messages WHERE session_id=? AND ordinal<=? AND (commit_state='committed' OR id=?) ORDER BY ordinal",
        id, target.ordinal, req.fromMessageId,
      )) {
        if (skip.has(m.id)) continue;
        const copy = randomUUID();
        this.db.prepare("INSERT INTO messages VALUES(?,?,?,?,'committed',?)").run(copy, child, m.ordinal, m.role, m.at);
        this.db.prepare('INSERT INTO message_parts(message_id,payload) SELECT ?,payload FROM message_parts WHERE message_id=? ORDER BY n').run(copy, m.id);
        if (m.role === 'user' || m.role === 'assistant') this.workbench.fts.indexMessage(child, copy);
      }
      return this.detail(child);
    });
  }
  engineThread(sid:string,workspace:string,fingerprint:string){
    const row=this.db.prepare('SELECT thread FROM engine_threads WHERE session=? AND workspace=? AND fingerprint=?').get(sid,workspace,fingerprint);
    return row ? String(row.thread) : undefined;
  }
  bindEngine(sid:string,workspace:string,fingerprint:string,thread:string){
    this.db.prepare('INSERT OR REPLACE INTO engine_threads VALUES(?,?,?,?)').run(sid,workspace,fingerprint,thread);
  }
  private turnHash(input: CreateTurnRequest, model: string) {
    const identity: unknown[] = [
      input.text,
      model,
      input.preferredChannelId ?? null,
      input.enableReasoning ?? false,
    ];
    if (input.engine==='codex-app-server') identity.push(input.engine,input.billingFingerprint);
    if (input.selections?.length)
      identity.push(
        input.selections.map((s) => [s.workspaceId, s.relativePath, s.startLine, s.endLine, s.sha256]),
      );
    if (input.gitContexts?.length) identity.push(input.gitContexts);
    if (input.images?.length) identity.push(input.images.map((i) => i.sha256));
    if (input.documents?.length) identity.push(input.documents.map((d) => d.sha256));
    if (input.useKnowledgeVault) identity.push('kv');
    if (input.promptContext) identity.push(input.promptContext);
    if (input.maxSteps !== undefined) identity.push(input.maxSteps);
    return createHash('sha256').update(JSON.stringify(identity)).digest('hex');
  }
  replay(id: string, input: CreateTurnRequest): TurnAcceptedResponse | undefined {
    const previous = this.db
      .prepare('SELECT id,model,request_hash FROM runs WHERE session_id=? AND client_turn_id=?')
      .get(id, input.clientTurnId);
    if (!previous) return;
    if (previous.request_hash !== this.turnHash(input, input.model ?? String(previous.model)))
      throw new ApiFault(409, 'IDEMPOTENCY_CONFLICT');
    return { run: this.run(String(previous.id)), deduplicated: true };
  }
  accept(id: string, input: CreateTurnRequest, fromQueue = false, evidence?: string): TurnAcceptedResponse {
    return this.write(() => {
      const s = this.workbench.assertNotDeleted(id),
        model = input.model ?? s.model;
      const previous = this.replay(id, input);
      if (previous) return previous;
      if ((input.selections?.length || input.gitContexts?.length || input.documents?.length) && !evidence)
        throw new ApiFault(400, 'SELECTION_NOT_VERIFIED');
      const hash = this.turnHash(input, model);
      const hasArena = Boolean(
        this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='arena_groups'").get(),
      );
      if (
        (!fromQueue &&
          this.db
            .prepare('SELECT 1 FROM queued_inputs WHERE session_id=? AND client_id=?')
            .get(id, input.clientTurnId)) ||
        (hasArena &&
          this.db
            .prepare('SELECT 1 FROM arena_groups WHERE session_id=? AND client_turn_id=?')
            .get(id, input.clientTurnId))
      )
        throw new ApiFault(409, 'TURN_ID_RESERVED');
      if (
        s.activeRunId ||
        (hasArena &&
          this.db
            .prepare("SELECT 1 FROM arena_candidates WHERE session_id=? AND status='running' LIMIT 1")
            .get(id))
      )
        throw new ApiFault(409, 'SESSION_BUSY');
      const run = randomUUID(),
        user = randomUUID(),
        assistant = randomUUID(),
        at = now();
      const seq = this.one<{ n: number }>(
        'SELECT COALESCE(MAX(ordinal),0)+1 AS n FROM messages WHERE session_id=?',
        [id],
      ).n;
      const insert = this.db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?)');
      insert.run(user, id, seq, 'user', 'committed', at);
      this.append(user, { type: 'text', text: input.text });
      for (const img of input.images ?? []) {
        this.append(user, {
          type: 'image',
          sha256: img.sha256,
          mimeType: img.mimeType,
          byteLength: img.byteLength,
          ...(img.fileName ? { fileName: img.fileName } : {}),
        });
      }
      if (evidence) this.append(user, { type: 'text', text: '\n工作区选区引用\n' + evidence });
      this.workbench.fts.indexMessage(id, user);
      insert.run(assistant, id, seq + 1, 'assistant', 'interrupted_partial', at);
      this.db
        .prepare(
          "INSERT INTO runs(id,session_id,client_turn_id,request_hash,model,user_message_id,assistant_message_id,status,started_at) VALUES(?,?,?,?,?,?,?,'running',?)",
        )
        .run(run, id, input.clientTurnId, hash, model, user, assistant, at);
      if(input.engine==='codex-app-server') this.db.prepare('INSERT INTO engine_runs VALUES(?,?)').run(run,input.billingFingerprint!);
      this.db
        .prepare("UPDATE sessions SET active_run_id=?,run_status='running',updated_at=? WHERE id=?")
        .run(run, at, id);
      return { run: this.run(run), deduplicated: false };
    });
  }
  event(id: string, part?: ChatMessagePart): RunRecord | undefined {
    return this.write(() => {
      const updated = this.db
        .prepare(`UPDATE runs SET last_event_sequence=last_event_sequence+1 WHERE id=? AND ${active}`)
        .run(id);
      if (!updated.changes) return;
      const run = this.run(id);
      if (part) this.append(run.assistantMessageId, part);
      return run;
    });
  }
  finish(id: string, status: Terminal, reason?: ModelFinishReason, code?: string): RunRecord | undefined {
    return this.write(() => {
      const at = now();
      const changed = this.db
        .prepare(
          `UPDATE runs SET status=?,finish_reason=?,error_code=?,error_message=?,finished_at=?,last_event_sequence=last_event_sequence+1 WHERE id=? AND ${active}`,
        )
        .run(status, reason ?? null, code ?? null, code ?? null, at, id);
      if (!changed.changes) return;
      const run = this.run(id);
      if (status !== 'completed') this.workflow.hold(run.sessionId, id);
      if (status === 'completed') {
        this.db
          .prepare("UPDATE messages SET commit_state='committed' WHERE id=?")
          .run(run.assistantMessageId);
        this.workbench.fts.indexMessage(run.sessionId, run.assistantMessageId);
      }
      this.db
        .prepare(
          'UPDATE sessions SET active_run_id=NULL,run_status=?,updated_at=? WHERE id=? AND active_run_id=?',
        )
        .run(status, at, run.sessionId, id);
      return run;
    });
  }
  markOutput(requestId: string, attempt: number, ttftMs: number) {
    this.write(() =>
      this.db
        .prepare(
          "UPDATE usage_logs SET payload=json_set(payload,'$.outputStarted',json('true'),'$.ttftMs',?) WHERE request_id=? AND attempt=?",
        )
        .run(ttftMs, requestId, attempt),
    );
  }
  log(entry: RelayAttemptTelemetry, role: UsageRole = 'planner') {
    this.write(() => {
      this.db
        .prepare(
          'INSERT INTO usage_logs VALUES(?,?,?,?,?) ON CONFLICT(request_id,attempt) DO UPDATE SET payload=excluded.payload',
        )
        .run(
          entry.requestId,
          entry.attempt,
          role === 'planner' ? (entry.runId ?? null) : null,
          entry.channelId,
          JSON.stringify({ ...entry, role }),
        );
      this.budgets.record(entry);
    });
  }
}
