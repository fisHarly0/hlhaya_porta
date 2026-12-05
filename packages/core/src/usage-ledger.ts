import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type {
  CacheSavingsSummary,
  DailyCacheSavingsPoint,
  ModelRate,
  RelayAttemptTelemetry,
  UsageGroup,
  UsageReport,
  UsageRole,
} from '@hlhaya-porta/contracts';
import { builtInRates } from './model-rates.js';
type Attempt = RelayAttemptTelemetry & { role: UsageRole };
export interface UsageQuery {
  hours?: number;
  role?: UsageRole;
  channelId?: string;
  model?: string;
}
export class UsageLedger {
  constructor(private db: DatabaseSync) {}
  mode() {
    return this.db.prepare("SELECT value FROM insight_settings WHERE key='mode'").get()?.value;
  }
  save(mode: string) {
    this.db
      .prepare(
        "INSERT INTO insight_settings VALUES('mode',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(mode);
  }
  report(q: UsageQuery): UsageReport {
    const clauses = [
        "json_extract(payload,'$.createdAt')>=?",
        "(coalesce(json_extract(payload,'$.dispatched'),1)<>0 OR json_extract(payload,'$.errorCode')='DAEMON_RESTART' OR json_extract(payload,'$.status')='in_flight')",
      ],
      args: SQLInputValue[] = [new Date(Date.now() - (q.hours ?? 24) * 3600000).toISOString()];
    if (q.channelId) {
      clauses.push('channel_id=?');
      args.push(q.channelId);
    }
    if (q.role) {
      clauses.push("coalesce(json_extract(payload,'$.role'),'planner')=?");
      args.push(q.role);
    }
    if (q.model) {
      clauses.push(
        "coalesce(json_extract(payload,'$.reportedModel'),json_extract(payload,'$.upstreamModel'))=?",
      );
      args.push(q.model);
    }
    const rows = this.db
      .prepare(
        'SELECT payload FROM usage_logs WHERE ' +
          clauses.join(' AND ') +
          " ORDER BY json_extract(payload,'$.createdAt') DESC,request_id,attempt",
      )
      .iterate(...args);
    const groups = new Map<
      string,
      { group: UsageGroup; ttft: number; samples: number; cacheInputs: number; cacheHits: number }
    >();
    let totalAttempts = 0,
      unknownUsage = 0;
    const attempts: Attempt[] = [];
    for (const row of rows) {
      const a = JSON.parse(String(row.payload)) as Attempt;
      a.role ??= 'planner';
      totalAttempts++;
      if (attempts.length < 200) attempts.push(a);
      const model = a.reportedModel ?? a.upstreamModel,
        basis = a.countingBasis ?? a.protocol + '/legacy',
        key = JSON.stringify([a.role, a.channelId, model, basis]);
      let s = groups.get(key);
      if (!s) {
        s = {
          group: {
            role: a.role,
            channelId: a.channelId,
            model,
            protocol: a.protocol,
            basis,
            attempts: 0,
            unknownUsage: 0,
            cacheSamples: 0,
            avgTtftMs: null,
            inputTokens: null,
            outputTokens: null,
            cachedInputTokens: null,
            cacheRatio: null,
          },
          ttft: 0,
          samples: 0,
          cacheInputs: 0,
          cacheHits: 0,
        };
        groups.set(key, s);
      }
      const g = s.group;
      g.attempts++;
      if (a.ttftMs !== undefined) {
        s.ttft += a.ttftMs;
        s.samples++;
      }
      if (!a.usage.usageKnown) {
        g.unknownUsage++;
        unknownUsage++;
        continue;
      }
      for (const k of ['inputTokens', 'outputTokens', 'cachedInputTokens'] as const) {
        const v = a.usage[k];
        if (v !== undefined) g[k] = (g[k] ?? 0) + v;
      }
      if (
        a.usage.cachedInputTokens !== undefined &&
        a.usage.inputTokens !== undefined &&
        (a.protocol !== 'anthropic-messages' || a.usage.cacheCreationInputTokens !== undefined)
      ) {
        // Anthropic 将缓存读数与未命中输入分列，其他已支持协议将缓存包含在输入内。
        g.cacheSamples++;
        s.cacheHits += a.usage.cachedInputTokens;
        s.cacheInputs +=
          a.usage.inputTokens +
          (a.protocol === 'anthropic-messages'
            ? a.usage.cachedInputTokens + (a.usage.cacheCreationInputTokens ?? 0)
            : 0);
      }
    }
    for (const s of groups.values()) {
      s.group.avgTtftMs = s.samples ? Math.round(s.ttft / s.samples) : null;
      s.group.cacheRatio = s.cacheInputs ? s.cacheHits / s.cacheInputs : null;
    }
    return { attempts, totalAttempts, unknownUsage, groups: [...groups.values()].map((s) => s.group) };
  }

  cacheSavings(days = 90): CacheSavingsSummary {
    const windowDays = Math.max(1, Math.min(365, Math.floor(days)));
    const nowMs = Date.now();
    const todayStartUtc = Date.UTC(
      new Date(nowMs).getUTCFullYear(),
      new Date(nowMs).getUTCMonth(),
      new Date(nowMs).getUTCDate(),
    );
    const startUtc = todayStartUtc - (windowDays - 1) * 86_400_000;
    const cutoffIso = new Date(startUtc).toISOString();

    const dayMap = new Map<string, DailyCacheSavingsPoint>();
    for (let i = 0; i < windowDays; i++) {
      const date = new Date(startUtc + i * 86_400_000).toISOString().slice(0, 10);
      dayMap.set(date, {
        date,
        calls: 0,
        totalInputTokens: 0,
        cachedInputTokens: 0,
        cacheHitRatio: 0,
        actualCostUsd: 0,
        savedUsd: 0,
      });
    }

    const byModel = new Map<string, ModelRate>(builtInRates.map((r) => [r.model, r]));
    const byChanModel = new Map<string, ModelRate>();
    try {
      const customRows = this.db.prepare('SELECT channel, model, rate FROM budget_rates').all() as Array<{
        channel: string;
        model: string;
        rate: string;
      }>;
      for (const r of customRows) {
        byChanModel.set(`${r.channel}\0${r.model}`, JSON.parse(String(r.rate)) as ModelRate);
      }
    } catch {
      // budget_rates 表不存在时回退至内置标准费率
    }
    const fallbackRate = builtInRates[0]!;

    const rows = this.db
      .prepare(
        `SELECT payload FROM usage_logs
         WHERE json_extract(payload,'$.createdAt') >= ?
           AND coalesce(json_extract(payload,'$.dispatched'), 1) <> 0`,
      )
      .iterate(cutoffIso);

    let totalCalls = 0;
    let totalInputAll = 0;
    let totalCachedAll = 0;
    let totalActualCostUsd = 0;
    let totalSavedUsd = 0;

    for (const row of rows) {
      const a = JSON.parse(String(row.payload)) as RelayAttemptTelemetry;
      if (a.status === 'in_flight') continue;
      const dayKey = String(a.createdAt ?? '').slice(0, 10);
      const bucket = dayMap.get(dayKey);
      if (!bucket) continue;

      bucket.calls += 1;
      totalCalls += 1;
      const u = a.usage;
      if (!u?.usageKnown || u.inputTokens === undefined || u.outputTokens === undefined) continue;

      const model = a.reportedModel ?? a.upstreamModel;
      const rate = byChanModel.get(`${a.channelId}\0${model}`) ?? byModel.get(model) ?? fallbackRate;
      const anthropic = a.protocol === 'anthropic-messages';
      const rawIn = Math.max(0, u.inputTokens);
      const cached = Math.max(0, u.cachedInputTokens ?? 0);
      const made = Math.max(0, u.cacheCreationInputTokens ?? 0);
      const outTok = Math.max(
        0,
        u.outputTokens + (a.protocol === 'gemini-native' ? (u.reasoningTokens ?? 0) : 0),
      );
      const uncachedIn = anthropic ? rawIn : Math.max(0, rawIn - cached);
      const logicalIn = uncachedIn + cached + made;

      const actualUsd =
        (uncachedIn * rate.input +
          cached * rate.cacheRead +
          made * (rate.cacheWrite ?? rate.input) +
          outTok * rate.output) /
        1_000_000;
      const writeSurcharge = Math.max(0, (rate.cacheWrite ?? rate.input) - rate.input);
      const netSavedUsd =
        (cached * Math.max(0, rate.input - rate.cacheRead) - made * writeSurcharge) / 1_000_000;

      bucket.totalInputTokens += logicalIn;
      bucket.cachedInputTokens += cached;
      bucket.actualCostUsd += actualUsd;
      bucket.savedUsd += netSavedUsd;

      totalInputAll += logicalIn;
      totalCachedAll += cached;
      totalActualCostUsd += actualUsd;
      totalSavedUsd += netSavedUsd;
    }

    const points: DailyCacheSavingsPoint[] = [];
    for (const pt of dayMap.values()) {
      pt.cacheHitRatio = pt.totalInputTokens > 0 ? pt.cachedInputTokens / pt.totalInputTokens : 0;
      pt.actualCostUsd = Number(pt.actualCostUsd.toFixed(6));
      pt.savedUsd = Number(Math.max(0, pt.savedUsd).toFixed(6));
      points.push(pt);
    }

    return {
      days: windowDays,
      totalCalls,
      totalActualCostUsd: Number(totalActualCostUsd.toFixed(6)),
      totalSavedUsd: Number(Math.max(0, totalSavedUsd).toFixed(6)),
      overallCacheHitRatio: totalInputAll > 0 ? totalCachedAll / totalInputAll : 0,
      points,
    };
  }
}
