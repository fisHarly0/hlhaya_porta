import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Subscriptions } from '../dist/subscriptions.js';
const run = randomUUID(),
  headers = { 'content-type': 'text/event-stream', 'x-porta-sequence': '0' };
function response(n) {
  const frames = Array.from(
    { length: n },
    (_, i) =>
      'data: ' +
      JSON.stringify({ runId: run, sequence: i + 1, type: i === n - 1 ? 'run_finished' : 'text_delta' }) +
      '\n\n',
  );
  return new Response(frames.join(''), { headers });
}
test('IPC 积压有上限，已确认的帧释放额度，溢出只关闭该订阅', async () => {
  for (const fast of [false, true]) {
    const id = randomUUID(),
      received = [];
    const closed = Promise.withResolvers(),
      aborted = Promise.withResolvers();
    const bridge = new Subscriptions(
      {
        isDestroyed: () => false,
        send: (_topic, key, msg) => {
          assert.equal(key, id);
          if (msg.kind === 'event') {
            received.push(msg.value.sequence);
            if (fast) bridge.ack(id, msg.value.sequence);
          }
          if (msg.kind === 'closed') closed.resolve(msg.error);
        },
      },
      async (_run, signal) => {
        signal.addEventListener('abort', () => aborted.resolve());
        return response(100);
      },
    );
    bridge.start(id, run);
    assert.equal(await closed.promise, fast ? undefined : 'SSE_DISCONNECTED');
    assert.equal(received.length, fast ? 100 : 64);
    assert.equal(received.at(-1), received.length);
    await aborted.promise;
  }
});
test('响应头迟于退订到达也会取消响应体，重复退订无副作用', async () => {
  const pending = Promise.withResolvers(),
    cancelled = Promise.withResolvers(),
    id = randomUUID();
  const bridge = new Subscriptions(
    { isDestroyed: () => false, send: () => assert.fail('旧订阅投递了帧') },
    () => pending.promise,
  );
  bridge.start(id, run);
  bridge.stop(id);
  bridge.stop(id);
  pending.resolve(new Response(new ReadableStream({ cancel: () => cancelled.resolve() }), { headers }));
  await cancelled.promise;
});
