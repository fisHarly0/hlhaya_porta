import { randomUUID } from 'node:crypto';
import { createParser } from 'eventsource-parser';
import { z } from 'zod';
import type { PlazaCommand, PlazaGroup, PlazaResult, PlazaStreamDelta } from '@hlhaya-porta/contracts';
import { authorize, client, issuer, scope, type OpenBrowser } from './plaza-login.js';
import { dateAt, parseReport } from './personal.js';

const name = z.string().min(1).max(160).regex(/^[^\p{Cc}]+$/u).refine(v => v.trim() === v);
const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const rate = z.number().finite().nonnegative();
const requestIdSchema = z.string().min(1).max(64).regex(/^[A-Za-z0-9._-]+$/);
export const plazaCommand = z.discriminatedUnion('action', [
  z.strictObject({action:z.literal('login')}),
  z.strictObject({action:z.literal('logout')}),
  z.strictObject({action:z.literal('refresh'), session:z.uuid()}),
  z.strictObject({action:z.literal('clear'), session:z.uuid()}),
  z.strictObject({action:z.literal('cancel'), session:z.uuid()}),
  z.strictObject({
    action:z.literal('ask'),
    session:z.uuid(),
    groupId:id,
    model:name,
    text:z.string().trim().min(1).max(8000),
    stream:z.boolean().optional(),
    requestId:requestIdSchema.optional(),
  }),
]);
const token = z.object({
  access_token:z.string().regex(/^[A-Za-z0-9._~-]{32,1024}$/), token_type:z.literal('Bearer'),
  expires_in:id.max(3600), scope:z.literal(scope), sub:z.string().regex(/^[A-Za-z0-9._~-]{1,128}$/),
});
const catalog = z.object({
  sub:z.string(), report:z.unknown().optional(),
  groups:z.array(z.object({
    id, name, rate_multiplier:rate, user_rate_multiplier:rate.nullish(),
    models:z.array(z.object({name, rate_multiplier:rate.optional(),fixed_sale_rate:rate.optional()})).min(1).max(1000),
  })).max(256),
});
const response = z.object({choices:z.array(z.object({
  index:z.literal(0).optional(), finish_reason:z.literal('stop'),
  message:z.object({content:z.string().trim().min(1).max(64000)}),
})).length(1)});
const streamChunk = z.object({
  choices: z.array(z.object({
    index: z.literal(0).optional(),
    finish_reason: z.string().nullable().optional(),
    delta: z.object({
      content: z.string().nullable().optional(),
    }).optional(),
  })).max(4),
});
class Denied extends Error {}
const api = issuer + '/api/v1/porta/';
type Turn = {role:'user'|'assistant'; content:string};
export type PlazaDeltaSink = (event: PlazaStreamDelta) => void;

async function read(res: Response, sig?: AbortSignal) {
  if (res.status === 401 || res.status === 403) throw new Denied();
  if (!res.ok || !res.body) throw new Error();
  const reader = res.body.getReader(), decoder = new TextDecoder('utf-8',{fatal:true});
  const onAbort = () => { void reader.cancel().catch(() => {}); };
  if (sig?.aborted) { await reader.cancel().catch(() => {}); throw new Error('ABORTED'); }
  sig?.addEventListener('abort', onAbort, { once: true });
  let size = 0, result = '';
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (sig?.aborted) throw new Error('ABORTED');
      if (done) break;
      if ((size += value.byteLength) > 2097152) { await reader.cancel(); throw new Error(); }
      result += decoder.decode(value,{stream:true});
    }
  } finally {
    sig?.removeEventListener('abort', onAbort);
  }
  return JSON.parse(result + decoder.decode()) as unknown;
}

