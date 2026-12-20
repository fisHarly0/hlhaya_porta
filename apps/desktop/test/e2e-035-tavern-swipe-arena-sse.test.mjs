import assert from 'node:assert/strict';
import { execFile as execFileCb } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { runTestElectron } from './run-test-electron.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

const execFile = promisify(execFileCb);
const TEST_BASE = resolveTestRoot("tests");

test('035 正式窗口：酒馆无信封落盘、消息编辑持久化、多版本 Swipe 与真 SSE 工具竞技场', async (t) => {
  await mkdir(TEST_BASE, { recursive: true });
  const dir = await mkdtemp(path.join(TEST_BASE, 'e2e-035-'));
  const repo = path.join(dir, 'repo');
  await mkdir(path.join(repo, 'src'), { recursive: true });
  await execFile('git', ['init'], { cwd: repo });
  await execFile('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
  await execFile('git', ['config', 'user.name', 'Test'], { cwd: repo });
  await writeFile(path.join(repo, 'src', 'index.ts'), 'export const v = 35;\n', 'utf8');
  await execFile('git', ['add', '.'], { cwd: repo });
  await execFile('git', ['commit', '-m', 'init'], { cwd: repo });

  const capturedRequests = [];
  let tavernCallCount = 0;

  const mockUpstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (req.url?.includes('/chat/completions')) {
      capturedRequests.push(body);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      const mdl = body.model || 'gpt-5.4';
      const hasArenaPrompt = body.messages?.some((m) => String(m.content).includes('检查 src 目录'));

      if (hasArenaPrompt) {
        if (mdl === 'gpt-5.4') {
          const hasToolResult = body.messages?.some((m) => m.role === 'tool');
          if (!hasToolResult) {
            await new Promise((r) => setTimeout(r, 350));
            res.write(
              `data: ${JSON.stringify({
                model: mdl,
                choices: [
                  {
                    index: 0,
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: 'call_e2e_list',
                          type: 'function',
                          function: {
                            name: 'list_directory',
                            arguments: JSON.stringify({ path: 'src' }),
                          },
                        },
                      ],
                    },
                    finish_reason: null,
                  },
                ],
              })}\n\n`,
            );
            res.write(
              `data: ${JSON.stringify({
                model: mdl,
                choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
              })}\n\n`,
            );
            res.end('data: [DONE]\n\n');
            return;
          }
          res.write(
            `data: ${JSON.stringify({
              model: mdl,
              choices: [{ index: 0, delta: { content: 'ARENA_ALPHA_SSE_OK' }, finish_reason: null }],
            })}\n\n`,
          );
          res.write(
            `data: ${JSON.stringify({
              model: mdl,
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
            })}\n\n`,
          );
          res.end('data: [DONE]\n\n');
          return;
        }
        res.write(
          `data: ${JSON.stringify({
            model: mdl,
            choices: [{ index: 0, delta: { content: 'ARENA_BETA_SSE_OK' }, finish_reason: null }],
          })}\n\n`,
        );
        res.write(
          `data: ${JSON.stringify({
            model: mdl,
            choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          })}\n\n`,
        );
        res.end('data: [DONE]\n\n');
        return;
      }

      tavernCallCount += 1;
      res.write(
        `data: ${JSON.stringify({
          model: mdl,
          choices: [{ index: 0, delta: { content: `TAVERN_REPLY_V${tavernCallCount}` }, finish_reason: null }],
        })}\n\n`,
      );
      res.write(
        `data: ${JSON.stringify({
          model: mdl,
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        })}\n\n`,
      );
      res.end('data: [DONE]\n\n');
      return;
    }
    res.writeHead(404).end();
  });

  mockUpstream.listen(0, '127.0.0.1');
  await once(mockUpstream, 'listening');
  const mockOrigin = `http://127.0.0.1:${mockUpstream.address().port}`;

  try {
    await writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        trustedRoots: [repo],
        channels: [
          {
            id: 'c-035-mock',
            name: 'Stage 035 Gateway',
            protocol: 'openai-chat',
            baseUrl: mockOrigin + '/v1',
            credentialRef: 'no-key',
            noKey: true,
            enabled: true,
            priority: 1,
            supportedModels: ['gpt-5.4', 'gpt-4.1'],
          },
        ],
        policy: {
          mode: 'failover',
          primaryChannelId: 'c-035-mock',
          failoverQueue: ['c-035-mock'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 3, cooldownMs: 200, halfOpenMaxCalls: 1 },
        },
      }),
      'utf8',
    );

    const { output, pids } = await runTestElectron(dir, 'phase5-035', 'STAGE_035_PASS');
    assert.match(output, /STAGE_035_PASS/);

    const firstTavernReq = capturedRequests[0];
    assert.ok(firstTavernReq);
    assert.equal(firstTavernReq.messages[0].role, 'system');
    assert.match(firstTavernReq.messages[0].content, /林雾/);
    assert.ok(
      firstTavernReq.messages.some(
        (m) => m.role === 'user' && String(m.content).trim() === '推开木门来一杯热茶',
      ),
      '用户消息应保持纯原文发送，不应包 [TAVERN_MODE] 信封',
    );
    t.diagnostic('035 实窗已退出 PID ' + pids.join(', '));
  } finally {
    mockUpstream.closeAllConnections();
    await new Promise((r) => mockUpstream.close(r));
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});
