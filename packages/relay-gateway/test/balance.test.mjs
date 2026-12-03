import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { makeChannel, policy } from './mock.mjs';
test('余额仅可从宿主已登记同源 GET 读取；跳转不会携带凭据，展示只含数值与币种', async (t) => {
  let sink = 0,
    sawGet = false;
  const start = async (f) => {
    const s = createServer(f);
    s.listen(0, '127.0.0.1');
    await once(s, 'listening');
    t.after(() => {
      s.closeAllConnections();
      return new Promise((r) => s.close(r));
    });
    return 'http://127.0.0.1:' + s.address().port;
  };
  const other = await start((req, res) => {
    sink++;
    res.end('{}');
  });
  const trusted = await start((req, res) => {
    if (req.url === '/balance') {
      sawGet = req.method === 'GET' && req.headers.authorization === 'Bearer test-fixture';
      res.end(JSON.stringify({ amount: 5.2, currency: 'USD', secret: 'should-not-return' }));
    } else {
      res.writeHead(302, { location: other });
      res.end();
    }
  });
  const channels = ['balance', 'redirect', 'missing', 'foreign', 'malformed'].map((id, i) => ({
    ...makeChannel(trusted, id),
    balanceEndpoint: ['/balance', '/redirect', undefined, other, 'https://['][i],
  }));
  const g = new RelayGateway(channels, policy, async () => 'test-fixture');
  assert.deepEqual(
    g.routing().channels.map((c) => c.canReadBalance),
    [true, true, false, false, false],
  );
  assert.deepEqual(await g.balance('balance'), { amount: 5.2, currency: 'USD' });
  assert.ok(sawGet);
  for (const id of ['redirect', 'missing', 'foreign', 'malformed']) await assert.rejects(g.balance(id));
  assert.equal(sink, 0);
  assert.ok(!JSON.stringify(g.routing()).includes('credential'));
});
