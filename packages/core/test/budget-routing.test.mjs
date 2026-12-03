import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Store } from '@hlhaya-porta/core';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { folder, remove, upstream, channel, policy, frame, end } from './util.mjs';

test('cancellation closes the socket while durable in-flight accounting finishes before its terminal row', async (t) => {
  let requests = 0;
  const server = createServer((_req, res) => {
    requests++;
    res.end();
  });
  const closed = Promise.withResolvers();
  server.once('connection', (socket) => socket.once('close', closed.resolve));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const dir = await folder(),
    store = new Store(join(dir, 'db.sqlite'));
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    store.close();
    await remove(dir);
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const gw = new RelayGateway(
    [{ ...channel('a', base), supportedModels: ['fixture'] }],
    policy,
    async () => 'fixture',
  );
  gw.budget = store.budgets;
  const id = randomUUID(),
    ctrl = new AbortController();
  const started = Promise.withResolvers(),
    resume = Promise.withResolvers();
  const writes = [], events = [];
  const persist = (entry) => {
    store.log(entry);
    writes.push(entry.status);
  };
  const call = gw.invoke(
    { requestId: id, model: 'fixture', messages: [], strictPin: true, preferredChannelId: 'a' },
    {
      signal: ctrl.signal,
      beforeSend: () => { throw Error('cancelled request reached the final hook'); },
      onEvent: (event) => { events.push(event.type === 'error' ? event.code : event.type); },
      onDispatch: async (entry) => {
        started.resolve();
        await resume.promise;
        persist(entry);
      },
      onAttempt: persist,
    },
  );
  assert.equal(await Promise.race([started.promise.then(() => true), call.then(() => false)]), true, events.join(','));
  ctrl.abort();
  try {
    await closed.promise;
  } finally {
    resume.resolve();
  }
  await call;
  assert.deepEqual(writes, ['in_flight', 'cancelled']);
  assert.equal(requests, 0);
});

test('TCP connect refusal retains the one-time budget grant until one real HTTP body is sent', async (t) => {
  let received = 0;
  const server = createServer((_req, res) => {
    received++;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(
      'data: ' +
        JSON.stringify({ choices: [], usage: { prompt_tokens: 1000000, completion_tokens: 0 } }) +
        '\n\n',
    );
    res.write(frame({ content: 'ok' }));
    end(res);
  });
  const listen = async (port) => {
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
  };
  const stop = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
  await listen(0);
  const port = server.address().port,
    dir = await folder(),
    store = new Store(join(dir, 'db.sqlite'));
  t.after(async () => {
    if (server.listening) await stop();
    store.close();
    await remove(dir);
  });
  const gw = new RelayGateway(
    [{ ...channel('a', 'http://127.0.0.1:' + port), managed: true, supportedModels: ['fixture'] }],
    policy,
    async () => 'fixture',
  );
  gw.budget = store.budgets;
  const change = (body) => store.budgets.change(body, () => true);
  change({ action: 'rate', rate: { channelId: 'a', model: 'fixture', input: 1, output: 0, cacheRead: 0 } });
  change({ action: 'limit', rule: { scope: 'channel', id: 'a', limitUsd: 1 } });
  let dispatches = 0,
    authorized = 0;
  const attempts = [];
  async function invoke() {
    await gw.invoke(
      { requestId: randomUUID(), model: 'fixture', messages: [], strictPin: true, preferredChannelId: 'a' },
      {
        onEvent: () => {},
        beforeSend: () => {
          authorized++;
        },
        onDispatch: (entry) => {
          dispatches++;
          store.log(entry);
        },
        onAttempt: (entry) => {
          attempts.push(entry);
          store.log(entry);
        },
      },
    );
  }
  await invoke();
  change({
    action: 'allow-once',
    scope: 'channel',
    id: 'a',
    day: store.budgets.view().day,
    operationId: randomUUID(),
  });
  await stop();
  await invoke();
  assert.equal(store.budgets.view().limits[0].passAvailable, true);
  assert.equal(attempts.at(-1).dispatched, false);
  assert.deepEqual([dispatches, authorized, received], [1, 1, 1]);
  await listen(port);
  await invoke();
  assert.equal(store.budgets.view().limits[0].passAvailable, false);
  await invoke();
  assert.deepEqual([dispatches, authorized, received], [2, 2, 2]);
});

