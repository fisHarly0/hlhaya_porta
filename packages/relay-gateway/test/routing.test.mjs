import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { mock, policy, makeChannel, req, invoke, chat, frame, sse, success } from './mock.mjs';

for (const mode of ['429', '503', 'heartbeat'])
  test(mode + ' before output fails over exactly once', async (t) => {
    const a = await mock(t, ({ res }) => {
      if (mode === 'heartbeat') {
        res.writeHead(200);
        res.write(': ping\n\n');
      } else res.writeHead(Number(mode)).end();
    });
    const b = await mock(t, ({ res }) => success(res));
    const c = makeChannel(a.baseUrl);
    c.timeouts.ttftTimeoutMs = 150;
    const g = new RelayGateway([c, makeChannel(b.baseUrl, 'b')], policy, async () => 'fixture');
    const r = await invoke(g);
    assert.equal(r.last.type, 'completed');
    assert.deepEqual(
      r.logs.map((l) => l.status),
      ['failed', 'succeeded'],
    );
    assert.equal(r.logs[0].usage.usageKnown, false);
    assert.equal(!!r.logs[0].usage.billingUncertain, mode === 'heartbeat');
    assert.equal(r.events.filter((e) => e.type === 'channel_failover').length, 1);
    assert.deepEqual([a.requests.length, b.requests.length], [1, 1]);
  });
for (const kind of ['text', 'tool', 'idle'])
  test(kind + ' interruption cannot switch channels', async (t) => {
    const a = await mock(t, ({ res }) => {
      const delta =
        kind === 'tool'
          ? { tool_calls: [{ index: 0, id: 'x', function: { name: 'f', arguments: '{"' } }] }
          : { content: 'partial' };
      res.writeHead(200);
      res.write(frame(chat(delta)));
      if (kind !== 'idle') res.end();
    });
    const b = await mock(t, ({ res }) => success(res));
    const c = makeChannel(a.baseUrl);
    c.timeouts.idleChunkTimeoutMs = 60;
    const r = await invoke(new RelayGateway([c, makeChannel(b.baseUrl, 'b')], policy, async () => 'fixture'));
    assert.deepEqual(
      r.events.slice(-2).map((e) => e.type),
      ['stream_reset', 'error'],
    );
    assert.equal(r.last.afterOutputStarted, true);
    assert.equal(r.last.code, kind === 'idle' ? 'IDLE_TIMEOUT' : 'PREMATURE_EOF');
    assert.equal(r.events.at(-2).discardedPartialToolCall, kind === 'tool');
    assert.ok(!r.events.some((e) => e.type === 'tool_call'));
    assert.equal(b.requests.length, 0);
    assert.equal(a.requests.length, 1);
  });
test('breaker skips open, limits half-open concurrency, releases cancelled slot, recovers', async (t) => {
  let received;
  const probe = new Promise((r) => (received = r));
  const a = await mock(t, ({ res }, n) => {
    if (n <= 2) res.writeHead(503).end();
    else if (n === 3) {
      res.writeHead(200);
      res.write(': ping\n\n');
      received();
    } else success(res);
  });
  const b = await mock(t, ({ res }) => success(res));
  const g = new RelayGateway(
    [makeChannel(a.baseUrl), makeChannel(b.baseUrl, 'b')],
    policy,
    async () => 'fixture',
  );
  for (let n = 0; n < 3; n++) await invoke(g);
  assert.equal(a.requests.length, 2);
  assert.equal(g.health('a'), 'open');
  await delay(135);
  const control = new AbortController(),
    run = invoke(g, req, control.signal);
  await probe;
  await invoke(g);
  assert.equal(a.requests.length, 3);
  control.abort();
  assert.equal((await run).logs[0].status, 'cancelled');
  assert.equal(g.health('a'), 'half_open');
  await invoke(g);
  assert.equal(g.health('a'), 'healthy');
  assert.deepEqual([a.requests.length, b.requests.length], [4, 4]);
});
test('aggregation, preferred order, disabled routes and credential header config', async (t) => {
  const a = await mock(t, ({ res }) => success(res));
  const ca = makeChannel(a.baseUrl),
    cb = { ...ca, id: 'b', supportedModels: ['logical'] };
  assert.throws(
    () => new RelayGateway([{ ...ca, extraHeaders: { 'X-Api-Key': 'fake' } }], policy, async () => null),
  );
  const g = new RelayGateway([ca, cb], { ...policy, mode: 'aggregation' }, async () => 'fixture');
  assert.equal((await invoke(g)).logs[0].channelId, 'b');
  assert.equal((await invoke(g, { ...req, preferredChannelId: 'a' })).logs[0].channelId, 'a');
  assert.equal((await invoke(g, { ...req, model: 'absent' })).last.code, 'NO_MATCHING_CHANNEL');
  assert.equal(a.requests.length, 2);
});
test('total deadline covers all attempts, including resolver and silent upstream', async (t) => {
  const a = await mock(t, ({ res }) => {
    res.writeHead(200);
    res.write(': ping\n\n');
  });
  const first = makeChannel(a.baseUrl);
  first.timeouts = { ttftTimeoutMs: 90, idleChunkTimeoutMs: 200, totalTimeoutMs: 230 };
  const second = { ...first, id: 'b', timeouts: { ...first.timeouts, ttftTimeoutMs: 1000 } };
  const g = new RelayGateway([first, second], policy, async () => 'fixture');
  const r = await invoke(g);
  assert.deepEqual(
    r.logs.map((l) => l.errorCode),
    ['TTFT_TIMEOUT', 'TOTAL_TIMEOUT'],
  );
  assert.equal(a.requests.length, 2);
});
