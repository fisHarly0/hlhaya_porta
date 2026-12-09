import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import {
  redactSecrets,
  type BranchCompareView,
  type BranchSideMetrics,
  type ChatMessage,
  type CompactSessionRequest,
  type CompactionRecord,
  type SessionLifecycleCommand,
  type SessionSummary,
} from '@hlhaya-porta/contracts';
import { sessionFields } from './schema.js';
import { SessionFts } from './session-fts.js';
import { ApiFault, type Store } from './store.js';

const now = () => new Date().toISOString();
const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

export const lifecycleInput = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('rename'), title: z.string().trim().min(1).max(300) }),
  z.strictObject({ action: z.literal('pin'), pinned: z.boolean() }),
  z.strictObject({ action: z.literal('trash') }),
  z.strictObject({ action: z.literal('restore') }),
  z.strictObject({ action: z.literal('purge') }),
]) satisfies z.ZodType<SessionLifecycleCommand>;

export const compactInput = z.strictObject({
  upToMessageId: z.uuid().optional(),
  customSummary: z.string().trim().min(1).max(32_000).optional(),
  operationId: z.uuid().optional(),
}) satisfies z.ZodType<CompactSessionRequest>;

function ensureColumn(db: DatabaseSync, table: string, col: string, ddl: string) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
}

