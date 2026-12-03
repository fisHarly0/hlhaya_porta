export function frames({ tool, checkCommand, cwd, tag, number, model, marker, callId }) {
  const itemId = 'msg_' + tag + '_' + number;
  const common = {
    id: 'resp_' + tag + '_' + number,
    object: 'response',
    model,
    created_at: Math.floor(Date.now() / 1000),
  };
  const part = { type: 'output_text', text: marker, annotations: [] };
  const item = { type: 'message', id: itemId, role: 'assistant', status: 'completed', content: [part] };
  const loc = { output_index: 0, item_id: itemId };
  const usage = {
    input_tokens: 11,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens: 5,
    output_tokens_details: { reasoning_tokens: 0 },
    total_tokens: 16,
  };
  let packets = [
    ['response.created', { response: { ...common, status: 'in_progress', output: [] } }],
    [
      'response.output_item.added',
      { output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
    ],
    ['response.content_part.added', { ...loc, content_index: 0, part: { ...part, text: '' } }],
    ['response.output_text.delta', { ...loc, content_index: 0, delta: marker }],
    ['response.output_text.done', { ...loc, content_index: 0, text: marker }],
    ['response.content_part.done', { ...loc, content_index: 0, part }],
    ['response.output_item.done', { output_index: 0, item }],
    ['response.completed', { response: { ...common, status: 'completed', output: [item], usage } }],
  ];
  if (tool) {
    const args = JSON.stringify({ cmd: checkCommand, workdir: cwd });
    const call = {
      type: 'function_call',
      id: 'fc_' + tag,
      call_id: callId,
      name: 'exec_command',
      arguments: args,
      status: 'completed',
      ...(tool.namespace ? { namespace: tool.namespace } : {}),
    };
    packets = [
      ['response.created', { response: { ...common, status: 'in_progress', output: [] } }],
      [
        'response.output_item.added',
        { output_index: 0, item: { ...call, arguments: '', status: 'in_progress' } },
      ],
      ['response.function_call_arguments.delta', { output_index: 0, item_id: call.id, delta: args }],
      ['response.function_call_arguments.done', { output_index: 0, item_id: call.id, arguments: args }],
      ['response.output_item.done', { output_index: 0, item: call }],
      ['response.completed', { response: { ...common, status: 'completed', output: [call], usage } }],
    ];
  }
  return packets
    .map(
      ([type, p], sequence_number) =>
        'event: ' + type + '\ndata: ' + JSON.stringify({ type, sequence_number, ...p }) + '\n\n',
    )
    .join('');
}
