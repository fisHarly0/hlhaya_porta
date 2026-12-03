import test from 'node:test';
import assert from 'node:assert/strict';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { RoutingGroups } from '../dist/routing-groups.js';
import { mock, policy, makeChannel, req, invoke, chat, frame, success } from './mock.mjs';

const a = { channelId: 'a', model: 'first' },
  b = { channelId: 'b', model: 'second' };
const group = (routing = 'order', stays = 'auto') => ({ id: 'chosen', members: [a, b], routing, stays });
const request = {
  ...req,
  sessionId: 'one',
  model: 'group/chosen',
  messages: [{ role: 'user', parts: [{ type: 'text', text: 'start' }] }],
};
const returned = {
  ...request,
  messages: [
    ...request.messages,
    {
      role: 'tool',
      parts: [{ type: 'tool_result', toolCallId: 'id', toolName: 'lookup', toolResult: 'ok' }],
    },
  ],
};
const usage = (inputTokens, cachedInputTokens) => ({
  usage: { inputTokens, outputTokens: 0, cachedInputTokens, usageKnown: true },
});

test('group cooldown classifications use elapsed milliseconds, reset timestamps, plan windows, caps and Unrest', () => {
  const now = Date.UTC(2026, 0, 5),
    day = 86400000;
  const cases = [
    [402, '', {}, 'credit', 1800000],
    [429, 'insufficient_quota', {}, 'credit', 1800000],
    [429, 'insufficient_quota; RPM per minute', {}, 'rate', 1000],
    [429, '{"error":{"resets_in_seconds":31}}', {}, 'resets', 31000],
    [429, JSON.stringify({ resets_at: (now + 55000) / 1000 }), {}, 'resets', 55000],
    [429, JSON.stringify({ resets_at: new Date(now + 22 * day).toISOString() }), {}, 'resets', 8 * day],
    [429, 'weekly limit', {}, 'quota', 900000],
    [429, 'TPM', { 'Retry-After': '7' }, 'rate', 7000],
    [429, 'TPM', { 'x-ratelimit-reset-tokens': '90ms' }, 'rate', 90],
    [429, 'TPM', { 'x-ratelimit-reset-requests': '2h' }, 'rate', 3600000],
    [502, '', {}, 'other', 60000],
    [undefined, '', {}, 'other', 60000],
  ];
  for (const [status, body, header, by, duration] of cases) {
    const groups = new RoutingGroups(() => now);
    groups.failure(a, status, body, new Headers(header));
    assert.deepEqual(
      groups.cooldowns().map((c) => [c.by, c.until - now]),
      [[by, duration]],
      body || String(status),
    );
    groups.unrest('a');
    assert.deepEqual(groups.cooldowns(), []);
  }
  let clock = now;
  const groups = new RoutingGroups(() => clock);
  groups.quota(a, 10, now + 42000);
  groups.failure(a, 429, 'weekly quota', new Headers());
  assert.equal(groups.cooldowns()[0].by, 'window');
  assert.equal(groups.cooldowns()[0].until, now + 42000);
  clock += 42001;
  assert.deepEqual(groups.cooldowns(), []);
  groups.unrest('a');
  const fresh = new RoutingGroups(() => clock);
  for (const ms of [60000, 120000, 240000, 480000, 600000, 600000]) {
    fresh.failure(a, 503, '', new Headers());
    assert.equal(fresh.cooldowns()[0].until - clock, ms);
    clock += ms + 1;
  }
  const isolated = new RoutingGroups(() => clock),
    other = { channelId: 'a', model: 'different' };
  isolated.failure(a, 429, 'upstream_provider_shared_pool', new Headers());
  assert.equal(isolated.cooldowns()[0].model, 'first');
  assert.deepEqual(isolated.plan({ ...group(), members: [a, other, b] }, request).members, [other, b]);
  isolated.unrest('a', 'first');
  assert.deepEqual(isolated.cooldowns(), []);
});
test('group auto cache and tool affinity respect exact token/time bounds, quota and rest precedence', () => {
  let now = Date.UTC(2026, 0, 1);
  const r = new RoutingGroups(() => now),
    g = group('rotate');
  const prime = (cached) => r.plan(g, request).success(a, usage(1800, cached));
  assert.equal(r.plan(g, request).why, 'first');
  prime(1023);
  assert.equal(r.plan(g, request).why, 'no-cache');
  assert.equal(r.plan(g, returned).why, 'turn');
  assert.deepEqual(r.plan(g, returned).members[0], a);
  prime(1024);
  now += 300000;
  assert.equal(r.plan(g, request).why, 'cache');
  assert.deepEqual(r.plan(g, request).members[0], a);
  now += 1;
  assert.equal(r.plan(g, request).why, 'cold');
  assert.equal(r.plan(group('rotate', 'session'), request).why, 'session');
  assert.equal(r.plan(group('rotate', 'turn'), request).why, 'new-turn');
  assert.equal(r.plan(group('rotate', 'off'), returned).why, 'off');
  assert.equal(r.plan(g, { ...request, sessionId: 'unrelated' }).why, 'first');
  r.quota(a, 90, now + 1000);
  assert.equal(r.plan(g, returned).why, 'spent');
  assert.deepEqual(r.plan(g, returned).members, [b]);
  r.failure(a, 402, '', new Headers());
  assert.equal(r.plan(g, returned).why, 'resting');
  now += 24 * 3600000 + 1;
  assert.equal(r.plan(g, request).why, 'first');
});
test('usage halves after one hour and smart picks earliest future window with unspent capacity', () => {
  let now = Date.UTC(2026, 0, 1);
  const r = new RoutingGroups(() => now),
    g = group('usage', 'off');
  r.plan(g, request).success(a, usage(100, 0));
  now += 3600000;
  r.plan(g, request).success(b, usage(60, 0));
  assert.deepEqual(r.plan(g, request).members, [a, b]);
  r.quota(a, 43, now + 30000);
  r.quota(b, 22, now + 20000);
  assert.deepEqual(r.plan(group('smart', 'off'), request).members, [b, a]);
  r.quota(b, 99, now + 20000);
  assert.deepEqual(r.plan(group('smart', 'off'), request).members, [a]);
});
async function fixture(t, first) {
  const one = await mock(t, first),
    two = await mock(t, ({ res }) => success(res)),
    outside = await mock(t, ({ res }) => success(res));
  const gw = new RelayGateway(
    [one, two, outside].map((s, i) => ({
      ...makeChannel(s.baseUrl, ['a', 'b', 'x'][i]),
      supportedModels: [['first', 'second', 'first'][i]],
    })),
    { ...policy, primaryChannelId: 'x', failoverQueue: ['x', 'a', 'b'] },
    async () => 'fixture-only',
  );
  gw.saveGroup(group());
  return { gw, counts: () => [one.requests.length, two.requests.length, outside.requests.length] };
}
async function pinned(gw, id, model, gate) {
  const e = [],
    logs = [];
  await gw.invoke(
    {
      ...request,
      model,
      strictPin: true,
      preferredChannelId: id,
      pinnedUpstreamModel: gw.resolvePin(id, model),
    },
    {
      beforeSend: gate,
      onEvent: (x) => e.push(x),
      onAttempt: (x) => logs.push(x),
    },
  );
  return { e, logs };
}
test('explicit group allows alternate authorised member on definite refusal; direct pin and denied dispatch cannot leave their scope', async (t) => {
  const { gw, counts } = await fixture(t, ({ res }) => res.writeHead(429).end('RPM'));
  const gate = [];
  const first = await pinned(gw, 'group/chosen', 'group/chosen', (e) => gate.push(e.channelId));
  assert.equal(first.e.at(-1).type, 'completed');
  assert.deepEqual(counts(), [1, 1, 0]);
  assert.deepEqual(gate, ['a', 'b']);
  assert.deepEqual(
    first.logs.map((l) => [l.groupId, l.affinityWhy]),
    [
      ['chosen', 'first'],
      ['chosen', 'first'],
    ],
  );
  const direct = await pinned(gw, 'a', 'first', () => {});
  assert.equal(direct.e.at(-1).type, 'error');
  assert.deepEqual(counts(), [2, 1, 0]);
  gw.groups.unrest('a');
  const denied = await pinned(gw, 'group/chosen', 'group/chosen', () => {
    throw new Error('no dispatch');
  });
  assert.equal(denied.e.at(-1).type, 'error');
  assert.deepEqual(counts(), [2, 1, 0]);
});
for (const [kind, delta] of [
  ['text', { content: 'partial' }],
  ['reasoning', { reasoning_content: 'partial' }],
  ['tool', { tool_calls: [{ index: 0, id: 'call', function: { name: 'lookup', arguments: '{' } }] }],
]) {
  test(
    'group ' + kind + ' stream interruption never resends to an in-group or external member',
    async (t) => {
      const { gw, counts } = await fixture(t, ({ res }) => res.end(frame(chat(delta))));
      const result = await invoke(gw, request);
      assert.equal(result.last.type, 'error');
      assert.equal(result.last.afterOutputStarted, true);
      assert.equal(result.events.filter((e) => e.type === 'channel_failover').length, 0);
      assert.deepEqual(counts(), [1, 0, 0]);
    },
  );
}
