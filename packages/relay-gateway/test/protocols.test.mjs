import test from 'node:test';
import assert from 'node:assert/strict';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { mock, policy, makeChannel, req, invoke, sse, chat } from './mock.mjs';

const ids = ['one', 'two'];
const arg = (i) => JSON.stringify({ n: i });
const chatCalls = ids.map((id, i) => ({
  index: i,
  id,
  type: 'function',
  function: { name: 'find', arguments: '{"n":' },
}));
const protocols = {
  'openai-chat': [
    chat({ reasoning_content: 'native' }),
    chat({ content: '<thi' }),
    chat({ content: 'nk>thought</th' }),
    chat({ content: 'ink>text' }),
    chat({ tool_calls: chatCalls }),
    chat({ tool_calls: ids.map((_, i) => ({ index: i, function: { arguments: i + '}' } })) }, 'tool_calls'),
    {
      choices: [],
      usage: { prompt_tokens: 3, completion_tokens: 5, completion_tokens_details: { reasoning_tokens: 2 } },
    },
    '[DONE]',
  ],
  'openai-responses': [
    { type: 'response.reasoning_summary_text.delta', delta: 'thought' },
    {
      type: 'response.output_item.done',
      output_index: 3,
      item: { type: 'reasoning', id: 'rs_x', encrypted_content: 'opaque' },
    },
    { type: 'response.output_text.delta', delta: 'text' },
    ...ids.map((id, i) => ({
      type: 'response.output_item.added',
      output_index: i,
      item: { type: 'function_call', name: 'find', call_id: id, id: 'fc_' + id },
    })),
    ...ids.map((_, i) => ({
      type: 'response.function_call_arguments.delta',
      output_index: i,
      delta: arg(i),
    })),
    { type: 'response.completed', response: { usage: { input_tokens: 3, output_tokens: 5 } } },
  ],
  'anthropic-messages': [
    { type: 'message_start', message: { usage: { input_tokens: 3 } } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'thought' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'opaque' } },
    { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'text' } },
    ...ids.map((id, i) => ({
      type: 'content_block_start',
      index: i + 2,
      content_block: { type: 'tool_use', id, name: 'find', input: {} },
    })),
    ...ids.map((_, i) => ({
      type: 'content_block_delta',
      index: i + 2,
      delta: { type: 'input_json_delta', partial_json: arg(i) },
    })),
    ...ids.map((_, i) => ({ type: 'content_block_stop', index: i + 2 })),
    { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 5 } },
    { type: 'message_stop' },
  ],
  'gemini-native': [
    {
      candidates: [
        {
          content: {
            parts: [
              { text: 'text' },
              ...ids.map((id, i) => ({
                functionCall: { id, name: 'find', args: { n: i } },
                thoughtSignature: 'sig_' + id,
              })),
            ],
          },
          finishReason: 'STOP',
        },
      ],
      usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 5 },
    },
  ],
};
for (const [protocol, frames] of Object.entries(protocols))
  test(protocol + ' streams interleaved tools and replays tool results', async (t) => {
    const up = await mock(t, ({ res }) => sse(res, frames));
    const c = makeChannel(up.baseUrl, 'a', protocol);
    c.modelMapping = { logical: 'physical' };
    const g = new RelayGateway([c], policy, async () => 'fixture');
    const a = await invoke(g),
      tools = a.events.filter((e) => e.type === 'tool_call');
    assert.equal(a.events.filter((e) => e.type === 'output_started').length, 1);
    assert.deepEqual(
      tools.map((e) => [e.toolCallId, e.toolName, JSON.parse(e.argsJson)]),
      ids.map((id, i) => [id, 'find', { n: i }]),
    );
    assert.equal(
      a.events
        .filter((e) => e.type === 'text_delta')
        .map((e) => e.delta)
        .join(''),
      'text',
    );
    const reasoning = a.events
      .filter((e) => e.type === 'reasoning_delta')
      .map((e) => e.delta)
      .join('');
    assert.equal(
      reasoning,
      protocol === 'gemini-native' ? '' : protocol === 'openai-chat' ? 'nativethought' : 'thought',
    );
    assert.equal(a.last.finishReason, 'tool_calls');
    assert.equal(a.logs[0].usage.outputTokens, 5);
    const messages = [
      {
        id: 'm',
        ordinal: 1,
        role: 'assistant',
        commitState: 'committed',
        parts: tools.map((e) => ({
          type: 'tool_call',
          toolCallId: e.toolCallId,
          toolName: e.toolName,
          toolArgsJson: e.argsJson,
          providerMeta: e.providerMeta,
        })),
        createdAt: '',
      },
      {
        id: 't',
        ordinal: 2,
        role: 'tool',
        commitState: 'committed',
        parts: ids.map((id, i) => ({
          type: 'tool_result',
          toolCallId: id,
          toolName: 'find',
          toolResult: 'answer-' + i,
        })),
        createdAt: '',
      },
    ];
    await invoke(g, {
      ...req,
      messages,
      tools: [
        {
          name: 'find',
          description: 'lookup',
          inputSchema: {
            $schema: 'schema',
            type: 'object',
            properties: { n: { oneOf: [{ type: 'number' }, { type: 'string' }] } },
          },
        },
      ],
    });
    const { body, url } = up.requests[1];
    assert.equal(
      url,
      {
        'openai-chat': '/v1/chat/completions',
        'openai-responses': '/v1/responses',
        'anthropic-messages': '/v1/messages',
        'gemini-native': '/v1beta/models/physical:streamGenerateContent?alt=sse',
      }[protocol],
    );
    const results =
      protocol === 'openai-chat'
        ? body.messages.filter((m) => m.role === 'tool').map((m) => [m.tool_call_id, m.content])
        : protocol === 'openai-responses'
          ? body.input.filter((m) => m.type === 'function_call_output').map((m) => [m.call_id, m.output])
          : protocol === 'anthropic-messages'
            ? body.messages.at(-1).content.map((p) => [p.tool_use_id, p.content])
            : body.contents
                .at(-1)
                .parts.map((p) => [p.functionResponse.id, p.functionResponse.response.result]);
    assert.deepEqual(
      results,
      ids.map((id, i) => [id, 'answer-' + i]),
    );
    if (protocol === 'gemini-native') {
      const d = body.tools[0].functionDeclarations[0];
      assert.ok(d.parametersJsonSchema.properties.n.oneOf);
      assert.equal(d.parametersJsonSchema.$schema, undefined);
    }
  });

