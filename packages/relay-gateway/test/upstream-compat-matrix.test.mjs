import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import net from 'node:net';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import {
  channelSchema,
  maskProxyUrl,
  RelayGateway,
  resolveProxyUrl,
} from '../dist/index.js';
import { fetchRelay } from '../dist/preset-network.js';
import { createEmbeddings } from '../dist/embeddings.js';

function startLocalHttpConnectProxy(targetUpstreamPort, requiredAuth) {
  let connectCount = 0;
  const server = net.createServer((clientSocket) => {
    let headerBuf = Buffer.alloc(0);
    const onData = (chunk) => {
      headerBuf = Buffer.concat([headerBuf, chunk]);
      const idx = headerBuf.indexOf('\r\n\r\n');
      if (idx < 0) return;
      clientSocket.off('data', onData);
      const rawHead = headerBuf.subarray(0, idx).toString('latin1');
      const rest = headerBuf.subarray(idx + 4);
      const lines = rawHead.split('\r\n');
      const [method, target] = (lines[0] ?? '').split(' ');
      if (method !== 'CONNECT' || !target) {
        clientSocket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
        return;
      }
      if (requiredAuth) {
        const expected = 'Basic ' + Buffer.from(requiredAuth, 'utf8').toString('base64');
        const authLine = lines.find((l) => l.toLowerCase().startsWith('proxy-authorization:'));
        const got = authLine ? authLine.slice(authLine.indexOf(':') + 1).trim() : '';
        if (got !== expected) {
          clientSocket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
          return;
        }
      }
      connectCount++;
      const upstream = net.connect(targetUpstreamPort, '127.0.0.1', () => {
        clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (rest.length > 0) upstream.write(rest);
        clientSocket.pipe(upstream);
        upstream.pipe(clientSocket);
      });
      upstream.on('error', () => clientSocket.destroy());
      clientSocket.on('error', () => upstream.destroy());
    };
    clientSocket.on('data', onData);
  });
  return { server, getConnectCount: () => connectCount };
}

function startLocalSocks5Proxy(targetUpstreamPort, expectedCreds) {
  let connectCount = 0;
  const server = net.createServer((socket) => {
    let stage = 'greeting';
    let buf = Buffer.alloc(0);
    const processBuf = () => {
      if (stage === 'greeting') {
        if (buf.length < 2) return;
        const nMethods = buf[1];
        if (buf.length < 2 + nMethods) return;
        const methods = [...buf.subarray(2, 2 + nMethods)];
        buf = buf.subarray(2 + nMethods);
        if (expectedCreds) {
          if (!methods.includes(0x02)) {
            socket.end(Buffer.from([0x05, 0xff]));
            return;
          }
          socket.write(Buffer.from([0x05, 0x02]));
          stage = 'auth';
        } else {
          socket.write(Buffer.from([0x05, 0x00]));
          stage = 'request';
        }
      }
      if (stage === 'auth') {
        if (buf.length < 2) return;
        const uLen = buf[1];
        if (buf.length < 3 + uLen) return;
        const user = buf.subarray(2, 2 + uLen).toString('utf8');
        const pLen = buf[2 + uLen];
        if (buf.length < 3 + uLen + pLen) return;
        const pass = buf.subarray(3 + uLen, 3 + uLen + pLen).toString('utf8');
        buf = buf.subarray(3 + uLen + pLen);
        if (user !== expectedCreds.user || pass !== expectedCreds.pass) {
          socket.end(Buffer.from([0x01, 0x01]));
          return;
        }
        socket.write(Buffer.from([0x01, 0x00]));
        stage = 'request';
      }
      if (stage === 'request') {
        if (buf.length < 5) return;
        const atyp = buf[3];
        let reqLen = 0;
        if (atyp === 0x03) reqLen = 4 + 1 + buf[4] + 2;
        else if (atyp === 0x01) reqLen = 10;
        else if (atyp === 0x04) reqLen = 22;
        if (!reqLen || buf.length < reqLen) return;
        const rest = buf.subarray(reqLen);
        buf = Buffer.alloc(0);
        stage = 'piped';
        connectCount++;
        const upstream = net.connect(targetUpstreamPort, '127.0.0.1', () => {
          socket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
          if (rest.length > 0) upstream.write(rest);
          socket.pipe(upstream);
          upstream.pipe(socket);
        });
        upstream.on('error', () => socket.destroy());
        socket.on('error', () => upstream.destroy());
      }
    };
    socket.on('data', (chunk) => {
      if (stage === 'piped') return;
      buf = Buffer.concat([buf, chunk]);
      processBuf();
    });
  });
  return { server, getConnectCount: () => connectCount };
}

