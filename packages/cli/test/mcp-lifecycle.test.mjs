import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { startDaemon } from '../../core/dist/index.js';
import { RelayGateway } from '../../relay-gateway/dist/index.js';
import { policy } from '../../core/test/util.mjs';
import { setup, cli } from './mcp-fixture.mjs';

test('bare CLI ships eight licenses; raw EOF exits with only one JSON-RPC stdout frame', async (t) => {
  const dist = fileURLToPath(new URL('../dist/', import.meta.url));
  const manifest = JSON.parse(await readFile(join(dist, 'mcp-dependencies.json'), 'utf8'));
  assert.deepEqual(
    manifest.map((x) => x.name),
    [
      '@modelcontextprotocol/sdk',
      'ajv',
      'ajv-formats',
      'fast-deep-equal',
      'fast-uri',
      'json-schema-traverse',
      'zod',
      'zod-to-json-schema',
    ],
  );
  for (const { path, sha256, version, license } of manifest) {
    assert.match(path, /^mcp-licenses\/[a-z0-9-]+-LICENSE\.txt$/);
    assert.match(version, /^\d+\.\d+\.\d+$/);
    assert.ok(license);
    assert.equal(
      createHash('sha256')
        .update(await readFile(join(dist, path)))
        .digest('hex'),
      sha256,
    );
  }
  const f = await setup(t);
  const child = spawn(process.execPath, [cli, 'mcp-serve'], {
    env: f.env,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const exit = once(child, 'close');
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  });
  const lines = createInterface({ input: child.stdout });
  const output = [];
  let stderr = '';
  child.stderr.on('data', (b) => {
    stderr += b;
  });
  lines.on('line', (l) => output.push(l));
  const [line] = await Promise.all([
    once(lines, 'line', { signal: AbortSignal.timeout(20000) }),
    child.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          clientInfo: { name: 'stdio-check', version: '1.0.0' },
          capabilities: {},
        },
      }) + '\n',
    ),
  ]);
  assert.equal(JSON.parse(line[0]).result.serverInfo.name, 'porta');
  child.stdin.end();
  assert.deepEqual(await exit, [0, null]);
  assert.equal(output.length, 1);
  assert.equal(stderr, '');
  assert.ok(!output[0].includes(f.token));
  t.diagnostic('protocol-only EOF exit ' + child.pid);
});

test('SDK cancellation closes the specific HTTP request and a restarted daemon expires old bindings', async (t) => {
  const f = await setup(t);
  // Hold one read-only call after it reaches the local HTTP boundary. All binding I/O uses the real Core.
  const file = JSON.parse(await readFile(f.handshake, 'utf8'));
  let entered,
    closed = false;
  const arrived = new Promise((r) => {
    entered = r;
  });
  const proxy = createServer(async (req, res) => {
    try {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = Buffer.concat(chunks);
      if (req.url === '/api/mcp/call' && JSON.parse(body).tool === 'porta_workspace_aoci') {
        res.once('close', () => {
          closed = true;
        });
        entered();
        return;
      }
      const reply = await fetch(f.daemon.url + req.url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'X-Porta-Token': req.headers['x-porta-token'],
        },
        body,
      });
      res.writeHead(reply.status, { 'content-type': 'application/json' });
      res.end(await reply.text());
    } catch {
      res.destroy();
    }
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  f.onClose(async () => {
    proxy.closeAllConnections();
    await new Promise((r) => proxy.close(r));
  });
  await writeFile(f.handshake, JSON.stringify({ ...file, port: proxy.address().port }));
  const via = await f.connect(f.personal);
  const ctrl = new AbortController();
  const call = via.client.callTool({ name: 'porta_workspace_aoci', arguments: {} }, undefined, {
    signal: ctrl.signal,
  });
  await arrived;
  ctrl.abort();
  await assert.rejects(call);
  await t.waitFor(() => assert.ok(closed), { timeout: 5000 });
  assert.equal((await via.invoke('overview')).daemon, 'ready');
  await via.close();
  await writeFile(f.handshake, JSON.stringify(file));
  const original = await f.connect(f.personal);
  await f.daemon.close();
  const restarted = await startDaemon({
    bootToken: f.token,
    port: f.daemon.port,
    databaseFile: f.databaseFile,
    runtimeHandshakeFile: f.handshake,
    trustedRoots: [f.personal, f.customer],
    gateway: new RelayGateway([], policy, async () => undefined),
  });
  f.onClose(() => restarted.close());
  assert.equal((await original.invoke('overview')).error, 'MCP_BINDING_EXPIRED');
  const next = await f.connect(f.personal);
  assert.equal((await next.invoke('overview')).daemon, 'ready');
  assert.equal(f.up.requests.length, 0);
  for (const c of [original, next]) {
    assert.deepEqual(c.errors, []);
    assert.equal(c.stderr(), '');
  }
  t.diagnostic('cancel, old and new SDK processes ' + [via.pid, original.pid, next.pid].join(', '));
});
