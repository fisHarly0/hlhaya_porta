import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import {
  redactSecrets, type ChatMessage, type CreatePipelineInput, type PipelineModelPin,
  type PipelineRunRecord, type PipelineStageKind, type PipelineStageState,
  type RelayAttemptTelemetry, type UsageRole,
} from '@hlhaya-porta/contracts';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import type { CheckService } from './check-service.js';
import { workspaceId } from './file-ledger.js';
import { builtInRates, estimate } from './model-rates.js';
import { ApiFault, type Store } from './store.js';

const pipelineSchema = `
CREATE TABLE IF NOT EXISTS pipeline_runs(
  id TEXT PRIMARY KEY, session_id TEXT NOT NULL, workspace_id TEXT NOT NULL, body TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_pipeline_session ON pipeline_runs(session_id, updated_at DESC);
`;

const modelPinSchema = z.strictObject({
  channelId: z.string().trim().min(1).max(120),
  model: z.string().trim().min(1).max(200),
});

const safeRelPath = z
  .string().trim().min(1).max(512)
  .transform((p) => p.replace(/\\/g, '/').replace(/^\.\//, ''))
  .refine((p) => !p.startsWith('/') && !/^[a-zA-Z]:/.test(p) && !p.split('/').includes('..'));

export const createPipelineInput = z.strictObject({
  sessionId: z.uuid(),
  title: z.string().trim().min(1).max(160),
  instruction: z.string().trim().min(1).max(32_000),
  targetFiles: z.array(safeRelPath).min(1).max(20),
  contractPaths: z.array(safeRelPath).max(20),
  checkProfileId: z.string().regex(/^[a-zA-Z0-9_.-]{1,80}$/),
  planner: modelPinSchema,
  coder: modelPinSchema,
  reviewer: modelPinSchema,
  maxReworks: z.int().min(0).max(3).optional(),
  maxCallsBudget: z.int().min(2).max(40).optional(),
  maxCostUsd: z.number().positive().max(1000).optional(),
}) satisfies z.ZodType<CreatePipelineInput>;

const stripFence = (raw: string) => {
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(raw.trim());
  return m ? m[1]!.trim() : raw.trim();
};

const initialStages = (): PipelineStageState[] => [
  { kind: 'plan', label: '规划拆解', status: 'pending', attempts: 0 },
  { kind: 'code', label: '工程改码', status: 'pending', attempts: 0 },
  { kind: 'check', label: '检查门禁', status: 'pending', attempts: 0 },
  { kind: 'review', label: '只读审查', status: 'pending', attempts: 0 },
  { kind: 'summary', label: '汇总交付', status: 'pending', attempts: 0 },
];

async function readHeadSha(bus: CapabilityBus, signal?: AbortSignal): Promise<string | undefined> {
  try {
    const snap = await bus.git.history(1, undefined, signal);
    return snap.nodes.find((n) => n.isHead)?.sha ?? snap.nodes[0]?.sha;
  } catch {
    return undefined;
  }
}

interface StoredPipeline {
  record: PipelineRunRecord;
  spec: CreatePipelineInput;
}

export class PipelineService {
  private active = new Map<string, { controller: AbortController; task: Promise<void> }>();

  constructor(
    private db: DatabaseSync,
    private store: Store,
    private gateway: RelayGateway,
    private checks: CheckService,
    private busFor: (sessionId: string) => CapabilityBus | undefined,
  ) {
    db.exec(pipelineSchema);
    const ts = new Date().toISOString();
    for (const row of db.prepare('SELECT id, body FROM pipeline_runs').all()) {
      try {
        const parsed = JSON.parse(String(row.body)) as StoredPipeline;
        if (parsed.record.status === 'running') {
          parsed.record.status = 'paused';
          parsed.record.reason = 'DAEMON_RESTART';
          parsed.record.updatedAt = ts;
          db.prepare('UPDATE pipeline_runs SET body = ?, updated_at = ? WHERE id = ?')
            .run(JSON.stringify(parsed), ts, String(row.id));
        }
      } catch {}
    }
  }

  private save(entry: StoredPipeline): void {
    const ts = new Date().toISOString();
    entry.record.updatedAt = ts;
    this.store.write(() => {
      this.db
        .prepare(
          `INSERT INTO pipeline_runs(id, session_id, workspace_id, body, updated_at)
           VALUES(?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`,
        )
        .run(entry.record.id, entry.record.sessionId, entry.record.workspaceId, JSON.stringify(entry), ts);
    });
  }

  private load(id: string): StoredPipeline {
    const row = this.db.prepare('SELECT body FROM pipeline_runs WHERE id = ?').get(id);
    if (!row) throw new ApiFault(404, 'PIPELINE_NOT_FOUND');
    return JSON.parse(String(row.body)) as StoredPipeline;
  }

  list(sessionId: string): PipelineRunRecord[] {
    return this.db
      .prepare('SELECT body FROM pipeline_runs WHERE session_id = ? ORDER BY updated_at DESC LIMIT 30')
      .all(sessionId)
      .map((r) => (JSON.parse(String(r.body)) as StoredPipeline).record);
  }

  get(id: string): PipelineRunRecord {
    return this.load(id).record;
  }

  cancel(id: string): PipelineRunRecord {
    const entry = this.load(id);
    this.active.get(id)?.controller.abort();
    if (entry.record.status === 'running') {
      entry.record.status = 'cancelled';
      entry.record.reason = 'USER_CANCELLED';
      this.save(entry);
    }
    return entry.record;
  }

  async close(): Promise<void> {
    for (const live of this.active.values()) live.controller.abort();
    await Promise.allSettled([...this.active.values()].map((l) => l.task));
  }

  private async digestFiles(bus: CapabilityBus, paths: string[]): Promise<string> {
    const items: Array<[string, string]> = [];
    for (const rel of [...new Set(paths)].sort()) {
      await bus.workspace.locate(rel, { missing: true });
      try {
        items.push([rel, (await bus.workspace.readText(rel)).sha256]);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') items.push([rel, '<missing>']);
        else throw err;
      }
    }
    return createHash('sha256').update(JSON.stringify(items)).digest('hex');
  }

  private async readBundle(bus: CapabilityBus, paths: string[]): Promise<string> {
    const parts: string[] = [];
    for (const rel of paths) {
      try {
        const doc = await bus.workspace.readText(rel);
        parts.push(`--- FILE: ${rel} (sha256:${doc.sha256}) ---\n${doc.text.slice(0, 16_000)}`);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') parts.push(`--- FILE: ${rel} (<missing>) ---`);
        else throw err;
      }
    }
    return parts.join('\n\n');
  }

  async start(raw: CreatePipelineInput): Promise<PipelineRunRecord> {
    const input: CreatePipelineInput = {
      ...raw,
      targetFiles: [...new Set(raw.targetFiles)],
      contractPaths: [...new Set(raw.contractPaths)],
    };
    const contractSet = new Set(input.contractPaths);
    if (input.targetFiles.some((f) => contractSet.has(f))) throw new ApiFault(400, 'CONTRACT_FILE_READONLY');
    const bus = this.busFor(input.sessionId);
    if (!bus) throw new ApiFault(403, 'WORKSPACE_NOT_AUTHORIZED');
    await bus.workspace.verify();
    const wsId = workspaceId(bus);
    if (!this.checks.profiles(wsId).some((p) => p.id === input.checkProfileId)) {
      throw new ApiFault(404, 'UNKNOWN_PROFILE');
    }
    for (const rel of [...input.targetFiles, ...input.contractPaths]) {
      await bus.workspace.locate(rel, { missing: true });
    }
    const contractSha256 = await this.digestFiles(bus, input.contractPaths);
    const baseCommit = await readHeadSha(bus);
    const ts = new Date().toISOString();
    const record: PipelineRunRecord = {
      id: randomUUID(),
      sessionId: input.sessionId,
      workspaceId: wsId,
      title: input.title,
      instruction: input.instruction,
      status: 'running',
      reworkCount: 0,
      maxReworks: input.maxReworks ?? 2,
      callsSpent: 0,
      maxCallsBudget: input.maxCallsBudget ?? 12,
      knownCostUsd: 0,
      unknownUsageCount: 0,
      maxCostUsd: input.maxCostUsd,
      baseCommit,
      contractSha256,
      stages: initialStages(),
      logs: [{ at: ts, stage: 'plan', round: 0, detail: '流水线已创建并锁定契约文件哈希基线' }],
      createdAt: ts,
      updatedAt: ts,
    };
    const entry: StoredPipeline = { record, spec: input };
    this.save(entry);
    const controller = new AbortController();
    const task = this.execute(entry, bus, controller.signal).finally(() => this.active.delete(record.id));
    this.active.set(record.id, { controller, task });
    return record;
  }

  private setStage(entry: StoredPipeline, kind: PipelineStageKind, status: PipelineStageState['status'], summary?: string, bump = false) {
    const st = entry.record.stages.find((s) => s.kind === kind)!;
    st.status = status;
    if (bump) st.attempts += 1;
    if (summary !== undefined) st.summary = redactSecrets(summary).text.slice(0, 600);
    st.updatedAt = new Date().toISOString();
  }

  private appendLog(entry: StoredPipeline, stage: PipelineStageKind, round: number, detail: string) {
    entry.record.logs.push({ at: new Date().toISOString(), stage, round, detail: redactSecrets(detail).text.slice(0, 1200) });
    if (entry.record.logs.length > 60) entry.record.logs.splice(0, entry.record.logs.length - 60);
  }

  private async guardInvariants(entry: StoredPipeline, bus: CapabilityBus, stage: PipelineStageKind, round: number, needsCall: boolean, signal: AbortSignal) {
    if (signal.aborted) {
      entry.record.status = 'cancelled';
      entry.record.reason = 'USER_CANCELLED';
      this.save(entry);
      return false;
    }
    if ((await this.digestFiles(bus, entry.spec.contractPaths)) !== entry.record.contractSha256) {
      entry.record.status = 'paused';
      entry.record.reason = 'CONTRACT_DRIFT';
      this.setStage(entry, stage, 'failed', '契约文件外部漂移，已安全挂起');
      this.appendLog(entry, stage, round, '契约文件 SHA-256 与基线不一致，触发 CONTRACT_DRIFT 挂起');
      this.save(entry);
      return false;
    }
    if (needsCall) {
      const overCalls = entry.record.callsSpent >= entry.record.maxCallsBudget;
      const overUsd = entry.record.maxCostUsd !== undefined && entry.record.knownCostUsd >= entry.record.maxCostUsd;
      if (overCalls || overUsd) {
        entry.record.status = 'paused';
        entry.record.reason = 'BUDGET_EXCEEDED';
        this.setStage(entry, stage, 'failed', '触及硬预算上限，已安全挂起');
        this.appendLog(entry, stage, round, '模型调用次数或美元花费触及上限，触发 BUDGET_EXCEEDED 挂起');
        this.save(entry);
        return false;
      }
    }
    return true;
  }

  private recordTelemetry(entry: StoredPipeline, t: RelayAttemptTelemetry, role: UsageRole) {
    if (t.status === 'in_flight') return;
    this.store.log(t, role);
    if (t.dispatched === false) return;
    entry.record.callsSpent += 1;
    const allRates = this.store.budgets.view().rates;
    const mName = t.reportedModel ?? t.upstreamModel;
    const rate =
      allRates.find((r) => (r as { channelId?: string }).channelId === t.channelId && r.model === mName) ??
      allRates.find((r) => r.model === mName) ??
      builtInRates.find((r) => r.model === t.requestedModel);
    const charge = estimate(t, rate);
    if (charge.kind === 'priced') {
      entry.record.knownCostUsd = Number((entry.record.knownCostUsd + Number(charge.pico) / 1e12).toFixed(8));
    } else if (!t.usage.usageKnown) {
      entry.record.unknownUsageCount += 1;
    }
  }

  private async invokeStageModel(entry: StoredPipeline, pin: PipelineModelPin, role: UsageRole, sys: string, prompt: string, signal: AbortSignal) {
    const msg: ChatMessage = {
      id: randomUUID(), ordinal: 1, role: 'user', parts: [{ type: 'text', text: prompt }],
      commitState: 'committed', createdAt: new Date().toISOString(),
    };
    const isGroupOrAuto = pin.channelId.startsWith('group/') || pin.channelId === 'auto';
    let text = '';
    let errCode = '';
    await this.gateway.invoke(
      {
        requestId: randomUUID(),
        sessionId: entry.record.sessionId,
        model: pin.channelId.startsWith('group/') ? pin.channelId : pin.model,
        preferredChannelId: pin.channelId === 'auto' ? undefined : pin.channelId,
        strictPin: !isGroupOrAuto,
        staticSystemPrefix: sys,
        messages: [msg],
      },
      {
        signal,
        beforeSend: () => {},
        onAttempt: (t) => this.recordTelemetry(entry, t, role),
        onEvent: (ev) => {
          if (ev.type === 'text_delta') text += ev.delta;
          if (ev.type === 'error') errCode = ev.code;
        },
      },
    );
    if (errCode) throw new Error(`MODEL_ERROR:${errCode}`);
    return text.trim();
  }

  private async execute(entry: StoredPipeline, bus: CapabilityBus, signal: AbortSignal): Promise<void> {
    const { spec, record } = entry;
    try {
      if (!(await this.guardInvariants(entry, bus, 'plan', 0, true, signal))) return;
      this.setStage(entry, 'plan', 'running', '正在生成拆解方案', true);
      this.save(entry);
      const initCtx = await this.readBundle(bus, [...spec.contractPaths, ...spec.targetFiles]);
      const planOut = await this.invokeStageModel(
        entry, spec.planner, 'planner',
        '你是研发流水线的规划拆解负责人。请基于指令与上下文输出简明可执行的改码步骤摘要。',
        `任务指令：\n${spec.instruction}\n\n受控目标文件：${spec.targetFiles.join(', ')}\n只读契约文件：${spec.contractPaths.join(', ') || '（无）'}\n\n${initCtx}`,
        signal,
      );
      this.setStage(entry, 'plan', 'passed', planOut || '已完成阶段拆解');
      this.appendLog(entry, 'plan', 0, `规划拆解完成：${planOut.slice(0, 280)}`);
      this.save(entry);

      let reworkFeedback = '';
      for (let round = 0; round <= record.maxReworks; round++) {
        if (!(await this.guardInvariants(entry, bus, 'code', round, true, signal))) return;
        this.setStage(entry, 'code', 'running', `第 ${round + 1} 轮受控工程改码中`, true);
        this.save(entry);

        const targetBundle = await this.readBundle(bus, spec.targetFiles);
        const contractBundle = spec.contractPaths.length ? await this.readBundle(bus, spec.contractPaths) : '';
        const codeRaw = await this.invokeStageModel(
          entry, spec.coder, 'executor',
          '你是受控工程改码执行器。仅允许返回合法 JSON：{"summary":"修改说明","edits":[{"file":"相对路径","text":"完整新文件内容"}]}，严禁修改 targetFiles 之外的文件。',
          [
            `任务指令：${spec.instruction}`,
            `规划摘要：${planOut}`,
            reworkFeedback ? `上一轮返工要求（必须修复）：\n${reworkFeedback}` : '',
            `可写目标文件（仅限这些路径）：${spec.targetFiles.join(', ')}`,
            contractBundle ? `只读契约参考：\n${contractBundle}` : '',
            `当前目标文件内容：\n${targetBundle}`,
          ].filter(Boolean).join('\n\n'),
          signal,
        );

        let parsedCode: { summary?: string; edits?: Array<{ file?: string; relativePath?: string; text?: string; replacement?: string }> };
        try { parsedCode = JSON.parse(stripFence(codeRaw)); } catch { throw new Error('INVALID_CODER_JSON'); }
        const edits = Array.isArray(parsedCode.edits) ? parsedCode.edits : [];
        const allowedTargets = new Set(spec.targetFiles);
        for (const edit of edits) {
          const rel = (edit.file ?? edit.relativePath ?? '').replace(/\\/g, '/').replace(/^\.\//, '');
          const nextText = edit.text ?? edit.replacement;
          if (!allowedTargets.has(rel) || typeof nextText !== 'string') throw new Error(`UNAUTHORIZED_TARGET_FILE:${rel}`);
          let beforeSha: string | null = null;
          let existingText: string | null = null;
          try {
            const doc = await bus.workspace.readText(rel);
            beforeSha = doc.sha256;
            existingText = doc.text;
          } catch (err) { if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err; }
          if (existingText !== null && existingText.replace(/\r\n?/g, '\n') === nextText.replace(/\r\n?/g, '\n')) continue;
          await this.store.files.mutate(
            bus, rel, randomUUID(), { actor: 'agent-proposal', sessionId: record.sessionId },
            [beforeSha, nextText], (hooks) => bus.workspace.saveText(rel, beforeSha, nextText, hooks),
          );
        }
        this.setStage(entry, 'code', 'passed', parsedCode.summary ?? `已写入 ${edits.length} 个受控文件`);
        this.appendLog(entry, 'code', round, `第 ${round + 1} 轮改码落盘（${edits.length} 项文件变更）`);
        this.save(entry);

        if (!(await this.guardInvariants(entry, bus, 'check', round, false, signal))) return;
        this.setStage(entry, 'check', 'running', `正在运行检查配置 ${spec.checkProfileId}`, true);
        this.save(entry);

        const checkSnap = await this.checks.runAndWait(record.workspaceId, spec.checkProfileId, signal);
        if (checkSnap.status !== 'passed') {
          const tail = redactSecrets(checkSnap.output.trim().slice(-1600)).text;
          this.appendLog(entry, 'check', round, `检查「${checkSnap.profileLabel}」未通过（退出码 ${checkSnap.exitCode ?? 'timeout'}）：${tail.slice(0, 320)}`);
          if (round < record.maxReworks) {
            record.reworkCount = round + 1;
            reworkFeedback = `检查门禁「${checkSnap.profileLabel}」失败（退出码 ${checkSnap.exitCode ?? 'timeout'}）：\n${tail}`;
            this.setStage(entry, 'check', 'rework', `第 ${round + 1} 轮检查未通过，触发自动返工`);
            this.save(entry);
            continue;
          }
          record.status = 'failed';
          record.reason = 'CHECK_REWORK_EXHAUSTED';
          this.setStage(entry, 'check', 'failed', '检查未通过且返工轮次耗尽');
          this.save(entry);
          return;
        }
        this.setStage(entry, 'check', 'passed', `${checkSnap.profileLabel} 通过（${checkSnap.durationMs}ms）`);
        this.appendLog(entry, 'check', round, `检查「${checkSnap.profileLabel}」零退出码通过`);
        this.save(entry);

        if (!(await this.guardInvariants(entry, bus, 'review', round, true, signal))) return;
        this.setStage(entry, 'review', 'running', '独立只读审查核验中', true);
        this.save(entry);

        const preDigest = await this.digestFiles(bus, spec.targetFiles);
        const postCodeBundle = await this.readBundle(bus, spec.targetFiles);
        const reviewRaw = await this.invokeStageModel(
          entry, spec.reviewer, 'reviewer',
          '你是独立只读代码审查员（无任何写盘权限）。请核验改动是否满足指令且无隐患，仅返回 JSON：{"verdict":"pass"|"rework","reason":"审查结论"}。',
          `任务指令：${spec.instruction}\n检查结果：${checkSnap.profileLabel} PASSED (${checkSnap.durationMs}ms)\n当前目标文件：\n${postCodeBundle}`,
          signal,
        );
        if ((await this.digestFiles(bus, spec.targetFiles)) !== preDigest) {
          record.status = 'paused';
          record.reason = 'REVIEW_WRITE_VIOLATION';
          this.setStage(entry, 'review', 'failed', '审查期间目标文件发生非预期变动');
          this.save(entry);
          return;
        }
        let parsedReview: { verdict?: string; reason?: string };
        try { parsedReview = JSON.parse(stripFence(reviewRaw)); } catch { throw new Error('INVALID_REVIEWER_JSON'); }
        const reason = parsedReview.reason ?? '未提供审查原因';
        if (parsedReview.verdict === 'rework') {
          this.appendLog(entry, 'review', round, `独立审查判定返工：${reason}`);
          if (round < record.maxReworks) {
            record.reworkCount = round + 1;
            reworkFeedback = `独立审查要求返工：${reason}`;
            this.setStage(entry, 'review', 'rework', `审查要求返工：${reason}`);
            this.save(entry);
            continue;
          }
          record.status = 'failed';
          record.reason = 'REVIEW_REWORK_EXHAUSTED';
          this.setStage(entry, 'review', 'failed', `审查未通过且返工耗尽：${reason}`);
          this.save(entry);
          return;
        }
        if (parsedReview.verdict !== 'pass') throw new Error('INVALID_REVIEW_VERDICT');
        this.setStage(entry, 'review', 'passed', reason);
        this.appendLog(entry, 'review', round, `只读独立审查通过：${reason}`);
        this.save(entry);
        break;
      }

      if (!(await this.guardInvariants(entry, bus, 'summary', record.reworkCount, false, signal))) return;
      this.setStage(entry, 'summary', 'running', '正在锁定交付摘要与 SHA', true);
      record.deliverySha256 = await this.digestFiles(bus, spec.targetFiles);
      record.baseCommit = (await readHeadSha(bus, signal)) ?? record.baseCommit;
      const summaryLine = `交付已锁定（返工 ${record.reworkCount} 轮 · 调用 ${record.callsSpent}/${record.maxCallsBudget} · SHA ${record.deliverySha256.slice(0, 12)}）`;
      this.setStage(entry, 'summary', 'passed', summaryLine);
      this.appendLog(entry, 'summary', record.reworkCount, summaryLine);
      record.status = 'completed';
      this.save(entry);
    } catch (err) {
      if (signal.aborted) {
        record.status = 'cancelled';
        record.reason = 'USER_CANCELLED';
      } else {
        record.status = 'failed';
        record.reason = redactSecrets(err instanceof Error ? err.message : String(err)).text.slice(0, 200);
        this.appendLog(entry, 'summary', record.reworkCount, `流水线异常中止：${record.reason}`);
      }
      this.save(entry);
    }
  }

  async route(req: IncomingMessage, url: URL, parseBody: <T>(req: IncomingMessage, schema: z.ZodType<T>) => Promise<T>) {
    const p = url.pathname, m = req.method;
    const sessionListMatch = /^\/api\/sessions\/([^/]+)\/pipelines$/.exec(p);
    if (sessionListMatch && m === 'GET') {
      const sid = z.uuid().safeParse(sessionListMatch[1]);
      if (!sid.success) throw new ApiFault(400, 'INVALID_REQUEST');
      return { status: 200, data: this.list(sid.data) };
    }
    if (p === '/api/pipelines' && m === 'POST') {
      return { status: 201, data: await this.start(await parseBody(req, createPipelineInput)) };
    }
    const itemMatch = /^\/api\/pipelines\/([^/]+)(?:\/(cancel))?$/.exec(p);
    if (!itemMatch) return undefined;
    const pid = z.uuid().safeParse(itemMatch[1]);
    if (!pid.success) throw new ApiFault(400, 'INVALID_REQUEST');
    if (!itemMatch[2] && m === 'GET') return { status: 200, data: this.get(pid.data) };
    if (itemMatch[2] === 'cancel' && m === 'POST') {
      await parseBody(req, z.strictObject({}));
      return { status: 200, data: this.cancel(pid.data) };
    }
    throw new ApiFault(404, 'NOT_FOUND');
  }
}
