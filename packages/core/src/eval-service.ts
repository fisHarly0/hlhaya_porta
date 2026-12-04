import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import {
  redactSecrets,
  type ChatMessage,
  type EvalCandidateMetrics,
  type EvalCandidateSpec,
  type EvalCaseSpec,
  type EvalRunReport,
  type RelayAttemptTelemetry,
  type RunEvalInput,
} from '@hlhaya-porta/contracts';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { builtInRates, estimate } from './model-rates.js';
import { ApiFault, type Store } from './store.js';

const evalSchema = `
CREATE TABLE IF NOT EXISTS eval_runs(
  id TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

const candidateSchema = z.strictObject({
  label: z.string().trim().min(1).max(80),
  channelId: z.string().trim().min(1).max(120).optional(),
  model: z.string().trim().min(1).max(200),
});

const evalCaseSchema = z.strictObject({
  id: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(16_000),
  mustInclude: z.array(z.string().min(1).max(400)).max(12).optional(),
  expectJsonKeys: z.array(z.string().min(1).max(120)).max(20).optional(),
});

export const runEvalInput = z.strictObject({
  title: z.string().trim().min(1).max(160),
  candidateA: candidateSchema,
  candidateB: candidateSchema,
  cases: z.array(evalCaseSchema).min(2).max(10),
}) satisfies z.ZodType<RunEvalInput>;

function stripJsonFence(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match ? match[1]!.trim() : trimmed;
}

function verifyAssertions(output: string, c: EvalCaseSpec): { passed: boolean; failureReason?: string } {
  for (const kw of c.mustInclude ?? []) {
    if (!output.toLowerCase().includes(kw.toLowerCase())) {
      return { passed: false, failureReason: `缺少期望关键词：${kw}` };
    }
  }
  if (c.expectJsonKeys && c.expectJsonKeys.length > 0) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(stripJsonFence(output));
    } catch {
      return { passed: false, failureReason: '输出非合法 JSON 对象' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { passed: false, failureReason: '输出非 JSON 键值对象' };
    }
    const obj = parsed as Record<string, unknown>;
    for (const key of c.expectJsonKeys) {
      if (!(key in obj)) {
        return { passed: false, failureReason: `JSON 缺少必需字段：${key}` };
      }
    }
  }
  return { passed: true };
}

export class EvalService {
  constructor(
    private db: DatabaseSync,
    private store: Store,
    private gateway: RelayGateway,
  ) {
    db.exec(evalSchema);
  }

  list(): EvalRunReport[] {
    const rows = this.db
      .prepare('SELECT body FROM eval_runs ORDER BY created_at DESC LIMIT 30')
      .all();
    return rows.map((r) => JSON.parse(String(r.body)) as EvalRunReport);
  }

  private async runCandidate(
    cand: EvalCandidateSpec,
    cases: EvalCaseSpec[],
    signal?: AbortSignal,
  ): Promise<EvalCandidateMetrics> {
    const details: EvalCandidateMetrics['caseDetails'] = [];
    const latencies: number[] = [];
    const ttfts: number[] = [];
    let totalInput = 0;
    let totalCached = 0;
    let cacheSamples = 0;
    let pricedCount = 0;
    let totalPico = 0n;
    let unknownUsageCount = 0;
    const allRates = this.store.budgets.view().rates;

    const isGroup = cand.model.startsWith('group/') || Boolean(cand.channelId?.startsWith('group/'));
    const effectiveModel = cand.channelId?.startsWith('group/') ? cand.channelId : cand.model;
    const preferredChannel =
      cand.channelId && cand.channelId !== 'auto'
        ? cand.channelId
        : cand.model.startsWith('group/')
          ? cand.model
          : undefined;
    const strictPin = Boolean(preferredChannel && !isGroup);

    for (const testCase of cases) {
      if (signal?.aborted) throw new ApiFault(499, 'EVAL_CANCELLED');
      const started = Date.now();
      let output = '';
      let errCode = '';
      let caseLatency = 0;
      const msg: ChatMessage = {
        id: randomUUID(),
        ordinal: 1,
        role: 'user',
        parts: [{ type: 'text', text: testCase.prompt }],
        commitState: 'committed',
        createdAt: new Date().toISOString(),
      };

      await this.gateway.invoke(
        {
          requestId: randomUUID(),
          model: effectiveModel,
          preferredChannelId: preferredChannel,
          strictPin,
          messages: [msg],
        },
        {
          signal,
          beforeSend: () => {},
          onAttempt: (t: RelayAttemptTelemetry) => {
            if (t.status === 'in_flight') return;
            this.store.log(t, 'executor');
            if (t.dispatched === false) return;
            caseLatency = t.latencyMs;
            if (t.ttftMs !== undefined) ttfts.push(t.ttftMs);
            if (t.usage.usageKnown) {
              if (t.usage.inputTokens !== undefined && t.usage.cachedInputTokens !== undefined) {
                totalInput += t.usage.inputTokens;
                totalCached += t.usage.cachedInputTokens;
                cacheSamples += 1;
              }
              const modelName = t.reportedModel ?? t.upstreamModel;
              const rate =
                allRates.find(
                  (r) =>
                    (r as { channelId?: string }).channelId === t.channelId && r.model === modelName,
                ) ??
                allRates.find((r) => r.model === modelName) ??
                builtInRates.find((r) => r.model === t.requestedModel);
              const charge = estimate(t, rate);
              if (charge.kind === 'priced') {
                pricedCount += 1;
                totalPico += charge.pico;
              }
            } else {
              unknownUsageCount += 1;
            }
          },
          onEvent: (ev) => {
            if (ev.type === 'text_delta') output += ev.delta;
            if (ev.type === 'error') errCode = ev.code;
          },
        },
      );

      const elapsed = caseLatency > 0 ? caseLatency : Math.max(1, Date.now() - started);
      latencies.push(elapsed);
      const check = errCode
        ? { passed: false, failureReason: `渠道报错：${errCode}` }
        : verifyAssertions(output, testCase);

      details.push({
        caseId: testCase.id,
        passed: check.passed,
        latencyMs: elapsed,
        outputPreview: redactSecrets(output.trim()).text.slice(0, 240),
        failureReason: check.failureReason,
      });
    }

    const passedCases = details.filter((d) => d.passed).length;
    const avgLatencyMs = Math.round(latencies.reduce((a, b) => a + b, 0) / Math.max(1, latencies.length));
    const avgTtftMs =
      ttfts.length > 0 ? Math.round(ttfts.reduce((a, b) => a + b, 0) / ttfts.length) : null;
    const cacheHitRatio =
      cacheSamples > 0 && totalInput > 0
        ? Number((totalCached / totalInput).toFixed(4))
        : cacheSamples > 0
          ? 0
          : null;
    const knownCostUsd = pricedCount > 0 ? Number((Number(totalPico) / 1e12).toFixed(8)) : null;

    return {
      label: cand.label,
      target: preferredChannel ? `${preferredChannel} · ${cand.model}` : cand.model,
      passedCases,
      totalCases: cases.length,
      passRate: Number((passedCases / cases.length).toFixed(4)),
      avgLatencyMs,
      avgTtftMs,
      cacheHitRatio,
      knownCostUsd,
      unknownUsageCount,
      caseDetails: details,
    };
  }

  async run(input: RunEvalInput, signal?: AbortSignal): Promise<EvalRunReport> {
    const candidateA = await this.runCandidate(input.candidateA, input.cases, signal);
    const candidateB = await this.runCandidate(input.candidateB, input.cases, signal);
    const createdAt = new Date().toISOString();
    const report: EvalRunReport = {
      id: randomUUID(),
      title: input.title,
      candidateA,
      candidateB,
      createdAt,
    };
    this.store.write(() => {
      this.db
        .prepare('INSERT INTO eval_runs(id, body, created_at) VALUES(?, ?, ?)')
        .run(report.id, JSON.stringify(report), createdAt);
    });
    return report;
  }

  async route(
    req: IncomingMessage,
    url: URL,
    parseBody: <T>(req: IncomingMessage, schema: z.ZodType<T>) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<{ status: number; data: unknown } | undefined> {
    if (url.pathname === '/api/eval/runs' && req.method === 'GET') {
      return { status: 200, data: this.list() };
    }
    if (url.pathname === '/api/eval/run' && req.method === 'POST') {
      const body = await parseBody(req, runEvalInput);
      return { status: 201, data: await this.run(body, signal) };
    }
    if (url.pathname.startsWith('/api/eval/')) {
      throw new ApiFault(404, 'NOT_FOUND');
    }
    return undefined;
  }
}
