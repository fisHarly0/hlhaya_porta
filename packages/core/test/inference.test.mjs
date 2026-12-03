import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { startDaemon } from '@hlhaya-porta/core';
import { folder, remove, upstream, channel, policy, post, client } from './util.mjs';

const model = 'fixture-chat',
  pool = 'group/cli',
  dummy = 'local-fixture';
async function endpoint(t) {
  const dir = await folder(),
    home = path.join(dir, 'fake-home');
  await mkdir(path.join(home, '.claude'), { recursive: true });
  const usage = {
    prompt_tokens: 1152,
    completion_tokens: 9,
    total_tokens: 1161,
    prompt_tokens_details: { cached_tokens: 1024 },
  };
  const up = await upstream((res, b) => {
    const packet = (v) => 'data: ' + (typeof v === 'string' ? v : JSON.stringify(v)) + '\n\n';
    res.setHeader('content-type', 'text/event-stream');
    const chunks = [
      { choices: [{ delta: { reasoning_content: 'reason' }, finish_reason: null }] },
      { choices: [{ delta: { content: 'answer' }, finish_reason: null }] },
      {
        choices: [
          {
            delta: {
              tool_calls: [{ index: 0, id: 'cid', function: { name: 'lookup', arguments: '{"q":' } }],
            },
            finish_reason: null,
          },
        ],
      },
      {
        choices: [
          {
            delta: { tool_calls: [{ index: 0, function: { arguments: '"x"}' } }] },
            finish_reason: 'tool_calls',
          },
        ],
      },
      { choices: [], usage },
      '[DONE]',
    ];
    res.end(chunks.map(packet).join(''));
  });
  let daemon;
  t.after(async () => {
    try {
      await daemon?.close();
      await up.close();
    } finally {
      await remove(dir);
    }
  });
  const token = randomUUID();
  const gateway = new RelayGateway(
    ['a', 'b'].map((k) => ({ ...channel(k, up.url), supportedModels: [model] })),
    policy,
    async () => dummy,
  );
  await writeFile(
    path.join(dir, 'models-dev.json'),
    JSON.stringify({
      a: { models: { [model]: { reasoning: true, supported_reasoning_levels: ['low', 'medium', 'high'] } } },
      b: { models: { [model]: { reasoning: true, supported_reasoning_levels: ['medium', 'high', 'max'] } } },
    }),
  );
  daemon = await startDaemon({
    bootToken: token,
    gateway,
    databaseFile: path.join(dir, 'core.sqlite'),
    switchboard: { home, port: 0, resolve: async () => dummy },
  });
  const api = client(daemon.url, token);
  const save = await api(
    '/api/switchboard/save-group',
    post({
      group: {
        id: 'cli',
        members: [
          { channelId: 'a', model },
          { channelId: 'b', model },
        ],
        routing: 'order',
        stays: 'auto',
      },
    }),
  );
  assert.equal(save.status, 200, JSON.stringify(save));
  const preview = await api(
    '/api/switchboard/preview-cli',
    post({ changes: [{ client: 'claude', mode: 'gateway', model: pool }] }),
  );
  assert.equal(preview.status, 200, JSON.stringify(preview));
  const applied = await api('/api/switchboard/apply-cli', post({ previewId: preview.data.previewId }));
  assert.equal(applied.status, 200, JSON.stringify(applied));
  const settings = JSON.parse(await readFile(path.join(home, '.claude', 'settings.json'), 'utf8'));
  const infer = settings.env.ANTHROPIC_AUTH_TOKEN;
  assert.ok(/^porta-gw-/.test(infer));
  const state = await api('/api/switchboard/state');
  assert.ok(!JSON.stringify(state).includes(infer));
  assert.ok(!JSON.stringify(preview).includes(infer));
  const origin = state.data.gateway.origin;
  assert.equal(settings.env.ANTHROPIC_BASE_URL, origin);
  assert.notEqual(origin, daemon.url);
  return { daemon, api, origin, token, infer, up, usage };
}
test('management and inference tokens are separate; count_tokens, unsupported effort and absent model cause zero upstream dispatches', async (t) => {
  const { api, origin, token, infer, up, daemon } = await endpoint(t);
  const get = (url, key) => fetch(url, { headers: { authorization: 'Bearer ' + key } });
  for (const provided of [token, 'magpie', 'other']) {
    const r = await get(origin + '/v1/models', provided);
    assert.equal(r.status, 401);
    await r.body?.cancel();
  }
  assert.equal((await client(daemon.url, infer)('/api/switchboard/state')).status, 403);
  const forbidden = await get(origin + '/api/switchboard/state', infer);
  assert.equal(forbidden.status, 404);
  await forbidden.body?.cancel();
  const models = await (await get(origin + '/v1/models', infer)).json();
  assert.deepEqual(models.data.find((m) => m.id === pool).supported_reasoning_levels, ['medium', 'high']);
  const google = await (await fetch(origin + '/v1beta/models?key=' + encodeURIComponent(infer))).json();
  assert.ok(google.models.some((m) => m.name === 'models/' + pool));
  const send = (route, b) =>
    fetch(origin + route, {
      ...post(b),
      headers: { 'content-type': 'application/json', 'x-api-key': infer },
    });
  const count = await send('/v1/messages/count_tokens', {
    model,
    messages: [{ role: 'user', content: 'hello' }],
  });
  assert.equal(count.status, 200);
  assert.equal(count.headers.get('x-porta-token-count'), 'estimate');
  assert.ok((await count.json()).input_tokens > 0);
  for (const [name, effort, status] of [
    [pool, 'max', 400],
    ['missing', undefined, 404],
  ]) {
    const r = await send('/v1/chat/completions', {
      model: name,
      reasoning_effort: effort,
      messages: [{ role: 'user', content: 'hello' }],
    });
    assert.equal(r.status, status);
    await r.body?.cancel();
  }
  assert.equal((await api('/api/insights/usage')).data.totalAttempts, 0);
  assert.equal(up.requests.length, 0);
});
const calls = [
  {
    route: '/v1/chat/completions',
    protocol: 'openai-chat',
    body: { model: pool, messages: [{ role: 'user', content: 'chat hello' }] },
    inspect(v) {
      const m = v.choices[0].message;
      assert.equal(m.content, 'answer');
      assert.equal(m.reasoning_content, 'reason');
      assert.equal(m.tool_calls[0].id, 'cid');
      assert.deepEqual(JSON.parse(m.tool_calls[0].function.arguments), { q: 'x' });
      assert.equal(v.usage.prompt_tokens, 1152);
      assert.equal(v.usage.prompt_tokens_details.cached_tokens, 1024);
    },
  },
  {
    route: '/v1/responses',
    protocol: 'openai-responses',
    body: { model: pool, input: 'responses hello' },
    inspect(v) {
      assert.equal(v.status, 'completed');
      assert.equal(v.output.find((o) => o.type === 'message').content[0].text, 'answer');
      assert.equal(v.output.find((o) => o.type === 'reasoning').summary[0].text, 'reason');
      assert.equal(v.output.find((o) => o.type === 'function_call').call_id, 'cid');
      assert.equal(v.usage.total_tokens, 1161);
    },
  },
  {
    route: '/v1/messages',
    protocol: 'anthropic-messages',
    body: { model: pool, messages: [{ role: 'user', content: 'messages hello' }], max_tokens: 50 },
    inspect(v) {
      assert.equal(v.stop_reason, 'tool_use');
      assert.deepEqual(
        v.content.map((c) => c.type),
        ['thinking', 'text', 'tool_use'],
      );
      assert.deepEqual(v.content[2].input, { q: 'x' });
      assert.equal(v.usage.cache_read_input_tokens, 1024);
      assert.equal(v.usage.input_tokens, 128);
      assert.equal(v.usage.output_tokens, 9);
    },
  },
  {
    route: '/v1beta/models/group%2Fcli:generateContent',
    protocol: 'gemini-native',
    body: { contents: [{ role: 'user', parts: [{ text: 'gemini hello' }] }] },
    inspect(v) {
      const parts = v.candidates[0].content.parts;
      assert.equal(parts[0].thought, true);
      assert.equal(parts[1].text, 'answer');
      assert.deepEqual(parts[2].functionCall.args, { q: 'x' });
      assert.equal(v.usageMetadata.promptTokenCount, 1152);
      assert.equal(v.usageMetadata.cachedContentTokenCount, 1024);
    },
  },
];
test('external four-protocol clients receive reasoning, tool arguments and input/cache units; SQLite keeps one final row for each physical dispatch', async (t) => {
  const { api, origin, infer, up } = await endpoint(t);
  for (const c of calls) {
    const r = await fetch(origin + c.route, {
      ...post(c.body),
      headers: { authorization: 'Bearer ' + infer, 'content-type': 'application/json' },
    });
    assert.equal(r.status, 200);
    c.inspect(await r.json());
  }
  assert.equal(up.requests.length, 4);
  assert.ok(up.requests.every((b) => b.model === model));
  const report = (await api('/api/insights/usage')).data;
  assert.equal(report.totalAttempts, 4);
  assert.equal(report.unknownUsage, 0);
  assert.deepEqual(report.attempts.map((a) => a.clientAgent).sort(), calls.map((c) => c.protocol).sort());
  assert.ok(
    report.attempts.every(
      (a) =>
        a.groupId === 'cli' &&
        a.status === 'succeeded' &&
        a.usage.inputTokens === 1152 &&
        a.usage.outputTokens === 9,
    ),
  );
});
test('four client stream formats expose their native terminal event and tool calls, then rotation rejects the old client token', async (t) => {
  const { api, origin, infer, up } = await endpoint(t);
  for (const c of calls) {
    const route = c.route.replace(':generateContent', ':streamGenerateContent');
    const r = await fetch(origin + route, {
      ...post({ ...c.body, stream: true }),
      headers: { 'x-api-key': infer, 'content-type': 'application/json' },
    });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/event-stream/);
    const raw = await r.text();
    assert.match(raw, /lookup/);
    assert.match(raw, /answer/);
    assert.match(raw, /reason/);
    if (c.protocol === 'openai-chat') assert.match(raw, /data: \[DONE\]/);
    if (c.protocol === 'anthropic-messages') assert.match(raw, /event: message_stop/);
    if (c.protocol === 'openai-responses') assert.match(raw, /event: response\.completed/);
    if (c.protocol === 'gemini-native') assert.match(raw, /"finishReason":"STOP"/);
  }
  assert.equal(up.requests.length, 4);
  assert.equal((await api('/api/switchboard/rotate', post({}))).status, 200);
  const stale = await fetch(origin + '/v1/models', { headers: { 'x-api-key': infer } });
  assert.equal(stale.status, 401);
  await stale.body?.cancel();
});
