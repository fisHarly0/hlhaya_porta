import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import {
  redactSecrets,
  type ChatMessage,
  type CreateHiveRoomInput,
  type CreateHiveTaskInput,
  type HiveMessage,
  type HiveRoom,
  type HiveSeat,
  type HiveSeatRole,
  type HiveTask,
  type RelayAttemptTelemetry,
  type RunHiveRoundInput,
  type UpdateHiveTaskInput,
} from '@hlhaya-porta/contracts';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { builtInRates, estimate } from './model-rates.js';
import { ApiFault, type Store } from './store.js';

const hiveSchema = `
CREATE TABLE IF NOT EXISTS hive_rooms(
  id TEXT PRIMARY KEY,
  session_id TEXT,
  body TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_hive_rooms_updated ON hive_rooms(updated_at DESC);
`;

const seatRoleSchema = z.enum([
  'coordinator',
  'architect',
  'builder',
  'reviewer',
  'researcher',
  'synthesizer',
]);

const DEFAULT_PERSONAS: Record<HiveSeatRole, string> = {
  coordinator: '你是蜂巢统筹官，擅长拆解目标、界定边界与排布依赖，输出简练清晰。',
  architect: '你是系统架构师，聚焦结构设计、接口边界、风险权衡与长期可维护性。',
  builder: '你是工程实现专家，聚焦落地路径、关键代码结构、边界条件与执行细节。',
  reviewer: '你是独立对抗审查员，专门挑刺：指出隐藏缺陷、安全漏洞、性能瓶颈与反例。',
  researcher: '你是技术调研员，提供竞品对比、协议规范、前置事实与可验证参考。',
  synthesizer:
    '你是蜂巢汇总官。请客观综合各位独立席位的观点，明确列出「核心共识」「关键分歧」「推荐行动方案」，不做和稀泥式空话。',
};

const modelRef = z.string().trim().min(1).max(200);
const channelRef = z.string().trim().min(1).max(120);

export const createHiveRoomInput = z.strictObject({
  title: z.string().trim().min(1).max(120),
  mode: z.enum(['council', 'taskboard']),
  sessionId: z.uuid().optional(),
  seats: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(48),
        role: seatRoleSchema,
        model: modelRef,
        channelId: channelRef.optional(),
        persona: z.string().trim().max(2000).optional(),
      }),
    )
    .min(2)
    .max(6),
}) satisfies z.ZodType<CreateHiveRoomInput>;

export const runHiveRoundInput = z.strictObject({
  prompt: z.string().trim().min(1).max(16_000),
  seatIds: z.array(z.uuid()).min(1).max(6).optional(),
  synthesizerSeatId: z.uuid().optional(),
}) satisfies z.ZodType<RunHiveRoundInput>;

export const createHiveTaskInput = z.strictObject({
  title: z.string().trim().min(1).max(160),
  detail: z.string().trim().max(4000).optional(),
  assigneeSeatId: z.uuid().optional(),
}) satisfies z.ZodType<CreateHiveTaskInput>;

export const updateHiveTaskInput = z.strictObject({
  status: z.enum(['todo', 'claimed', 'running', 'done', 'blocked']).optional(),
  assigneeSeatId: z.union([z.uuid(), z.null()]).optional(),
  outputSummary: z.string().trim().max(8000).optional(),
}) satisfies z.ZodType<UpdateHiveTaskInput>;

type Parse = <T>(req: IncomingMessage, schema: z.ZodType<T>, maxBytes?: number) => Promise<T>;

export class HiveService {
  private readonly active = new Map<string, { controller: AbortController; task: Promise<void> }>();
  private readonly inflight = new Set<Promise<void>>();

