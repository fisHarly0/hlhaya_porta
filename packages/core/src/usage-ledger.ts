import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import type { RelayAttemptTelemetry, UsageRole, UsageGroup, UsageReport } from '@hlhaya-porta/contracts';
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
}