test('hard limit falls back before dispatch; strict pin and a closed group produce no extra wire calls', async (t) => {
  const respond = (res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(
      'data: ' +
        JSON.stringify({ choices: [], usage: { prompt_tokens: 1_000_000, completion_tokens: 0 } }) +
        '\n\n',
    );
    res.write(frame({ content: 'ok' }));
    end(res);
  };
  const a = await upstream((res) => respond(res)),
    b = await upstream((res) => respond(res));
  const dir = await folder(),
    store = new Store(join(dir, 'db.sqlite'));
  t.after(async () => {
    store.close();
    await Promise.all([a.close(), b.close()]);
    await remove(dir);
  });
  const gw = new RelayGateway(
    [a, b].map((u, i) => ({ ...channel(i ? 'b' : 'a', u.url), supportedModels: ['fixture'] })),
    policy,
    async () => 'fixture',
  );
  gw.budget = store.budgets;
  gw.saveGroup({
    id: 'pair',
    routing: 'order',
    stays: 'off',
    members: ['a', 'b'].map((channelId) => ({ channelId, model: 'fixture' })),
  });
  const change = (body) => store.budgets.change(body, () => true);
  for (const channelId of ['a', 'b'])
    change({ action: 'rate', rate: { channelId, model: 'fixture', input: 1, output: 0, cacheRead: 0 } });
  change({ action: 'limit', rule: { id: 'a', scope: 'channel', limitUsd: 1 } });
  const call = async (overrides = {}, beforeSend = () => {}) => {
    const events = [];
    await gw.invoke(
      { requestId: randomUUID(), model: 'fixture', messages: [], ...overrides },
      {
        onEvent: (e) => events.push(e),
        beforeSend,
        onDispatch: (e) => store.log(e),
        onAttempt: (e) => store.log(e),
      },
    );
    return events.at(-1);
  };
  assert.equal((await call()).channelId, 'a');
  assert.equal((await call({ strictPin: true, preferredChannelId: 'a' })).code, 'BUDGET_HARD_STOP');
  assert.equal((await call()).channelId, 'b');
  change({
    action: 'allow-once',
    scope: 'channel',
    id: 'a',
    day: store.budgets.view().day,
    operationId: randomUUID(),
  });
  const strict = { strictPin: true, preferredChannelId: 'a' };
  assert.equal(
    (
      await call(strict, () => {
        throw Error('local denial');
      })
    ).code,
    'DISPATCH_GATE_DENIED',
  );
  assert.equal(store.budgets.view().limits[0].passAvailable, true);
  let entered, release;
  const ready = new Promise((r) => {
      entered = r;
    }),
    wait = new Promise((r) => {
      release = r;
    });
  const active = call(strict, async () => {
    entered();
    await wait;
  });
  await ready;
  try {
    assert.equal((await call(strict)).code, 'BUDGET_IN_FLIGHT');
  } finally {
    release();
  }
  assert.equal((await active).type, 'completed');
  change({ action: 'limit', rule: { scope: 'group', id: 'pair', limitUsd: 1 } });
  const group = { model: 'group/pair', preferredChannelId: 'group/pair', strictPin: true };
  assert.equal((await call(group)).channelId, 'b');
  assert.equal((await call(group)).code, 'BUDGET_HARD_STOP');
  assert.equal((await call()).channelId, 'b');
  assert.deepEqual([a.requests.length, b.requests.length], [2, 3]);
  assert.deepEqual(store.budgets.view().totals, {
    knownUsd: 5,
    priced: 5,
    unknownUsage: 0,
    partialUsage: 0,
    unpriced: 0,
  });
});
