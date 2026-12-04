import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { startDaemon } from '@hlhaya-porta/core';
import { folder, remove, waitRun } from './util.mjs';

function makeDeterministicVector(text) {
  const s = String(text);
  // 4-dim semantic vector: [gateway_routing, sandbox_security, billing_budget, client_secret]
  return [
    /路由|熔断|gateway|failover|中枢/i.test(s) ? 0.95 : 0.05,
    /沙盒|隔离|csp|sandbox/i.test(s) ? 0.95 : 0.05,
    /预算|计费|budget/i.test(s) ? 0.95 : 0.05,
    /客户专属协议|甲乙双方|验收条款/i.test(s) ? 0.95 : 0.05,
  ];
}

test('021 Core：本地混合知识库增量同步零重复请求、BM25+Embedding 余弦重排、客户仓硬隔离与对话证言落库', async (t) => {
  const dir = await folder();
  const personalRepo = path.join(dir, 'personal');
  const clientRepo = path.join(dir, 'client');
  await fs.mkdir(path.join(personalRepo, 'docs'), { recursive: true });
  await fs.mkdir(path.join(clientRepo, 'docs'), { recursive: true });

  const fakeKey = 'sk' + '-proj-' + '1234567890abcdefghijklmnop';
  await fs.writeFile(
    path.join(personalRepo, 'docs/architecture.md'),
    `# 核心中枢架构\n第二行导语。\n\n## 多级熔断与故障转移\n当主渠道超时或返回 503 时，自动切换备用渠道。\n敏感测试串 ${fakeKey} 绝不可外泄。\n`,
    'utf8',
  );
  await fs.writeFile(
    path.join(personalRepo, 'docs/sandbox.md'),
    '# 预览隔离策略\n所有 HTML 产物必须运行在无同源权限的空 sandbox 中。\n',
    'utf8',
  );
  await fs.writeFile(
    path.join(clientRepo, 'docs/contract.md'),
    '# 客户专属协议\n甲乙双方约定私有部署验收条款与交付物密级。\n',
    'utf8',
  );

  const embedRequests = [];
  const chatRequests = [];
  const mockServer = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (req.url === '/v1/embeddings') {
      embedRequests.push(body);
      const inputs = Array.isArray(body.input) ? body.input : [body.input];
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          data: inputs.map((txt, index) => ({
            index,
            embedding: makeDeterministicVector(txt),
          })),
        }),
      );
      return;
    }
    chatRequests.push(body);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(
      'data: {"choices":[{"delta":{"content":"已根据知识库完成解答。"},"finish_reason":null}]}\n\n' +
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":40,"completion_tokens":12}}\n\n' +
        'data: [DONE]\n\n',
    );
  });
  mockServer.listen(0, '127.0.0.1');
  await once(mockServer, 'listening');
  let daemon;
  t.after(async () => {
    try {
      await daemon?.close();
    } finally {
      mockServer.closeAllConnections();
      mockServer.close();
      await remove(dir);
    }
  });
  const origin = `http://127.0.0.1:${mockServer.address().port}`;

  const token = randomUUID();
  const gateway = new RelayGateway(
    [
      {
        id: 'local-rag',
        name: 'Local Hybrid Mock',
        protocol: 'openai-chat',
        baseUrl: origin,
        credentialRef: 'local-no-key',
        noKey: true,
        enabled: true,
        priority: 1,
        supportedModels: ['gpt-6-astra', 'bge-m3-local'],
      },
    ],
    {
      mode: 'failover',
      primaryChannelId: 'local-rag',
      failoverQueue: ['local-rag'],
      maxAttempts: 1,
      retryOnStatusCodes: [],
      circuitBreaker: { failureThreshold: 3, cooldownMs: 500, halfOpenMaxCalls: 1 },
    },
    async () => undefined,
  );

  daemon = await startDaemon({
    databaseFile: path.join(dir, 'vault.sqlite'),
    bootToken: token,
    gateway,
    trustedRoots: [personalRepo, clientRepo],
    workspacePolicies: [{ root: clientRepo, clientProjectIsolated: true }],
  });

  const api = async (p, body) => {
    const r = await fetch(daemon.url + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'X-Porta-Token': token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, ...(await r.json()) };
  };

  const personalSess = (await api('/api/sessions', { title: '个人仓', workspacePath: personalRepo })).data;
  const clientSess = (await api('/api/sessions', { title: '客户仓', workspacePath: clientRepo })).data;

  // 1. Pure BM25 mode first (zero embedding calls)
  const syncBm25 = await api('/api/knowledge/sync', { sessionId: personalSess.id });
  assert.equal(syncBm25.status, 200);
  assert.equal(syncBm25.data.updatedFiles, 2);
  assert.equal(embedRequests.length, 0);

  const bm25Res = await api('/api/knowledge/query', {
    sessionId: personalSess.id,
    query: '故障转移 备用渠道',
  });
  assert.equal(bm25Res.data.modeUsed, 'bm25');
  assert.equal(bm25Res.data.hits[0].relativePath, 'docs/architecture.md');
  assert.equal(bm25Res.data.hits[0].startLine, 4);
  assert.ok(!bm25Res.data.hits[0].snippet.includes(fakeKey));

  // 2. Bind Embedding channel & run sync -> verify redaction & incremental 0-duplicate requests
  await api('/api/knowledge/config', {
    sessionId: personalSess.id,
    folders: ['docs'],
    embedChannelId: 'local-rag',
    embedModel: 'bge-m3-local',
  });
  const syncHybrid1 = await api('/api/knowledge/sync', { sessionId: personalSess.id });
  assert.equal(syncHybrid1.data.updatedFiles, 2);
  assert.ok(syncHybrid1.data.embeddedChunks >= 2);
  const callsAfterFirst = embedRequests.length;
  assert.equal(callsAfterFirst, 2);
  assert.ok(
    !JSON.stringify(embedRequests).includes(fakeKey),
    '发送至 Embedding 的分块必须已完成敏感凭据脱敏',
  );

  // Second sync without file changes -> 0 new embedding HTTP calls!
  const syncHybrid2 = await api('/api/knowledge/sync', { sessionId: personalSess.id });
  assert.equal(syncHybrid2.data.updatedFiles, 0);
  assert.equal(syncHybrid2.data.unchangedFiles, 2);
  assert.equal(embedRequests.length, callsAfterFirst);

  // Semantic query with zero exact keyword overlap ('gateway failover') hits architecture.md via vector cosine!
  const hybridQuery = await api('/api/knowledge/query', {
    sessionId: personalSess.id,
    query: 'gateway failover strategy',
  });
  assert.equal(hybridQuery.data.modeUsed, 'hybrid');
  assert.equal(hybridQuery.data.hits[0].relativePath, 'docs/architecture.md');
  assert.ok(hybridQuery.data.hits[0].vectorScore > 0.8);

  // 3. Client isolated repo hard isolation check
  const clientState = await api('/api/knowledge/state?sessionId=' + clientSess.id);
  assert.equal(clientState.data.config.clientProjectIsolated, true);
  await api('/api/knowledge/sync', { sessionId: clientSess.id });

  const leakToClient = await api('/api/knowledge/query', {
    sessionId: clientSess.id,
    query: '故障转移 备用渠道',
  });
  assert.equal(leakToClient.data.hits.length, 0, '客户隔离仓绝不能检索到个人仓分块');

  const leakToPersonal = await api('/api/knowledge/query', {
    sessionId: personalSess.id,
    query: '客户专属协议 验收条款',
  });
  // Even with vector mode, personal repo chunks do not contain client contract!
  assert.ok(
    leakToPersonal.data.hits.every((h) => !h.relativePath.includes('contract.md')),
    '个人仓绝不能串入客户隔离仓文档',
  );

  // 4. Turn with useKnowledgeVault: true -> injects evidence & persists citations on assistant message
  const turn = await api(`/api/sessions/${personalSess.id}/turns`, {
    clientTurnId: randomUUID(),
    text: '请解释我们的多级熔断与故障转移机制',
    model: 'gpt-6-astra',
    useKnowledgeVault: true,
  });
  assert.equal(turn.status, 201);
  await waitRun(api, turn.data.run.runId, 'completed');
  assert.ok(JSON.stringify(chatRequests[0]).includes('docs/architecture.md:4-'));

  const detail = await api('/api/sessions/' + personalSess.id);
  const assistantMsg = detail.data.messages.find((m) => m.role === 'assistant');
  assert.ok(assistantMsg.knowledgeCitations?.length >= 1);
  assert.equal(assistantMsg.knowledgeCitations[0].relativePath, 'docs/architecture.md');
});