  constructor(
    private readonly db: DatabaseSync,
    private readonly store: Store,
    private readonly gateway: RelayGateway,
  ) {
    db.exec(hiveSchema);
    const ts = new Date().toISOString();
    for (const row of db.prepare('SELECT id, body FROM hive_rooms').all()) {
      try {
        const room = JSON.parse(String(row.body)) as HiveRoom;
        let dirty = false;
        if (room.status === 'running') {
          room.status = 'idle';
          room.activeRoundId = undefined;
          dirty = true;
        }
        for (const s of room.seats) {
          if (s.status === 'thinking' || s.status === 'working') {
            s.status = 'idle';
            dirty = true;
          }
        }
        for (const t of room.tasks) {
          if (t.status === 'running') {
            t.status = 'blocked';
            t.outputSummary = '服务重启中断，请重新执行。';
            t.updatedAt = ts;
            dirty = true;
          }
        }
        if (dirty) {
          room.updatedAt = ts;
          db.prepare('UPDATE hive_rooms SET body = ?, updated_at = ? WHERE id = ?').run(
            JSON.stringify(room),
            ts,
            String(row.id),
          );
        }
      } catch {
        // Ignore malformed legacy rows
      }
    }
  }

  private save(room: HiveRoom): void {
    const ts = new Date().toISOString();
    room.updatedAt = ts;
    if (room.messages.length > 160) {
      room.messages.splice(0, room.messages.length - 160);
    }
    this.store.write(() => {
      this.db
        .prepare(
          `INSERT INTO hive_rooms(id, session_id, body, updated_at)
           VALUES(?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
        )
        .run(room.id, room.sessionId ?? null, JSON.stringify(room), ts);
    });
  }

  private load(roomId: string): HiveRoom {
    const row = this.db.prepare('SELECT body FROM hive_rooms WHERE id = ?').get(roomId);
    if (!row) throw new ApiFault(404, 'HIVE_ROOM_NOT_FOUND');
    return JSON.parse(String(row.body)) as HiveRoom;
  }

  list(): HiveRoom[] {
    return this.db
      .prepare('SELECT body FROM hive_rooms ORDER BY updated_at DESC LIMIT 40')
      .all()
      .map((r) => JSON.parse(String(r.body)) as HiveRoom);
  }

  get(roomId: string): HiveRoom {
    return this.load(roomId);
  }

  create(raw: CreateHiveRoomInput): HiveRoom {
    const input = createHiveRoomInput.parse(raw);
    const ts = new Date().toISOString();
    const roomId = randomUUID();
    const seats: HiveSeat[] = input.seats.map((s) => ({
      id: randomUUID(),
      name: s.name,
      role: s.role,
      model: s.model,
      ...(s.channelId ? { channelId: s.channelId } : {}),
      persona: s.persona?.trim() || DEFAULT_PERSONAS[s.role],
      status: 'idle',
      updatedAt: ts,
    }));
    const room: HiveRoom = {
      id: roomId,
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      title: input.title,
      mode: input.mode,
      seats,
      messages: [
        {
          id: randomUUID(),
          roomId,
          seatName: 'Porta Hex Hive',
          kind: 'system',
          content:
            input.mode === 'council'
              ? `蜂巢议事厅已建立（${seats.length} 席位）。各席位将并行独立思考、互不可见，再由汇总官综合共识与分歧。`
              : `蜂巢分工板已建立（${seats.length} 席位）。可在右侧创建任务并指派席位并行执行。`,
          createdAt: ts,
        },
      ],
      tasks: [],
      status: 'idle',
      createdAt: ts,
      updatedAt: ts,
    };
    this.save(room);
    return room;
  }

  delete(roomId: string): { deleted: true } {
    this.load(roomId);
    this.active.get(roomId)?.controller.abort();
    this.active.delete(roomId);
    this.store.write(() => {
      this.db.prepare('DELETE FROM hive_rooms WHERE id = ?').run(roomId);
    });
    return { deleted: true };
  }

  private estimateCost(t: RelayAttemptTelemetry): number | undefined {
    const allRates = this.store.budgets.view().rates;
    const mName = t.reportedModel ?? t.upstreamModel;
    const rate =
      allRates.find((r) => (r as { channelId?: string }).channelId === t.channelId && r.model === mName) ??
      allRates.find((r) => r.model === mName) ??
      builtInRates.find((r) => r.model === t.requestedModel);
    const charge = estimate(t, rate);
    return charge.kind === 'priced' ? Number((Number(charge.pico) / 1e12).toFixed(8)) : undefined;
  }

  private async invokeSeat(
    room: HiveRoom,
    seat: HiveSeat,
    systemPrompt: string,
    userPrompt: string,
    signal: AbortSignal,
  ): Promise<{ text: string; ttftMs?: number; costUsd?: number }> {
    const msg: ChatMessage = {
      id: randomUUID(),
      ordinal: 1,
      role: 'user',
      parts: [{ type: 'text', text: userPrompt }],
      commitState: 'committed',
      createdAt: new Date().toISOString(),
    };
    const startedAt = Date.now();
    let ttftMs: number | undefined;
    let costUsd = 0;
    let hasCost = false;
    let text = '';
    let errCode = '';
    const isGroupOrAuto = !seat.channelId || seat.channelId === 'auto' || seat.channelId.startsWith('group/');
    await this.gateway.invoke(
      {
        requestId: randomUUID(),
        sessionId: room.sessionId ?? room.id,
        model: seat.channelId?.startsWith('group/') ? seat.channelId : seat.model,
        preferredChannelId: seat.channelId && seat.channelId !== 'auto' ? seat.channelId : undefined,
        strictPin: !isGroupOrAuto,
        staticSystemPrefix: systemPrompt,
        messages: [msg],
      },
      {
        signal,
        beforeSend: () => {},
        onAttempt: (t) => {
          if (t.status === 'in_flight') return;
          const usageRole =
            seat.role === 'reviewer' ? 'reviewer' : seat.role === 'builder' ? 'executor' : 'planner';
          this.store.log(t, usageRole);
          const c = this.estimateCost(t);
          if (c !== undefined) {
            costUsd += c;
            hasCost = true;
          }
        },
        onEvent: (ev) => {
          if (ev.type === 'text_delta') {
            if (ttftMs === undefined && ev.delta.length > 0) ttftMs = Math.max(1, Date.now() - startedAt);
            text += ev.delta;
          } else if (ev.type === 'error') {
            errCode = ev.code;
          }
        },
      },
    );
    if (errCode) throw new Error(`HIVE_MODEL_ERROR:${errCode}`);
    const safeText = redactSecrets(text.trim()).text;
    if (!safeText) throw new Error('HIVE_EMPTY_RESPONSE');
    return {
      text: safeText,
      ttftMs,
      ...(hasCost ? { costUsd: Number(costUsd.toFixed(8)) } : {}),
    };
  }

  runRound(roomId: string, raw: RunHiveRoundInput): HiveRoom {
    const input = runHiveRoundInput.parse(raw);
    const room = this.load(roomId);
    if (room.status === 'running' || this.active.has(roomId)) {
      throw new ApiFault(409, 'HIVE_ROUND_BUSY');
    }

    const synthesizer =
      (input.synthesizerSeatId ? room.seats.find((s) => s.id === input.synthesizerSeatId) : undefined) ??
      room.seats.find((s) => s.role === 'synthesizer');

    const thinkers = input.seatIds?.length
      ? room.seats.filter((s) => input.seatIds!.includes(s.id) && s.id !== synthesizer?.id)
      : room.seats.filter((s) => s.id !== synthesizer?.id);

    const activeThinkers = thinkers.length > 0 ? thinkers : room.seats;
    const roundId = randomUUID();
    const ts = new Date().toISOString();

    room.status = 'running';
    room.activeRoundId = roundId;
    room.messages.push({
      id: randomUUID(),
      roomId,
      roundId,
      seatName: '统筹者（你）',
      kind: 'user',
      content: redactSecrets(input.prompt).text,
      createdAt: ts,
    });
    for (const s of room.seats) {
      if (activeThinkers.some((t) => t.id === s.id)) {
        s.status = 'thinking';
        s.updatedAt = ts;
      } else {
        s.status = 'idle';
      }
    }
    this.save(room);

    const controller = new AbortController();
    const task = this.executeCouncilRound(
      roomId,
      roundId,
      input.prompt,
      activeThinkers.map((s) => s.id),
      synthesizer && !activeThinkers.every((t) => t.id === synthesizer.id) ? synthesizer.id : undefined,
      controller.signal,
    ).finally(() => {
      this.inflight.delete(task);
      if (this.active.get(roomId)?.controller === controller) {
        this.active.delete(roomId);
      }
    });
    this.inflight.add(task);
    this.active.set(roomId, { controller, task });
    return this.load(roomId);
  }

  private async executeCouncilRound(
    roomId: string,
    roundId: string,
    prompt: string,
    thinkerIds: string[],
    synthesizerId: string | undefined,
    signal: AbortSignal,
  ): Promise<void> {
    const snapshot = this.load(roomId);
    const priorHistory = snapshot.messages
      .filter((m) => m.roundId !== roundId && (m.kind === 'user' || m.kind === 'synthesis'))
      .slice(-6)
      .map((m) => `[${m.seatName}] ${m.content.slice(0, 800)}`)
      .join('\n\n');

    const thoughts: Array<{ seat: HiveSeat; text: string }> = [];

    await Promise.allSettled(
      thinkerIds.map(async (seatId) => {
        const seat = snapshot.seats.find((s) => s.id === seatId);
        if (!seat) return;
        const sys = [
          seat.persona,
          '你正在 Porta Hex Hive 独立思考席位中作答。你看不到其他席位本轮的回答，请坚持独立判断、直击核心，避免空泛套话。',
        ].join('\n\n');
        const userText = priorHistory
          ? `【历史背景】\n${priorHistory}\n\n【本轮议题】\n${prompt}`
          : prompt;
        try {
          const out = await this.invokeSeat(snapshot, seat, sys, userText, signal);
          if (signal.aborted) return;
          thoughts.push({ seat, text: out.text });
          const fresh = this.load(roomId);
          const freshSeat = fresh.seats.find((s) => s.id === seatId);
          const now = new Date().toISOString();
          if (freshSeat) {
            freshSeat.status = 'done';
            freshSeat.lastSummary = out.text.slice(0, 240);
            freshSeat.ttftMs = out.ttftMs;
            freshSeat.costUsd = out.costUsd;
            freshSeat.updatedAt = now;
          }
          fresh.messages.push({
            id: randomUUID(),
            roomId,
            roundId,
            seatId: seat.id,
            seatName: seat.name,
            seatRole: seat.role,
            kind: 'seat_thought',
            content: out.text,
            model: seat.model,
            ttftMs: out.ttftMs,
            costUsd: out.costUsd,
            createdAt: now,
          });
          this.save(fresh);
        } catch (err) {
          if (signal.aborted) return;
          const fresh = this.load(roomId);
          const freshSeat = fresh.seats.find((s) => s.id === seatId);
          const now = new Date().toISOString();
          const msg = err instanceof Error ? err.message : 'SEAT_FAILED';
          if (freshSeat) {
            freshSeat.status = 'error';
            freshSeat.lastSummary = msg;
            freshSeat.updatedAt = now;
          }
          fresh.messages.push({
            id: randomUUID(),
            roomId,
            roundId,
            seatId: seat.id,
            seatName: seat.name,
            seatRole: seat.role,
            kind: 'system',
            content: `${seat.name} 本轮思考未完成（${msg}）。`,
            createdAt: now,
          });
          this.save(fresh);
        }
      }),
    );

    if (!signal.aborted && synthesizerId && thoughts.length > 0) {
      const fresh = this.load(roomId);
      const synthSeat = fresh.seats.find((s) => s.id === synthesizerId);
      if (synthSeat) {
        synthSeat.status = 'thinking';
        synthSeat.updatedAt = new Date().toISOString();
        this.save(fresh);

        const dossier = thoughts
          .map((item) => `### 席位：${item.seat.name}（${item.seat.role} · ${item.seat.model}）\n${item.text}`)
          .join('\n\n');
        const synthPrompt = `【本轮议题】\n${prompt}\n\n【各席位独立意见】\n${dossier}\n\n请按「共识」「分歧与风险」「建议行动步骤」三部分输出最终综合裁决。`;
        try {
          const out = await this.invokeSeat(fresh, synthSeat, synthSeat.persona, synthPrompt, signal);
          if (!signal.aborted) {
            const doneRoom = this.load(roomId);
            const target = doneRoom.seats.find((s) => s.id === synthesizerId);
            const now = new Date().toISOString();
            if (target) {
              target.status = 'done';
              target.lastSummary = out.text.slice(0, 240);
              target.ttftMs = out.ttftMs;
              target.costUsd = out.costUsd;
              target.updatedAt = now;
            }
            doneRoom.messages.push({
              id: randomUUID(),
              roomId,
              roundId,
              seatId: synthSeat.id,
              seatName: synthSeat.name,
              seatRole: synthSeat.role,
              kind: 'synthesis',
              content: out.text,
              model: synthSeat.model,
              ttftMs: out.ttftMs,
              costUsd: out.costUsd,
              createdAt: now,
            });
            doneRoom.status = 'idle';
            doneRoom.activeRoundId = undefined;
            this.save(doneRoom);
            return;
          }
        } catch (err) {
          if (!signal.aborted) {
            const failRoom = this.load(roomId);
            const target = failRoom.seats.find((s) => s.id === synthesizerId);
            if (target) {
              target.status = 'error';
              target.lastSummary = err instanceof Error ? err.message : 'SYNTHESIS_FAILED';
            }
            failRoom.status = 'idle';
            failRoom.activeRoundId = undefined;
            this.save(failRoom);
            return;
          }
        }
      }
    }

    if (signal.aborted) return;
    const finalRoom = this.load(roomId);
    finalRoom.status = 'idle';
    finalRoom.activeRoundId = undefined;
    this.save(finalRoom);
  }

  cancelRound(roomId: string): HiveRoom {
    const room = this.load(roomId);
    const live = this.active.get(roomId);
    if (live) {
      live.controller.abort();
      this.active.delete(roomId);
    }
    const now = new Date().toISOString();
    room.status = 'idle';
    room.activeRoundId = undefined;
    for (const s of room.seats) {
      if (s.status === 'thinking' || s.status === 'working') {
        s.status = 'idle';
        s.updatedAt = now;
      }
    }
    for (const t of room.tasks) {
      if (t.status === 'running') {
        t.status = 'claimed';
        t.updatedAt = now;
      }
    }
    room.messages.push({
      id: randomUUID(),
      roomId,
      seatName: 'Porta Hex Hive',
      kind: 'system',
      content: '已手动停止本轮蜂巢协同。',
      createdAt: now,
    });
    this.save(room);
    return room;
  }

  createTask(roomId: string, raw: CreateHiveTaskInput): HiveRoom {
    const input = createHiveTaskInput.parse(raw);
    const room = this.load(roomId);
    if (input.assigneeSeatId && !room.seats.some((s) => s.id === input.assigneeSeatId)) {
      throw new ApiFault(400, 'UNKNOWN_HIVE_SEAT');
    }
    const ts = new Date().toISOString();
    const task: HiveTask = {
      id: randomUUID(),
      roomId,
      title: input.title,
      detail: input.detail ?? '',
      status: input.assigneeSeatId ? 'claimed' : 'todo',
      ...(input.assigneeSeatId ? { assigneeSeatId: input.assigneeSeatId } : {}),
      createdAt: ts,
      updatedAt: ts,
    };
    room.tasks.push(task);
    this.save(room);
    return room;
  }

  updateTask(roomId: string, taskId: string, raw: UpdateHiveTaskInput): HiveRoom {
    const input = updateHiveTaskInput.parse(raw);
    const room = this.load(roomId);
    const task = room.tasks.find((t) => t.id === taskId);
    if (!task) throw new ApiFault(404, 'HIVE_TASK_NOT_FOUND');
    if (input.assigneeSeatId !== undefined) {
      if (input.assigneeSeatId === null) {
        task.assigneeSeatId = undefined;
      } else {
        if (!room.seats.some((s) => s.id === input.assigneeSeatId)) {
          throw new ApiFault(400, 'UNKNOWN_HIVE_SEAT');
        }
        task.assigneeSeatId = input.assigneeSeatId;
        if (task.status === 'todo' && !input.status) task.status = 'claimed';
      }
    }
    if (input.status) task.status = input.status;
    if (input.outputSummary !== undefined) task.outputSummary = redactSecrets(input.outputSummary).text;
    task.updatedAt = new Date().toISOString();
    this.save(room);
    return room;
  }

  executeTask(roomId: string, taskId: string): HiveRoom {
    const room = this.load(roomId);
    if (room.status === 'running' || this.active.has(roomId)) {
      throw new ApiFault(409, 'HIVE_ROUND_BUSY');
    }
    const task = room.tasks.find((t) => t.id === taskId);
    if (!task) throw new ApiFault(404, 'HIVE_TASK_NOT_FOUND');
    const seat =
      (task.assigneeSeatId ? room.seats.find((s) => s.id === task.assigneeSeatId) : undefined) ??
      room.seats.find((s) => s.role === 'builder') ??
      room.seats[0];
    if (!seat) throw new ApiFault(400, 'UNKNOWN_HIVE_SEAT');

    const ts = new Date().toISOString();
    task.assigneeSeatId = seat.id;
    task.status = 'running';
    task.updatedAt = ts;
    seat.status = 'working';
    seat.updatedAt = ts;
    room.status = 'running';
    this.save(room);

    const controller = new AbortController();
    const runTask = (async () => {
      try {
        const prompt = `【认领任务】${task.title}\n${task.detail ? `\n【详细要求】\n${task.detail}` : ''}\n\n请以「${seat.name}」身份交付清晰的执行结论与验证要点。`;
        const out = await this.invokeSeat(room, seat, seat.persona, prompt, controller.signal);
        if (controller.signal.aborted) return;
        const fresh = this.load(roomId);
        const freshTask = fresh.tasks.find((t) => t.id === taskId);
        const freshSeat = fresh.seats.find((s) => s.id === seat.id);
        const now = new Date().toISOString();
        if (freshTask) {
          freshTask.status = 'done';
          freshTask.outputSummary = out.text;
          freshTask.updatedAt = now;
        }
        if (freshSeat) {
          freshSeat.status = 'done';
          freshSeat.lastSummary = out.text.slice(0, 240);
          freshSeat.ttftMs = out.ttftMs;
          freshSeat.costUsd = out.costUsd;
          freshSeat.updatedAt = now;
        }
        fresh.status = 'idle';
        fresh.messages.push({
          id: randomUUID(),
          roomId,
          seatId: seat.id,
          seatName: seat.name,
          seatRole: seat.role,
          kind: 'task_update',
          content: `已完成任务「${task.title}」：\n\n${out.text}`,
          model: seat.model,
          ttftMs: out.ttftMs,
          costUsd: out.costUsd,
          createdAt: now,
        });
        this.save(fresh);
      } catch (err) {
        if (controller.signal.aborted) return;
        const fresh = this.load(roomId);
        const freshTask = fresh.tasks.find((t) => t.id === taskId);
        const freshSeat = fresh.seats.find((s) => s.id === seat.id);
        const now = new Date().toISOString();
        const reason = err instanceof Error ? err.message : 'TASK_FAILED';
        if (freshTask) {
          freshTask.status = 'blocked';
          freshTask.outputSummary = `执行失败：${reason}`;
          freshTask.updatedAt = now;
        }
        if (freshSeat) {
          freshSeat.status = 'error';
          freshSeat.lastSummary = reason;
          freshSeat.updatedAt = now;
        }
        fresh.status = 'idle';
        this.save(fresh);
      }
    })().finally(() => {
      this.inflight.delete(runTask);
      if (this.active.get(roomId)?.controller === controller) {
        this.active.delete(roomId);
      }
    });
    this.inflight.add(runTask);
    this.active.set(roomId, { controller, task: runTask });
    return this.load(roomId);
  }

  async waitForIdle(roomId: string): Promise<HiveRoom> {
    const live = this.active.get(roomId);
    if (live) await live.task;
    return this.load(roomId);
  }

  async close(): Promise<void> {
    for (const live of this.active.values()) live.controller.abort();
    await Promise.allSettled([...this.inflight]);
    this.active.clear();
  }

  async route(
    req: IncomingMessage,
    url: URL,
    parse: Parse,
  ): Promise<{ status: number; data: unknown } | undefined> {
    const p = url.pathname;
    const m = req.method ?? 'GET';
    if (p === '/api/hive/rooms') {
      if (m === 'GET') return { status: 200, data: this.list() };
      if (m === 'POST') return { status: 201, data: this.create(await parse(req, createHiveRoomInput)) };
    }
    const roomMatch = /^\/api\/hive\/rooms\/([0-9a-f-]{36})$/.exec(p);
    if (roomMatch) {
      const roomId = roomMatch[1]!;
      if (m === 'GET') return { status: 200, data: this.get(roomId) };
      if (m === 'DELETE') return { status: 200, data: this.delete(roomId) };
    }
    const delMatch = /^\/api\/hive\/rooms\/([0-9a-f-]{36})\/delete$/.exec(p);
    if (delMatch && m === 'POST') {
      return { status: 200, data: this.delete(delMatch[1]!) };
    }
    const roundMatch = /^\/api\/hive\/rooms\/([0-9a-f-]{36})\/rounds$/.exec(p);
    if (roundMatch && m === 'POST') {
      return { status: 202, data: this.runRound(roundMatch[1]!, await parse(req, runHiveRoundInput)) };
    }
    const cancelMatch = /^\/api\/hive\/rooms\/([0-9a-f-]{36})\/cancel$/.exec(p);
    if (cancelMatch && m === 'POST') {
      return { status: 200, data: this.cancelRound(cancelMatch[1]!) };
    }
    const tasksMatch = /^\/api\/hive\/rooms\/([0-9a-f-]{36})\/tasks$/.exec(p);
    if (tasksMatch && m === 'POST') {
      return { status: 201, data: this.createTask(tasksMatch[1]!, await parse(req, createHiveTaskInput)) };
    }
    const taskItemMatch = /^\/api\/hive\/rooms\/([0-9a-f-]{36})\/tasks\/([0-9a-f-]{36})$/.exec(p);
    if (taskItemMatch && (m === 'PATCH' || m === 'POST')) {
      return {
        status: 200,
        data: this.updateTask(taskItemMatch[1]!, taskItemMatch[2]!, await parse(req, updateHiveTaskInput)),
      };
    }
    const execMatch = /^\/api\/hive\/rooms\/([0-9a-f-]{36})\/tasks\/([0-9a-f-]{36})\/execute$/.exec(p);
    if (execMatch && m === 'POST') {
      return { status: 202, data: this.executeTask(execMatch[1]!, execMatch[2]!) };
    }
    return undefined;
  }
}
