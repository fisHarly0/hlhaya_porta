import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { PersonalCommand, PersonalMetric, PersonalReport, PersonalResult } from '@hlhaya-porta/contracts';

const origin = 'https://api.hlhaya.cn/v1/';
const modelId = z.string().trim().min(1).max(160).regex(/^[^\p{Cc}]+$/u);
export const personalCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('authorize'), key: z.string().regex(/^[!-~]{1,1024}$/) }),
  z.strictObject({ action: z.literal('logout') }),
  z.strictObject({ action: z.literal('refresh'), session: z.uuid() }),
  z.strictObject({ action: z.literal('clear'), session: z.uuid() }),
  z.strictObject({ action: z.literal('ask'), session: z.uuid(), model: modelId, text: z.string().trim().min(1).max(8000) }),
]);

const amount = z.number().finite();
const count = amount.int().nonnegative();
const metric = z.object({
  requests: count, total_tokens: count.nullish(), actual_cost: amount.nullish(),
});
const usage = z.object({
  mode: z.enum(['quota_limited', 'unrestricted']),
  unit: z.enum(['USD','CNY']).optional(), balance: amount.optional(), remaining: amount.optional(),
  quota: z.object({ remaining: amount }).optional(),
  usage: z.object({ total: metric.nullish() }).nullish(),
  daily_usage: z.array(metric.extend({ date: z.iso.date() })).max(90).nullish(),
  model_stats: z.array(metric.extend({ model: modelId })).nullish(),
});
const status = z.object({ isValid: z.boolean().optional(), status: z.string().optional() });
const models = z.object({ data: z.array(z.object({ id: z.unknown() })) });
const answer = z.object({ choices: z.array(z.object({
  message: z.object({ content: z.string().trim().min(1).max(64000) }),
})).min(1) });
class Denied extends Error {}
class NoModels extends Error {}
function normalize(row: z.infer<typeof metric>): PersonalMetric {
  return { requests: row.requests, tokens: row.total_tokens ?? null, cost: row.actual_cost ?? null };
}
export function parseReport(value: unknown, end: string, currency:'USD'|'CNY'='USD'): PersonalReport | null {
  const auth = status.safeParse(value);
  if (auth.success && (auth.data.isValid === false || (auth.data.status && auth.data.status !== 'active'))) throw new Denied();
  const parsed = usage.safeParse(value);
  if (!parsed.success) return null;
  const u = parsed.data;
  // Only the legacy key endpoint allows a missing unit.
  if ((u.unit ?? 'USD') !== currency) return null;
  const limited = u.mode === 'quota_limited';
  const wallet = !limited && u.balance !== undefined;
  const unlimited = !limited && !wallet && u.remaining === -1;
  const days = u.daily_usage;
  return {
    ...(u.unit ? {unit:u.unit} : {}),
    label: limited ? '密钥剩余额度' : wallet ? '钱包余额' : '订阅剩余额度',
    balance: unlimited ? null : (limited ? u.quota?.remaining ?? u.remaining : u.balance ?? u.remaining) ?? null,
    unlimited,
    days: days && new Set(days.map(d => d.date)).size === days.length
      ? days.map(d => ({ date: d.date, ...normalize(d) })) : null,
    models: (u.model_stats ?? []).map(m => ({ model: m.model, ...normalize(m) }))
      .sort((a,b) => b.requests - a.requests).slice(0,8),
    total: u.usage?.total ? normalize(u.usage.total) : null,
    end,
  };
}

export function dateAt(offset: number, now: number) {
  return new Date(now + 8 * 3600000 + offset * 86400000).toISOString().slice(0,10);
}
type Message = { role: 'user'|'assistant'; content: string };

// Only the owning renderer can request a turn. It cannot submit a transcript, a URL or a credential reference.
export class PersonalSession {
  #id = '';
  #key = '';
  #models: string[] = [];
  #messages: Message[] = [];
  #pending?: AbortController;
  constructor(private readonly request: typeof fetch = fetch) {}
  close() {
    this.#pending?.abort();
    this.#pending = undefined;
    this.#key = this.#id = '';
    this.#models = [];
    this.#messages = [];
  }

  private async json(route: string, key: string, controller: AbortController, body?: object) {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(body ? 90000 : 20000)]);
    const response = await this.request(origin + route, {
      redirect: 'error', credentials: 'omit', cache: 'no-store', signal,
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 401 || response.status === 403) throw new Denied();
    if (!response.ok || !response.body) throw new Error();
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0, text = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((size += value.byteLength) > 2097152) { await reader.cancel(); throw new Error(); }
      text += decoder.decode(value, { stream: true });
    }
    signal.throwIfAborted();
    return JSON.parse(text + decoder.decode()) as unknown;
  }

  async run(command: PersonalCommand): Promise<PersonalResult> {
    if (command.action === 'logout' || command.action === 'authorize') this.close();
    if (command.action === 'logout') return { kind: 'closed' };
    if (command.action !== 'authorize' && (!this.#key || command.session !== this.#id)) return { kind: 'closed' };
    if (this.#pending) return { kind:'error', denied:false, message:'已有请求进行中。' };
    if (command.action === 'clear') { this.#messages = []; return {kind:'answer', text:''}; }
    const op = new AbortController();
    this.#pending = op;
    try {
      if (command.action === 'ask') {
        if (!this.#models.includes(command.model)) throw new NoModels();
        const messages: Message[] = [...this.#messages.slice(-20), {role:'user', content:command.text}];
        const raw = await this.json('chat/completions', this.#key, op, {model:command.model, messages, stream:false});
        if (this.#pending !== op) return { kind:'closed' };
        const text = answer.parse(raw).choices[0]!.message.content;
        this.#messages = [...messages, {role:'assistant', content:text}];
        return {kind:'answer', text};
      }
      const key = command.action === 'authorize' ? command.key : this.#key;
      const now = Date.now(), end = dateAt(0,now);
      const route = 'usage?days=90&timezone=Asia%2FTaipei&start_date=' + dateAt(-89,now) + '&end_date=' + end;
      const [catalog, report] = await Promise.all([
        this.json('models',key,op),
        this.json(route,key,op).then(v => parseReport(v,end)).catch(e => {
          if (e instanceof Denied) throw e;
          return null;
        }),
      ]);
      if (this.#pending !== op) return {kind:'closed'};
      const list = new Set<string>();
      for (const row of models.parse(catalog).data) {
        const id = modelId.safeParse(row.id);
        if (id.success) list.add(id.data);
        if (list.size === 500) break;
      }
      if (!list.size) throw new NoModels();
      this.#key = key;
      this.#models = Array.from(list);
      this.#id ||= randomUUID();
      return {kind:'ready', session:this.#id, models:this.#models, report};
    } catch (error) {
      if (this.#pending !== op) return {kind:'closed'};
      const denied = error instanceof Denied || error instanceof NoModels;
      if (denied) this.close();
      return {kind:'error', denied, message: error instanceof Denied ? '授权失效或额度受限，请核对个人密钥。' :
        error instanceof NoModels ? '当前密钥没有可用的对话模型。' :
        command.action === 'ask' ? '未能取得回复，请核对模型及用量后再试。' : '暂时无法连接官方服务，请重试。'};
    } finally {
      op.abort();
      if (this.#pending === op) this.#pending = undefined;
    }
  }
}