function plainTextOf(msg: ChatMessage): string {
  return msg.parts
    .flatMap((p) => {
      if (p.type === 'text') return [p.text];
      if (p.type !== 'tool_result') return [];
      const raw = p.toolResult;
      if (typeof raw === 'string') return [raw];
      const s = (raw as { summary?: unknown } | null)?.summary;
      return typeof s === 'string' ? [s] : [];
    })
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export class SessionWorkbench {
  readonly fts: SessionFts;
  constructor(
    private db: DatabaseSync,
    private store: Store,
  ) {
    this.fts = new SessionFts(db);
  }

  migrate() {
    ensureColumn(this.db, 'sessions', 'pinned_at', 'TEXT');
    ensureColumn(this.db, 'compactions', 'from_ordinal', 'INTEGER');
    ensureColumn(this.db, 'compactions', 'to_ordinal', 'INTEGER');
    ensureColumn(this.db, 'compactions', 'summary_sha256', 'TEXT');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS message_swipes (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        message_id TEXT NOT NULL,
        swipe_index INTEGER NOT NULL,
        text TEXT NOT NULL,
        model TEXT,
        is_active INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        UNIQUE(message_id, swipe_index)
      );
      CREATE INDEX IF NOT EXISTS idx_message_swipes_msg ON message_swipes(message_id, swipe_index);
    `);
    this.fts.initAndBackfill();
  }

  isBusy(sessionId: string): boolean {
    return this.isSessionBusyOrPending(sessionId);
  }

  assertNotDeleted(sessionId: string) {
    const s = this.store.session(sessionId);
    if (s.deletedAt) throw new ApiFault(409, 'SESSION_DELETED');
    return s;
  }

  private isSessionBusyOrPending(sessionId: string): boolean {
    const s = this.store.session(sessionId);
    if (s.activeRunId || s.runStatus === 'running' || s.runStatus === 'waiting_approval') return true;
    const pending = this.db
      .prepare("SELECT 1 FROM approvals WHERE session_id = ? AND status IN ('pending', 'approved') LIMIT 1")
      .get(sessionId);
    if (pending) return true;
    try {
      const arenaRunning = this.db
        .prepare("SELECT 1 FROM arena_candidates WHERE session_id = ? AND status = 'running' LIMIT 1")
        .get(sessionId);
      return Boolean(arenaRunning);
    } catch {
      return false;
    }
  }

  trashedSessions(): SessionSummary[] {
    return this.db
      .prepare(`SELECT ${sessionFields} FROM sessions WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id`)
      .all()
      .map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null)) as unknown as SessionSummary);
  }

  lifecycle(sessionId: string, cmd: SessionLifecycleCommand): { deleted?: boolean; session?: SessionSummary } {
    return this.store.write(() => {
      const current = this.store.session(sessionId);
      const stamp = now();
      switch (cmd.action) {
        case 'rename': {
          if (current.deletedAt) throw new ApiFault(409, 'SESSION_DELETED');
          this.db.prepare('UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?').run(cmd.title, stamp, sessionId);
          this.fts.indexTitle(sessionId, cmd.title);
          return { session: this.store.session(sessionId) };
        }
        case 'pin': {
          if (current.deletedAt) throw new ApiFault(409, 'SESSION_DELETED');
          this.db
            .prepare('UPDATE sessions SET pinned_at = ?, updated_at = ? WHERE id = ?')
            .run(cmd.pinned ? stamp : null, stamp, sessionId);
          return { session: this.store.session(sessionId) };
        }
        case 'trash': {
          if (this.isSessionBusyOrPending(sessionId)) throw new ApiFault(409, 'SESSION_BUSY');
          if (!current.deletedAt) {
            this.db.prepare('UPDATE sessions SET deleted_at = ?, pinned_at = NULL, updated_at = ? WHERE id = ?').run(stamp, stamp, sessionId);
          }
          return { session: this.store.session(sessionId) };
        }
        case 'restore': {
          this.db.prepare('UPDATE sessions SET deleted_at = NULL, updated_at = ? WHERE id = ?').run(stamp, sessionId);
          this.fts.indexTitle(sessionId, current.title);
          return { session: this.store.session(sessionId) };
        }
        case 'purge': {
          if (!current.deletedAt) throw new ApiFault(409, 'MUST_TRASH_BEFORE_PURGE');
          if (this.isSessionBusyOrPending(sessionId)) throw new ApiFault(409, 'SESSION_BUSY');
          // 保留子分支谱系不断链，且保留已结算的 usage_logs / budget / file_changes 审计记录。
          this.db
            .prepare('UPDATE sessions SET parent_session_id = ?, forked_from_message_id = NULL WHERE parent_session_id = ?')
            .run(current.parentSessionId ?? null, sessionId);
          this.db
            .prepare('UPDATE usage_logs SET run_id = NULL WHERE run_id IN (SELECT id FROM runs WHERE session_id = ?)')
            .run(sessionId);
          this.fts.removeSession(sessionId);
          this.db
            .prepare(
              'DELETE FROM engine_next_turn WHERE run_id IN (SELECT id FROM runs WHERE session_id = ?) OR entry_id IN (SELECT id FROM queued_inputs WHERE session_id = ?)',
            )
            .run(sessionId, sessionId);
          this.db
            .prepare('DELETE FROM engine_queue WHERE entry_id IN (SELECT id FROM queued_inputs WHERE session_id = ?)')
            .run(sessionId);
          this.db.prepare('DELETE FROM engine_runs WHERE run_id IN (SELECT id FROM runs WHERE session_id = ?)').run(sessionId);
          this.db.prepare('DELETE FROM engine_threads WHERE session = ?').run(sessionId);
          this.db.prepare('DELETE FROM approvals WHERE session_id = ?').run(sessionId);
          this.db.prepare('DELETE FROM queued_inputs WHERE session_id = ?').run(sessionId);
          this.db.prepare('DELETE FROM compactions WHERE session_id = ?').run(sessionId);
          this.db.prepare('DELETE FROM runs WHERE session_id = ?').run(sessionId);
          try {
            this.db.prepare('DELETE FROM arena_candidates WHERE session_id = ?').run(sessionId);
            this.db.prepare('DELETE FROM arena_groups WHERE session_id = ?').run(sessionId);
          } catch {}
          this.db
            .prepare('DELETE FROM message_parts WHERE message_id IN (SELECT id FROM messages WHERE session_id = ?)')
            .run(sessionId);
          this.db.prepare('DELETE FROM message_swipes WHERE session_id = ?').run(sessionId);
          this.db.prepare('DELETE FROM messages WHERE session_id = ?').run(sessionId);
          this.db.prepare('DELETE FROM session_workspaces WHERE session_id = ?').run(sessionId);
          this.db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
          return { deleted: true };
        }
      }
    });
  }

  latestCompaction(sessionId: string): CompactionRecord | undefined {
    const row = this.db
      .prepare(
        `SELECT c.id, c.session_id AS sessionId, c.boundary AS compactedUpToMessageId,
                COALESCE(c.from_ordinal, 1) AS fromOrdinal,
                COALESCE(c.to_ordinal, (SELECT m.ordinal FROM messages m WHERE m.id = c.boundary AND m.session_id = c.session_id)) AS toOrdinal,
                c.summary_sha256 AS summarySha256,
                c.summary AS summaryMarkdown, c.saved AS savedTokensEstimate, c.created_at AS createdAt
         FROM compactions c WHERE c.session_id = ? ORDER BY rowid DESC LIMIT 1`,
      )
      .get(sessionId);
    if (!row) return undefined;
    return Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)) as unknown as CompactionRecord;
  }

  hasCompaction(sessionId: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM compactions WHERE session_id = ? LIMIT 1').get(sessionId));
  }

  compact(sessionId: string, req: CompactSessionRequest = {}): CompactionRecord {
    return this.store.write(() => {
      this.assertNotDeleted(sessionId);
      if (this.isSessionBusyOrPending(sessionId)) throw new ApiFault(409, 'SESSION_BUSY');

      if (req.operationId) {
        const existing = this.db
          .prepare(
            `SELECT id, session_id AS sessionId, boundary AS compactedUpToMessageId,
                    from_ordinal AS fromOrdinal, to_ordinal AS toOrdinal, summary_sha256 AS summarySha256,
                    summary AS summaryMarkdown, saved AS savedTokensEstimate, created_at AS createdAt
             FROM compactions WHERE id = ?`,
          )
          .get(req.operationId);
        if (existing) {
          if (existing.sessionId !== sessionId) throw new ApiFault(409, 'IDEMPOTENCY_CONFLICT');
          return Object.fromEntries(Object.entries(existing).filter(([, v]) => v !== null)) as unknown as CompactionRecord;
        }
      }

      const committed = this.store.messages(sessionId, true);
      if (!committed.length) throw new ApiFault(400, 'NOTHING_TO_COMPACT');

      let boundaryMsg: ChatMessage | undefined;
      if (req.upToMessageId) {
        boundaryMsg = committed.find((m) => m.id === req.upToMessageId);
        if (!boundaryMsg) throw new ApiFault(400, 'INVALID_COMPACTION_BOUNDARY');
      } else {
        // 默认保留最近一轮已提交问答作为尾部原文，若总消息不足 4 条则压缩至当前最后一条已提交消息。
        const idx = committed.length > 2 ? committed.length - 3 : committed.length - 1;
        boundaryMsg = committed[idx];
      }
      if (!boundaryMsg) throw new ApiFault(400, 'NOTHING_TO_COMPACT');

      const prior = this.latestCompaction(sessionId);
      if (prior?.toOrdinal && boundaryMsg.ordinal < prior.toOrdinal) {
        throw new ApiFault(409, 'COMPACTION_BOUNDARY_REGRESSED');
      }

      const deltaMessages = committed.filter(
        (m) => m.ordinal > (prior?.toOrdinal ?? 0) && m.ordinal <= boundaryMsg.ordinal,
      );
      const rawChars = committed
        .filter((m) => m.ordinal <= boundaryMsg.ordinal)
        .reduce((sum, m) => sum + plainTextOf(m).length, 0);

      let summaryBody: string;
      if (req.customSummary?.trim()) {
        summaryBody = redactSecrets(req.customSummary.trim()).text;
      } else {
        const bullets = deltaMessages
          .filter((m) => m.role === 'user' || m.role === 'assistant')
          .map((m) => {
            const snippet = redactSecrets(plainTextOf(m)).text.slice(0, 180);
            return `- [#${m.ordinal} ${m.role === 'user' ? '用户' : '助手'}] ${snippet}`;
          });
        summaryBody = [
          prior ? `### 先前摘要 (#1..#${prior.toOrdinal})\n${prior.summaryMarkdown}` : '',
          `### 归档要点 (#${(prior?.toOrdinal ?? 0) + 1}..#${boundaryMsg.ordinal})`,
          ...(bullets.length ? bullets : ['- （仅含工具步骤与状态确认）']),
        ]
          .filter(Boolean)
          .join('\n\n');
      }

      const digest = sha256(summaryBody);
      const saved = Math.max(1, Math.ceil(Math.max(12, rawChars - summaryBody.length) / 3));
      const record: CompactionRecord = {
        id: req.operationId ?? randomUUID(),
        sessionId,
        compactedUpToMessageId: boundaryMsg.id,
        fromOrdinal: 1,
        toOrdinal: boundaryMsg.ordinal,
        summarySha256: digest,
        summaryMarkdown: summaryBody,
        savedTokensEstimate: saved,
        createdAt: now(),
      };

      this.db
        .prepare(
          'INSERT INTO compactions(id, session_id, boundary, summary, saved, created_at, from_ordinal, to_ordinal, summary_sha256) VALUES(?,?,?,?,?,?,?,?,?)',
        )
        .run(
          record.id,
          record.sessionId,
          record.compactedUpToMessageId,
          record.summaryMarkdown,
          record.savedTokensEstimate ?? null,
          record.createdAt,
          record.fromOrdinal ?? 1,
          record.toOrdinal ?? boundaryMsg.ordinal,
          record.summarySha256 ?? digest,
        );

      // 解除旧 Codex 线程绑定，使下一轮官方引擎自动开启新线程并按压缩摘要重建上下文。
      this.db.prepare('DELETE FROM engine_threads WHERE session = ?').run(sessionId);
      return record;
    });
  }

  modelMessages(sessionId: string): ChatMessage[] {
    const all = this.store.messages(sessionId, true);
    const active = this.latestCompaction(sessionId);
    if (!active || !active.toOrdinal) return all;
    const tail = all.filter((m) => m.ordinal > active.toOrdinal!);
    const hash = active.summarySha256 ?? sha256(active.summaryMarkdown);
      const recapUser: ChatMessage = {
        id: `compact-user-${active.id}`,
        ordinal: 0,
        role: 'user',
        commitState: 'committed',
        createdAt: active.createdAt,
        parts: [{ type: 'text', text: `[上下文压缩摘要 #1..#${active.toOrdinal} · sha256:${hash}]\n${active.summaryMarkdown}` }],
      };
      const recapAck: ChatMessage = {
        id: `compact-ack-${active.id}`,
        ordinal: 0,
        role: 'assistant',
        commitState: 'committed',
        createdAt: active.createdAt,
        parts: [{ type: 'text', text: `已载入 #1..#${active.toOrdinal} 压缩摘要，继续当前会话。` }],
      };
      return [recapUser, recapAck, ...tail];
  }

  engineContextPrefix(sessionId: string, currentRunId: string): string | undefined {
    const active = this.latestCompaction(sessionId);
    if (!active || !active.toOrdinal) return undefined;
    const run = this.store.run(currentRunId);
    const tail = this.store
      .messages(sessionId, true)
      .filter((m) => m.ordinal > active.toOrdinal! && m.id !== run.userMessageId && (m.role === 'user' || m.role === 'assistant'));
    const hash = active.summarySha256 ?? sha256(active.summaryMarkdown);
    const lines = [
      `[上下文压缩摘要 #1..#${active.toOrdinal} · sha256:${hash}]`,
      active.summaryMarkdown,
    ];
    if (tail.length) {
      lines.push('[压缩后近期对话]');
      for (const m of tail) {
        lines.push(`#${m.ordinal} ${m.role === 'user' ? '用户' : '助手'}: ${redactSecrets(plainTextOf(m)).text}`);
      }
    }
    lines.push('[当前回合指令]');
    return lines.join('\n');
  }

  compare(leftId: string, rightId: string): BranchCompareView {
    if (leftId === rightId) throw new ApiFault(400, 'COMPARE_REQUIRES_DISTINCT_SESSIONS');
    const leftSess = this.store.session(leftId);
    const rightSess = this.store.session(rightId);

    const chainOf = (startId: string) => {
      const chain: SessionSummary[] = [];
      const seen = new Set<string>();
      let cur: string | undefined = startId;
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        try {
          const s = this.store.session(cur);
          chain.push(s);
          cur = s.parentSessionId;
        } catch {
          break;
        }
      }
      return chain;
    };

    const leftChain = chainOf(leftId);
    const rightChain = chainOf(rightId);
    const rightSet = new Set(rightChain.map((s) => s.id));
    const lca = leftChain.find((s) => rightSet.has(s.id));
    if (!lca) throw new ApiFault(400, 'SESSIONS_NOT_IN_SAME_LINEAGE');

    // 定位两分支在共同祖先上的分叉序号边界。
    const stepFromLca = (chain: SessionSummary[]) => {
      const idx = chain.findIndex((s) => s.id === lca.id);
      return idx > 0 ? chain[idx - 1] : undefined;
    };
    const leftChild = stepFromLca(leftChain);
    const rightChild = stepFromLca(rightChain);
    const forkMsgId = leftChild?.forkedFromMessageId ?? rightChild?.forkedFromMessageId;
    let forkOrdinal = 0;
    const ordinals: number[] = [];
    for (const child of [leftChild, rightChild]) {
      if (child?.forkedFromMessageId) {
        const row = this.db
          .prepare('SELECT ordinal FROM messages WHERE id = ?')
          .get(child.forkedFromMessageId);
        if (typeof row?.ordinal === 'number') ordinals.push(Number(row.ordinal));
      }
    }
    if (ordinals.length) forkOrdinal = Math.min(...ordinals);

    const buildSide = (s: SessionSummary): BranchSideMetrics => {
      const msgs = this.store.messages(s.id, true).filter((m) => m.ordinal > forkOrdinal);
      const runs = this.db
        .prepare('SELECT id, started_at, finished_at, user_message_id FROM runs WHERE session_id = ?')
        .all(s.id)
        .filter((r) => {
          const u = this.db.prepare('SELECT ordinal FROM messages WHERE id = ?').get(String(r.user_message_id));
          return typeof u?.ordinal === 'number' ? Number(u.ordinal) > forkOrdinal : true;
        });

      let totalDurationMs = 0;
      let knownInputTokens = 0;
      let knownOutputTokens = 0;
      let unknownUsageRuns = 0;

      for (const r of runs) {
        if (r.started_at && r.finished_at) {
          const dt = Date.parse(String(r.finished_at)) - Date.parse(String(r.started_at));
          if (Number.isFinite(dt) && dt > 0) totalDurationMs += dt;
        }
        const logs = this.db
          .prepare('SELECT payload FROM usage_logs WHERE run_id = ?')
          .all(String(r.id));
        if (!logs.length) {
          unknownUsageRuns++;
          continue;
        }
        let runHasUnknown = false;
        for (const l of logs) {
          const p = JSON.parse(String(l.payload)) as {
            usage?: { usageKnown?: boolean; inputTokens?: number; outputTokens?: number };
          };
          if (p.usage?.usageKnown && typeof p.usage.inputTokens === 'number' && typeof p.usage.outputTokens === 'number') {
            knownInputTokens += p.usage.inputTokens;
            knownOutputTokens += p.usage.outputTokens;
          } else {
            runHasUnknown = true;
          }
        }
        if (runHasUnknown) unknownUsageRuns++;
      }

      return {
        sessionId: s.id,
        title: s.title,
        model: s.model,
        turns: msgs,
        runCount: runs.length,
        totalDurationMs,
        knownInputTokens,
        knownOutputTokens,
        unknownUsageRuns,
      };
    };

    return {
      leftSessionId: leftId,
      rightSessionId: rightId,
      commonAncestorSessionId: lca.id,
      ...(forkMsgId ? { forkMessageId: forkMsgId } : {}),
      forkOrdinal,
      left: buildSide(leftSess),
      right: buildSide(rightSess),
    };
  }

  async route(
    req: IncomingMessage,
    url: URL,
    parseBody: <T>(req: IncomingMessage, shape: z.ZodType<T>) => Promise<T>,
  ): Promise<{ status: number; data: unknown } | undefined> {
    const p = url.pathname;
    const method = req.method;
    if (method === 'GET' && p === '/api/sessions/trash') {
      return { status: 200, data: this.trashedSessions() };
    }
    if (method === 'GET' && p === '/api/sessions/search') {
      const q = url.searchParams.get('query') ?? '';
      const rawLimit = url.searchParams.get('limit');
      const limit = rawLimit ? Number(rawLimit) : 30;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ApiFault(400, 'INVALID_REQUEST');
      return { status: 200, data: this.fts.search(q, limit) };
    }
    if (method === 'GET' && p === '/api/sessions/compare') {
      const left = z.uuid().safeParse(url.searchParams.get('left'));
      const right = z.uuid().safeParse(url.searchParams.get('right'));
      if (!left.success || !right.success) throw new ApiFault(400, 'INVALID_REQUEST');
      return { status: 200, data: this.compare(left.data, right.data) };
    }
    const parts = p.split('/');
    if (parts.length === 5 && parts[1] === 'api' && parts[2] === 'sessions' && method === 'POST') {
      const id = z.uuid().safeParse(parts[3]);
      if (!id.success) throw new ApiFault(400, 'INVALID_REQUEST');
      if (parts[4] === 'lifecycle') {
        const cmd = await parseBody(req, lifecycleInput);
        return { status: 200, data: this.lifecycle(id.data, cmd) };
      }
      if (parts[4] === 'compact') {
        const body = await parseBody(req, compactInput);
        return { status: 201, data: this.compact(id.data, body) };
      }
    }
    return undefined;
  }
}
