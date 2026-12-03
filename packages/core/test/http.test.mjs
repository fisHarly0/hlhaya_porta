import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { get } from 'node:http';
import { fixture, post, frame, end, until, waitRun, readFrame } from './util.mjs';

test('health, header authentication, canonical Origins, Host and scoped preflight', async (t) => {
  const { daemon, token, api } = await fixture(t, () => {}, {
    allowedOrigins: ['app://porta', 'http://localhost:5173'],
  });
  const request = (p, h = {}, method = 'GET') => fetch(daemon.url + p, { headers: h, method });
  const health = await request('/health');
  assert.deepEqual(Object.keys((await health.json()).data).sort(), ['status', 'version']);
  for (const h of [
    {},
    { 'X-Porta-Token': 'wrong' },
    { 'X-Porta-Token': token, Origin: 'http://outside.invalid' },

    { 'X-Porta-Token': token, Origin: 'app://other' },
  ]) {
    const r = await request('/api/sessions', h);
    assert.equal(r.status, 403);
    assert.equal((await r.json()).ok, false);
  }
  // Node fetch 会重建 Host。用可控的 HTTP 客户端核验服务端看到的真实请求头。
  const hostStatus = await new Promise((resolve, reject) => {
    get(
      daemon.url + '/api/sessions',
      { headers: { Host: 'outside.invalid', 'X-Porta-Token': token } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    ).on('error', reject);
  });
  assert.equal(hostStatus, 403);
  assert.equal((await request('/api/sessions?token=' + token)).status, 403);
  for (const origin of ['app://porta', 'http://localhost:5173']) {
    const r = await request(
      '/api/sessions',
      { Origin: origin, 'Access-Control-Request-Headers': 'authorization' },
      'OPTIONS',
    );
    assert.equal(r.status, 204);
    assert.equal(r.headers.get('access-control-allow-origin'), origin);
    assert.equal(
      (await request('/api/sessions', { Origin: origin, Authorization: 'Bearer ' + token })).status,
      200,
    );
  }
  assert.equal((await request('/api/sessions', { Origin: 'null' }, 'OPTIONS')).status, 403);
  assert.equal((await api('/api/sessions', post({ title: 5 }))).status, 400);
});

test('single active run, duplicate requests, live disconnect, cancel, partial filtering and inclusive fork', async (t) => {
  let active,
    upstreamCancelled = false;
  const { daemon, api, up, token } = await fixture(t, (res, body, n) => {
    active = res;
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(frame({ content: n === 2 ? 'ONLY_PARTIAL' : 'answer-' + n }));
    if (n === 2)
      res.on('close', () => {
        upstreamCancelled = true;
      });
    if (n >= 3) end(res);
  });
  const s = (await api('/api/sessions', post({ model: 'mock', title: 'parent' }))).data,
    route = '/api/sessions/' + s.id;
  const turn = { clientTurnId: randomUUID(), text: 'first' };
  const sent = await Promise.all([api(route + '/turns', post(turn)), api(route + '/turns', post(turn))]);
  assert.deepEqual(sent.map((x) => x.status).sort(), [200, 201]);
  assert.deepEqual(sent.map((x) => x.data.deduplicated).sort(), [false, true]);
  const id = sent[0].data.run.runId;
  assert.equal(sent[1].data.run.runId, id);
  const busy = await api(route + '/turns', post({ ...turn, clientTurnId: randomUUID() }));
  const conflict = await api(route + '/turns', post({ ...turn, text: 'different' }));
  assert.deepEqual(
    [busy.status, busy.error.code, conflict.status, conflict.error.code],
    [409, 'SESSION_BUSY', 409, 'IDEMPOTENCY_CONFLICT'],
  );
  await until(() => up.requests.length === 1);
  const abort = new AbortController();
  const stream = await fetch(daemon.url + '/api/runs/' + id + '/events', {
    headers: { 'X-Porta-Token': token },
    signal: abort.signal,
  });
  const baseline = Number(stream.headers.get('x-porta-sequence')),
    read = readFrame(stream.body.getReader());
  active.write(frame({ content: ' tail' }));
  const event = await read();
  assert.equal(event.type, 'text_delta');
  assert.equal(event.messageId, sent[0].data.run.assistantMessageId);
  assert.ok(event.sequence > baseline);
  abort.abort();
  end(active);
  const done = await waitRun(api, id, 'completed');
  const late = await fetch(daemon.url + '/api/runs/' + id + '/events', {
    headers: { 'X-Porta-Token': token },
  });
  const last = readFrame(late.body.getReader());
  const e = await last();
  assert.deepEqual([e.type, e.sequence], ['run_finished', done.lastEventSequence]);
  assert.equal(await last(), null);
  const second = (await api(route + '/turns', post({ clientTurnId: randomUUID(), text: 'second' }))).data.run;
  await until(async () =>
    (await api(route)).data.messages.at(-1).parts.some((p) => p.text === 'ONLY_PARTIAL'),
  );
  assert.equal((await api('/api/runs/' + second.runId + '/cancel', post())).data.status, 'cancelled');
  const again = (await api('/api/runs/' + second.runId + '/cancel', post())).data;
  assert.equal(again.status, 'cancelled');
  await until(() => upstreamCancelled);
  const detail = (await api(route)).data;
  assert.equal(detail.messages.at(-1).commitState, 'interrupted_partial');
  assert.equal(detail.messages.at(-1).parts[0].text, 'ONLY_PARTIAL');
  assert.equal((await api(route + '/fork', post({ fromMessageId: second.assistantMessageId }))).status, 404);
  const fork = await api(route + '/fork', post({ fromMessageId: done.assistantMessageId, title: 'branch' }));
  assert.equal(fork.status, 201);
  assert.deepEqual(
    fork.data.messages.map((m) => [m.ordinal, m.parts[0].text]),
    [
      [1, 'first'],
      [2, 'answer-1 tail'],
    ],
  );
  assert.equal(fork.data.parentSessionId, s.id);
  assert.equal(
    (await api('/api/sessions/' + fork.data.id + '/fork', post({ fromMessageId: done.assistantMessageId })))
      .status,
    404,
  );
  const third = (await api(route + '/turns', post({ clientTurnId: randomUUID(), text: 'third' }))).data.run;
  await waitRun(api, third.runId, 'completed');
  assert.ok(!JSON.stringify(up.requests[2]).includes('ONLY_PARTIAL'));
  assert.equal(up.requests.length, 3);
  assert.equal((await api('/api/sessions/' + fork.data.id)).data.messages.length, 2);
  assert.equal((await api('/api/sessions/tree')).data.find((n) => n.sessionId === s.id).messageCount, 6);
  assert.equal((await api('/api/sessions')).data.length, 2);
});

test('partial tool EOF produces interrupted run without persisting a tool_call', async (t) => {
  const { api, databaseFile } = await fixture(t, (res) => {
    res.writeHead(200);
    res.end(
      frame({ content: 'visible' }) +
        frame({
          tool_calls: [{ id: 'x', index: 0, function: { name: 'inspect', arguments: '{"incomplete":' } }],
        }),
    );
  });
  const s = (await api('/api/sessions', post())).data;
  const run = (
    await api('/api/sessions/' + s.id + '/turns', post({ clientTurnId: randomUUID(), text: 'hello' }))
  ).data.run;
  await waitRun(api, run.runId, 'interrupted');
  const message = (await api('/api/sessions/' + s.id)).data.messages.at(-1);
  assert.deepEqual(message.parts, [{ type: 'text', text: 'visible' }]);
  assert.equal(message.commitState, 'interrupted_partial');
  const db = new DatabaseSync(databaseFile, { readOnly: true });
  try {
    const log = JSON.parse(
      db.prepare('SELECT payload FROM usage_logs WHERE run_id=?').get(run.runId).payload,
    );
    assert.deepEqual(
      [log.status, log.outputStarted, log.usage.usageKnown, log.usage.billingUncertain],
      ['failed', true, false, true],
    );
  } finally {
    db.close();
  }
});
