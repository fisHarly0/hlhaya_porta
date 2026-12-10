import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import {
  applyDepthInjections,
  type ArenaCandidateState,
  type ArenaGroupSummary,
  type ArenaStreamEvent,
  type ArenaTurnRequest,
  type ChatMessage,
  type ChatMessagePart,
  type ModelRate,
  type RelayAttemptTelemetry,
  type RelayStreamEvent,
  type ToolExecutionOutput,
  type TurnPromptContext,
} from '@hlhaya-porta/contracts';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { builtInRates, estimate } from './model-rates.js';
import { ApiFault, type Store } from './store.js';
import { persist } from './tool-loop.js';

const MAX_ARENA_TOOL_STEPS = 6;
const MAX_ARENA_SSE_LISTENERS = 8;
const ARENA_SSE_HIGH_WATER = 256 * 1024;

function ensureArenaColumn(db: DatabaseSync, col: string, ddl: string): void {
  const cols = db.prepare('PRAGMA table_info(arena_candidates)').all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === col)) {
    db.exec(`ALTER TABLE arena_candidates ADD COLUMN ${col} ${ddl}`);
  }
}

export class ArenaService {
  private readonly inflight = new Map<string, Promise<void>>();
  private readonly controllers = new Map<string, AbortController>();
  private readonly streams = new Map<string, Set<ServerResponse>>();

  constructor(
    private readonly db: DatabaseSync,
    private readonly store: Store,
    private readonly gateway: RelayGateway,
    private readonly systemPrefix?: (sessionId: string) => Promise<string | undefined>,
    private readonly hydrateMessages?: (messages: ChatMessage[]) => Promise<ChatMessage[]>,
    private readonly onSettled?: (sessionId: string) => void,
    private readonly busFor?: (sessionId: string) => CapabilityBus | undefined,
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
    ensureArenaColumn(this.db, 'tool_steps', 'INTEGER NOT NULL DEFAULT 0');
    // 启动恢复：将进程重启遗留的 running 竞技场候选统一收敛为 failed
    this.db
      .prepare(`UPDATE arena_candidates SET status = 'failed', error = 'DAEMON_RESTART' WHERE status = 'running'`)
      .run();
  }

  private writeSse(res: ServerResponse, ev: ArenaStreamEvent): void {
    if (res.destroyed || res.writableEnded) return;
    const frame = `data: ${JSON.stringify(ev)}\n\n`;
    if (res.writableLength + Buffer.byteLength(frame) > ARENA_SSE_HIGH_WATER) {
      res.destroy();
      return;
    }
    res.write(frame);
    if (ev.type === 'group_done') res.end();
  }

  private emitStream(arenaGroupId: string, ev: ArenaStreamEvent): void {
    const listeners = this.streams.get(arenaGroupId);
    if (!listeners) return;
    for (const res of [...listeners]) {
      this.writeSse(res, ev);
      if (ev.type === 'group_done' || res.destroyed) listeners.delete(res);
    }
    if (listeners.size === 0) this.streams.delete(arenaGroupId);
  }

