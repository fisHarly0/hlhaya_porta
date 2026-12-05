import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ArenaCandidateState,
  ArenaGroupSummary,
  ArenaTurnRequest,
  ChatMessage,
  RelayAttemptTelemetry,
} from '@hlhaya-porta/contracts';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { builtInRates, estimate } from './model-rates.js';
import { ApiFault, type Store } from './store.js';
import { persist } from './tool-loop.js';

export class ArenaService {
  private readonly inflight = new Map<string, Promise<void>>();
  private readonly controllers = new Map<string, AbortController>();

  constructor(
    private readonly db: DatabaseSync,
    private readonly store: Store,
    private readonly gateway: RelayGateway,
    private readonly systemPrefix?: (sessionId: string) => Promise<string | undefined>,
    private readonly hydrateMessages?: (messages: ChatMessage[]) => Promise<ChatMessage[]>,
    private readonly onSettled?: (sessionId: string) => void,
  ) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS arena_groups (
        arena_group_id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        client_turn_id TEXT NOT NULL,
        request_hash TEXT NOT NULL DEFAULT '',
        user_message_id TEXT NOT NULL,
        prompt_text TEXT NOT NULL,
        winner_message_id TEXT,
        created_at TEXT NOT NULL,
        UNIQUE(session_id, client_turn_id)
      );
      CREATE INDEX IF NOT EXISTS idx_arena_groups_session ON arena_groups(session_id, created_at DESC);
      CREATE TABLE IF NOT EXISTS arena_candidates (
        run_id TEXT PRIMARY KEY,
        arena_group_id TEXT NOT NULL,
        session_id TEXT NOT NULL,
        assistant_message_id TEXT NOT NULL,
        model TEXT NOT NULL,
        channel_id TEXT,
        status TEXT NOT NULL,
        text TEXT NOT NULL DEFAULT '',
        ttft_ms INTEGER,
        cost_usd REAL,
        selected_in_arena INTEGER NOT NULL DEFAULT 0,
        error TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_arena_cands_group ON arena_candidates(arena_group_id);
      CREATE INDEX IF NOT EXISTS idx_arena_cands_session_status ON arena_candidates(session_id, status);
    `);
    // 启动恢复：将进程重启遗留的 running 竞技场候选统一收敛为 failed
    this.db
      .prepare(`UPDATE arena_candidates SET status = 'failed', error = 'DAEMON_RESTART' WHERE status = 'running'`)
      .run();
  }

  async close(): Promise<void> {
    for (const ctl of this.controllers.values()) ctl.abort();
    await Promise.allSettled(this.inflight.values());
  }

  hasActiveSessionArena(sessionId: string): boolean {
    const row = this.db
      .prepare(`SELECT 1 FROM arena_candidates WHERE session_id = ? AND status = 'running' LIMIT 1`)
      .get(sessionId);
    return Boolean(row);
  }

  listSessionGroups(sessionId: string): ArenaGroupSummary[] {
    this.store.session(sessionId);
    const groups = this.db
      .prepare(`SELECT * FROM arena_groups WHERE session_id = ? ORDER BY created_at ASC`)
      .all(sessionId) as Array<Record<string, unknown>>;
    return groups.map((g) => this.hydrateGroup(g));
  }

  getGroup(arenaGroupId: string): ArenaGroupSummary {
    const g = this.db
      .prepare(`SELECT * FROM arena_groups WHERE arena_group_id = ?`)
      .get(arenaGroupId) as Record<string, unknown> | undefined;
    if (!g) throw new ApiFault(404, 'ARENA_GROUP_NOT_FOUND');
    return this.hydrateGroup(g);
  }

  async waitForGroupCompletion(sessionId: string, arenaGroupId: string): Promise<ArenaGroupSummary> {
    const initial = this.getGroup(arenaGroupId);
    if (initial.sessionId !== sessionId) {
      throw new ApiFault(403, 'ARENA_SESSION_MISMATCH');
    }
    const p = this.inflight.get(arenaGroupId);
    if (p) await p;
    return this.getGroup(arenaGroupId);
  }

  async startArenaTurn(req: ArenaTurnRequest): Promise<{ group: ArenaGroupSummary; deduplicated: boolean }> {
    this.store.workbench.assertNotDeleted(req.sessionId);
    const models = [...new Set(req.models.map((m) => m.trim()).filter(Boolean))];
    if (models.length < 2 || models.length > 3) {
      throw new ApiFault(400, 'ARENA_REQUIRES_2_TO_3_MODELS');
    }
    const reqHash = createHash('sha256')
      .update(
        JSON.stringify([
          req.text,
          models,
          req.preferredChannelIds ?? null,
          req.enableReasoning ?? false,
        ]),
      )
      .digest('hex');

    const arenaGroupId = randomUUID();
    const userMessageId = randomUUID();
    const now = new Date().toISOString();

    const candidateSeeds = models.map((model) => ({
      runId: randomUUID(),
      assistantMessageId: randomUUID(),
      model,
      preferredChannelId: req.preferredChannelIds?.[model],
    }));

    const txResult = this.store.write((): { deduplicatedGroupId?: string } => {
      const session = this.store.workbench.assertNotDeleted(req.sessionId);
      const existing = this.db
        .prepare(`SELECT arena_group_id, request_hash FROM arena_groups WHERE session_id = ? AND client_turn_id = ?`)
        .get(req.sessionId, req.clientTurnId) as { arena_group_id: string; request_hash?: string } | undefined;
      if (existing) {
        if (existing.request_hash && existing.request_hash !== reqHash) {
          throw new ApiFault(409, 'IDEMPOTENCY_CONFLICT');
        }
        return { deduplicatedGroupId: existing.arena_group_id };
      }

      if (
        this.db
          .prepare(`SELECT 1 FROM runs WHERE session_id = ? AND client_turn_id = ? LIMIT 1`)
          .get(req.sessionId, req.clientTurnId) ||
        this.db
          .prepare(`SELECT 1 FROM queued_inputs WHERE session_id = ? AND client_id = ? LIMIT 1`)
          .get(req.sessionId, req.clientTurnId)
      ) {
        throw new ApiFault(409, 'TURN_ID_RESERVED');
      }

      const hasPendingApproval = Boolean(
        this.db
          .prepare(`SELECT 1 FROM approvals WHERE session_id = ? AND status IN ('pending', 'approved') LIMIT 1`)
          .get(req.sessionId),
      );
      if (
        session.activeRunId ||
        session.runStatus === 'running' ||
        session.runStatus === 'waiting_approval' ||
        hasPendingApproval ||
        this.hasActiveSessionArena(req.sessionId)
      ) {
        throw new ApiFault(409, 'SESSION_BUSY');
      }

      const maxOrdRow = this.db
        .prepare(`SELECT coalesce(max(ordinal), 0) AS m FROM messages WHERE session_id = ?`)
        .get(req.sessionId) as { m: number };
      let nextOrdinal = Number(maxOrdRow.m) + 1;

      this.db
        .prepare(
          `INSERT INTO messages (id, session_id, ordinal, role, commit_state, created_at)
           VALUES (?, ?, ?, 'user', 'committed', ?)`,
        )
        .run(userMessageId, req.sessionId, nextOrdinal++, now);
      this.db
        .prepare(`INSERT INTO message_parts (message_id, payload) VALUES (?, ?)`)
        .run(userMessageId, JSON.stringify({ type: 'text', text: req.text }));
      this.store.workbench.fts.indexMessage(req.sessionId, userMessageId);

      this.db
        .prepare(
          `INSERT INTO arena_groups (arena_group_id, session_id, client_turn_id, request_hash, user_message_id, prompt_text, winner_message_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL, ?)`,
        )
        .run(arenaGroupId, req.sessionId, req.clientTurnId, reqHash, userMessageId, req.text, now);

      for (const seed of candidateSeeds) {
        this.db
          .prepare(
            `INSERT INTO messages (id, session_id, ordinal, role, commit_state, created_at)
             VALUES (?, ?, ?, 'assistant', 'arena_candidate', ?)`,
          )
          .run(seed.assistantMessageId, req.sessionId, nextOrdinal++, now);
        this.db
          .prepare(
            `INSERT INTO arena_candidates (run_id, arena_group_id, session_id, assistant_message_id, model, channel_id, status, text, selected_in_arena)
             VALUES (?, ?, ?, ?, ?, ?, 'running', '', 0)`,
          )
          .run(
            seed.runId,
            arenaGroupId,
            req.sessionId,
            seed.assistantMessageId,
            seed.model,
            seed.preferredChannelId ?? null,
          );
      }

      this.db
        .prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`)
        .run(now, req.sessionId);
      return {};
    });

    if (txResult.deduplicatedGroupId) {
      return { group: this.getGroup(txResult.deduplicatedGroupId), deduplicated: true };
    }

    const groupCtl = new AbortController();
    this.controllers.set(arenaGroupId, groupCtl);

    const allDone = (async () => {
      try {
        const rawMessages = this.store.workbench.modelMessages(req.sessionId);
        const modelMessages = this.hydrateMessages ? await this.hydrateMessages(rawMessages) : rawMessages;
        const staticSystemPrefix = await this.systemPrefix?.(req.sessionId);
        await Promise.allSettled(
          candidateSeeds.map((seed) =>
            this.runSingleCandidate({
              sessionId: req.sessionId,
              seed,
              modelMessages,
              staticSystemPrefix,
              enableReasoning: req.enableReasoning,
              signal: groupCtl.signal,
            }),
          ),
        );
      } catch (prepErr) {
        const msg = prepErr instanceof Error ? prepErr.message : String(prepErr);
        const status = groupCtl.signal.aborted ? 'cancelled' : 'failed';
        await persist(() =>
          this.store.write(() => {
            this.db
              .prepare(
                `UPDATE arena_candidates SET status = ?, error = coalesce(error, ?)
                 WHERE arena_group_id = ? AND status = 'running'`,
              )
              .run(status, msg, arenaGroupId);
          }),
        );
      } finally {
        this.controllers.delete(arenaGroupId);
        this.inflight.delete(arenaGroupId);
        this.onSettled?.(req.sessionId);
      }
    })();
    this.inflight.set(arenaGroupId, allDone);

    return { group: this.getGroup(arenaGroupId), deduplicated: false };
  }

  private async runSingleCandidate(opts: {
    sessionId: string;
    seed: {
      runId: string;
      assistantMessageId: string;
      model: string;
      preferredChannelId?: string;
    };
    modelMessages: ChatMessage[];
    staticSystemPrefix?: string;
    enableReasoning?: boolean;
    signal: AbortSignal;
  }): Promise<void> {
    const { sessionId, seed, modelMessages, staticSystemPrefix, enableReasoning, signal } = opts;
    let textAcc = '';
    let ttftMs: number | undefined;
    let lastAttempt: RelayAttemptTelemetry | undefined;
    let streamErr: string | undefined;

    try {
      await this.gateway.invoke(
        {
          requestId: seed.runId,
          sessionId,
          model: seed.model,
          messages: modelMessages,
          staticSystemPrefix,
          preferredChannelId: seed.preferredChannelId,
          enableReasoning,
        },
        {
          signal,
          onDispatch: (l) => persist(() => this.store.log({ ...l, runId: undefined })),
          onAttempt: (l) => {
            lastAttempt = l;
            return persist(() => this.store.log({ ...l, runId: undefined }));
          },
          onEvent: async (e) => {
            if (e.type === 'output_started') {
              ttftMs = e.ttftMs;
              await persist(() => this.store.markOutput(seed.runId, e.attempt, e.ttftMs));
            } else if (e.type === 'stream_reset') {
              textAcc = '';
              await persist(() =>
                this.db
                  .prepare(`UPDATE arena_candidates SET text = '' WHERE run_id = ?`)
                  .run(seed.runId),
              );
            } else if (e.type === 'text_delta') {
              textAcc += e.delta;
              await persist(() =>
                this.db
                  .prepare(`UPDATE arena_candidates SET text = ?, ttft_ms = coalesce(?, ttft_ms) WHERE run_id = ?`)
                  .run(textAcc, ttftMs ?? null, seed.runId),
              );
            } else if (e.type === 'error') {
              streamErr = e.message || e.code;
            }
          },
        },
      );
    } catch (err) {
      streamErr = err instanceof Error ? err.message : String(err);
    }

    let costUsd: number | undefined;
    if (lastAttempt) {
      const targetModel = lastAttempt.reportedModel ?? lastAttempt.upstreamModel ?? seed.model;
      const customRow = this.db
        .prepare('SELECT rate FROM budget_rates WHERE channel = ? AND model = ?')
        .get(lastAttempt.channelId, targetModel) as { rate?: string } | undefined;
      const customRate = customRow?.rate ? JSON.parse(String(customRow.rate)) : undefined;
      const rate = customRate ?? builtInRates.find((r) => r.model === targetModel) ?? builtInRates[0];
      const charge = estimate(lastAttempt, rate);
      if (charge.kind === 'priced') {
        costUsd = Number(charge.pico) / 1e12;
      }
    }

    await persist(() =>
      this.store.write(() => {
        const finalStatus = signal.aborted
          ? 'cancelled'
          : streamErr
            ? 'failed'
            : 'completed';
        if (textAcc && finalStatus === 'completed') {
          this.db
            .prepare(`DELETE FROM message_parts WHERE message_id = ?`)
            .run(seed.assistantMessageId);
          this.db
            .prepare(`INSERT INTO message_parts (message_id, payload) VALUES (?, ?)`)
            .run(seed.assistantMessageId, JSON.stringify({ type: 'text', text: textAcc }));
        }
        this.db
          .prepare(
            `UPDATE arena_candidates
             SET status = ?, text = ?, channel_id = coalesce(?, channel_id), ttft_ms = coalesce(?, ttft_ms), cost_usd = ?, error = ?
             WHERE run_id = ?`,
          )
          .run(
            finalStatus,
            textAcc,
            lastAttempt?.channelId ?? null,
            ttftMs ?? lastAttempt?.ttftMs ?? null,
            costUsd ?? null,
            streamErr ?? null,
            seed.runId,
          );
      }),
    );
  }

  selectArenaWinner(input: {
    sessionId: string;
    arenaGroupId: string;
    winnerMessageId: string;
  }): ArenaGroupSummary {
    const group = this.getGroup(input.arenaGroupId);
    if (group.sessionId !== input.sessionId) {
      throw new ApiFault(403, 'ARENA_SESSION_MISMATCH');
    }
    const target = group.candidates.find((c) => c.assistantMessageId === input.winnerMessageId);
    if (!target) {
      throw new ApiFault(404, 'ARENA_CANDIDATE_NOT_FOUND');
    }
    if (target.status !== 'completed') {
      throw new ApiFault(409, 'ARENA_CANDIDATE_NOT_READY');
    }

    const now = new Date().toISOString();
    this.store.write(() => {
      for (const cand of group.candidates) {
        const isWin = cand.assistantMessageId === input.winnerMessageId;
        this.db
          .prepare(`UPDATE messages SET commit_state = ? WHERE id = ? AND session_id = ?`)
          .run(isWin ? 'committed' : 'arena_archived', cand.assistantMessageId, input.sessionId);
        this.db
          .prepare(`UPDATE arena_candidates SET selected_in_arena = ? WHERE run_id = ?`)
          .run(isWin ? 1 : 0, cand.runId);
        if (!isWin) {
          this.db
            .prepare(`DELETE FROM session_fts WHERE session_id = ? AND message_id = ? AND kind = 'message'`)
            .run(input.sessionId, cand.assistantMessageId);
        }
      }
      this.store.workbench.fts.indexMessage(input.sessionId, input.winnerMessageId);
      this.db
        .prepare(`UPDATE arena_groups SET winner_message_id = ? WHERE arena_group_id = ?`)
        .run(input.winnerMessageId, input.arenaGroupId);
      this.db
        .prepare(`UPDATE sessions SET updated_at = ? WHERE id = ?`)
        .run(now, input.sessionId);
    });
    return this.getGroup(input.arenaGroupId);
  }

  private hydrateGroup(g: Record<string, unknown>): ArenaGroupSummary {
    const arenaGroupId = String(g.arena_group_id);
    const rows = this.db
      .prepare(`SELECT * FROM arena_candidates WHERE arena_group_id = ? ORDER BY rowid ASC`)
      .all(arenaGroupId) as Array<Record<string, unknown>>;
    const candidates: ArenaCandidateState[] = rows.map((r) => ({
      runId: String(r.run_id),
      assistantMessageId: String(r.assistant_message_id),
      model: String(r.model),
      ...(r.channel_id ? { channelId: String(r.channel_id) } : {}),
      status: String(r.status) as ArenaCandidateState['status'],
      text: String(r.text ?? ''),
      ...(typeof r.ttft_ms === 'number' ? { ttftMs: r.ttft_ms } : {}),
      ...(typeof r.cost_usd === 'number' ? { costUsd: r.cost_usd } : {}),
      selectedInArena: Boolean(r.selected_in_arena),
      ...(r.error ? { error: String(r.error) } : {}),
    }));
    return {
      arenaGroupId,
      sessionId: String(g.session_id),
      userMessageId: String(g.user_message_id),
      promptText: String(g.prompt_text),
      ...(g.winner_message_id ? { winnerMessageId: String(g.winner_message_id) } : {}),
      candidates,
      createdAt: String(g.created_at),
    };
  }
}
