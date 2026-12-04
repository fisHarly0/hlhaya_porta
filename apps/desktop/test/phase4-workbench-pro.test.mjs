import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { phase3WindowFixture } from './phase3-window-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';

test(
  '016 正式 Electron 窗口：会话重命名/置顶/回收站恢复与彻底删除、FTS5 检索跳转、上下文压缩与双栏分叉对比',
  { skip: process.platform !== 'win32', timeout: 240000 },
  async (t) => {
    const { dir, workspace, config } = await phase3WindowFixture(t, '016-workbench-pro');
    const upstreamPayloads = [];

    const server = createServer(async (req, res) => {
      assert.equal(req.headers.authorization, 'Bearer fixture-local');
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      upstreamPayloads.push(body);
      const lastText = body.messages?.at(-1)?.content ?? '';
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end(
        'data: ' +
          JSON.stringify({
            choices: [{ delta: { content: 'ECHO:' + lastText }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 24, completion_tokens: 8, total_tokens: 32 },
          }) +
          '\n\ndata: [DONE]\n\n',
      );
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(async () => {
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    });

    await config({
      trustedRoots: [workspace],
      channels: [
        {
          id: 'wb-pro',
          name: 'Workbench Pro Fixture',
          protocol: 'openai-chat',
          baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
          credentialRef: '016-ref',
          enabled: true,
          priority: 1,
          supportedModels: ['gpt-6-astra'],
          timeouts: { ttftTimeoutMs: 10000, idleChunkTimeoutMs: 20000, totalTimeoutMs: 30000 },
        },
      ],
      policy: {
        mode: 'failover',
        primaryChannelId: 'wb-pro',
        failoverQueue: ['wb-pro'],
        retryOnStatusCodes: [503],
        maxAttempts: 1,
        circuitBreaker: { cooldownMs: 100, failureThreshold: 2, halfOpenMaxCalls: 1 },
      },
    });

    const { pids } = await runTestElectron(dir, 'phase4-016', 'WORKBENCH_PRO_WINDOW_PASS');
    assert.equal(upstreamPayloads.length, 4);
    const compactedTurn = upstreamPayloads[3];
    assert.ok(
      compactedTurn.messages[0].content.includes('已确认哈希冲突保护与 FTS 锚点策略'),
      '压缩后窗口发送的回合应携带压缩摘要作为上下文前缀',
    );
    assert.ok(
      !compactedTurn.messages.some((m) => String(m.content).includes('第一轮：排查 capability_bus')),
      '已压缩覆盖的历史原文不得重复发往上游',
    );
    t.diagnostic('016 正式窗口验收通过 · 上游实收 4 次 · 退出 PID ' + pids.join(', '));
  },
);
