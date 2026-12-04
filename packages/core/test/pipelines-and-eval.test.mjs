import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { startDaemon } from '@hlhaya-porta/core';
import { folder, remove } from './util.mjs';

function sseReply(text, usage = { prompt_tokens: 40, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 10 } }) {
  const usageChunk = usage
    ? `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage })}\n\n`
    : `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`;
  return (
    `data: ${JSON.stringify({ choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n` +
    usageChunk +
    'data: [DONE]\n\n'
  );
}

async function waitPipeline(api, id) {
  for (let i = 0; i < 120; i++) {
    const res = await api(`/api/pipelines/${id}`);
    assert.equal(res.status, 200);
    if (res.body.data.status !== 'running') return res.body.data;
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error('Pipeline did not reach terminal/paused state in time');
}

test('022 Core：五阶段受控流水线自动返工闭环、CONTRACT_DRIFT 契约漂移挂起、预算触顶挂起与双候选回归评测', async (t) => {
  const dir = await folder();
  const repo = path.join(dir, 'repo');
  await fs.mkdir(path.join(repo, 'src'), { recursive: true });
  await fs.mkdir(path.join(repo, 'contracts'), { recursive: true });

  await fs.writeFile(path.join(repo, 'contracts/api.json'), '{"op":"add","expected":5}\n', 'utf8');
  await fs.writeFile(path.join(repo, 'src/math.mjs'), 'export const calc = (a, b) => 0;\n', 'utf8');
  await fs.writeFile(
    path.join(repo, 'verify-math.mjs'),
    `import { calc } from './src/math.mjs';
if (calc(2, 3) !== 5) {
  console.error('CHECK_FAIL: expected 5, got ' + calc(2, 3));
  process.exit(1);
}
console.log('CHECK_PASS');
`,
    'utf8',
  );

  let mode = 'rework-flow';
  let coderRound = 0;

  const upstream = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    const sys = String(body.messages?.[0]?.content ?? '');
    const userTxt = JSON.stringify(body.messages ?? []);

    res.writeHead(200, { 'content-type': 'text/event-stream' });

    if (body.model === 'eval-fast') {
      if (userTxt.includes('JSON')) {
        res.end(sseReply('{"status":"ok","engine":"porta"}'));
      } else {
        res.end(sseReply('本地网关支持 TTFT 监控与只读保护。'));
      }
      return;
    }
    if (body.model === 'eval-unpriced') {
      if (userTxt.includes('JSON')) {
        res.end(sseReply('{"status":"ok","engine":"porta"}', null));
      } else {
        res.end(sseReply('缺少关键词的简短回复', null));
      }
      return;
    }

    if (sys.includes('规划拆解负责人')) {
      if (mode === 'drift-test') {
        await fs.writeFile(path.join(repo, 'contracts/api.json'), '{"op":"tampered"}\n', 'utf8');
      }
      res.end(sseReply('步骤1：实现 calc(a, b) 返回 a + b；步骤2：通过 verify-math 检查。'));
      return;
    }
    if (sys.includes('受控工程改码执行器')) {
      coderRound += 1;
      if (mode === 'rework-flow' && coderRound === 1) {
        res.end(
          sseReply(
            JSON.stringify({
              summary: '首轮尝试（故意写错减法触发门禁返工）',
              edits: [{ file: 'src/math.mjs', text: 'export const calc = (a, b) => a - b;\n' }],
            }),
          ),
        );
      } else {
        assert.ok(
          mode !== 'rework-flow' || userTxt.includes('CHECK_FAIL'),
          '第二轮返工提示词必须携带检查失败输出',
        );
        res.end(
          sseReply(
            JSON.stringify({
              summary: '修复 calc 为加法实现',
              edits: [{ file: 'src/math.mjs', text: 'export const calc = (a, b) => a + b;\n' }],
            }),
          ),
        );
      }
      return;
    }
    if (sys.includes('独立只读代码审查员')) {
      res.end(sseReply(JSON.stringify({ verdict: 'pass', reason: '实现符合只读契约且检查通过' })));
      return;
    }
    res.end(sseReply('ok'));
  });

  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const origin = `http://127.0.0.1:${upstream.address().port}`;

  const gateway = new RelayGateway(
    [
      {
        id: 'pipe-ch',
        name: 'Pipeline Loopback',
        protocol: 'openai-chat',
        baseUrl: origin,
        credentialRef: 'local-no-key',
        noKey: true,
        enabled: true,
        priority: 1,
        supportedModels: ['gpt-5.4', 'gpt-5.4-mini', 'eval-fast', 'eval-unpriced'],
      },
    ],
    {
      mode: 'failover',
      primaryChannelId: 'pipe-ch',
      failoverQueue: ['pipe-ch'],
      retryOnStatusCodes: [],
      maxAttempts: 1,
      circuitBreaker: { failureThreshold: 3, cooldownMs: 500, halfOpenMaxCalls: 1 },
    },
    async () => 'unused',
  );

  const token = 'test-boot-022-secret-token';
  const daemon = await startDaemon({
    databaseFile: path.join(dir, 'core.sqlite'),
    bootToken: token,
    gateway,
    trustedRoots: [repo],
    checkProfiles: [
      {
        id: 'math-check',
        label: 'Math Unit Check',
        program: process.execPath,
        args: [path.join(repo, 'verify-math.mjs')],
      },
    ],
  });

  t.after(async () => {
    await daemon.close();
    upstream.closeAllConnections();
    upstream.close();
    await remove(dir);
  });

  async function api(p, body) {
    const res = await fetch(daemon.url + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  const createdSession = await api('/api/sessions', {
    title: '022 流水线测试会话',
    workspacePath: repo,
  });
  assert.equal(createdSession.status, 201);
  const sessionId = createdSession.body.data.id;

  // 0. 拒绝将只读契约文件同时列入可写目标文件
  const overlapRes = await api('/api/pipelines', {
    sessionId,
    title: '重叠契约拒绝',
    instruction: '测试契约只读保护',
    targetFiles: ['contracts/api.json'],
    contractPaths: ['contracts/api.json'],
    checkProfileId: 'math-check',
    planner: { channelId: 'pipe-ch', model: 'gpt-5.4' },
    coder: { channelId: 'pipe-ch', model: 'gpt-5.4' },
    reviewer: { channelId: 'pipe-ch', model: 'gpt-5.4-mini' },
  });
  assert.equal(overlapRes.status, 400);
  assert.equal(overlapRes.body.error.code, 'CONTRACT_FILE_READONLY');

  // 1. 正常五阶段流水线：首轮检查失败 -> 自动触发第 2 轮返工 -> 检查通过 -> 只读审查通过 -> 锁定交付 SHA
  const started = await api('/api/pipelines', {
    sessionId,
    title: '实现加法计算器',
    instruction: '将 src/math.mjs 的 calc 实现为两数相加并通过检查',
    targetFiles: ['src/math.mjs'],
    contractPaths: ['contracts/api.json'],
    checkProfileId: 'math-check',
    planner: { channelId: 'pipe-ch', model: 'gpt-5.4' },
    coder: { channelId: 'pipe-ch', model: 'gpt-5.4' },
    reviewer: { channelId: 'pipe-ch', model: 'gpt-5.4-mini' },
    maxReworks: 2,
    maxCallsBudget: 8,
  });
  assert.equal(started.status, 201);
  const completed = await waitPipeline(api, started.body.data.id);
  assert.equal(completed.status, 'completed');
  assert.equal(completed.reworkCount, 1);
  assert.equal(completed.callsSpent, 4); // 1 plan + 2 code + 1 review
  assert.ok(completed.knownCostUsd > 0, '内置费率精确计费大于 0');
  assert.match(completed.deliverySha256, /^[a-f0-9]{64}$/);
  assert.deepEqual(
    completed.stages.map((s) => s.status),
    ['passed', 'passed', 'passed', 'passed', 'passed'],
  );

  // 2. CONTRACT_DRIFT：规划阶段后契约文件被外部修改 -> 在改码前立即挂起
  mode = 'drift-test';
  const driftStart = await api('/api/pipelines', {
    sessionId,
    title: '契约漂移拦截验证',
    instruction: '验证契约漂移立即挂起',
    targetFiles: ['src/math.mjs'],
    contractPaths: ['contracts/api.json'],
    checkProfileId: 'math-check',
    planner: { channelId: 'pipe-ch', model: 'gpt-5.4' },
    coder: { channelId: 'pipe-ch', model: 'gpt-5.4' },
    reviewer: { channelId: 'pipe-ch', model: 'gpt-5.4-mini' },
  });
  assert.equal(driftStart.status, 201);
  const pausedDrift = await waitPipeline(api, driftStart.body.data.id);
  assert.equal(pausedDrift.status, 'paused');
  assert.equal(pausedDrift.reason, 'CONTRACT_DRIFT');

  // 3. BUDGET_EXCEEDED：硬预算 maxCallsBudget=2 -> 完成 plan + code + check 后在 review 前挂起
  await fs.writeFile(path.join(repo, 'contracts/api.json'), '{"op":"add","expected":5}\n', 'utf8');
  mode = 'budget-test';
  const budgetStart = await api('/api/pipelines', {
    sessionId,
    title: '预算硬上限挂起验证',
    instruction: '验证调用硬上限挂起',
    targetFiles: ['src/math.mjs'],
    contractPaths: ['contracts/api.json'],
    checkProfileId: 'math-check',
    planner: { channelId: 'pipe-ch', model: 'gpt-5.4' },
    coder: { channelId: 'pipe-ch', model: 'gpt-5.4' },
    reviewer: { channelId: 'pipe-ch', model: 'gpt-5.4-mini' },
    maxCallsBudget: 2,
  });
  assert.equal(budgetStart.status, 201);
  const pausedBudget = await waitPipeline(api, budgetStart.body.data.id);
  assert.equal(pausedBudget.status, 'paused');
  assert.equal(pausedBudget.reason, 'BUDGET_EXCEEDED');

  // 4. 批量回归评测对比（含 unknownUsage 独立统计不按 $0 混算）
  const evalRes = await api('/api/eval/run', {
    title: '双模型断言与计费对比',
    candidateA: { label: '主力模型', channelId: 'pipe-ch', model: 'eval-fast' },
    candidateB: { label: '未知用量模型', channelId: 'pipe-ch', model: 'eval-unpriced' },
    cases: [
      {
        id: 'json-case',
        prompt: '请输出 JSON 状态对象',
        mustInclude: ['porta'],
        expectJsonKeys: ['status', 'engine'],
      },
      {
        id: 'kw-case',
        prompt: '请说明网关关键指标',
        mustInclude: ['TTFT', '只读'],
      },
    ],
  });
  assert.equal(evalRes.status, 201);
  const report = evalRes.body.data;
  assert.equal(report.candidateA.passRate, 1);
  assert.equal(report.candidateA.cacheHitRatio, 0.25);
  assert.equal(report.candidateB.passRate, 0.5);
  assert.equal(report.candidateB.knownCostUsd, null);
  assert.equal(report.candidateB.unknownUsageCount, 2);

  const listEval = await api('/api/eval/runs');
  assert.equal(listEval.status, 200);
  assert.equal(listEval.body.data.length, 1);
});
