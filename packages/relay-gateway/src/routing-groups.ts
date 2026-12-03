import { createHash } from 'node:crypto';
import type {
  AffinityWhy,
  Cooldown,
  GroupMember,
  RelayInvokeRequest,
  RelayAttemptTelemetry,
  RoutingGroup,
} from '@hlhaya-porta/contracts';
import { z } from 'zod';
const HOUR = 3600000,
  DAY = 24 * HOUR;
export const CACHE_WORTH_TOKENS = 1024,
  CACHE_COLD_MS = 300000,
  STICK_KEEP_MS = DAY;
const id = z.string().regex(/^[a-zA-Z0-9_-][\w.-]{0,99}$/);
export const effort = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
export const groupSchema = z
  .strictObject({
    id,
    members: z
      .array(
        z.strictObject({ channelId: id, model: z.string().trim().min(1).max(160), effort: effort.optional() }),
      )
      .min(1)
      .max(32),
    routing: z.enum(['smart', 'order', 'rotate', 'usage']),
    stays: z.enum(['auto', 'session', 'turn', 'off']),
  })
  .refine(
    (g) =>
      new Set(g.members.map((m) => JSON.stringify([m.channelId, m.model, m.effort]))).size === g.members.length,
  );
const key = (m: GroupMember) => JSON.stringify([m.channelId, m.model]);
const same = (a: GroupMember, b: GroupMember) => key(a) === key(b) && a.effort === b.effort;
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
type Sticky = { member: GroupMember; answeredAt: number; cached: number; turn: number };
function resetAt(v: unknown, now: number) {
  if (typeof v === 'string' && !/^\d+(\.\d+)?$/.test(v)) return Date.parse(v) - now;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? (n > 1e12 ? n : n * 1000) - now : NaN;
}
function duration(header: string | null, now: number) {
  if (!header) return NaN;
  if (/^\d+(\.\d+)?$/.test(header)) {
    const n = Number(header);
    return n > 1e9 ? resetAt(n, now) : n * 1000;
  }
  const unit = header.match(/^(\d+(?:\.\d+)?)(ms|s|m|h)$/);
  if (unit) return Number(unit[1]) * ({ ms: 1, s: 1000, m: 60000, h: HOUR }[unit[2]!] ?? 1);
  return Date.parse(header) - now;
}
function findField(body: unknown, name: string): unknown {
  if (typeof body !== 'object' || body === null) return;
  for (const [k, v] of Object.entries(body)) {
    if (k === name) return v;
    const found = findField(v, name);
    if (found !== undefined) return found;
  }
}
export class RoutingGroups {
  groups = new Map<string, RoutingGroup>();
  private rest = new Map<string, Cooldown>();
  private hits = new Map<string, number>();
  private sticky = new Map<string, Sticky>();
  private loads = new Map<string, { at: number; tokens: number }>();
  private quotas = new Map<string, { spent: number; resets: number }>();
  private cursor = new Map<string, number>();
  constructor(private now = Date.now) {}
  save(g: RoutingGroup) {
    const v = groupSchema.parse(g);
    this.groups.set(v.id, v);
    return v;
  }
  pin(g: RoutingGroup, resolve: (c: string, m: string) => string) {
    return hash(g.members.map((m) => [m, resolve(m.channelId, m.model)]));
  }
  quota(m: GroupMember, spent: number, resets: number) {
    if (Number.isFinite(spent) && Number.isFinite(resets)) this.quotas.set(key(m), { spent, resets });
  }
  private quotaFor(m: GroupMember) {
    const q = this.quotas.get(key(m));
    return q && q.resets > this.now() ? q : undefined;
  }
  quotaWindows(){
    const out:{channelId:string;model:string;spent:number;resets:number}[]=[];
    for(const [id,value] of this.quotas){
      if(value.resets<=this.now()){this.quotas.delete(id);continue;}
      const [channelId,model]=JSON.parse(id) as [string,string];out.push({channelId,model,...value});
    }
    return out;
  }
  cooldowns() {
    const now = this.now();
    for (const [k, c] of this.rest) if (c.until <= now) this.rest.delete(k);
    return [...this.rest.values()];
  }
  unrest(channel: string, model?: string) {
    for (const [k, c] of this.rest)
      if (c.channelId === channel && (!model || !c.model || c.model === model)) {
        this.rest.delete(k);
        this.hits.delete(k);
      }
  }
  failure(m: GroupMember, status: number | undefined, raw: string, headers: Headers) {
    const now = this.now(),
      shared = /upstream_provider_shared_pool/i.test(raw);
    const scope = shared ? key(m) : m.channelId,
      n = (this.hits.get(scope) ?? 0) + 1;
    let by: Cooldown['by'] = 'other',
      ms = 0;
    let payload: unknown = {};
    try {
      payload = JSON.parse(raw);
    } catch {}
    const reset = resetAt(findField(payload, 'resets_at'), now);
    const seconds = Number(findField(payload, 'resets_in_seconds')) * 1000;
    if (
      status === 402 ||
      (/insufficient_quota|insufficient.balance|欠费|余额不足/i.test(raw) &&
        !(status === 429 && /per.minute|\b[rt]pm\b|短时/i.test(raw)))
    ) {
      by = 'credit';
      ms = 1800000;
    } else if (
      status === 429 &&
      (reset > 0 || seconds > 0 || /daily|weekly|monthly|套餐|日限额|周限额|配额用尽|quota.exhaust/i.test(raw))
    ) {
      const window = this.quotaFor(m);
      by = reset > 0 || seconds > 0 ? 'resets' : window ? 'window' : 'quota';
      ms = Math.min(8 * DAY, reset > 0 ? reset : seconds > 0 ? seconds : window ? window.resets - now : 900000);
    } else if (status === 429) {
      by = 'rate';
      const signals = [
        headers.get('retry-after'),
        ...Array.from(headers)
          .filter(([h]) => h.includes('ratelimit-reset'))
          .map(([, v]) => v),
      ];
      const hints = signals.map((h) => duration(h, now)).filter((n) => n > 0);
      ms = Math.min(HOUR, hints.length ? Math.max(...hints) : 1000 * 2 ** Math.min(n - 1, 13));
    } else if (!status || status >= 500) ms = Math.min(600000, 60000 * 2 ** Math.min(4, n - 1));
    if (ms) {
      this.hits.set(scope, n);
      this.rest.set(scope, { channelId: m.channelId, model: shared ? m.model : undefined, by, until: now + ms });
    }
  }
  plan(g: RoutingGroup, r: RelayInvokeRequest) {
    const now = this.now(),
      turn = r.messages.filter((m) => m.role === 'user').length;
    const lastMessage = r.messages.at(-1),
      within = !!lastMessage?.parts.some((p) => p.type === 'tool_result');
    // 外部客户端有时没有会话 ID。首条用户消息稳定，后续回合追加不会打散亲和。
    const scope =
      g.id + '/' + (r.sessionId || hash([r.staticSystemPrefix, r.messages.find((m) => m.role === 'user')?.parts]));
    for (const [k, v] of this.sticky) if (now - v.answeredAt > STICK_KEEP_MS) this.sticky.delete(k);
    const last = this.sticky.get(scope),
      rests = this.cooldowns();
    const resting = (m: GroupMember) =>
      rests.some((c) => c.channelId === m.channelId && (!c.model || c.model === m.model));
    const spent = (m: GroupMember) => (this.quotaFor(m)?.spent ?? 0) >= 90;
    let members = g.members.filter((m) => !resting(m) && !spent(m));
    if (g.routing === 'rotate' && members.length) {
      const p = (this.cursor.get(g.id) ?? 0) % members.length;
      members = members.slice(p).concat(members.slice(0, p));
    }
    const load = (m: GroupMember) => {
      const l = this.loads.get(key(m));
      return l ? l.tokens * 2 ** (-(now - l.at) / HOUR) : 0;
    };
    if (g.routing === 'usage') members.sort((a, b) => load(a) - load(b));
    if (g.routing === 'smart')
      members.sort((a, b) => (this.quotaFor(a)?.resets ?? Infinity) - (this.quotaFor(b)?.resets ?? Infinity));
    let why: AffinityWhy = 'first';
    if (g.stays === 'off') why = 'off';
    else if (last) {
      if (!g.members.some((m) => same(m, last.member))) why = 'gone';
      else if (resting(last.member)) why = 'resting';
      else if (spent(last.member)) why = 'spent';
      else if (g.stays === 'session') why = 'session';
      else if (within) why = 'turn';
      else if (g.stays === 'turn') why = 'new-turn';
      else if (last.cached < CACHE_WORTH_TOKENS) why = 'no-cache';
      else if (now - last.answeredAt > CACHE_COLD_MS) why = 'cold';
      else why = 'cache';
    }
    if (last && ['session', 'turn', 'cache'].includes(why))
      members.sort((a, b) => Number(same(b, last.member)) - Number(same(a, last.member)));
    return {
      members,
      why,
      success: (m: GroupMember, t: RelayAttemptTelemetry) => {
        if (this.sticky.size >= 8192) this.sticky.delete(this.sticky.keys().next().value!);
        this.sticky.set(scope, {
          member: m,
          answeredAt: this.now(),
          cached: t.usage.cachedInputTokens ?? 0,
          turn,
        });
        this.loads.set(key(m), {
          at: this.now(),
          tokens: load(m) + (t.usage.inputTokens ?? 0) + (t.usage.outputTokens ?? 0),
        });
        this.cursor.set(g.id, g.members.findIndex((v) => same(v, m)) + 1);
        this.hits.delete(m.channelId);
        this.hits.delete(key(m));
      },
    };
  }
}
