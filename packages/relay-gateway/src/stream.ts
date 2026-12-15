import type {
  ModelFinishReason,
  ProviderOpaqueMeta,
  RelayChannelConfig,
  RelayStreamEvent,
  RelayUsageMetrics,
  SemanticStartSignal,
} from '@hlhaya-porta/contracts';
import { list, num, object, record, RelayFault, str, type Wire } from './config.js';

type Out = Extract<RelayStreamEvent, { type: 'reasoning_delta' | 'text_delta' | 'tool_call' }>;
interface Call {
  id: string;
  name: string;
  args: string;
  meta?: ProviderOpaqueMeta;
}
// 兼容不带 index 的单路响应。显式非零候选不能给主回答追加文字或提前终止。
function primary(value: unknown): Wire | undefined {
  const candidates = list(value);
  return candidates.find((row) => row.index === 0) ??
    (candidates[0]?.index == null ? candidates[0] : undefined);
}

function finish(raw: string): ModelFinishReason {
  switch (raw.toLowerCase()) {
    case 'end_turn':
    case 'stop_sequence':
    case 'stop':
    case 'completed':
      return 'stop';
    case 'tool_calls':
    case 'tool_use':
      return 'tool_calls';
    case 'length':
    case 'max_tokens':
    case 'max_output_tokens':
      return 'max_tokens';
    case 'safety':
    case 'content_filter':
    case 'refusal':
      return 'content_filter';
    default:
      return 'unknown';
  }
}

