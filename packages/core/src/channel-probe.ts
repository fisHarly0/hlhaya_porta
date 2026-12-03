import { randomUUID } from 'node:crypto';
import type { ChannelProbe, ChatMessage, ChatMessagePart, RelayInvokeRequest } from '@hlhaya-porta/contracts';
import type { InvokeOptions, RelayGateway } from '@hlhaya-porta/relay-gateway';

function message(ordinal: number, role: ChatMessage['role'], ...parts: ChatMessagePart[]): ChatMessage {
  return {
    id: randomUUID(),
    ordinal,
    role,
    parts,
    commitState: 'committed',
    createdAt: new Date().toISOString(),
  };
}
const user = (text: string) => message(1, 'user', { type: 'text', text });
const toolName = 'porta_probe_echo';
const tool = {
  name: toolName,
  description: 'Return a local acknowledgement',
  inputSchema: {
    type: 'object',
    properties: {},
    additionalProperties: false,
  },
};

export async function probeChannel(
  gw: RelayGateway,
  channelId: string,
  model: string,
  options: Pick<InvokeOptions, 'beforeSend' | 'onAttempt' | 'signal'>,
): Promise<ChannelProbe> {
  const result: ChannelProbe = {
    checkedAt: new Date().toISOString(),
    connectivity: 'failed',
    ttftMs: null,
    tools: 'unknown',
    reasoning: 'unknown',
    diagnostic: 'PROBE_FAILED',
  };
  const pinnedUpstreamModel = gw.resolvePin(channelId, model);
  const signal = AbortSignal.any([AbortSignal.timeout(20000), ...(options.signal ? [options.signal] : [])]);
  async function sample(
    messages: ChatMessage[],
    extra: Pick<RelayInvokeRequest, 'tools' | 'enableReasoning'> = {},
  ) {
    let completed = false,
      content = false,
      reasoning = false,
      ttft: number | null = null,
      code = '';
    let call: Extract<ChatMessagePart, { type: 'tool_call' }> | undefined;
    await gw.invoke(
      {
        requestId: randomUUID(),
        clientAgent: 'channel-probe',
        model,
        preferredChannelId: channelId,
        strictPin: true,
        pinnedUpstreamModel,
        messages,
        maxTokens: 48,
        ...extra,
      },
      {
        ...options,
        capabilityProbe: true,
        signal,
        onEvent(e) {
          if (e.type === 'output_started') ttft = e.ttftMs;
          if (e.type === 'text_delta' && e.delta.trim()) content = true;
          if (e.type === 'reasoning_delta' && e.delta.trim()) reasoning = true;
          if (e.type === 'completed') completed = true;
          if (e.type === 'error') code = e.code;
          if (
            e.type === 'tool_call' &&
            e.toolName === toolName &&
            e.argsJson.length <= 16 &&
            /^\{\s*\}$/.test(e.argsJson.trim())
          ) {
            call = {
              type: 'tool_call',
              toolCallId: e.toolCallId,
              toolName,
              toolArgsJson: '{}',
              providerMeta: e.providerMeta,
            };
          }
        },
      },
    );
    return { completed, content, reasoning, ttft, code, call };
  }
  // Each capability has its own request, so a provider rejecting tools cannot mask successful authentication.
  const basic = await sample([user('PORTA_PROBE_CONNECT. Reply only OK.')]);
  if (!basic.completed) {
    if (signal.aborted || /^(?:TTFT|TOTAL|IDLE)_TIMEOUT$/.test(basic.code)) result.diagnostic = 'PROBE_TIMEOUT';
    else if (/^UPSTREAM_HTTP_[45]\d\d$/.test(basic.code) || basic.code === 'CREDENTIAL_UNAVAILABLE')
      result.diagnostic = basic.code;
    else result.diagnostic = 'CONNECT_FAILED';
    return result;
  }
  result.connectivity = 'ok';
  result.ttftMs = basic.content ? basic.ttft : null;
  const first = user('PORTA_PROBE_TOOL. Call porta_probe_echo once with {}. When given the result reply OK.');
  const invocation = await sample([first], { tools: [tool] });
  if (invocation.completed && invocation.call) {
    const call = invocation.call;
    const follow = await sample(
      [
        first,
        message(2, 'assistant', call),
        message(3, 'tool', {
          type: 'tool_result',
          toolCallId: call.toolCallId,
          toolName,
          toolResult: { ok: true },
        }),
      ],
      { tools: [tool] },
    );
    result.tools = follow.completed && follow.content ? 'ok' : 'failed';
  } else result.tools = invocation.completed ? 'unsupported' : 'failed';
  const thinking = await sample([user('PORTA_PROBE_REASONING. Think briefly about 1+2, then reply 3.')], {
    enableReasoning: true,
  });
  result.reasoning = thinking.completed ? (thinking.reasoning ? 'ok' : 'unsupported') : 'failed';
  result.diagnostic = signal.aborted ? 'PROBE_TIMEOUT' : 'PROBE_COMPLETE';
  return result;
}
