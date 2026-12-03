import test from 'node:test';
import assert from 'node:assert/strict';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { mock, policy, makeChannel, req, sse, chat, success } from './mock.mjs';

test('strict pin never falls back on 429, 503, open breaker or missing pin', async (t) => {
  const a = await mock(t, ({ res }, n) => res.writeHead(n === 1 ? 429 : 503).end());
  const b = await mock(t, ({ res }) => success(res));
  const ca = { ...makeChannel(a.baseUrl), modelMapping: { logical: 'a-real' } };
  const g = new RelayGateway(
    [ca, { ...ca, id: 'b', baseUrl: b.baseUrl }],
    { ...policy, primaryChannelId: 'b' },
    async () => 'fixture',
  );
  assert.equal(g.resolvePin('a', 'logical'), 'a-real');
  const entries = [];
  async function call(overrides = {}, beforeSend = () => {}) {
    const events = [];
    await g.invoke(
      { ...req, strictPin: true, pinnedUpstreamModel: 'a-real', preferredChannelId: 'a', ...overrides },
      { onEvent: (e) => events.push(e), beforeSend, onAttempt: (e) => entries.push(e) },
    );
    assert.ok(!events.some((e) => e.type === 'channel_failover'));
    return events.at(-1);
  }
  assert.equal((await call({ pinnedUpstreamModel: 'new-mapping' })).code, 'PIN_CHANGED');
  assert.equal((await call({ preferredChannelId: 'missing' })).code, 'PINNED_CHANNEL_UNAVAILABLE');
  assert.equal((await call({ model: 'unlisted' })).code, 'PINNED_MODEL_UNAVAILABLE');
  assert.equal((await call({}, null)).code, 'DISPATCH_GATE_REQUIRED');
  assert.deepEqual([a.requests.length, b.requests.length], [0, 0]);
  assert.equal((await call()).code, 'UPSTREAM_HTTP_429');
  assert.equal((await call()).code, 'UPSTREAM_HTTP_503');
  assert.equal((await call()).code, 'NO_AVAILABLE_CHANNEL');
  assert.deepEqual([a.requests.length, b.requests.length], [2, 0]);
  assert.deepEqual(
    entries.map((e) => [e.channelId, e.requestedModel, e.upstreamModel, e.dispatched]),
    [
      ['a', 'logical', 'a-real', true],
      ['a', 'logical', 'a-real', true],
    ],
  );
});
test('resolved target is gated immediately before fetch and upstream report remains distinct', async (t) => {
  const a = await mock(t, ({ res }, n) =>
    sse(res, [{ ...chat({ content: 'ok' }, 'stop'), ...(n === 1 ? { model: 'actual-v2' } : {}) }, '[DONE]']),
  );
  const c = { ...makeChannel(a.baseUrl), modelMapping: { logical: 'published-alias' } };
  const g = new RelayGateway([c, { ...c, id: 'off', enabled: false }], policy, async () => 'fixture');
  assert.deepEqual(g.catalog(), [{ channelId: 'a', model: 'logical', capability: 'text' }]);
  const r = {
    ...req,
    strictPin: true,
    preferredChannelId: 'a',
    pinnedUpstreamModel: g.resolvePin('a', req.model),
  };
  const attempts = [],
    events = [],
    gate = [];
  for (const allow of [false, true, true]) {
    let recorded = false;
    await g.invoke(r, {
      onEvent: (e) => events.push(e),
      onDispatch: () => {
        recorded = true;
      },
      onAttempt: (e) => attempts.push(e),
      beforeSend: async (entry) => {
        await Promise.resolve();
        assert.equal(recorded, true);
        gate.push(entry.upstreamModel);
        if (!allow) throw Object.assign(Error(), { code: 'AUTH_REVOKED' });
      },
    });
  }
  assert.deepEqual(
    attempts.map((e) => [e.dispatched, e.reportedModel]),
    [
      [false, undefined],
      [true, 'actual-v2'],
      [true, undefined],
    ],
  );
  assert.ok(events.some((e) => e.code === 'AUTH_REVOKED' && !e.retryable));
  assert.deepEqual(
    a.requests.map((q) => q.body.model),
    ['published-alias', 'published-alias'],
  );
  assert.deepEqual(gate, ['published-alias', 'published-alias', 'published-alias']);
});
test('ordinary failover reauthorizes every target and rejects a denied next candidate locally', async (t) => {
  const a = await mock(t, ({ res }) => res.writeHead(503).end());
  const b = await mock(t, ({ res }) => success(res));
  const g = new RelayGateway(
    [makeChannel(a.baseUrl), makeChannel(b.baseUrl, 'b')],
    policy,
    async () => 'fixture',
  );
  const gates = [],
    logs = [];
  await g.invoke(req, {
    onEvent() {},
    onAttempt: (e) => logs.push(e),
    async beforeSend(e) {
      gates.push(e.channelId);
      if (e.channelId === 'b') throw Error('denied');
    },
  });
  assert.deepEqual(gates, ['a', 'b']);
  assert.equal(logs[1].errorCode, 'DISPATCH_GATE_DENIED');
  assert.equal(logs[1].dispatched, false);
  assert.deepEqual([a.requests.length, b.requests.length], [1, 0]);
});
