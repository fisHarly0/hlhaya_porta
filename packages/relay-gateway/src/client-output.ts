import { randomUUID } from 'node:crypto';
import type {
  ModelFinishReason,
  RelayProtocol,
  RelayStreamEvent,
  RelayUsageMetrics,
} from '@hlhaya-porta/contracts';
type Block = { kind: 'text' | 'reasoning' | 'tool'; id: string; value: string; name?: string };
type Obj = Record<string, unknown>;
function finish(r: ModelFinishReason, p: RelayProtocol) {
  if (p === 'gemini-native') return r === 'max_tokens' ? 'MAX_TOKENS' : r === 'content_filter' ? 'SAFETY' : 'STOP';
  if (p === 'anthropic-messages')
    return r === 'tool_calls' ? 'tool_use' : r === 'max_tokens' ? 'max_tokens' : 'end_turn';
  return r === 'max_tokens' ? 'length' : r === 'unknown' ? 'stop' : r;
}
function usage(u: RelayUsageMetrics, p: RelayProtocol, source?: RelayProtocol) {
  if (!u.usageKnown) return undefined;
  const raw = u.inputTokens,
    read = u.cachedInputTokens,
    made = u.cacheCreationInputTokens;
  const input =
    source === 'anthropic-messages'
      ? raw !== undefined && read !== undefined && made !== undefined
        ? raw + read + made
        : undefined
      : raw;
  const i =
    p === 'anthropic-messages'
      ? source === 'anthropic-messages'
        ? raw
        : input !== undefined
          ? Math.max(0, input - (read ?? 0))
          : undefined
      : input;
  const rawOutput = u.outputTokens,
    thoughts = u.reasoningTokens;
  const billable = source === 'gemini-native' && rawOutput !== undefined ? rawOutput + (thoughts ?? 0) : rawOutput;
  const o =
    p === 'gemini-native' && source !== 'gemini-native' && billable !== undefined
      ? Math.max(0, billable - (thoughts ?? 0))
      : p === 'gemini-native'
        ? rawOutput
        : billable;
  const total = input !== undefined && billable !== undefined ? input + billable : undefined;
  if (p === 'gemini-native')
    return {
      promptTokenCount: i,
      candidatesTokenCount: o,
      totalTokenCount: total,
      cachedContentTokenCount: u.cachedInputTokens,
      thoughtsTokenCount: u.reasoningTokens,
    };
  if (p === 'openai-chat')
    return {
      prompt_tokens: i,
      completion_tokens: o,
      total_tokens: total,
      prompt_tokens_details: { cached_tokens: u.cachedInputTokens },
    };
  if (p === 'openai-responses')
    return {
      input_tokens: i,
      output_tokens: o,
      total_tokens: total,
      input_tokens_details: { cached_tokens: u.cachedInputTokens },
      output_tokens_details: { reasoning_tokens: u.reasoningTokens },
    };
  return {
    input_tokens: i,
    output_tokens: o,
    cache_read_input_tokens: u.cachedInputTokens,
    cache_creation_input_tokens: u.cacheCreationInputTokens,
  };
}
export class ClientOutput {
  private id = 'porta-' + randomUUID();
  private blocks: Block[] = [];
  private started = false;
  private seq = 0;
  private finished: ModelFinishReason = 'unknown';
  private metrics: RelayUsageMetrics = { usageKnown: false };
  source?: RelayProtocol;
  private created = Math.floor(Date.now() / 1000);
  constructor(
    private p: RelayProtocol,
    private model: string,
    private send: (event: string, data: unknown) => void,
  ) {}
  private emit(type: string, data: Obj) {
    this.send(
      type,
      this.p === 'openai-responses' ? { type, sequence_number: this.seq++, ...data } : { type, ...data },
    );
  }
  private chunk(delta: Obj, reason: string | null = null, u?: Obj) {
    this.send('', {
      id: this.id,
      object: 'chat.completion.chunk',
      created: this.created,
      model: this.model,
      choices: [{ index: 0, delta, finish_reason: reason }],
      usage: u,
    });
  }
  private serialized(b: Block, index: number) {
    if (this.p === 'anthropic-messages') {
      if (b.kind === 'tool')
        return { type: 'tool_use', name: b.name, id: b.id, input: JSON.parse(b.value || '{}') };
      return b.kind === 'text' ? { type: 'text', text: b.value } : { type: 'thinking', thinking: b.value };
    }
    if (this.p === 'gemini-native')
      return b.kind === 'tool'
        ? { functionCall: { name: b.name, id: b.id, args: JSON.parse(b.value || '{}') } }
        : { text: b.value, thought: b.kind === 'reasoning' || undefined };
    if (b.kind === 'tool')
      return {
        id: 'fc_' + index,
        type: 'function_call',
        status: 'completed',
        call_id: b.id,
        name: b.name,
        arguments: b.value,
      };
    if (b.kind === 'reasoning')
      return { type: 'reasoning', id: 'rs_' + index, summary: [{ type: 'summary_text', text: b.value }] };
    return {
      type: 'message',
      status: 'completed',
      id: 'msg_' + index,
      role: 'assistant',
      content: [{ type: 'output_text', text: b.value, annotations: [] }],
    };
  }
  result(status = 'completed'): Obj {
    const rows = this.blocks.map((v, i) => this.serialized(v, i)),
      u = usage(this.metrics, this.p, this.source),
      stop = finish(this.finished, this.p);
    if (this.p === 'openai-responses')
      return {
        object: 'response',
        id: this.id,
        created_at: this.created,
        model: this.model,
        status,
        output: rows,
        usage: u,
      };
    if (this.p === 'anthropic-messages')
      return {
        id: this.id,
        type: 'message',
        role: 'assistant',
        model: this.model,
        content: rows,
        stop_reason: this.started && status === 'completed' ? stop : null,
        stop_sequence: null,
        usage: u,
      };
    if (this.p === 'gemini-native')
      return {
        candidates: [{ index: 0, content: { role: 'model', parts: rows }, finishReason: stop }],
        usageMetadata: u,
        modelVersion: this.model,
      };
    const content = this.blocks
      .filter((b) => b.kind === 'text')
      .map((b) => b.value)
      .join('');
    const reasoning = this.blocks
      .filter((b) => b.kind === 'reasoning')
      .map((b) => b.value)
      .join('');
    const calls = this.blocks
      .filter((b) => b.kind === 'tool')
      .map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: b.value } }));
    return {
      id: this.id,
      model: this.model,
      object: 'chat.completion',
      created: this.created,
      choices: [
        {
          index: 0,
          finish_reason: stop,
          message: {
            role: 'assistant',
            content,
            reasoning_content: reasoning || undefined,
            tool_calls: calls.length ? calls : undefined,
          },
        },
      ],
      usage: u,
    };
  }
  private start() {
    if (this.started) return;
    this.started = true;
    if (this.p === 'openai-chat') this.chunk({ role: 'assistant', content: '' });
    if (this.p === 'anthropic-messages') this.emit('message_start', { message: this.result('in_progress') });
    if (this.p === 'openai-responses') this.emit('response.created', { response: this.result('in_progress') });
  }
  private closeBlock() {
    const index = this.blocks.length - 1,
      b = this.blocks[index];
    if (!b) return;
    if (this.p === 'anthropic-messages') this.emit('content_block_stop', { index });
    if (this.p === 'openai-responses') {
      const item = this.serialized(b, index);
      const fields = { output_index: index, item_id: item.id, content_index: 0 };
      if (b.kind === 'text') {
        this.emit('response.output_text.done', { ...fields, text: b.value });
        this.emit('response.content_part.done', {
          ...fields,
          part: { type: 'output_text', text: b.value, annotations: [] },
        });
      } else if (b.kind === 'tool')
        this.emit('response.function_call_arguments.done', { ...fields, arguments: b.value });
      else this.emit('response.reasoning_summary_text.done', { ...fields, summary_index: 0, text: b.value });
      this.emit('response.output_item.done', { output_index: index, item });
    }
  }
  private delta(kind: Block['kind'], value: string, id = '', name?: string) {
    let b = this.blocks.at(-1);
    if (!b || b.kind !== kind || kind === 'tool') {
      this.closeBlock();
      b = { kind, id, name, value: '' };
      this.blocks.push(b);
      const index = this.blocks.length - 1,
        base = this.serialized(b, index);
      if (this.p === 'anthropic-messages') this.emit('content_block_start', { index, content_block: base });
      if (this.p === 'openai-responses') {
        this.emit('response.output_item.added', {
          output_index: index,
          item: {
            ...base,
            status: 'in_progress',
            ...(kind === 'text' ? { content: [] } : kind === 'reasoning' ? { summary: [] } : {}),
          },
        });
        if (kind === 'text')
          this.emit('response.content_part.added', {
            item_id: base.id,
            output_index: index,
            content_index: 0,
            part: { type: 'output_text', text: '', annotations: [] },
          });
        if (kind === 'reasoning')
          this.emit('response.reasoning_summary_part.added', {
            item_id: base.id,
            output_index: index,
            summary_index: 0,
            part: { type: 'summary_text', text: '' },
          });
      }
    }
    b.value += value;
    const i = this.blocks.length - 1;
    if (this.p === 'openai-chat')
      this.chunk(
        kind === 'text'
          ? { content: value }
          : kind === 'reasoning'
            ? { reasoning_content: value }
            : {
                tool_calls: [
                  {
                    index: this.blocks.filter((b) => b.kind === 'tool').length - 1,
                    id,
                    type: 'function',
                    function: { name, arguments: value },
                  },
                ],
              },
      );
    if (this.p === 'anthropic-messages')
      this.emit('content_block_delta', {
        index: i,
        delta:
          kind === 'text'
            ? { type: 'text_delta', text: value }
            : kind === 'reasoning'
              ? { type: 'thinking_delta', thinking: value }
              : { type: 'input_json_delta', partial_json: value },
      });
    if (this.p === 'gemini-native')
      this.send('', {
        candidates: [{ index: 0, content: { role: 'model', parts: [this.serialized({ ...b, value }, i)] } }],
      });
    if (this.p === 'openai-responses')
      this.emit(
        kind === 'text'
          ? 'response.output_text.delta'
          : kind === 'reasoning'
            ? 'response.reasoning_summary_text.delta'
            : 'response.function_call_arguments.delta',
        {
          output_index: i,
          item_id: this.serialized(b, i).id,
          content_index: 0,
          summary_index: kind === 'reasoning' ? 0 : undefined,
          delta: value,
        },
      );
  }
  push(e: RelayStreamEvent) {
    if (e.type === 'text_delta' || e.type === 'reasoning_delta') {
      this.start();
      this.delta(e.type === 'text_delta' ? 'text' : 'reasoning', e.delta);
    }
    if (e.type === 'tool_call') {
      this.start();
      this.delta('tool', e.argsJson, e.toolCallId, e.toolName);
    }
    if (e.type === 'error') throw Object.assign(new Error(e.code), { code: e.code });
    if (e.type === 'completed') {
      this.start();
      this.closeBlock();
      this.finished = e.finishReason;
      this.metrics = e.usage;
      const stop = finish(e.finishReason, this.p),
        u = usage(e.usage, this.p, this.source);
      if (this.p === 'openai-chat') {
        this.chunk({}, stop, u);
        this.send('', '[DONE]');
      }
      if (this.p === 'openai-responses') this.emit('response.completed', { response: this.result() });
      if (this.p === 'anthropic-messages') {
        this.emit('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: u });
        this.emit('message_stop', {});
      }
      if (this.p === 'gemini-native')
        this.send('', { candidates: [{ index: 0, finishReason: stop }], usageMetadata: u });
    }
  }
}