test('037 Gateway：HTTP CONNECT / SOCKS5 代理传输、回环/NO_PROXY 旁路与 new-api 兼容性矩阵', async (t) => {
  // 1. resolveProxyUrl & maskProxyUrl & schema 校验
  assert.equal(maskProxyUrl('socks5://alice:s3cr3t@127.0.0.1:1080'), 'socks5://127.0.0.1:1080');
  assert.equal(resolveProxyUrl(new URL('http://127.0.0.1:8080/v1'), 'http://127.0.0.1:7890'), undefined);
  assert.equal(resolveProxyUrl(new URL('https://127.example.com/v1'), 'http://127.0.0.1:7890')?.href, 'http://127.0.0.1:7890/');
  assert.equal(resolveProxyUrl(new URL('https://localhost:3000/v1'), 'http://127.0.0.1:7890'), undefined);
  assert.equal(
    resolveProxyUrl(new URL('https://api.internal.corp/v1'), undefined, {
      HTTPS_PROXY: 'http://127.0.0.1:7890',
      NO_PROXY: 'localhost,.internal.corp',
    }),
    undefined,
  );
  assert.equal(
    resolveProxyUrl(new URL('https://api.openai.com/v1'), 'socks5://127.0.0.1:1080', {
      HLHAYA_PORTA_PROXY: 'http://127.0.0.1:7890',
    })?.href,
    'socks5://127.0.0.1:1080',
  );
  assert.equal(
    resolveProxyUrl(new URL('https://api.openai.com/v1'), undefined, {
      HLHAYA_PORTA_PROXY: 'http://127.0.0.1:8888',
      HTTPS_PROXY: 'http://127.0.0.1:7890',
    })?.href,
    'http://127.0.0.1:8888/',
  );
  assert.throws(() =>
    channelSchema.parse({
      id: 'bad-proxy',
      name: 'Bad',
      protocol: 'openai-chat',
      baseUrl: 'https://relay.example.com',
      proxyUrl: 'ftp://127.0.0.1:21',
      credentialRef: 'switchboard/bad',
      enabled: true,
      priority: 1,
    }),
  );

  // 2. 启动 mock 上游 + HTTP CONNECT (含 Basic 鉴权) + SOCKS5 (RFC 1929 鉴权)
  const upstreamHttp = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, host: req.headers.host }));
  });
  upstreamHttp.listen(0, '127.0.0.1');
  await once(upstreamHttp, 'listening');
  const upstreamPort = upstreamHttp.address().port;

  const httpProxy = startLocalHttpConnectProxy(upstreamPort, 'u1:p1');
  httpProxy.server.listen(0, '127.0.0.1');
  await once(httpProxy.server, 'listening');
  const httpProxyPort = httpProxy.server.address().port;

  const socksProxy = startLocalSocks5Proxy(upstreamPort, { user: 'bob', pass: 'pass123' });
  socksProxy.server.listen(0, '127.0.0.1');
  await once(socksProxy.server, 'listening');
  const socksProxyPort = socksProxy.server.address().port;

  t.after(() => {
    httpProxy.server.close();
    socksProxy.server.close();
    upstreamHttp.closeAllConnections();
    upstreamHttp.close();
  });

  let authorizedCalls = 0;
  let committedCalls = 0;
  const gate = {
    async authorize() {
      authorizedCalls++;
    },
    commit() {
      committedCalls++;
    },
  };

  const viaHttp = await fetchRelay(
    `http://proxy-test.example:${upstreamPort}/ping`,
    { method: 'GET', proxyUrl: `http://u1:p1@127.0.0.1:${httpProxyPort}`, signal: AbortSignal.timeout(3000) },
    false,
    gate,
  );
  assert.equal(viaHttp.status, 200);
  const httpJson = await viaHttp.json();
  assert.equal(httpJson.ok, true);
  assert.equal(httpProxy.getConnectCount(), 1);

  const viaSocks = await fetchRelay(
    `http://proxy-test.example:${upstreamPort}/ping`,
    { method: 'GET', proxyUrl: `socks5://bob:pass123@127.0.0.1:${socksProxyPort}`, signal: AbortSignal.timeout(3000) },
    false,
    gate,
  );
  assert.equal(viaSocks.status, 200);
  const socksJson = await viaSocks.json();
  assert.equal(socksJson.ok, true);
  assert.equal(socksProxy.getConnectCount(), 1);
  assert.equal(authorizedCalls, 2);
  assert.equal(committedCalls, 2);

  // 3. new-api / one-api 上游流式兼容矩阵
  let scenario = 'embedded_error_failover';
  const sseServer = http.createServer(async (req, res) => {
    for await (const _ of req) {
    }
    const isBackup = req.url?.includes('/backup');
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (scenario === 'embedded_error_failover') {
      if (!isBackup) {
        res.end('data: {"error":{"type":"overloaded_error","code":503,"message":"busy"}}\n\n');
        return;
      }
      // 备渠道混用空 data: 心跳、no-space data:[DONE] 与 late usage-only 分片
      res.write('data:   \n\n');
      res.write('data: {"choices":[{"delta":{"content":"FAILOVER_OK"},"finish_reason":null}]}\n\n');
      res.write('data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n');
      res.write('data: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":5}}\n\n');
      res.end('data:[DONE]\n\n');
      return;
    }
    if (scenario === 'clean_eof_without_done') {
      res.write('data: {"choices":[{"delta":{"reasoning":"先推理。"},"finish_reason":null}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"\\n<th"},"finish_reason":null}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"ink>内部步骤</think>最终结论"},"finish_reason":null}]}\n\n');
      res.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":8,"completion_tokens":4}}\n\n');
      return;
    }
    if (scenario === 'premature_eof_without_finish') {
      res.write('data: {"choices":[{"delta":{"content":"半截"},"finish_reason":null}]}\n\n');
      res.end();
    }
  });
  sseServer.listen(0, '127.0.0.1');
  await once(sseServer, 'listening');
  t.after(() => {
    sseServer.closeAllConnections();
    sseServer.close();
  });
  const baseOrigin = `http://127.0.0.1:${sseServer.address().port}`;

  const gw = new RelayGateway(
    [
      {
        id: 'primary',
        name: 'Primary',
        protocol: 'openai-chat',
        baseUrl: baseOrigin + '/primary',
        credentialRef: 'local',
        noKey: true,
        enabled: true,
        priority: 1,
        parseInlineThinkTag: true,
        supportedModels: ['gpt-compat'],
      },
      {
        id: 'backup',
        name: 'Backup',
        protocol: 'openai-chat',
        baseUrl: baseOrigin + '/backup',
        credentialRef: 'local',
        noKey: true,
        enabled: true,
        priority: 2,
        parseInlineThinkTag: true,
        supportedModels: ['gpt-compat'],
      },
    ],
    {
      mode: 'failover',
      primaryChannelId: 'primary',
      failoverQueue: ['backup'],
      retryOnStatusCodes: [429, 500, 502, 503, 504],
      maxAttempts: 3,
      circuitBreaker: { failureThreshold: 5, cooldownMs: 500, halfOpenMaxCalls: 1 },
    },
    async () => undefined,
  );

  // 3a. HTTP 200 内嵌 503 错误在 TTFT 前触发自动切站，且兼容空帧 + late usage + data:[DONE]
  const evs1 = [];
  await gw.invoke(
    {
      requestId: 'req-037-1',
      model: 'gpt-compat',
      messages: [
        {
          id: 'u1',
          ordinal: 1,
          role: 'user',
          commitState: 'committed',
          createdAt: '',
          parts: [{ type: 'text', text: 'hi' }],
        },
      ],
    },
    { onEvent: (e) => void evs1.push(e) },
  );
  assert.ok(evs1.some((e) => e.type === 'channel_failover' && e.fromChannelId === 'primary' && e.toChannelId === 'backup'));
  const done1 = evs1.find((e) => e.type === 'completed');
  assert.ok(done1);
  assert.equal(done1.usage.usageKnown, true);
  assert.equal(done1.usage.inputTokens, 11);
  assert.equal(
    evs1
      .filter((e) => e.type === 'text_delta')
      .map((e) => e.delta)
      .join(''),
    'FAILOVER_OK',
  );

  // 3b. 省略 [DONE] 但含 finish_reason='stop' 的合法 EOF，合并 delta.reasoning 与带前导换行 <think>
  scenario = 'clean_eof_without_done';
  const evs2 = [];
  await gw.invoke(
    {
      requestId: 'req-037-2',
      model: 'gpt-compat',
      preferredChannelId: 'backup',
      messages: [
        {
          id: 'u2',
          ordinal: 1,
          role: 'user',
          commitState: 'committed',
          createdAt: '',
          parts: [{ type: 'text', text: 'think' }],
        },
      ],
    },
    { onEvent: (e) => void evs2.push(e) },
  );
  assert.ok(evs2.some((e) => e.type === 'completed' && e.finishReason === 'stop'));
  assert.match(
    evs2
      .filter((e) => e.type === 'reasoning_delta')
      .map((e) => e.delta)
      .join(''),
    /先推理。内部步骤/,
  );
  assert.equal(
    evs2
      .filter((e) => e.type === 'text_delta')
      .map((e) => e.delta)
      .join(''),
    '最终结论',
  );

  // 3c. 未输出 finish_reason 直接 EOF 仍严谨判为 PREMATURE_EOF
  scenario = 'premature_eof_without_finish';
  const evs3 = [];
  await gw.invoke(
    {
      requestId: 'req-037-3',
      model: 'gpt-compat',
      preferredChannelId: 'backup',
      messages: [
        {
          id: 'u3',
          ordinal: 1,
          role: 'user',
          commitState: 'committed',
          createdAt: '',
          parts: [{ type: 'text', text: 'cut' }],
        },
      ],
    },
    { onEvent: (e) => void evs3.push(e) },
  );
  assert.ok(evs3.some((e) => e.type === 'error' && e.code === 'PREMATURE_EOF'));

  // 4. Stage 041 审计加固：PROXY_AUTH_FAILED、大小写 Content-Encoding: GZIP、OpenAI 空工具参数 ""->"{}" 与 Embeddings 代理
  await assert.rejects(
    fetchRelay(
      `http://proxy-test.example:${upstreamPort}/ping`,
      { method: 'GET', proxyUrl: `http://wrong:creds@127.0.0.1:${httpProxyPort}`, signal: AbortSignal.timeout(3000) },
      false,
    ),
    (err) => err?.message === 'PROXY_AUTH_FAILED',
  );
  await assert.rejects(
    fetchRelay(
      `http://proxy-test.example:${upstreamPort}/ping`,
      { method: 'GET', proxyUrl: `socks5://wrong:creds@127.0.0.1:${socksProxyPort}`, signal: AbortSignal.timeout(3000) },
      false,
    ),
    (err) => err?.message === 'PROXY_AUTH_FAILED',
  );

  const gzipAndEmbServer = http.createServer(async (req, res) => {
    for await (const _ of req) {
    }
    if (req.url === '/gz') {
      const zipped = gzipSync(Buffer.from(JSON.stringify({ ok: true, mode: 'UPPER_GZIP' }), 'utf8'));
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'GZIP' });
      res.end(zipped);
      return;
    }
    if (req.url?.endsWith('/v1/embeddings')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [{ index: 0, embedding: [0.25, 0.75] }] }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write(
      'data: ' +
        JSON.stringify({
          choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_empty_args', function: { name: 'git_status', arguments: '' } }] } }],
        }) +
        '\n\n',
    );
    res.end('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }) + '\n\ndata: [DONE]\n\n');
  });
  gzipAndEmbServer.listen(0, '127.0.0.1');
  await once(gzipAndEmbServer, 'listening');
  t.after(() => {
    gzipAndEmbServer.closeAllConnections();
    gzipAndEmbServer.close();
  });
  const auxOrigin = `http://127.0.0.1:${gzipAndEmbServer.address().port}`;
  const gzRes = await fetchRelay(`${auxOrigin}/gz`, { method: 'GET', signal: AbortSignal.timeout(3000) }, false);
  assert.equal(gzRes.headers.get('content-encoding'), null);
  assert.deepEqual(await gzRes.json(), { ok: true, mode: 'UPPER_GZIP' });

  await assert.rejects(
    () =>
      createEmbeddings(
        {
          id: 'emb-proxied',
          name: 'Emb',
          protocol: 'openai-chat',
          baseUrl: `http://proxy-test.example:${upstreamPort}`,
          proxyUrl: `http://u1:p1@127.0.0.1:${httpProxyPort}`,
          credentialRef: 'local',
          noKey: true,
          enabled: true,
          priority: 1,
        },
        'text-embedding-3-small',
        ['hello'],
        async () => undefined,
      ),
    (err) => err?.message === 'EMBEDDING_COUNT_MISMATCH',
  );
  assert.equal(httpProxy.getConnectCount(), 2);

  // OpenAI empty tool call arguments "" normalized to "{}"
  const emptyToolGw = new RelayGateway(
    [
      {
        id: 'empty-tool',
        name: 'EmptyTool',
        protocol: 'openai-chat',
        baseUrl: auxOrigin,
        credentialRef: 'local',
        noKey: true,
        enabled: true,
        priority: 1,
        supportedModels: ['gpt-empty-args'],
      },
    ],
    {
      mode: 'failover',
      primaryChannelId: 'empty-tool',
      failoverQueue: ['empty-tool'],
      retryOnStatusCodes: [429, 503],
      maxAttempts: 1,
      circuitBreaker: { failureThreshold: 3, cooldownMs: 1000, halfOpenMaxCalls: 1 },
    },
    async () => undefined,
  );
  const emptyEvs = [];
  await emptyToolGw.invoke(
    {
      requestId: 'req-041-empty-args',
      model: 'gpt-empty-args',
      messages: [
        { id: 'u4', ordinal: 1, role: 'user', commitState: 'committed', createdAt: '', parts: [{ type: 'text', text: 'tool' }] },
      ],
    },
    { onEvent: (e) => void emptyEvs.push(e) },
  );
  const toolEv = emptyEvs.find((e) => e.type === 'tool_call');
  assert.ok(toolEv);
  assert.equal(toolEv.argsJson, '{}');
});
