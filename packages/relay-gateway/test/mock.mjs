import { createServer } from 'node:http';
import { once } from 'node:events';
export async function mock(t, respond) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const body = [];
    for await (const chunk of req) body.push(chunk);
    const call = { url: req.url, headers: req.headers, body: JSON.parse(Buffer.concat(body)), res };
    requests.push(call);
    await respond(call, requests.length);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise((done) => server.close(done));
  });
  return { baseUrl: 'http://127.0.0.1:' + server.address().port, requests };
}
export const policy = {
  mode: 'failover',
  primaryChannelId: 'a',
  failoverQueue: ['a', 'b'],
  maxAttempts: 2,
  retryOnStatusCodes: [429, 503],
  circuitBreaker: { failureThreshold: 2, cooldownMs: 120, halfOpenMaxCalls: 1 },
};
export const makeChannel = (baseUrl, id = 'a', protocol = 'openai-chat') => ({
  id,
  name: id,
  baseUrl,
  protocol,
  enabled: true,
  credentialRef: id,
  priority: 1,
  parseInlineThinkTag: true,
  timeouts: { ttftTimeoutMs: 800, idleChunkTimeoutMs: 800, totalTimeoutMs: 3500 },
});
export const req = { requestId: 'sample', model: 'logical', messages: [] };
export const frame = (v) => 'data: ' + (typeof v === 'string' ? v : JSON.stringify(v)) + '\n\n';
export const sse = (res, frames) => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.end(frames.map(frame).join(''));
};
export const chat = (delta, reason = null) => ({ choices: [{ delta, finish_reason: reason }] });
export const success = (res) => sse(res, [chat({ content: 'ok' }, 'stop'), '[DONE]']);
export async function invoke(g, r = req, signal) {
  const events = [],
    logs = [];
  await g.invoke(r, { signal, onEvent: (e) => events.push(e), onAttempt: (e) => logs.push(e) });
  return { events, logs, last: events.at(-1) };
}