class InlineThink {
  private pending = '';
  private mode: 'initial' | 'thinking' | 'text' = 'initial';
  push(s: string, end = false): Out[] {
    this.pending += s;
    if (this.mode === 'initial') {
      const stripped = this.pending.replace(/^\s+/, '');
      if (!end && !stripped) return [];
      if (!end && '<think>'.startsWith(stripped) && stripped !== '<think>') return [];
      if (stripped.startsWith('<think>')) {
        this.pending = stripped.slice(7);
        this.mode = 'thinking';
      } else this.mode = 'text';
    }
    const out: Out[] = [];
    if (this.mode === 'thinking') {
      const pos = this.pending.indexOf('</think>');
      if (pos >= 0) {
        if (pos) out.push({ type: 'reasoning_delta', delta: this.pending.slice(0, pos) });
        this.pending = this.pending.slice(pos + 8);
        this.mode = 'text';
      } else {
        let keep = 0;
        if (!end) for (let n = 1; n < 8; n++) if (this.pending.endsWith('</think>'.slice(0, n))) keep = n;
        const emit = this.pending.slice(0, this.pending.length - keep);
        this.pending = this.pending.slice(this.pending.length - keep);
        return emit ? [{ type: 'reasoning_delta', delta: emit }] : [];
      }
    }
    if (this.pending) out.push({ type: 'text_delta', delta: this.pending });
    this.pending = '';
    return out;
  }
}
export class WireStream {
  done = false;
  reportedModel?: string;
  reason: ModelFinishReason = 'unknown';
  usage: RelayUsageMetrics = { usageKnown: false };
  private readonly calls = new Map<string, Call>();
  private readonly thinking = new InlineThink();
  private readonly emitted: Out[] = [];
  constructor(
    private channel: RelayChannelConfig,
    private semantic: (kind: SemanticStartSignal) => void,
  ) {}
  get pendingTools() {
    return this.calls.size > 0;
  }
  private metadata(fields: Partial<ProviderOpaqueMeta>): ProviderOpaqueMeta {
    return {
      protocol: this.channel.protocol,
      channelId: this.channel.id,
      upstreamScope: this.channel.baseUrl,
      ...fields,
    };
  }
  private text(value: unknown, reasoning = false, metadata?: ProviderOpaqueMeta) {
    const delta = str(value);
    if (!delta && !metadata) return;
    const parts: Out[] = reasoning
      ? [{ type: 'reasoning_delta', delta, providerMeta: metadata }]
      : this.channel.parseInlineThinkTag
        ? this.thinking.push(delta)
        : [{ type: 'text_delta', delta }];
    for (const p of parts) {
      if (metadata && p.type === 'text_delta') p.providerMeta = metadata;
      if (p.type !== 'tool_call' && p.delta) this.semantic(p.type === 'text_delta' ? 'text' : 'reasoning');
      this.emitted.push(p);
    }
  }
  private call(
    key: string,
    id: unknown,
    name: unknown,
    fragment: unknown,
    whole = false,
    meta?: ProviderOpaqueMeta,
  ) {
    const c = this.calls.get(key) ?? { id: '', name: '', args: '' };
    if (str(id)) c.id = str(id);
    if (str(name)) c.name = str(name);
    if (meta) c.meta = meta;
    if (typeof fragment === 'string' && fragment.length) {
      this.semantic('tool_call_delta');
      c.args = whole ? fragment : c.args + fragment;
    }
    this.calls.set(key, c);
  }
  private metrics(value: unknown) {
    const v = record(value);
    const n = {
      inputTokens: num(v.prompt_tokens ?? v.input_tokens ?? v.promptTokenCount),
      outputTokens: num(v.completion_tokens ?? v.output_tokens ?? v.candidatesTokenCount),
      cacheCreationInputTokens: num(v.cache_creation_input_tokens),
      cachedInputTokens: num(
        record(v.input_tokens_details ?? v.prompt_tokens_details).cached_tokens ??
          v.prompt_cache_hit_tokens ??
          v.cache_read_input_tokens ??
          v.cachedContentTokenCount,
      ),
      reasoningTokens: num(
        record(v.output_tokens_details ?? v.completion_tokens_details).reasoning_tokens ??
          v.thoughtsTokenCount,
      ),
    };
    for (const key of Object.keys(n) as (keyof typeof n)[]) {
      const value = n[key];
      if (value === undefined || !Number.isSafeInteger(value) || value < 0) continue;
      this.usage[key] = value;
      this.usage.usageKnown = true;
    }
  }
  private flushDone(): void {
    if (this.channel.parseInlineThinkTag) {
      for (const p of this.thinking.push('', true)) {
        this.semantic(p.type === 'reasoning_delta' ? 'reasoning' : 'text');
        this.emitted.push(p);
      }
    }
    const validated: Out[] = [];
    const ids = new Set<string>();
    for (const c of this.calls.values()) {
      const argsJson = c.args === '' ? '{}' : c.args;
      try {
        object.parse(JSON.parse(argsJson));
      } catch {
        throw new RelayFault('INVALID_TOOL_ARGUMENTS');
      }
      if (!c.id || !c.name || ids.has(c.id)) throw new RelayFault('INVALID_TOOL_CALL');
      ids.add(c.id);
      validated.push({
        type: 'tool_call',
        toolCallId: c.id,
        toolName: c.name,
        argsJson,
        providerMeta: c.meta,
      });
    }
    if (validated.length && (this.reason === 'stop' || this.reason === 'unknown'))
      this.reason = 'tool_calls';
    this.emitted.push(...validated);
    this.calls.clear();
  }
  private extractEmbeddedErrorStatus(w: Wire): number | undefined {
    const err = record(w.error);
    for (const raw of [err.status, err.status_code, err.code, w.status, w.status_code]) {
      const parsed = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d{3}$/.test(raw) ? Number(raw) : undefined;
      if (parsed !== undefined && parsed >= 400 && parsed <= 599) return parsed;
    }
    const hint = `${str(err.type)} ${str(err.code)} ${str(err.message)} ${str(w.message)}`.toLowerCase();
    if (hint.includes('rate_limit') || hint.includes('too many requests')) return 429;
    if (hint.includes('overloaded') || hint.includes('service_unavailable') || hint.includes('capacity')) return 503;
    if (hint.includes('bad_gateway')) return 502;
    if (hint.includes('gateway_timeout') || hint.includes('timed out')) return 504;
    if (hint.includes('server_error') || hint.includes('internal_error')) return 500;
    return undefined;
  }
  finalizeOnEof(): Out[] {
    if (this.done) return [];
    if (this.channel.protocol === 'openai-chat' && this.reason !== 'unknown') {
      this.done = true;
      this.flushDone();
      return this.emitted.splice(0);
    }
    return [];
  }
  feed(data: string): Out[] {
    if (this.done || !data.trim()) return [];
    if (this.channel.protocol === 'openai-chat' && data.trim() === '[DONE]') this.done = true;
    else {
      let w: Wire;
      try {
        w = object.parse(JSON.parse(data));
      } catch {
        throw new RelayFault('INVALID_FRAME');
      }
      if (w.error || ['error', 'response.failed'].includes(str(w.type)))
        throw new RelayFault('UPSTREAM_ERROR', this.extractEmbeddedErrorStatus(w));
      const reported =
        this.channel.protocol === 'openai-chat'
          ? w.model
          : this.channel.protocol === 'gemini-native'
            ? w.modelVersion
            : this.channel.protocol === 'anthropic-messages'
              ? record(w.message).model
              : record(w.response).model;
      if (typeof reported === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:/@+-]{0,254}$/.test(reported))
        this.reportedModel = reported;
      switch (this.channel.protocol) {
        case 'openai-chat':
          this.chat(w);
          break;
        case 'openai-responses':
          this.responses(w);
          break;
        case 'anthropic-messages':
          this.anthropic(w);
          break;
        case 'gemini-native':
          this.gemini(w);
          break;
      }
    }
    if (this.done) {
      this.flushDone();
    }
    return this.emitted.splice(0);
  }
  private chat(w: Wire) {
    this.metrics(w.usage);
    const ch = primary(w.choices);
    if (!ch) return;
    const d = record(ch.delta);
    const reasoning = str(d.reasoning_content) || str(d.reasoning);
    if (reasoning) this.text(reasoning, true, this.metadata({}));
    this.text(d.content);
    for (const t of list(d.tool_calls)) {
      const f = record(t.function);
      this.call(String(t.index ?? 0), t.id, f.name, f.arguments);
    }
    if (ch.finish_reason) this.reason = finish(str(ch.finish_reason));
  }
  private responses(w: Wire) {
    const t = str(w.type),
      i = record(w.item),
      key = String(w.output_index ?? w.item_id);
    if (t === 'response.output_text.delta') this.text(w.delta);
    if (t === 'response.reasoning_summary_text.delta') this.text(w.delta, true);
    if (t === 'response.function_call_arguments.delta') this.call(key, null, null, w.delta);
    if (t === 'response.function_call_arguments.done') this.call(key, null, null, w.arguments, true);
    if (
      (t === 'response.output_item.added' || t === 'response.output_item.done') &&
      i.type === 'function_call'
    ) {
      this.call(key, i.call_id, i.name, i.arguments, true, this.metadata({ itemId: str(i.id) }));
    }
    if (t === 'response.output_item.done' && i.type === 'reasoning' && i.encrypted_content)
      this.text('', true, this.metadata({ itemId: str(i.id), encryptedContent: str(i.encrypted_content) }));
    if (t === 'response.completed' || t === 'response.incomplete') {
      const r = record(w.response);
      this.metrics(r.usage);
      this.reason = t === 'response.completed' ? 'stop' : finish(str(record(r.incomplete_details).reason));
      this.done = true;
    }
  }
  private anthropic(w: Wire) {
    const d = record(w.delta),
      b = record(w.content_block),
      key = String(w.index);
    if (w.type === 'message_start') this.metrics(record(w.message).usage);
    if (w.type === 'content_block_start' && b.type === 'tool_use') {
      this.call(key, b.id, b.name, undefined);
      if (Object.keys(record(b.input)).length) this.call(key, b.id, b.name, JSON.stringify(b.input), true);
    }
    if (w.type === 'content_block_delta') {
      if (d.type === 'text_delta') this.text(d.text);
      if (d.type === 'thinking_delta') this.text(d.thinking, true);
      if (d.type === 'signature_delta') this.text('', true, this.metadata({ signature: str(d.signature) }));
      if (d.type === 'input_json_delta') this.call(key, null, null, d.partial_json);
    }
    if (w.type === 'content_block_stop' && this.calls.get(key)?.args === '')
      this.call(key, null, null, '{}', true);
    if (w.type === 'message_delta') {
      this.metrics(w.usage);
      this.reason = finish(str(d.stop_reason));
    }
    if (w.type === 'message_stop') this.done = true;
  }
  private gemini(w: Wire) {
    this.metrics(w.usageMetadata);
    const c = primary(w.candidates);
    if (!c) return;
    for (const p of list(record(c.content).parts)) {
      const m = p.thoughtSignature ? this.metadata({ signature: str(p.thoughtSignature) }) : undefined;
      if (p.text) this.text(p.text, !!p.thought, m);
      if (p.functionCall) {
        const f = record(p.functionCall),
          key = str(f.id) || 'call_' + crypto.randomUUID();
        this.call(key, key, f.name, JSON.stringify(f.args ?? {}), true, m);
      }
    }
    if (c.finishReason) {
      this.reason = finish(str(c.finishReason));
      this.done = true;
    }
  }
}
