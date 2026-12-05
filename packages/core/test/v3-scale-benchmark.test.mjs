import assert from 'node:assert/strict';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import {
  applyCanvasOpsPure,
  evaluateLorebook,
  Store,
} from '../dist/index.js';
import { folder, remove } from './util.mjs';

test('031 Benchmark：1.2万消息 FTS5 <50ms、800节点画布事务 <16ms、5200条缓存省钱聚合 <80ms、120词条递归世界书 <10ms', async (t) => {
  const dir = await folder();

  // 1. 120 会话 + 12,000 条消息：会话分页与 FTS5 全文检索 < 50ms
  const store = new Store(path.join(dir, 'bench-v3.sqlite'));
  t.after(async () => {
    store.close();
    await remove(dir);
  });
  const rawDb = store.rawDb();

  rawDb.exec('BEGIN IMMEDIATE');
  const insSession = rawDb.prepare(
    `INSERT INTO sessions (id, title, origin, model, run_status, created_at, updated_at)
     VALUES (?, ?, 'native', 'gpt-5.4', 'idle', ?, ?)`,
  );
  const insMsg = rawDb.prepare(
    `INSERT INTO messages (id, session_id, ordinal, role, commit_state, created_at)
     VALUES (?, ?, ?, ?, 'committed', ?)`,
  );
  const insFts = rawDb.prepare(
    `INSERT INTO session_fts (session_id, message_id, kind, raw_text, tokens) VALUES (?, ?, 'message', ?, ?)`,
  );
  const nowIso = new Date().toISOString();
  for (let s = 0; s < 120; s++) {
    const sid = `00000000-0000-4000-8000-${String(s).padStart(12, '0')}`;
    insSession.run(sid, `压测会话 #${s}`, nowIso, nowIso);
    for (let m = 1; m <= 100; m++) {
      const mid = `10000000-0000-4000-8000-${String(s * 100 + m).padStart(12, '0')}`;
      const body =
        s === 77 && m === 42
          ? '架构决断关键词 HYPERFRAMES_ZERO_DRIFT_NEEDLE 已锁定'
          : `常规对话载荷段落 ${s}-${m} 用于模拟真实长会话索引规模`;
      insMsg.run(mid, sid, m, m % 2 === 1 ? 'user' : 'assistant', nowIso);
      insFts.run(sid, mid, body, body.toLowerCase());
    }
  }
  rawDb.exec('COMMIT');

  const tFts0 = performance.now();
  const pagedSessions = store.sessions();
  const hits = store.workbench.fts.search('HYPERFRAMES_ZERO_DRIFT_NEEDLE', 20);
  const ftsMs = performance.now() - tFts0;
  assert.equal(pagedSessions.length, 120);
  assert.equal(hits.length, 1);
  assert.ok(ftsMs < 50, `1.2万条消息 FTS5 检索耗时 ${ftsMs.toFixed(2)}ms 超出 50ms 门禁`);

  // 2. 800 节点 + 20 分组 + 1,000 连线：applyCanvasOpsPure 批量移动 < 16ms
  const nodes = [];
  const edges = [];
  for (let g = 0; g < 20; g++) {
    nodes.push({
      id: `grp-${g}`,
      kind: 'group',
      x: (g % 5) * 600,
      y: Math.floor(g / 5) * 500,
      width: 520,
      height: 420,
      zIndex: g,
      locked: false,
      label: `分组 ${g}`,
      data: {},
    });
  }
  for (let i = 0; i < 800; i++) {
    nodes.push({
      id: `node-${i}`,
      kind: i % 2 === 0 ? 'image-card' : 'text-card',
      x: (i % 40) * 180,
      y: Math.floor(i / 40) * 160,
      width: 160,
      height: 120,
      zIndex: 20 + i,
      parentId: `grp-${i % 20}`,
      locked: false,
      label: `Node ${i}`,
      data: { prompt: `Prompt ${i}` },
    });
  }
  for (let e = 0; e < 1000; e++) {
    edges.push({
      id: `edge-${e}`,
      sourceNodeId: `node-${e % 800}`,
      sourcePort: 'image',
      targetNodeId: `node-${(e * 7 + 3) % 800}`,
      targetPort: 'image',
    });
  }
  const doc = {
    workspaceId: 'ws-bench',
    viewport: { panX: 0, panY: 0, zoom: 1 },
    revision: 1,
    nodes,
    edges,
    updatedAt: nowIso,
  };
  const moveItems = Array.from({ length: 40 }, (_, k) => ({
    id: `node-${k}`,
    x: k * 180 + 24,
    y: 48,
  }));
  // 预热一次 JIT 后测量稳定单帧移动耗时
  applyCanvasOpsPure(doc, [{ type: 'move_nodes', moves: moveItems }]);
  const tCanvas0 = performance.now();
  const applied = applyCanvasOpsPure(doc, [{ type: 'move_nodes', moves: moveItems }]);
  const canvasMs = performance.now() - tCanvas0;
  assert.equal(applied.nextDoc.nodes.find((n) => n.id === 'node-0')?.x, 24);
  assert.ok(canvasMs < 16, `800节点画布单帧移动事务耗时 ${canvasMs.toFixed(2)}ms 超出 16ms 门禁`);

  // 3. 5,200 条 usage_logs：90天缓存命中省钱热力聚合 < 80ms
  rawDb.exec('BEGIN IMMEDIATE');
  const insUsage = rawDb.prepare(
    `INSERT INTO usage_logs (request_id, attempt, run_id, channel_id, payload) VALUES (?, 1, NULL, 'ch-main', ?)`,
  );
  const baseMs = Date.now() - 85 * 86400_000;
  for (let u = 0; u < 5200; u++) {
    const createdAt = new Date(baseMs + (u % 85) * 86400_000 + u * 100).toISOString();
    insUsage.run(
      `req-bench-${u}`,
      JSON.stringify({
        requestId: `req-bench-${u}`,
        attempt: 1,
        channelId: 'ch-main',
        protocol: 'openai-chat',
        upstreamModel: 'gpt-5.4',
        reportedModel: 'gpt-5.4',
        status: 'succeeded',
        dispatched: true,
        outputStarted: true,
        ttftMs: 180,
        latencyMs: 620,
        createdAt,
        usage: {
          usageKnown: true,
          inputTokens: 2000,
          cachedInputTokens: 1500,
          outputTokens: 300,
        },
      }),
    );
  }
  rawDb.exec('COMMIT');

  const tUsage0 = performance.now();
  const savings = store.usage.cacheSavings(90);
  const usageMs = performance.now() - tUsage0;
  assert.equal(savings.totalCalls, 5200);
  assert.ok(savings.totalSavedUsd > 10, `累计省钱估算应大于 $10，实测 ${savings.totalSavedUsd}`);
  assert.ok(usageMs < 80, `5200条计费热力聚合耗时 ${usageMs.toFixed(2)}ms 超出 80ms 门禁`);

  // 4. 120 条词条（含 40 条安全正则 + 互引环）：单轮高阶世界书扫描 < 10ms
  const loreEntries = Array.from({ length: 120 }, (_, idx) => ({
    id: `lore-${idx}`,
    personaId: 'p-bench',
    title: `设定词条 ${idx}`,
    keywords:
      idx < 40
        ? `/星门第${idx}扇区|古遗迹_${idx}/i`
        : idx === 50
          ? '深空信标_50'
          : idx === 51
            ? '共振晶核_51'
            : `冷门词条_${idx}`,
    content:
      idx === 50
        ? '深空信标内部嵌有共振晶核_51，不可强行拆解。'
        : idx === 51
          ? '共振晶核与深空信标_50形成双向闭环力场。'
          : `常规设定描述段落编号 ${idx}。`,
    constant: idx < 3,
    enabled: true,
    recursive: idx === 50 || idx === 51,
    position: idx % 3 === 0 ? 'at_depth' : 'before_char',
    depth: 3,
    priorityOrder: idx,
  }));

  evaluateLorebook({
    messages: [{ role: 'user', text: '探索星门第12扇区并检查深空信标_50' }],
    entries: loreEntries,
    tokenBudget: 2048,
  });
  const tLore0 = performance.now();
  const loreOut = evaluateLorebook({
    messages: [{ role: 'user', text: '探索星门第12扇区并检查深空信标_50' }],
    entries: loreEntries,
    tokenBudget: 2048,
  });
  const loreMs = performance.now() - tLore0;
  assert.ok(loreOut.matchedEntryIds.includes('lore-12'));
  assert.ok(loreOut.matchedEntryIds.includes('lore-50'));
  assert.ok(loreOut.matchedEntryIds.includes('lore-51'));
  assert.ok(loreMs < 10, `120条递归世界书扫描耗时 ${loreMs.toFixed(2)}ms 超出 10ms 门禁`);

  t.diagnostic(
    `v3-scale-benchmark 实测: FTS5=${ftsMs.toFixed(2)}ms, Canvas800=${canvasMs.toFixed(2)}ms, CacheHeatmap5200=${usageMs.toFixed(2)}ms, Lorebook120=${loreMs.toFixed(2)}ms`,
  );
});
