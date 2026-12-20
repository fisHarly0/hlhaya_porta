import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { git } from './file-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

function sseReply(text, cachedTokens = 16) {
  return (
    `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n` +
    `data: ${JSON.stringify({
      choices: [{ delta: {}, finish_reason: 'stop' }],
      usage: {
        prompt_tokens: 64,
        completion_tokens: 24,
        prompt_tokens_details: { cached_tokens: cachedTokens },
      },
    })}\n\n` +
    'data: [DONE]\n\n'
  );
}

test(
  '022 正式窗口：多阶段流水线检查失败自动返工与只读审查锁定 SHA，及中转路由双候选模型批量回归对比表落盘',
  { skip: process.platform !== 'win32', timeout: 240000 },
  async (t) => {
    const base = resolveTestRoot("tests");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'pipelines-022-'));
    const repo = path.join(dir, 'repo');
    t.after(() => fs.rm(dir, { force: true, recursive: true, maxRetries: 8, retryDelay: 200 }));

    await fs.mkdir(path.join(repo, 'src'), { recursive: true });
    await fs.mkdir(path.join(repo, 'contracts'), { recursive: true });
    await fs.mkdir(path.join(dir, 'electron-user'), { recursive: true });

    await fs.writeFile(path.join(repo, 'contracts/spec.json'), '{"fn":"sum","a":4,"b":6,"out":10}\n', 'utf8');
    await fs.writeFile(path.join(repo, 'src/calc.mjs'), 'export const sum = (a, b) => 0;\n', 'utf8');
    await fs.writeFile(
      path.join(repo, 'check-calc.mjs'),
      `import { sum } from './src/calc.mjs';
if (sum(4, 6) !== 10) {
  console.error('UNIT_CHECK_FAILED: expected 10, actual=' + sum(4, 6));
  process.exit(1);
}
console.log('UNIT_CHECK_PASSED');
`,
      'utf8',
    );
    git(repo, 'init', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'Init calc repo');

    let coderCalls = 0;
    let reviewerCalls = 0;

    const upstream = createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const sys = String(body.messages?.[0]?.content ?? '');
      const fullPrompt = JSON.stringify(body.messages ?? []);

      res.writeHead(200, { 'content-type': 'text/event-stream' });

      if (sys.includes('规划拆解负责人')) {
        res.end(sseReply('1. 修改 src/calc.mjs 的 sum 实现；2. 执行 check-calc 验证。'));
        return;
      }
      if (sys.includes('受控工程改码执行器')) {
        coderCalls += 1;
        if (coderCalls === 1) {
          res.end(
            sseReply(
              JSON.stringify({
                summary: '第 1 轮编码（故意返回乘法以验证 018 门禁自动返工）',
                edits: [{ file: 'src/calc.mjs', text: 'export const sum = (a, b) => a * b;\n' }],
              }),
            ),
          );
        } else {
          assert.ok(fullPrompt.includes('UNIT_CHECK_FAILED'), '第 2 轮自动返工收到检查报错上下文');
          res.end(
            sseReply(
              JSON.stringify({
                summary: '第 2 轮返工修复为 a + b',
                edits: [{ file: 'src/calc.mjs', text: 'export const sum = (a, b) => a + b;\n' }],
              }),
            ),
          );
        }
        return;
      }
      if (sys.includes('独立只读代码审查员')) {
        reviewerCalls += 1;
        res.end(sseReply(JSON.stringify({ verdict: 'pass', reason: '单测通过且未修改只读契约文件' })));
        return;
      }

      // 评测沙盒候选响应
      if (body.model === 'gpt-5.4') {
        if (fullPrompt.includes('JSON')) {
          res.end(sseReply('{"status":"ok","engine":"porta"}', 32));
        } else {
          res.end(sseReply('回环网关在未收到首个有效分片 TTFT 前安全故障转移，且具备只读安全机制。', 32));
        }
        return;
      }
      if (body.model === 'gpt-5.4-mini') {
        if (fullPrompt.includes('JSON')) {
          res.end(sseReply('{"status":"ok","engine":"porta"}', 8));
        } else {
          res.end(sseReply('简略回答不含关键指标词。', 8));
        }
        return;
      }

      res.end(sseReply('ok'));
    });

    upstream.listen(0, '127.0.0.1');
    await once(upstream, 'listening');
    t.after(() => {
      upstream.closeAllConnections();
      upstream.close();
    });
    const origin = `http://127.0.0.1:${upstream.address().port}`;

    await fs.writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        trustedRoots: [repo],
        checkProfiles: [
          {
            id: 'calc-unit',
            label: 'Calc Unit Gate',
            program: process.execPath,
            args: [path.join(repo, 'check-calc.mjs')],
          },
        ],
        channels: [
          {
            id: 'pipe-up',
            name: 'Pipeline Upstream',
            protocol: 'openai-chat',
            baseUrl: origin,
            credentialRef: 'local-no-key',
            noKey: true,
            enabled: true,
            priority: 1,
            supportedModels: ['gpt-5.4', 'gpt-5.4-mini'],
          },
        ],
        policy: {
          mode: 'failover',
          primaryChannelId: 'pipe-up',
          failoverQueue: ['pipe-up'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 3, cooldownMs: 200, halfOpenMaxCalls: 1 },
        },
      }),
      'utf8',
    );

    const { pids } = await runTestElectron(dir, 'phase4-pipelines-eval', 'PIPELINES_EVAL_WINDOW_PASS');
    t.diagnostic('022 实窗已退出 PID ' + pids.join(', '));

    assert.equal(coderCalls, 2, '改码模型共执行 2 轮（首轮失败 + 自动返工）');
    assert.equal(reviewerCalls, 1, '独立只读审查执行 1 次并通过');
    const finalSource = await fs.readFile(path.join(repo, 'src/calc.mjs'), 'utf8');
    assert.equal(finalSource, 'export const sum = (a, b) => a + b;\n');
  },
);
