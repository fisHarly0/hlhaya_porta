import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { startDaemon } from '@hlhaya-porta/core';

export async function folder() {
  const root =
    process.env.HLHAYA_PORTA_TEST_ROOT ??
    (process.platform === 'win32'
      ? 'F:/dev/cache/hlhaya_porta/tests'
      : path.join(tmpdir(), 'hlhaya_porta-tests'));
  await mkdir(root, { recursive: true });
  return mkdtemp(path.join(root, '001-'));
}
export function remove(dir) {
  return rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 });
}
export async function upstream(fn) {
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const data of req) chunks.push(data);
    const body = JSON.parse(Buffer.concat(chunks));
    requests.push(body);
    fn(res, body, requests.length);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    requests,
    url: 'http://127.0.0.1:' + server.address().port,
    async close() {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    },
  };
}
export const frame = (delta) => 'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\n';
export const end = (res) =>
  res.end(
    'data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n',
  );
export const channel = (id, url) => ({
  id,
  name: id,
  protocol: 'openai-chat',
  baseUrl: url,
  credentialRef: 'HLHAYA_PORTA_CREDENTIAL_TEST',
  enabled: true,
  priority: 1,
  timeouts: { ttftTimeoutMs: 3000, idleChunkTimeoutMs: 5000, totalTimeoutMs: 10000 },
});
export const policy = {
  mode: 'failover',
  primaryChannelId: 'a',
  failoverQueue: ['a', 'b'],
  retryOnStatusCodes: [429, 503],
  maxAttempts: 2,
  circuitBreaker: { failureThreshold: 3, cooldownMs: 100, halfOpenMaxCalls: 1 },
};
export const post = (body = {}) => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});
export function client(url, token) {
  return async (p, init = {}) => {
    const r = await fetch(url + p, { ...init, headers: { 'X-Porta-Token': token, ...init.headers } });
    const body = await r.json();
    return { status: r.status, ...body };
  };
}
export async function fixture(t, fn, { useDefaultRelayTimeouts = false, ...opts } = {}) {
  const dir = await folder(),
    up = await upstream(fn),
    token = randomUUID();
  const databaseFile = path.join(dir, 'data.sqlite');
  const relay = channel('a', up.url);
  if (useDefaultRelayTimeouts) delete relay.timeouts;
  const daemon = await startDaemon({
    gateway: new RelayGateway([relay], policy, async () => 'fixture'),
    databaseFile,
    bootToken: token,
    ...opts,
  });
  t.after(async () => {
    try {
      await daemon.close();
      await up.close();
    } finally {
      await remove(dir);
    }
  });
  return { up, daemon, dir, databaseFile, token, api: client(daemon.url, token) };
}
export async function until(check) {
  for (let n = 0; n < 200; n++) {
    const value = await check();
    if (value) return value;
    await delay(15);
  }
  throw new Error('Expected state did not arrive');
}
export const waitRun = (api, id, status) =>
  until(async () => {
    const { data } = await api('/api/runs/' + id);
    return data?.status === status && data;
  });
export function readFrame(reader) {
  let buffer = '',
    decoder = new TextDecoder();
  return async () => {
    while (!buffer.includes('\n\n')) {
      const { done, value } = await reader.read();
      if (done) return null;
      buffer += decoder.decode(value, { stream: true });
    }
    const i = buffer.indexOf('\n\n'),
      lines = buffer.slice(0, i).split('\n');
    buffer = buffer.slice(i + 2);
    return JSON.parse(lines.find((s) => s.startsWith('data: ')).slice(6));
  };
}
