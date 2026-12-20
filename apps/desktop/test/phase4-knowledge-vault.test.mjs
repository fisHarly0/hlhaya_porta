import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { git } from './file-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

function vecFor(text) {
  const s = String(text);
  return [
    /熔断|备用渠道|架构/i.test(s) ? 0.96 : 0.04,
    /界面|纸张|主题/i.test(s) ? 0.96 : 0.04,
    /甲乙|验收密级/i.test(s) ? 0.96 : 0.04,
    0.1,
  ];
}

test(
  '021 正式窗口：本地混合知识库增量同步零重复 Embedding、BM25+向量重排、客户仓零串仓与点击引用证言跳转源码行',
  { skip: process.platform !== 'win32', timeout: 240000 },
  async (t) => {
    const base = resolveTestRoot("tests");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'vault-021-'));
    const personalRepo = path.join(dir, 'personal');
    const clientRepo = path.join(dir, 'client');
    t.after(() => fs.rm(dir, { force: true, recursive: true, maxRetries: 8, retryDelay: 200 }));

    await fs.mkdir(path.join(personalRepo, 'docs'), { recursive: true });
    await fs.mkdir(path.join(clientRepo, 'docs'), { recursive: true });
    await fs.mkdir(path.join(dir, 'electron-user'), { recursive: true });

    await fs.writeFile(
      path.join(personalRepo, 'docs/architecture.md'),
      '# 系统总体规范\n导言段落。\n\n## 多级熔断与备用渠道\n当上游超时达到阈值时自动切换备用渠道恢复响应。\n',
      'utf8',
    );
    await fs.writeFile(
      path.join(personalRepo, 'docs/ui-rules.md'),
      '# 界面留白规范\n默认采用暖白纸张色并保持主视图呼吸感。\n',
      'utf8',
    );
    git(personalRepo, 'init', '-b', 'main');
    git(personalRepo, 'add', '.');
    git(personalRepo, 'commit', '-m', 'Init personal docs');

    await fs.writeFile(
      path.join(clientRepo, 'docs/client-spec.md'),
      '# 客户交付契约\n私有甲乙验收密级与驻场隔离规范。\n',
      'utf8',
    );
    git(clientRepo, 'init', '-b', 'main');
    git(clientRepo, 'add', '.');
    git(clientRepo, 'commit', '-m', 'Init client docs');

    const embedCalls = [];
    const chatCalls = [];
    const upstream = createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      if (req.url === '/v1/embeddings') {
        embedCalls.push(body);
        const inputs = Array.isArray(body.input) ? body.input : [body.input];
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            data: inputs.map((txt, index) => ({ index, embedding: vecFor(txt) })),
          }),
        );
        return;
      }
      chatCalls.push(body);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        'data: {"choices":[{"delta":{"content":"根据架构规范，达到阈值时自动切换备用渠道。"},"finish_reason":null}]}\n\n' +
          'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":52,"completion_tokens":18}}\n\n' +
          'data: [DONE]\n\n',
      );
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
        trustedRoots: [personalRepo, clientRepo],
        workspacePolicies: [{ root: clientRepo, clientProjectIsolated: true }],
        channels: [
          {
            id: 'rag-up',
            name: 'Local Hybrid Fixture',
            protocol: 'openai-chat',
            baseUrl: origin,
            credentialRef: 'local-no-key',
            noKey: true,
            enabled: true,
            priority: 1,
            supportedModels: ['gpt-6-astra', 'bge-m3-local'],
          },
        ],
        policy: {
          mode: 'failover',
          primaryChannelId: 'rag-up',
          failoverQueue: ['rag-up'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 3, cooldownMs: 200, halfOpenMaxCalls: 1 },
        },
      }),
      'utf8',
    );

    const { pids } = await runTestElectron(dir, 'phase4-knowledge-vault', 'KNOWLEDGE_VAULT_WINDOW_PASS');
    t.diagnostic('021 实窗已退出 PID ' + pids.join(', '));

    // Verify 2 doc embedding requests during 1st sync + 0 during 2nd sync + 2 query embeddings (1 in UI search, 1 in chat turn) = 4 total
    assert.equal(embedCalls.length, 4, '第二次无改动增量同步零重复 Embedding 请求');
    assert.equal(chatCalls.length, 1);
    assert.ok(
      JSON.stringify(chatCalls[0]).includes('docs/architecture.md:4-'),
      '对话回合自动注入 Top-K 知识库片段与精确行号',
    );
  },
);
