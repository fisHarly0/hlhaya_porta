import type { ChatMessagePart, RelayChannelConfig, RelayInvokeRequest } from '@hlhaya-porta/contracts';
import { RelayFault, type Wire } from './config.js';

type Part = ChatMessagePart;
function json(v: unknown): string {
  return typeof v === 'string' ? v : (JSON.stringify(v) ?? 'null');
}
function meta(p: Part, c: RelayChannelConfig) {
  if (!('providerMeta' in p)) return;
  const m = p.providerMeta;
  if (
    m?.channelId === c.id &&
    m.protocol === c.protocol &&
    (!m.upstreamScope || m.upstreamScope === c.baseUrl)
  )
    return m;
}
function cleanSchema(schema: Wire): Wire {
  const result: Wire = {};
  for (const [k, v] of Object.entries(schema)) {
    if (['$schema', '$id'].includes(k)) continue;
    if (
      ['properties', '$defs', 'definitions', 'patternProperties'].includes(k) &&
      v &&
      typeof v === 'object'
    ) {
      result[k] = Object.fromEntries(
        Object.entries(v).map(([key, sub]) => [key, sub && typeof sub === 'object' ? cleanSchema(sub) : sub]),
      );
    } else if (['anyOf', 'allOf', 'oneOf', 'prefixItems'].includes(k) && Array.isArray(v)) {
      result[k] = v.map((s) => (s && typeof s === 'object' ? cleanSchema(s) : s));
    } else if (['items', 'additionalProperties', 'not'].includes(k) && v && typeof v === 'object')
      result[k] = cleanSchema(v as Wire);
    else result[k] = v;
  }
  return result;
}
function needsJson(schema: Wire): boolean {
  if (
    Object.keys(schema).some(
      (k) =>
        !['type', 'description', 'properties', 'required', 'items', 'enum', 'format', 'nullable'].includes(k),
    )
  )
    return true;
  if (Array.isArray(schema.type)) return true;
  const children = [...Object.values((schema.properties ?? {}) as Wire), schema.items].filter(Boolean);
  return children.some((v) => typeof v === 'object' && needsJson(v as Wire));
}
function validImage(p: Extract<Part, { type: 'image' }>) {
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(p.mimeType) ||
    typeof p.bytesBase64 !== 'string' ||
    !p.bytesBase64.length
  ) {
    throw new RelayFault('INVALID_IMAGE_INPUT');
  }
  return p;
}

function asMessages(r: RelayInvokeRequest) {
  const messages = r.messages.filter((m) => m.commitState === 'committed');
  if (messages.some((m) => m.parts.some((p) => p.type === 'media_ref')))
    throw new RelayFault('MEDIA_INPUT_UNSUPPORTED');
  for (const m of messages) {
    for (const p of m.parts) {
      if (p.type === 'image') validImage(p);
    }
  }
  return messages;
}