  subscribeGroup(sessionId: string, arenaGroupId: string, req: IncomingMessage, res: ServerResponse): void {
    const group = this.getGroup(arenaGroupId);
    if (group.sessionId !== sessionId) throw new ApiFault(403, 'ARENA_SESSION_MISMATCH');

    const listeners = this.streams.get(arenaGroupId) ?? new Set<ServerResponse>();
    if (listeners.size >= MAX_ARENA_SSE_LISTENERS) {
      throw new ApiFault(429, 'TOO_MANY_ARENA_STREAMS');
    }

    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
    });
    res.flushHeaders();
    this.writeSse(res, { type: 'snapshot', group });
    if (res.destroyed || res.writableEnded) return;

    const stillActive =
      this.inflight.has(arenaGroupId) ||
      group.candidates.some((c) => c.status === 'running' || c.status === 'queued');
    if (!stillActive) {
      this.writeSse(res, { type: 'group_done', group });
      return;
    }

    listeners.add(res);
    this.streams.set(arenaGroupId, listeners);
    const keepalive = setInterval(() => {
      if (res.destroyed || res.writableEnded) return;
      if (res.writableLength > ARENA_SSE_HIGH_WATER) res.destroy();
      else res.write(': keepalive\n\n');
    }, 15_000);
    keepalive.unref?.();
    const cleanup = () => {
      clearInterval(keepalive);
      listeners.delete(res);
      if (listeners.size === 0) this.streams.delete(arenaGroupId);
    };
    req.once('close', cleanup);
    res.once('close', cleanup);
  }

  cancelGroup(sessionId: string, arenaGroupId: string): ArenaGroupSummary {
    const group = this.getGroup(arenaGroupId);
    if (group.sessionId !== sessionId) throw new ApiFault(403, 'ARENA_SESSION_MISMATCH');
    this.controllers.get(arenaGroupId)?.abort();
    return this.getGroup(arenaGroupId);
  }

  async close(): Promise<void> {
    for (const ctl of this.controllers.values()) ctl.abort();
    await Promise.allSettled(this.inflight.values());
    for (const listeners of this.streams.values()) {
      for (const res of listeners) {
        if (!res.destroyed && !res.writableEnded) res.end();
      }
    }
    this.streams.clear();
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
          req.enableTools ?? true,
          req.promptContext ?? null,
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
        const hydrated = this.hydrateMessages ? await this.hydrateMessages(rawMessages) : rawMessages;
        const modelMessages = applyDepthInjections(
          hydrated,
          req.promptContext?.depthInjections,
          req.promptContext?.assistantPrefill,
        );
        const basePrefix = await this.systemPrefix?.(req.sessionId);
        const staticSystemPrefix =
          [basePrefix, req.promptContext?.systemPrefix].filter(Boolean).join('\n\n') || undefined;
        await Promise.allSettled(
          candidateSeeds.map((seed) =>
            this.runSingleCandidate({
              arenaGroupId,
              sessionId: req.sessionId,
              seed,
              modelMessages,
              staticSystemPrefix,
              promptContext: req.promptContext,
              enableReasoning: req.enableReasoning,
              enableTools: req.enableTools ?? true,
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
        try {
          this.emitStream(arenaGroupId, { type: 'group_done', group: this.getGroup(arenaGroupId) });
        } catch {
          // 忽略关闭阶段状态读取异常
        }
        this.onSettled?.(req.sessionId);
      }
    })();
    this.inflight.set(arenaGroupId, allDone);

    return { group: this.getGroup(arenaGroupId), deduplicated: false };
  }

  private computeAttemptCost(attempt: RelayAttemptTelemetry, fallbackModel: string): number {
    const targetModel = attempt.reportedModel ?? attempt.upstreamModel ?? fallbackModel;
    const customRow = this.db
      .prepare('SELECT rate FROM budget_rates WHERE channel = ? AND model = ?')
      .get(attempt.channelId, targetModel) as { rate?: string } | undefined;
    let customRate: ModelRate | undefined;
    if (customRow?.rate) {
      try {
        customRate = JSON.parse(String(customRow.rate)) as ModelRate;
      } catch {
        customRate = undefined;
      }
    }
    const rate = customRate ?? builtInRates.find((r) => r.model === targetModel);
    if (!rate) return 0;
    const charge = estimate(attempt, rate);
    return charge.kind === 'priced' ? Number(charge.pico) / 1e12 : 0;
  }

  private async runSingleCandidate(opts: {
    arenaGroupId: string;
    sessionId: string;
    seed: {
      runId: string;
      assistantMessageId: string;
      model: string;
      preferredChannelId?: string;
    };
    modelMessages: ChatMessage[];
    staticSystemPrefix?: string;
    promptContext?: TurnPromptContext;
    enableReasoning?: boolean;
    enableTools: boolean;
    signal: AbortSignal;
  }): Promise<void> {
    const {
      arenaGroupId,
      sessionId,
      seed,
      modelMessages,
      staticSystemPrefix,
      promptContext,
      enableReasoning,
      enableTools,
      signal,
    } = opts;
    let textAcc = '';
    let ttftMs: number | undefined;
    let totalCostUsd = 0;
    let hasPricedCost = false;
    let lastChannelId: string | undefined;
    let streamErr: string | undefined;
    let toolSteps = 0;

    const available = enableTools ? this.busFor?.(sessionId) : undefined;
    const loaded = new Set<string>();
    const candidateMessages: ChatMessage[] = modelMessages.map((m) => ({
      ...m,
      parts: [...m.parts],
    }));

    let dirtyCharsSinceFlush = 0;
    let lastDbFlushAt = 0;
    const flushCandidateText = async () => {
      if (dirtyCharsSinceFlush === 0) return;
      dirtyCharsSinceFlush = 0;
      lastDbFlushAt = Date.now();
      await persist(() =>
        this.db
          .prepare(`UPDATE arena_candidates SET text = ?, ttft_ms = coalesce(?, ttft_ms) WHERE run_id = ?`)
          .run(textAcc, ttftMs ?? null, seed.runId),
      );
    };

    try {
      for (let step = 1; step <= MAX_ARENA_TOOL_STEPS; step++) {
        signal.throwIfAborted();
        const requestId = step === 1 ? seed.runId : `${seed.runId}/${step}`;
        const toolCalls: Array<Extract<RelayStreamEvent, { type: 'tool_call' }>> = [];
        let finishReason: string | undefined;
        let lastAttempt: RelayAttemptTelemetry | undefined;
        const readOnlyTools = available
          ? available
              .tools(loaded)
              .filter(
                (t) =>
                  !t.name.startsWith('mcp_') &&
                  t.name !== 'web_fetch' &&
                  available.isReadOnlyTool(t.name),
              )
          : undefined;

        await this.gateway.invoke(
          {
            requestId,
            sessionId,
            model: seed.model,
            messages: candidateMessages,
            staticSystemPrefix,
            temperature: promptContext?.temperature,
            preferredChannelId: seed.preferredChannelId,
            enableReasoning,
            tools: readOnlyTools?.length ? readOnlyTools : undefined,
          },
          {
            signal,
            onDispatch: (l) => persist(() => this.store.log({ ...l, runId: undefined })),
            onAttempt: (l) => {
              lastAttempt = l;
              lastChannelId = l.channelId;
              return persist(() => this.store.log({ ...l, runId: undefined }));
            },
            onEvent: async (e) => {
              if (e.type === 'output_started') {
                if (ttftMs === undefined) ttftMs = e.ttftMs;
                await persist(() => this.store.markOutput(requestId, e.attempt, e.ttftMs));
              } else if (e.type === 'stream_reset') {
                textAcc = '';
                dirtyCharsSinceFlush = 0;
                lastDbFlushAt = Date.now();
                this.emitStream(arenaGroupId, {
                  type: 'candidate_reset',
                  arenaGroupId,
                  runId: seed.runId,
                  assistantMessageId: seed.assistantMessageId,
                });
                await persist(() =>
                  this.db
                    .prepare(`UPDATE arena_candidates SET text = '' WHERE run_id = ?`)
                    .run(seed.runId),
                );
              } else if (e.type === 'text_delta') {
                textAcc += e.delta;
                dirtyCharsSinceFlush += e.delta.length;
                this.emitStream(arenaGroupId, {
                  type: 'candidate_delta',
                  arenaGroupId,
                  runId: seed.runId,
                  assistantMessageId: seed.assistantMessageId,
                  model: seed.model,
                  delta: e.delta,
                  ...(ttftMs !== undefined ? { ttftMs } : {}),
                });
                const now = Date.now();
                if (dirtyCharsSinceFlush >= 1024 || now - lastDbFlushAt >= 150) {
                  await flushCandidateText();
                }
              } else if (e.type === 'tool_call') {
                toolCalls.push(e);
              } else if (e.type === 'completed') {
                finishReason = e.finishReason;
              } else if (e.type === 'error') {
                streamErr = e.message || e.code;
              }
            },
          },
        );

        if (lastAttempt) {
          if (ttftMs === undefined && lastAttempt.ttftMs !== undefined) ttftMs = lastAttempt.ttftMs;
          const stepCost = this.computeAttemptCost(lastAttempt, seed.model);
          if (stepCost > 0) {
            totalCostUsd += stepCost;
            hasPricedCost = true;
          }
        }

        await flushCandidateText();
        if (streamErr || toolCalls.length === 0 || finishReason !== 'tool_calls') break;
        if (!available || step === MAX_ARENA_TOOL_STEPS) {
          streamErr = !available ? 'WORKSPACE_NOT_AUTHORIZED' : 'STEP_LIMIT';
          break;
        }

        const assistantToolParts: ChatMessagePart[] = toolCalls.map((tc) => ({
          type: 'tool_call',
          toolCallId: tc.toolCallId,
          toolName: tc.toolName,
          toolArgsJson: tc.argsJson,
          providerMeta: tc.providerMeta,
        }));
        const resultParts: ChatMessagePart[] = [];

        for (const tc of toolCalls) {
          signal.throwIfAborted();
          const allowed =
            !tc.toolName.startsWith('mcp_') &&
            tc.toolName !== 'web_fetch' &&
            available.isReadOnlyTool(tc.toolName);
          let out: ToolExecutionOutput;
          if (!allowed) {
            out = {
              isError: true,
              summary: 'ARENA_READ_ONLY_TOOLS',
              content: '竞技场并发模式仅允许只读工具调用。',
            };
            this.emitStream(arenaGroupId, {
              type: 'candidate_tool',
              arenaGroupId,
              runId: seed.runId,
              assistantMessageId: seed.assistantMessageId,
              toolName: tc.toolName,
              status: 'failed',
              summary: out.summary,
            });
          } else {
            this.emitStream(arenaGroupId, {
              type: 'candidate_tool',
              arenaGroupId,
              runId: seed.runId,
              assistantMessageId: seed.assistantMessageId,
              toolName: tc.toolName,
              status: 'started',
              summary: `正在只读执行 ${tc.toolName}`,
            });
            try {
              const args: unknown = JSON.parse(tc.argsJson);
              const execRes = await available.execute(tc.toolName, args, seed.assistantMessageId, loaded, signal);
              if ('proposal' in execRes) {
                out = {
                  isError: true,
                  summary: 'ARENA_READ_ONLY_TOOLS',
                  content: '竞技场并发模式不允许产生文件变更或命令审批提案。',
                };
              } else {
                for (const n of execRes.loaded ?? []) loaded.add(n);
                out = execRes.output;
              }
            } catch (err) {
              signal.throwIfAborted();
              out = {
                isError: true,
                summary: err instanceof Error ? err.message : 'TOOL_FAILED',
                content: err instanceof Error ? err.message : String(err),
              };
            }
            this.emitStream(arenaGroupId, {
              type: 'candidate_tool',
              arenaGroupId,
              runId: seed.runId,
              assistantMessageId: seed.assistantMessageId,
              toolName: tc.toolName,
              status: out.isError ? 'failed' : 'completed',
              summary: out.summary,
            });
          }
          resultParts.push({
            type: 'tool_result',
            toolName: tc.toolName,
            toolCallId: tc.toolCallId,
            toolResult: out,
            isError: out.isError,
          });
        }

        toolSteps += 1;
        await persist(() =>
          this.db.prepare('UPDATE arena_candidates SET tool_steps = ? WHERE run_id = ?').run(toolSteps, seed.runId),
        );
        candidateMessages.push({
          id: `arena-tc-${seed.runId}-${step}`,
          ordinal: 0,
          role: 'assistant',
          commitState: 'committed',
          createdAt: '',
          parts: assistantToolParts,
        });
        candidateMessages.push({
          id: `arena-tr-${seed.runId}-${step}`,
          ordinal: 0,
          role: 'tool',
          commitState: 'committed',
          createdAt: '',
          parts: resultParts,
        });
      }
    } catch (err) {
      streamErr = signal.aborted ? 'CANCELLED' : err instanceof Error ? err.message : String(err);
    }

    const finalStatus: ArenaCandidateState['status'] = signal.aborted
      ? 'cancelled'
      : streamErr
        ? 'failed'
        : 'completed';
    const finalCost = hasPricedCost ? totalCostUsd : undefined;

    await persist(() =>
      this.store.write(() => {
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
             SET status = ?, text = ?, channel_id = coalesce(?, channel_id), ttft_ms = coalesce(?, ttft_ms), cost_usd = ?, tool_steps = ?, error = ?
             WHERE run_id = ?`,
          )
          .run(
            finalStatus,
            textAcc,
            lastChannelId ?? null,
            ttftMs ?? null,
            finalCost ?? null,
            toolSteps,
            streamErr ?? null,
            seed.runId,
          );
      }),
    );

    this.emitStream(arenaGroupId, {
      type: 'candidate_done',
      arenaGroupId,
      candidate: {
        runId: seed.runId,
        assistantMessageId: seed.assistantMessageId,
        model: seed.model,
        ...(lastChannelId ? { channelId: lastChannelId } : {}),
        status: finalStatus,
        text: textAcc,
        ...(ttftMs !== undefined ? { ttftMs } : {}),
        ...(finalCost !== undefined ? { costUsd: finalCost } : {}),
        ...(toolSteps > 0 ? { toolSteps } : {}),
        selectedInArena: false,
        ...(streamErr ? { error: streamErr } : {}),
      },
    });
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
      ...(typeof r.tool_steps === 'number' && r.tool_steps > 0 ? { toolSteps: r.tool_steps } : {}),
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