test('opaque provider state stays on its issuer without changing history', async (t) => {
  const up = await mock(t, ({ res, url }) =>
    sse(res, protocols[url.includes('responses') ? 'openai-responses' : 'anthropic-messages']),
  );
  const channels = [
    makeChannel(up.baseUrl, 'a', 'openai-responses'),
    makeChannel(up.baseUrl, 'b', 'openai-responses'),
    makeChannel(up.baseUrl, 'c', 'anthropic-messages'),
  ];
  const g = new RelayGateway(channels, policy, async () => 'fixture');
  const messages = [
    {
      id: 'm',
      ordinal: 1,
      role: 'assistant',
      commitState: 'committed',
      createdAt: '',
      parts: [
        {
          type: 'reasoning',
          text: 'summary',
          providerMeta: {
            channelId: 'a',
            protocol: 'openai-responses',
            itemId: 'rs_key',
            encryptedContent: 'private-payload',
          },
        },
      ],
    },
  ];
  const original = structuredClone(messages);
  for (const id of ['a', 'b', 'c']) await invoke(g, { ...req, preferredChannelId: id, messages });
  assert.deepEqual(
    up.requests.map((r) => JSON.stringify(r.body).includes('private-payload')),
    [true, false, false],
  );
  assert.deepEqual(messages, original);
});
