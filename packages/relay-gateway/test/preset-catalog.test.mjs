import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import {
  providerPresets,
  resolvePreset,
  previewProviderImport,
  providerModels,
  probeMagpieLocal,
  readModelMetadata,
  syncModelMetadata,
  presetGatewayBase,
  presetExtraHeaders,
} from '../dist/preset-catalog.js';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

async function fixture(t, handle) {
  const server = createServer(handle);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(
    () =>
      new Promise((resolve) => {
        server.close(resolve);
        server.closeAllConnections();
      }),
  );
  return 'http://127.0.0.1:' + server.address().port;
}
function json(r, v) {
  r.setHeader('content-type', 'application/json');
  r.end(JSON.stringify(v));
}
test('fixed vendor definitions cover approved plans, protocols and exact model-list exceptions', () => {
  const registry = providerPresets();
  const ids = registry.map((p) => p.id);
  for (const expected of 'anthropic openai google xai mistral groq bedrock openrouter together fireworks nvidia deepseek moonshot moonshot-cn kimi-code kimi-code-cn zhipu zai minimax minimax-cn stepfun stepfun-cn xiaomi baidu-qianfan tencent-token-plan huaweicloud volcengine qwen qwen-cn siliconflow modelscope aihubmix 302ai ollama lmstudio magpie-local'.split(
    ' ',
  )) {
    assert.ok(ids.includes(expected), expected);
  }
  assert.equal(new Set(ids).size, ids.length);
  registry[0].regions[0].name = 'mutated';
  assert.notEqual(providerPresets()[0].regions[0].name, 'mutated');
  assert.equal(resolvePreset('bedrock', 'us-west-2').models.length, 18);
  assert.equal(resolvePreset('bedrock', 'us-west-2').noList, true);
  assert.equal(resolvePreset('baidu-qianfan', 'api').listUrl, 'https://qianfan.baidubce.com/v2/models');
  assert.equal(resolvePreset('zai', 'coding').chat, 'https://api.z.ai/api/coding/paas/v4');
  assert.equal(resolvePreset('magpie-local').listUrl, 'http://127.0.0.1:3425/v1/models');
  assert.equal(resolvePreset('moonshot', 'china').chat, resolvePreset('moonshot-cn').chat);
  assert.equal(
    presetGatewayBase(resolvePreset('bedrock'), 'anthropic-messages'),
    'https://bedrock-runtime.us-east-1.amazonaws.com/anthropic/v1',
  );
  assert.throws(() => resolvePreset('zai', 'unknown'), { code: 'UNKNOWN_PRESET_REGION' });
});
test('fragment and query produce a credential-free preview with all confirmed endpoint origins', () => {
  for (const base of ['magpie://import#', 'porta://import?', 'https://usemagpie.ai/import#']) {
    const { channel, secret } = previewProviderImport(
      base +
        new URLSearchParams({
          name: 'Fixture',
          key: 'fixture-only',
          chat: 'https://example.com/v1',
          anthropic: 'https://fixture.example.com',
          models: 'm1,m2',
          catalog: 'openai',
        }),
    );
    assert.equal(secret, 'fixture-only');
    assert.deepEqual(channel.targetOrigins, ['https://example.com', 'https://fixture.example.com']);
    assert.equal(channel.hasKey, true);
    assert.ok(!JSON.stringify(channel).includes('fixture-only'));
  }
  const preset = previewProviderImport('porta://import?preset=qwen&region=china').channel;
  assert.equal(preset.chat, resolvePreset('qwen-cn').chat);
  for (const invalid of [
    'porta://import?name=Fixture&key=a#key=b',
    'porta://import?region=china',
    'porta://import?name=Fixture&chat=http://example.com',
    'porta://import?name=Fixture&chat=https://10.8.0.2',
    'https://other.example/import#preset=openai',
  ]) {
    assert.throws(() => previewProviderImport(invalid));
  }
});
test('models.dev cache is offline, bad updates preserve its bytes, noList uses cached reasoning without a request', async (t) => {
  const folder = process.env.PORTA_TEST_CACHE?.trim() || resolveTestRoot('relay-preset-tests');
  await mkdir(folder, { recursive: true });
  const cache = join(folder, randomUUID() + '.json');
  t.after(() => unlink(cache).catch(() => {}));
  assert.deepEqual(await readModelMetadata(cache), { providers: {} });
  let valid = true,
    requests = 0;
  const base = await fixture(t, (_q, r) => {
    requests++;
    json(
      r,
      valid
        ? {
            'baidu-qianfan': {
              models: {
                'qianfan-code-latest': {
                  name: 'Plan Model',
                  reasoning: true,
                  reasoning_options: [
                    { type: 'toggle' },
                    { type: 'budget_tokens', min: 1024 },
                    { type: 'effort', values: ['high', null, 'minimal', 'low'] },
                  ],
                },
              },
            },
          }
        : { message: 'invalid' },
    );
  });
  const synced = await syncModelMetadata(cache, {}, base + '/api.json');
  const bytes = await readFile(cache);
  valid = false;
  await assert.rejects(syncModelMetadata(cache, {}, base + '/api.json'), { code: 'INVALID_METADATA' });
  assert.deepEqual(await readFile(cache), bytes);
  assert.deepEqual(await readModelMetadata(cache), synced);
  const models = await providerModels(
    { ...resolvePreset('baidu-qianfan', 'team'), listUrl: base + '/forbidden' },
    undefined,
    { metadata: synced },
  );
  assert.deepEqual(models[0], {
    id: 'qianfan-code-latest',
    name: 'Plan Model',
    reasoning: true,
    supportedReasoningLevels: ['low', 'high'],
  });
  assert.equal(requests, 2);
});
test('authenticated vendor discovery follows only a bounded same-path cursor and filters optional headers', async (t) => {
  const requests = [];
  const base = await fixture(t, (q, r) => {
    requests.push({ url: q.url, headers: q.headers });
    json(
      r,
      q.url.includes('after_id=')
        ? { data: [{ id: 'b', display_name: 'Beta' }] }
        : {
            data: [{ id: 'a', reasoning: true, supported_reasoning_levels: [{ effort: 'medium' }] }],
            has_more: true,
            last_id: 'a',
          },
    );
  });
  const anthropic = { ...resolvePreset('anthropic'), anthropic: base, listUrl: base + '/v1/models' };
  const models = await providerModels(anthropic, 'dummy-only', {
    extraHeaders: { 'Anthropic-Workspace-Id': 'wk1' },
  });
  assert.equal(requests.length, 2);
  assert.equal(requests[1].url, '/v1/models?after_id=a');
  assert.equal(requests[0].headers['x-api-key'], 'dummy-only');
  assert.equal(requests[0].headers['anthropic-workspace-id'], 'wk1');
  assert.deepEqual(models[0], { id: 'a', name: 'a', reasoning: true, supportedReasoningLevels: ['medium'] });
  assert.deepEqual(models[1], { id: 'b', name: 'Beta', reasoning: false, supportedReasoningLevels: [] });
  await assert.rejects(providerModels(anthropic, 'dummy', { extraHeaders: { authorization: 'alternate' } }), {
    code: 'UNSAFE_HEADER',
  });
  assert.throws(() => presetExtraHeaders(resolvePreset('openrouter'), { 'HTTP-Referer': 'one\r\ntwo' }));
  assert.equal(requests.length, 2);
});
test('local Magpie exposes models and projected windows only; missing quota endpoint keeps the model list', async (t) => {
  let available = true;
  const visits = [];
  const base = await fixture(t, (q, r) => {
    visits.push([q.url, q.headers.authorization]);
    if (q.url === '/v1/models')
      return json(r, {
        data: [
          {
            id: 'provider/model',
            display_name: 'Model',
            reasoning: true,
            supported_reasoning_levels: [{ effort: 'high' }],
          },
        ],
      });
    if (!available) {
      r.writeHead(404);
      return r.end();
    }
    json(r, {
      data: [
        {
          provider: 'plan',
          name: 'unused',
          user: 'private-account',
          balance: 'private-balance',
          windows: [{ name: 'Daily', used: 75, resetsAt: '2026-12-04T00:00:00Z', display: 'private-label' }],
        },
      ],
    });
  });
  const result = await probeMagpieLocal(base);
  assert.deepEqual(result.quotas, [
    { providerId: 'plan', name: 'Daily', usedPercent: 75, resetsAt: '2026-12-04T00:00:00.000Z' },
  ]);
  assert.ok(!JSON.stringify(result).includes('private'));
  assert.ok(result.quotasAvailable);
  available = false;
  const missing = await probeMagpieLocal(base);
  assert.equal(missing.quotasAvailable, false);
  assert.equal(missing.models[0].id, 'provider/model');
  assert.deepEqual(
    visits.map((v) => v[0]),
    ['/v1/models', '/v1/magpie/quotas', '/v1/models', '/v1/magpie/quotas'],
  );
  assert.ok(visits.every((v) => v[1] === 'Bearer magpie'));
  await assert.rejects(probeMagpieLocal('https://example.com'), { code: 'LOCAL_GATEWAY_REQUIRED' });
});