export function makeRequest(
  c: RelayChannelConfig,
  r: RelayInvokeRequest,
  model: string,
  key: string,
): { url: string; headers: Headers; body: string } {
  const headers = new Headers(c.extraHeaders);
  headers.set('content-type', 'application/json');
  const history = asMessages(r);
  const isDepthInjected = (m: (typeof history)[number]) => m.id.startsWith('depth-inj-');
  const system = [
    r.staticSystemPrefix,
    ...history
      .filter((m) => m.role === 'system' && !isDepthInjected(m))
      .flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : []))),
    r.dynamicContextSuffix,
  ]
    .filter(Boolean)
    .join('\n\n');
  const messages = history.filter((m) => m.role !== 'system' || isDepthInjected(m));
  const tools = r.tools?.map((t) => ({
    name: t.name,
    description: t.description,
    parameters:
      c.sanitizeToolSchema && c.sanitizeToolSchema !== 'none' ? cleanSchema(t.inputSchema) : t.inputSchema,
  }));
  const base = c.baseUrl.replace(/\/+$/, '');
  const prefix = new URL(base).pathname === '/' ? (c.protocol === 'gemini-native' ? '/v1beta' : '/v1') : '';
  let route: string, body: Wire;
  const common = { model, stream: true, temperature: r.temperature };
  if (c.protocol === 'openai-chat') {
    if(key) headers.set('authorization', 'Bearer ' + key);
    route = '/chat/completions';
    const rows: Wire[] = system ? [{ role: 'system', content: system }] : [];
    for (const m of messages) {
      const calls = m.parts
        .filter((p) => p.type === 'tool_call')
        .map((p) => ({
          id: p.toolCallId,
          type: 'function',
          function: { name: p.toolName, arguments: p.toolArgsJson },
        }));
      const content = m.parts
        .filter((p) => p.type === 'text')
        .map((p) => p.text)
        .join('');
      const images = m.parts.filter((p): p is Extract<Part, { type: 'image' }> => p.type === 'image');
      const reasoning = m.parts
        .flatMap((p) => (p.type === 'reasoning' && meta(p, c) ? [p.text] : []))
        .join('');
      if (content || images.length || calls.length || reasoning) {
        const wireContent = images.length
          ? [
              ...(content ? [{ type: 'text', text: content }] : []),
              ...images.map((img) => ({
                type: 'image_url',
                image_url: { url: `data:${img.mimeType};base64,${img.bytesBase64}` },
              })),
            ]
          : content || null;
        rows.push({
          role: m.role,
          content: wireContent,
          reasoning_content: reasoning || undefined,
          tool_calls: calls.length ? calls : undefined,
        });
      }
      for (const p of m.parts)
        if (p.type === 'tool_result')
          rows.push({ role: 'tool', tool_call_id: p.toolCallId, content: json(p.toolResult) });
    }
    body = {
      ...common,
      messages: rows,
      reasoning_effort:r.effort,
      max_completion_tokens: r.maxTokens,
      stream_options: { include_usage: true },
      tools: tools?.map((t) => ({ type: 'function', function: t })),
    };
  } else if (c.protocol === 'openai-responses') {
    if(key) headers.set('authorization', 'Bearer ' + key);
    route = '/responses';
    const input: Wire[] = [];
    for (const m of messages) {
      const hasImages = m.parts.some((p) => p.type === 'image');
      if (hasImages) {
        const multimodalItems: Wire[] = [];
        const flushMultimodal = () => {
          if (multimodalItems.length) {
            input.push({ role: m.role, content: [...multimodalItems] });
            multimodalItems.length = 0;
          }
        };
        for (const p of m.parts) {
          const privateState = meta(p, c);
          if (p.type === 'text') {
            multimodalItems.push({
              type: m.role === 'assistant' ? 'output_text' : 'input_text',
              text: p.text,
            });
          } else if (p.type === 'image') {
            multimodalItems.push({
              type: 'input_image',
              image_url: `data:${p.mimeType};base64,${p.bytesBase64}`,
            });
          } else {
            flushMultimodal();
            if (p.type === 'reasoning' && privateState?.encryptedContent)
              input.push({
                type: 'reasoning',
                id: privateState.itemId,
                encrypted_content: privateState.encryptedContent,
                summary: p.text ? [{ type: 'summary_text', text: p.text }] : [],
              });
            if (p.type === 'tool_call')
              input.push({
                type: 'function_call',
                id: privateState?.itemId,
                call_id: p.toolCallId,
                name: p.toolName,
                arguments: p.toolArgsJson,
              });
            if (p.type === 'tool_result')
              input.push({ type: 'function_call_output', call_id: p.toolCallId, output: json(p.toolResult) });
          }
        }
        flushMultimodal();
        continue;
      }
      for (const p of m.parts) {
        const privateState = meta(p, c);
        if (p.type === 'text') input.push({ role: m.role, content: p.text });
        if (p.type === 'reasoning' && privateState?.encryptedContent)
          input.push({
            type: 'reasoning',
            id: privateState.itemId,
            encrypted_content: privateState.encryptedContent,
            summary: p.text ? [{ type: 'summary_text', text: p.text }] : [],
          });
        if (p.type === 'tool_call')
          input.push({
            type: 'function_call',
            id: privateState?.itemId,
            call_id: p.toolCallId,
            name: p.toolName,
            arguments: p.toolArgsJson,
          });
        if (p.type === 'tool_result')
          input.push({ type: 'function_call_output', call_id: p.toolCallId, output: json(p.toolResult) });
      }
    }
    body = {
      ...common,
      instructions: system || undefined,
      input,
      max_output_tokens: r.maxTokens,
      tools: tools?.map((t) => ({ type: 'function', ...t })),
      reasoning: r.enableReasoning || r.effort ? { summary: 'auto', effort:r.effort } : undefined,
      include: r.enableReasoning ? ['reasoning.encrypted_content'] : undefined,
    };
  } else if (c.protocol === 'anthropic-messages') {
    if(key) headers.set('x-api-key', key);
    headers.set('anthropic-version', '2023-06-01');
    route = '/messages';
    const rows: Wire[] = [];
    for (const m of messages) {
      const content: Wire[] = [];
      for (const p of m.parts) {
        const privateState = meta(p, c);
        if (p.type === 'reasoning' && privateState?.signature)
          content.push({ type: 'thinking', thinking: p.text, signature: privateState.signature });
        if (p.type === 'text') content.push({ type: 'text', text: p.text });
        if (p.type === 'image')
          content.push({
            type: 'image',
            source: { type: 'base64', media_type: p.mimeType, data: p.bytesBase64 },
          });
        if (p.type === 'tool_call')
          content.push({
            type: 'tool_use',
            id: p.toolCallId,
            name: p.toolName,
            input: JSON.parse(p.toolArgsJson),
          });
        if (p.type === 'tool_result')
          content.push({
            type: 'tool_result',
            tool_use_id: p.toolCallId,
            content: json(p.toolResult),
            is_error: p.isError,
          });
      }
      if (content.length) rows.push({ role: m.role === 'assistant' ? 'assistant' : 'user', content });
    }
    body = {
      ...common,
      system: system || undefined,
      messages: rows,
      output_config:r.effort?{effort:r.effort}:undefined,
      max_tokens: r.maxTokens ?? 4096,
      tools: tools?.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
    };
  } else {
    if(key) headers.set('x-goog-api-key', key);
    route =
      '/models/' + encodeURIComponent(model.replace(/^models\//, '')) + ':streamGenerateContent?alt=sse';
    const contents: Wire[] = [];
    for (const m of messages) {
      const parts: Wire[] = [];
      for (const p of m.parts) {
        const privateState = meta(p, c);
        if (p.type === 'text') parts.push({ text: p.text, thoughtSignature: privateState?.signature });
        if (p.type === 'image')
          parts.push({ inlineData: { mimeType: p.mimeType, data: p.bytesBase64 } });
        if (p.type === 'reasoning' && privateState?.signature)
          parts.push({ text: p.text, thought: true, thoughtSignature: privateState.signature });
        if (p.type === 'tool_call')
          parts.push({
            functionCall: { name: p.toolName, id: p.toolCallId, args: JSON.parse(p.toolArgsJson) },
            thoughtSignature: privateState?.signature,
          });
        if (p.type === 'tool_result')
          parts.push({
            functionResponse: { name: p.toolName, id: p.toolCallId, response: { result: p.toolResult } },
          });
      }
      if (parts.length) contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts });
    }
    body = {
      contents,
      systemInstruction: system ? { parts: [{ text: system }] } : undefined,
      generationConfig: {
        temperature: r.temperature,
        maxOutputTokens: r.maxTokens,
        thinkingConfig: r.enableReasoning||r.effort ? { includeThoughts: true,thinkingLevel:r.effort?.toUpperCase() } : undefined,
      },
      tools: tools?.length
        ? [
            {
              functionDeclarations: tools.map((t) => {
                const schema = { type: 'object', ...cleanSchema(t.parameters) };
                return {
                  name: t.name,
                  description: t.description,
                  [needsJson(schema) ? 'parametersJsonSchema' : 'parameters']: schema,
                };
              }),
            },
          ]
        : undefined,
    };
  }
  return { url: base + prefix + route, headers, body: JSON.stringify(body) };
}