async function readStreamChat(
  res: Response,
  sig: AbortSignal,
  emit: (delta: string) => void,
): Promise<string> {
  if (res.status === 401 || res.status === 403) throw new Denied();
  if (!res.ok || !res.body) throw new Error();
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('text/event-stream')) {
    const raw = await read(res, sig);
    const text = response.parse(raw).choices[0]!.message.content;
    emit(text);
    return text;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const onAbort = () => { void reader.cancel().catch(() => {}); };
  if (sig.aborted) { await reader.cancel().catch(() => {}); throw new Error('ABORTED'); }
  sig.addEventListener('abort', onAbort, { once: true });

  let rawBytes = 0;
  let accumulated = '';
  let finishReason: string | null = null;
  let doneSeen = false;
  let parseFailure: unknown = null;

  const parser = createParser({
    onEvent: ({ data }) => {
      if (parseFailure || doneSeen) return;
      const payload = data.trim();
      if (!payload) return;
      if (payload === '[DONE]') {
        doneSeen = true;
        return;
      }
      try {
        const parsed = streamChunk.parse(JSON.parse(payload));
        const choice = parsed.choices[0];
        if (!choice) return;
        const delta = choice.delta?.content;
        if (typeof delta === 'string' && delta.length > 0) {
          if (accumulated.length + delta.length > 64000) {
            throw new Error('RESPONSE_TOO_LONG');
          }
          accumulated += delta;
          emit(delta);
        }
        if (choice.finish_reason !== undefined && choice.finish_reason !== null) {
          finishReason = choice.finish_reason;
        }
      } catch (err) {
        parseFailure = err;
      }
    },
  });

  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (sig.aborted) throw new Error('ABORTED');
      if (done) break;
      if ((rawBytes += value.byteLength) > 2097152) {
        await reader.cancel();
        throw new Error('STREAM_TOO_LARGE');
      }
      parser.feed(decoder.decode(value, { stream: true }));
      if (parseFailure) {
        await reader.cancel();
        throw parseFailure;
      }
    }
    parser.feed(decoder.decode());
    if (parseFailure) throw parseFailure;
  } finally {
    sig.removeEventListener('abort', onAbort);
  }

  const trimmed = accumulated.trim();
  if (finishReason !== 'stop' || trimmed.length === 0 || trimmed.length > 64000) {
    throw new Error('INCOMPLETE_STREAM');
  }
  return trimmed;
}

export class PlazaSession {
  #id = '';
  #token = '';
  #sub = '';
  #expires = 0;
  #groups: PlazaGroup[] = [];
  #turns: Turn[] = [];
  #group?: number;
  #pending?: AbortController;
  #pendingKind?: PlazaCommand['action'];
  #cancelled = new WeakSet<AbortController>();
  #timer?: ReturnType<typeof setTimeout>;
  constructor(
    private readonly open: OpenBrowser,
    private readonly request: typeof fetch = fetch,
    private readonly login = authorize,
    private readonly now = Date.now,
    private readonly onDelta?: PlazaDeltaSink,
  ) {}

