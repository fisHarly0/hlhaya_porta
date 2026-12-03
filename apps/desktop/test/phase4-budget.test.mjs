import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { phase3WindowFixture } from './phase3-window-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';

async function relay(t, name, secret) {
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    const text = body.messages?.at(-1)?.content;
    calls.push({
      text,
      model: body.model,
      auth: req.headers.authorization === 'Bearer ' + secret,
      method: req.method,
      path: req.url,
    });
    if (name === 'a' && req.headers.authorization !== 'Bearer ' + secret) {
      res.writeHead(401);
      res.end('{}');
      return;
    }
    const tokens = text === 'warn80' ? 80 : text === 'hard100' ? 20 : 1;
    const delta = {
      choices: [{ delta: { content: 'from-' + name }, finish_reason: 'stop' }],
      ...(name === 'a' || text === 'missing-rate'
        ? {
            usage: {
              prompt_tokens: tokens,
              completion_tokens: 0,
              total_tokens: tokens,
              prompt_tokens_details: { cached_tokens: 0 },
            },
          }
        : text === 'partial-counts' ? {usage:{prompt_tokens:2}} : {}),
    };
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    res.end('data: ' + JSON.stringify(delta) + '\n\ndata: [DONE]\n\n');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  });
  return { url: 'http://127.0.0.1:' + server.address().port + '/v1', calls };
}
test(
  '014 正式窗口配置包迁移与 USD 预算，推理口 80%/100%、切备选、严格点名和一次放行',
  {
    skip: process.platform !== 'win32',
    timeout: 240000,
  },
  async (t) => {
    const { dir, home, config } = await phase3WindowFixture(t, '014-budgets');
    const secret = randomBytes(26).toString('hex');
    const a = await relay(t, 'a', secret),
      b = await relay(t, 'b', secret);
    const add = { PORTA_BUDGET_A: a.url, PORTA_BUDGET_B: b.url, PORTA_BUDGET_KEY: secret };
    const old = new Map(Object.keys(add).map((k) => [k, process.env[k]]));
    Object.assign(process.env, add);
    t.after(() => {
      for (const [k, v] of old)
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    });
    await config({});
    const originalAider = '# local 014 fixture\r\nauto-commits: false\r\n';
    const aiderFile = path.join(home, '.aider.conf.yml');
    await writeFile(aiderFile, originalAider);
    const first = await runTestElectron(dir, 'phase4-014-budget', 'BUDGET_WINDOW_PASS');
    assert.equal(await readFile(aiderFile, 'utf8'), originalAider, '导入包不得修改 CLI 配置');
    assert.deepEqual(
      a.calls.map((c) => c.text),
      ['warn80', 'hard100', 'single-pass'],
    );
    assert.deepEqual(
      b.calls.map((c) => c.text),
      ['fallback', 'partial-counts', 'missing-rate'],
    );
    assert.ok(a.calls.every((c) => c.auth && c.model === 'cost-a'));
    assert.ok(b.calls.every((c) => !c.auth && c.model === 'cost-b'));
    const second = await runTestElectron(dir, 'phase4-014-reopen', 'BUDGET_WINDOW_PASS');
    assert.deepEqual(
      b.calls.map((c) => c.text),
      ['fallback', 'partial-counts', 'missing-rate', 'reopen'],
    );
    assert.equal(a.calls.length, 3);
    for (const run of [first, second])
      assert.ok(!run.output.includes(secret) && !/porta-gw-[a-f0-9]{32,}/i.test(run.output));
    t.diagnostic(
      'A 实收 3 次，B 实收 4 次（其中一次重启后），未知、字段不全与未定价分别计数；两次严格点名拒绝均未出站。本次退出 PID ' +
        [...first.pids, ...second.pids].join(', '),
    );
  },
);
