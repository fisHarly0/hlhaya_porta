import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as tlsServer } from 'node:https';
import { gzipSync } from 'node:zlib';
import { once } from 'node:events';
import { fetchRelay, presetFetch, presetUrl, verifiedAddress, boundedJson } from '../dist/preset-network.js';

test('relay opens the socket before authorization and cancellation during authorization sends no HTTP bytes', async (t) => {
  let requests = 0,
    bytes = 0,
    committed = 0;
  const server = createServer((_req, res) => {
    requests++;
    res.end('unexpected');
  });
  let closed;
  const gone = new Promise((resolve) => {
    closed = resolve;
  });
  server.on('connection', (socket) => {
    socket.on('data', (chunk) => {
      bytes += chunk.length;
    });
    socket.once('close', closed);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });
  const url = 'http://127.0.0.1:' + server.address().port;
  const ctrl = new AbortController();
  let start, resume;
  const gate = new Promise((resolve) => {
      start = resolve;
    }),
    pending = new Promise((resolve) => {
      resume = resolve;
    });
  const hooks = {
    authorize: async () => {
      start();
      await pending;
    },
    commit: () => {
      committed++;
    },
  };
  const call = fetchRelay(url, { method: 'POST', body: 'fixture', signal: ctrl.signal }, true, hooks);
  await gate;
  ctrl.abort();
  try {
    await assert.rejects(call);
    await gone;
  } finally {
    resume();
  }
  assert.deepEqual([requests, bytes, committed], [0, 0, 0]);
  await assert.rejects(fetchRelay(url, { method: 'POST', headers: { expect: '100-continue' } }, false, hooks), {
    code: 'UNSAFE_HEADER',
  });
});
test('a failed TLS handshake cannot commit a permit; trusted configured channels still decode compressed SSE bytes', async (t) => {
  const bad = tlsServer();
  bad.listen(0, '127.0.0.1');
  await once(bad, 'listening');
  t.after(async () => {
    bad.closeAllConnections();
    await new Promise((resolve) => bad.close(resolve));
  });
  let checks = 0,
    commits = 0;
  const hooks = {
    authorize: async () => {
      checks++;
    },
    commit: () => {
      commits++;
    },
  };
  await assert.rejects(fetchRelay('https://127.0.0.1:' + bad.address().port, { method: 'POST' }, true, hooks));
  assert.deepEqual([checks, commits], [0, 0]);
  const url = await local(t, (_req, res) => {
    res.writeHead(200, { 'content-encoding': 'gzip' });
    res.end(gzipSync('data: ok\n\n'));
  });
  const result = await fetchRelay(url, { method: 'POST' }, false, hooks);
  assert.equal(await result.text(), 'data: ok\n\n');
  assert.deepEqual([checks, commits], [1, 1]);
});

async function local(t, handler) {
  const s = createServer(handler);
  s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  t.after(
    () =>
      new Promise((resolve) => {
        s.close(resolve);
        s.closeAllConnections();
      }),
  );
  return 'http://127.0.0.1:' + s.address().port;
}
test('endpoint validation permits explicit loopback and HTTPS and rejects reserved or mixed DNS answers', () => {
  assert.equal(presetUrl('http://[::1]/v1').hostname, '[::1]');
  assert.equal(presetUrl('https://example.com/v1').pathname, '/v1');
  for (const url of [
    'http://example.com',
    'https://localhost.internal',
    'https://169.254.1.1',
    'https://[fc00::1]',
    'http://127.1',
    'https://user@example.com',
    'https://example.com?token=x',
    'https://example.com#fragment',
  ]) {
    assert.throws(() => presetUrl(url));
  }
  assert.throws(() => verifiedAddress([]), { code: 'PRIVATE_ENDPOINT' });
  assert.throws(() => verifiedAddress([{ address: '1.1.1.1' }, { address: '192.168.1.1' }]), {
    code: 'PRIVATE_ENDPOINT',
  });
  assert.throws(() => verifiedAddress([{ address: '::ffff:127.0.0.1' }]), { code: 'PRIVATE_ENDPOINT' });
  assert.equal(verifiedAddress([{ address: '1.1.1.1' }, { address: '2606:4700:4700::1111' }]), '1.1.1.1');
});
test('streaming inference is readable before completion and cancellation closes the upstream socket', async (t) => {
  let interrupted;
  const closed = new Promise((resolve) => {
    interrupted = resolve;
  });
  const base = await local(t, (q, r) => {
    assert.equal(q.headers.authorization, 'Bearer fixture');
    assert.equal(q.method, 'POST');
    r.on('close', interrupted);
    r.writeHead(200, { 'content-type': 'text/event-stream' });
    r.write('data: first\n\n');
  });
  const ctrl = new AbortController();
  const res = await presetFetch(base + '/v1/chat/completions', {
    method: 'POST',
    headers: { authorization: 'Bearer fixture' },
    body: '{}',
    signal: ctrl.signal,
  });
  const reader = res.body.getReader();
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: first\n\n');
  ctrl.abort();
  await assert.rejects(reader.read());
  await closed;
});
test('redirects are rejected and oversized/non-OK responses release the source body', async (t) => {
  let redirects = 0;
  const base = await local(t, (q, r) => {
    if (q.url === '/next') {
      redirects++;
      return r.end('unexpected');
    }
    if (q.url === '/redirect') {
      r.writeHead(307, { location: '/next' });
      return r.end();
    }
    if (q.url === '/error') {
      r.writeHead(401);
      return r.end('fixture');
    }
    if (q.url === '/bad-status') {
      r.writeHead(700);
      return r.end();
    }
    r.end('x'.repeat(5000));
  });
  await assert.rejects(presetFetch(base + '/redirect', { headers: { authorization: 'Bearer fixture' } }), {
    code: 'REDIRECT_DENIED',
  });
  assert.equal(redirects, 0);
  await assert.rejects(presetFetch(base + '/bad-status'), { code: 'INVALID_PROVIDER_STATUS' });
  await assert.rejects(boundedJson(await presetFetch(base + '/large'), 4096), { code: 'CATALOG_TOO_LARGE' });
  await assert.rejects(boundedJson(await presetFetch(base + '/error'), 4096), {
    code: 'PROVIDER_REQUEST_FAILED',
  });
  await assert.rejects(presetFetch(base, { headers: { host: 'unused' } }), { code: 'UNSAFE_HEADER' });
});