  close() {
    const value = this.#token;
    this.#pending?.abort();
    this.#pending = undefined;
    this.#pendingKind = undefined;
    clearTimeout(this.#timer);
    this.#token = this.#id = this.#sub = '';
    this.#expires = 0;
    this.#groups = []; this.#turns = []; this.#group = undefined;
    if (value) void this.revoke(value);
  }
  private async revoke(value:string) {
    try {
      const r = await this.request(issuer+'/oauth/revoke', {
        redirect:'error', credentials:'omit', cache:'no-store', signal:AbortSignal.timeout(5000),
        method:'POST', body:new URLSearchParams({token:value,client_id:client}),
      });
      await r.body?.cancel();
      return r.ok;
    } catch { return false; }
  }

  async run(input:PlazaCommand):Promise<PlazaResult> {
    const cmd = plazaCommand.parse(input);
    if (cmd.action === 'logout') {
      const value = this.#token;
      this.#token = '';
      this.close();
      return {kind:'closed', revoked:value ? await this.revoke(value) : undefined};
    }
    if (cmd.action === 'login') this.close();
    else if (!this.#id || cmd.session !== this.#id) return {kind:'closed'};
    else if (this.now() >= this.#expires) { this.close(); return {kind:'closed'}; }
    if (cmd.action === 'cancel') {
      if (this.#pending && this.#pendingKind === 'ask') {
        this.#cancelled.add(this.#pending);
        this.#pending.abort();
      }
      return { kind: 'answer', text: '' };
    }
    if (this.#pending) return {kind:'error',denied:false,message:'请等待当前请求结束。'};
    if (cmd.action === 'clear') {
      this.#turns = []; this.#group = undefined;
      return {kind:'answer',text:''};
    }
    const op = new AbortController();
    this.#pending = op;
    this.#pendingKind = cmd.action;
    const signal = (ms:number) => AbortSignal.any([op.signal,AbortSignal.timeout(ms)]);
    const options = {redirect:'error',credentials:'omit',cache:'no-store'} as const;
    const current = () => {
      if (op !== this.#pending || this.#cancelled.has(op) || this.now() >= this.#expires) throw new Denied();
    };
    try {
      if (cmd.action === 'login') {
        const auth = await this.login(this.open,signal(300000));
        op.signal.throwIfAborted();
        const start = this.now();
        const grant = token.parse(await read(await this.request(issuer+'/oauth/token',{
          ...options, method:'POST', signal:signal(20000),
          body:new URLSearchParams({...auth,grant_type:'authorization_code',client_id:client}),
        }), op.signal));
        if (op !== this.#pending) { void this.revoke(grant.access_token); return {kind:'closed'}; }
        this.#token = grant.access_token; this.#sub = grant.sub;
        this.#expires = start + grant.expires_in*1000;
        this.#timer = setTimeout(() => this.close(),Math.max(0,this.#expires-this.now()));
        this.#timer.unref();
      }
      current();
      const headers = {Authorization:'Bearer '+this.#token, 'Content-Type':'application/json'};
      if (cmd.action === 'ask') {
        if (!this.#groups.some(g => g.id === cmd.groupId && g.models.some(m => m.name === cmd.model)))
          return {kind:'error',denied:false,message:'请重新选择当前分组可用的模型。'};
        // Never send a previous group's history into a different route.
        const turns = this.#group === cmd.groupId ? this.#turns.slice(-20) : [];
        const messages:Turn[] = [...turns,{role:'user',content:cmd.text}];
        const reqSignal = signal(90000);
        let text: string;
        if (cmd.stream) {
          const streamHeaders = { ...headers, Accept: 'text/event-stream, application/json' };
          const res = await this.request(api + 'chat/completions', {
            ...options,
            headers: streamHeaders,
            method: 'POST',
            signal: reqSignal,
            body: JSON.stringify({ group_id: cmd.groupId, model: cmd.model, messages, stream: true }),
          });
          text = await readStreamChat(res, reqSignal, (delta) => {
            if (op === this.#pending && !this.#cancelled.has(op) && this.now() < this.#expires) {
              this.onDelta?.({ session: this.#id, requestId: cmd.requestId ?? '', delta });
            }
          });
        } else {
          const raw = await read(await this.request(api+'chat/completions',{
            ...options, headers, method:'POST', signal:reqSignal,
            body:JSON.stringify({group_id:cmd.groupId,model:cmd.model,messages,stream:false}),
          }), reqSignal);
          text = response.parse(raw).choices[0]!.message.content;
        }
        current();
        this.#turns = [...messages,{role:'assistant',content:text}]; this.#group = cmd.groupId;
        return {kind:'answer',text};
      }
      this.#groups = [];
      const raw = await read(await this.request(api+'model-plaza',{...options,headers,signal:signal(20000)}), op.signal);
      current();
      const {sub,groups,report} = catalog.parse(raw);
      if (sub !== this.#sub || new Set(groups.map(g=>g.id)).size !== groups.length ||
          groups.some(g=>new Set(g.models.map(m=>m.name)).size !== g.models.length)) throw new Denied();
      const summary = report ? parseReport(report,dateAt(0,this.now()),'CNY') : null;
      if (!groups.some(g=>g.id === this.#group)) { this.#group = undefined; this.#turns = []; }
      this.#id ||= randomUUID();
      this.#groups = groups;
      return {kind:'ready',session:this.#id,groups:structuredClone(groups),report:summary,expiresAt:this.#expires};
    } catch (e) {
      if (this.#pending !== op) return {kind:'closed'};
      if (this.#cancelled.has(op)) {
        return { kind: 'error', denied: false, message: '已停止生成。' };
      }
      const denied = e instanceof Denied || cmd.action === 'login';
      if (denied) this.close();
      return {kind:'error',denied,message:denied ? '登录未完成或授权已失效，请重新登录。' :
        cmd.action === 'ask' ? '未收到完整回复，请先核对用量。' : '无法刷新模型广场，请重试。'};
    } finally {
      op.abort();
      if (op === this.#pending) {
        this.#pending = undefined;
        this.#pendingKind = undefined;
      }
    }
  }
}
