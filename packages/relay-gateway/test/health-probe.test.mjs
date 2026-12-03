import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { RelayGateway } from '../dist/index.js';
test('巡检以无凭据 HEAD 检查连通性，鉴权挑战仍表示服务可达', async (t) => {
  const seen = [];
  const server = createServer((req, res) => {
    seen.push({ method: req.method, auth: req.headers.authorization, key: req.headers['x-api-key'] });
    res.writeHead(401);
    res.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((done) => server.close(done)));
  const gw = new RelayGateway(
    [
      {
        id: 'test',
        name: 'local',
        protocol: 'openai-chat',
        baseUrl: 'http://127.0.0.1:' + server.address().port,
        credentialRef: 'test',
        enabled: true,
        priority: 1,
      },
    ],
    {
      mode: 'failover',
      failoverQueue: ['test'],
      retryOnStatusCodes: [],
      maxAttempts: 1,
      circuitBreaker: { failureThreshold: 2, cooldownMs: 100, halfOpenMaxCalls: 1 },
    },
    async () => assert.fail('巡检不应读取凭据'),
  );
  assert.deepEqual(await gw.connectivity(new AbortController().signal), {
    reachable: 1,
    unreachable: 0,
    unchecked: 0,
  });
  assert.deepEqual(seen, [{ method: 'HEAD', auth: undefined, key: undefined }]);
});
