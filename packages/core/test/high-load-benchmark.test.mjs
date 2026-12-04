import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { randomUUID } from 'node:crypto';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { Store, startDaemon } from '@hlhaya-porta/core';
import { folder, remove } from './util.mjs';

test('024 Core 高负载基准压测：620 条会话消息、1020 个 Git 提交、5200 条遥测台账与 2100 个知识库分块检索耗时达标', async (t) => {
  const dir = await folder();
  const repo = path.join(dir, 'heavy-repo');
  await fs.mkdir(path.join(repo, 'docs'), { recursive: true });

  // 1. 使用 git fast-import 极速生成 1,020 个真实 Git 提交节点
  execFileSync('git', ['-C', repo, 'init', '-b', 'main'], { stdio: 'pipe', windowsHide: true });
  const streamChunks = [];
  for (let i = 1; i <= 1020; i++) {
    const content = `export const STEP = ${i};\n`;
    const byteLen = Buffer.byteLength(content, 'utf8');
    streamChunks.push(
      `commit refs/heads/main\n` +
        `mark :${i}\n` +
        `committer Bench <bench@porta.local> ${1700000000 + i} +0000\n` +
        `data ${Buffer.byteLength(`commit-${i}`)}\ncommit-${i}\n` +
        (i > 1 ? `from :${i - 1}\n` : '') +
        `M 100644 inline src/step.ts\n` +
        `data ${byteLen}\n${content}\n`,
    );
  }
  streamChunks.push('done\n');
  execFileSync('git', ['-C', repo, 'fast-import', '--quiet'], {
    input: streamChunks.join(''),
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  execFileSync('git', ['-C', repo, 'checkout', '-f', 'main'], { stdio: 'pipe', windowsHide: true });

  // 生成包含 2,100+ 标题段落的知识库 Markdown 文档集（22 个文件 x 96 节 = 2,112 块）
  for (let f = 1; f <= 22; f++) {
    const sections = [];
    for (let s = 1; s <= 96; s++) {
      const special =
        f === 11 && s === 48
          ? '核心高负载锚点词：零卡顿复合索引架构与确定性窗口渲染验证。'
          : `常规技术规格条目 F${f}-S${s}，描述回环协议与本地状态持久化细节。`;
      sections.push(`## 模块规范 ${f}.${s}\n${special}\n`);
    }
    await fs.writeFile(path.join(repo, `docs/spec-${f}.md`), sections.join('\n'), 'utf8');
  }

  const dbFile = path.join(dir, 'core.sqlite');

  // 2. 预灌注 620 条消息与 5,200 条遥测记录（单事务批量写入）
  let heavySessionId = '';
  {
    const seedStore = new Store(dbFile);
    const created = seedStore.create('千级消息压测会话', 'gpt-5.4', repo);
    heavySessionId = created.id;
    const db = seedStore.rawDb();
    const baseTs = Date.now() - 3600_000;

    seedStore.write(() => {
      const insMsg = db.prepare('INSERT INTO messages VALUES(?, ?, ?, ?, ?, ?)');
      const insPart = db.prepare('INSERT INTO message_parts(message_id, payload) VALUES(?, ?)');
      for (let m = 1; m <= 620; m++) {
        const mid = randomUUID();
        const role = m % 2 === 1 ? 'user' : 'assistant';
        const txt =
          m === 305
            ? '历史中段检索靶点：千级会话窗口化按需展开定位成功'
            : `压测回合消息 #${m}：验证大数据量下序列化与全文索引吞吐。`;
        insMsg.run(mid, heavySessionId, m, role, 'committed', new Date(baseTs + m * 1000).toISOString());
        insPart.run(mid, JSON.stringify({ type: 'text', text: txt }));
        seedStore.workbench.fts.indexMessage(heavySessionId, mid);
      }

      const insUsage = db.prepare('INSERT INTO usage_logs VALUES(?, ?, NULL, ?, ?)');
      for (let u = 1; u <= 5200; u++) {
        const reqId = `bench-req-${u}`;
        const ch = u % 2 === 0 ? 'ch-alpha' : 'ch-beta';
        const payload = {
          requestId: reqId,
          attempt: 1,
          channelId: ch,
          protocol: 'openai-chat',
          requestedModel: 'gpt-5.4',
          upstreamModel: 'gpt-5.4',
          dispatched: true,
          outputStarted: true,
          status: 'succeeded',
          latencyMs: 120 + (u % 50),
          ttftMs: 40 + (u % 20),
          role: u % 3 === 0 ? 'reviewer' : 'planner',
          usage: { usageKnown: true, inputTokens: 200, outputTokens: 80, cachedInputTokens: 100 },
          createdAt: new Date(baseTs + u * 500).toISOString(),
        };
        insUsage.run(reqId, 1, ch, JSON.stringify(payload));
      }
    });
    seedStore.close();
  }

  const gateway = new RelayGateway(
    [],
    {
      mode: 'failover',
      failoverQueue: [],
      retryOnStatusCodes: [],
      maxAttempts: 1,
      circuitBreaker: { failureThreshold: 3, cooldownMs: 500, halfOpenMaxCalls: 1 },
    },
    async () => null,
  );
  const token = 'bench-token-' + randomUUID();
  const daemon = await startDaemon({
    databaseFile: dbFile,
    bootToken: token,
    gateway,
    trustedRoots: [repo],
  });

  t.after(async () => {
    await daemon.close();
    await remove(dir);
  });

  async function api(p, body) {
    const res = await fetch(daemon.url + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, ...(await res.json()) };
  }

  // A. 620 条消息会话读取与 FTS5 检索耗时断言
  const tMsg0 = performance.now();
  const detail = await api(`/api/sessions/${heavySessionId}`);
  const msgReadMs = performance.now() - tMsg0;
  assert.equal(detail.status, 200);
  assert.equal(detail.data.messages.length, 620);
  assert.ok(msgReadMs < 1500, `620 条消息读取耗时超标: ${msgReadMs.toFixed(1)}ms`);

  const tFts0 = performance.now();
  const ftsHits = await api('/api/sessions/search?query=' + encodeURIComponent('千级会话窗口化按需展开') + '&limit=10');
  const ftsMs = performance.now() - tFts0;
  assert.equal(ftsHits.status, 200);
  assert.equal(ftsHits.data.length, 1);
  assert.ok(ftsMs < 800, `会话 FTS5 全文检索耗时超标: ${ftsMs.toFixed(1)}ms`);

  // B. 1,020 个 Git 提交分页读取耗时断言
  const tGit0 = performance.now();
  const page1 = await api(`/api/sessions/${heavySessionId}/git/history?limit=50`);
  assert.equal(page1.status, 200);
  assert.equal(page1.data.nodes.length, 50);
  assert.ok(page1.data.nextCursor);
  const page2 = await api(
    `/api/sessions/${heavySessionId}/git/history?limit=50&cursor=${encodeURIComponent(page1.data.nextCursor)}`,
  );
  const gitMs = performance.now() - tGit0;
  assert.equal(page2.status, 200);
  assert.equal(page2.data.nodes.length, 50);
  assert.ok(gitMs < 3500, `1020 提交双页游标读取耗时超标: ${gitMs.toFixed(1)}ms`);

  // C. 5,200 条遥测台账聚合统计耗时断言（依赖 idx_usage_created 复合索引）
  const tUsage0 = performance.now();
  const usageRes = await api('/api/insights/usage?hours=24');
  const usageMs = performance.now() - tUsage0;
  assert.equal(usageRes.status, 200);
  assert.equal(usageRes.data.totalAttempts, 5200);
  assert.equal(usageRes.data.attempts.length, 200, '明细列表自动截断保护前 200 条');
  assert.ok(usageMs < 1200, `5200 条遥测聚合耗时超标: ${usageMs.toFixed(1)}ms`);

  // D. 2,112 个知识库分块同步与检索耗时断言
  const syncRes = await api('/api/knowledge/sync', { sessionId: heavySessionId });
  assert.equal(syncRes.status, 200);
  assert.ok(syncRes.data.totalChunks >= 2000, `知识库分块总数应 >= 2000，实测 ${syncRes.data.totalChunks}`);

  const tRag0 = performance.now();
  const ragRes = await api('/api/knowledge/query', {
    sessionId: heavySessionId,
    query: '零卡顿复合索引架构 窗口渲染',
    topK: 5,
  });
  const ragMs = performance.now() - tRag0;
  assert.equal(ragRes.status, 200);
  assert.equal(ragRes.data.hits[0]?.relativePath, 'docs/spec-11.md');
  assert.ok(ragMs < 800, `2100+ 分块 BM25 检索耗时超标: ${ragMs.toFixed(1)}ms`);

  t.diagnostic(
    `024 压测耗时：620消息=${msgReadMs.toFixed(1)}ms, FTS=${ftsMs.toFixed(1)}ms, 1020提交双页=${gitMs.toFixed(1)}ms, 5200遥测=${usageMs.toFixed(1)}ms, ${syncRes.data.totalChunks}知识块检索=${ragMs.toFixed(1)}ms`,
  );
});
