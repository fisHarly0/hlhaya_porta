import { createHash, randomUUID } from 'node:crypto';
import type {
  ChatMessage,
  ChatMessagePart,
  ModelToolDefinition,
  RelayInvokeRequest,
  RelayProtocol,
} from '@hlhaya-porta/contracts';
import { RelayFault, record, type Wire } from './config.js';
import { effort } from './routing-groups.js';
const invalid = (): never => {
  throw new RelayFault('INVALID_INFERENCE_INPUT');
};
const word = (v: unknown): string => (typeof v === 'string' && v.length > 0 ? v : invalid());
const array = (v: unknown): unknown[] => (Array.isArray(v) && v.length <= 4096 ? v : invalid());
const map = (v: unknown): Wire => (v && typeof v === 'object' && !Array.isArray(v) ? record(v) : invalid());
function parts(v: unknown): ChatMessagePart[] {
  if (typeof v === 'string') return [{ type: 'text', text: v }];
  return array(v).map((raw) => {
    const b = map(raw);
    if (
      typeof b.text === 'string' &&
      [undefined, 'text', 'input_text', 'output_text', 'summary_text'].includes(b.type as string)
    )
      return { type: b.thought === true ? 'reasoning' : 'text', text: b.text };
    if (b.type === 'thinking') return { type: 'reasoning', text: word(b.thinking) };
    if (b.type === 'tool_use') return call(b.id, b.name, b.input);
    if (b.type === 'tool_result')
      return {
        type: 'tool_result',
        toolCallId: word(b.tool_use_id),
        toolName: '',
        toolResult: b.content,
        isError: b.is_error === true,
      };
    if (b.functionCall) {
      const f = map(b.functionCall);
      return call(f.id ?? f.name, f.name, f.args ?? {});
    }
    if (b.functionResponse) {
      const f = map(b.functionResponse);
      return {
        type: 'tool_result',
        toolCallId: word(f.id ?? f.name),
        toolName: word(f.name),
        toolResult: f.response,
      };
    }
    return invalid();
  });
}
function call(id: unknown, name: unknown, args: unknown): ChatMessagePart {
  let val = args;
  if (typeof args === 'string') {
    try {
      val = JSON.parse(args);
    } catch {
      return invalid();
    }
  }
  return { type: 'tool_call', toolCallId: word(id), toolName: word(name), toolArgsJson: JSON.stringify(map(val)) };
}
function message(role: unknown, body: ChatMessagePart[], index: number): ChatMessage {
  const tag = role === 'developer' ? 'system' : role === 'model' ? 'assistant' : role;
  if (!['system', 'user', 'assistant', 'tool'].includes(String(tag))) return invalid();
  return {
    id: 'client-' + index,
    ordinal: index + 1,
    role: tag as ChatMessage['role'],
    parts: body,
    commitState: 'committed',
    createdAt: new Date().toISOString(),
  };
}
function tools(v: unknown, p: RelayProtocol): ModelToolDefinition[] | undefined {
  if (v === undefined) return;
  const rows = array(v).flatMap((x) => (p === 'gemini-native' ? array(map(x).functionDeclarations) : [x]));
  return rows.map((raw) => {
    const a = map(raw),
      f = p === 'openai-chat' ? map(a.function) : a;
    return {
      name: word(f.name),
      description: typeof f.description === 'string' ? f.description : '',
      inputSchema: map(f.input_schema ?? f.parametersJsonSchema ?? f.parameters ?? { type: 'object' }),
    };
  });
}
function systemText(v: unknown) {
  return v === undefined
    ? undefined
    : parts(v)
        .map((p) => (p.type === 'text' ? p.text : invalid()))
        .join('\n');
}
export function clientInput(p: RelayProtocol, model: string, raw: unknown, session?: string): RelayInvokeRequest {
  const b = map(raw),
    gen = record(b.generationConfig);
  if (b.previous_response_id || b.conversation || b.background || (b.n && b.n !== 1))
    throw new RelayFault('UNSUPPORTED_INFERENCE_OPTION');
  let system: string | undefined;
  const msgs: ChatMessage[] = [];
  if (p === 'gemini-native') {
    system = systemText(record(b.systemInstruction).parts);
    for (const raw of array(b.contents)) {
      const m = map(raw);
      msgs.push(message(m.role ?? 'user', parts(m.parts), msgs.length));
    }
  } else if (p === 'openai-responses') {
    system = systemText(b.instructions);
    const rows = typeof b.input === 'string' ? [{ role: 'user', content: b.input }] : array(b.input);
    for (const raw of rows) {
      const m = map(raw);
      if (m.type === 'function_call')
        msgs.push(message('assistant', [call(m.call_id, m.name, m.arguments)], msgs.length));
      else if (m.type === 'function_call_output')
        msgs.push(
          message(
            'tool',
            [{ type: 'tool_result', toolCallId: word(m.call_id), toolName: '', toolResult: m.output }],
            msgs.length,
          ),
        );
      else if (m.type === 'reasoning')
        msgs.push(
          message(
            'assistant',
            parts(m.summary ?? []).map((v) => (v.type === 'text' ? { type: 'reasoning', text: v.text } : v)),
            msgs.length,
          ),
        );
      else msgs.push(message(m.role, parts(m.content), msgs.length));
    }
  } else {
    system = systemText(b.system);
    for (const raw of array(b.messages)) {
      const m = map(raw);
      if (m.role === 'tool')
        msgs.push(
          message(
            'tool',
            [{ type: 'tool_result', toolCallId: word(m.tool_call_id), toolName: '', toolResult: m.content }],
            msgs.length,
          ),
        );
      else {
        const body = m.content == null ? [] : parts(m.content);
        if (typeof m.reasoning_content === 'string')
          body.unshift({ type: 'reasoning', text: m.reasoning_content });
        for (const raw of array(m.tool_calls ?? [])) {
          const v = map(raw),
            f = map(v.function);
          body.push(call(v.id, f.name, f.arguments));
        }
        msgs.push(message(m.role, body, msgs.length));
      }
    }
  }
  if (!msgs.length) return invalid();
  const names = new Map<string, string>();
  for (const m of msgs)
    for (const v of m.parts) {
      if (v.type === 'tool_call') names.set(v.toolCallId, v.toolName);
      if (v.type === 'tool_result' && !v.toolName) v.toolName = names.get(v.toolCallId) ?? invalid();
    }
  const level =
    b.reasoning_effort ??
    record(b.reasoning).effort ??
    record(b.output_config).effort ??
    record(gen.thinkingConfig).thinkingLevel;
  const temp = b.temperature ?? gen.temperature,
    maxt = b.max_output_tokens ?? b.max_tokens ?? b.max_completion_tokens ?? gen.maxOutputTokens;
  if (temp !== undefined && (typeof temp !== 'number' || temp < 0 || temp > 2)) return invalid();
  if (maxt !== undefined && (typeof maxt !== 'number' || !Number.isSafeInteger(maxt) || maxt <= 0))
    return invalid();
  const identity = session?.slice(0, 256) ?? JSON.stringify([system, msgs.find((m) => m.role === 'user')?.parts]);
  const parsed = level == null ? undefined : effort.safeParse(String(level).toLowerCase());
  if (parsed && !parsed.success) return invalid();
  return {
    requestId: randomUUID(),
    model,
    clientAgent: p,
    sessionId:
      'cli-' +
      createHash('sha256')
        .update(p + '\0' + identity)
        .digest('hex'),
    staticSystemPrefix: system,
    messages: msgs,
    tools: tools(b.tools, p),
    temperature: temp as number | undefined,
    maxTokens: maxt as number | undefined,
    effort: parsed?.data,
    enableReasoning: !!(b.reasoning || b.thinking || gen.thinkingConfig),
  };
}
