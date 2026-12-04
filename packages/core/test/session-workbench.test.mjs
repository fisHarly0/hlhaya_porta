import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { startDaemon } from '@hlhaya-porta/core';
import { channel, client, end, fixture, folder, frame, policy, post, remove, upstream, waitRun } from './util.mjs';

test('016 旧库自愈迁移、中英混合 FTS5 脱敏检索、回收站与 Purge 账本隔离、双引擎压缩与谱系对比', { timeout: 120000 }, async (t) => {
  // 1. 构造 1.0/015 形态旧 SQLite 数据库，验证启动自动补列与全量 FTS 回填
  const legacyDir = await folder();
  const legacyDbFile = path.join(legacyDir, 'legacy.sqlite');
  {
    const db = new DatabaseSync(legacyDbFile);
    db.exec(`
      CREATE TABLE sessions(
        id TEXT PRIMARY KEY, title TEXT NOT NULL, origin TEXT NOT NULL DEFAULT 'native', workspace_path TEXT,
        model TEXT NOT NULL, run_status TEXT NOT NULL DEFAULT 'idle', active_run_id TEXT,
        parent_session_id TEXT REFERENCES sessions(id), forked_from_message_id TEXT,
        deleted_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
      );
      CREATE TABLE messages(
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id), ordinal INTEGER NOT NULL,
        role TEXT NOT NULL, commit_state TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(session_id,ordinal)
      );
      CREATE TABLE message_parts(
        n INTEGER PRIMARY KEY, message_id TEXT NOT NULL REFERENCES messages(id), payload TEXT NOT NULL
      );
      CREATE TABLE compactions(
        id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id), boundary TEXT NOT NULL REFERENCES messages(id),
        summary TEXT NOT NULL, saved INTEGER, created_at TEXT NOT NULL
      );
    `);
    const sid = randomUUID(),
      m1 = randomUUID(),
      m2 = randomUUID(),
      cid = randomUUID();
    const at = '2026-12-03T10:00:00.000Z';
    db.prepare('INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(
      sid,
      '历史遗留熔断排查 switchRouting',
      'native',
      null,
      'gpt-6-astra',
      'completed',
      null,
      null,
      null,
      null,
      at,
      at,
    );
    db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?)').run(m1, sid, 1, 'user', 'committed', at);
    const fakeKey = ['sk', 'proj', 'legacysecret1234567890abcdef'].join('-');
    db.prepare('INSERT INTO message_parts(message_id,payload) VALUES(?,?)').run(
      m1,
      JSON.stringify({ type: 'text', text: `旧库正文包含密钥 ${fakeKey} 与标识符 capability_bus` }),
    );
    db.prepare('INSERT INTO messages VALUES(?,?,?,?,?,?)').run(m2, sid, 2, 'assistant', 'interrupted_partial', at);
    db.prepare('INSERT INTO message_parts(message_id,payload) VALUES(?,?)').run(
      m2,
      JSON.stringify({ type: 'text', text: '半截消息不应进全文索引 PARTIAL_NO_INDEX_TOKEN' }),
    );
    db.prepare('INSERT INTO compactions VALUES(?,?,?,?,?,?)').run(cid, sid, m1, '旧摘要内容', 42, at);
    db.close();
  }

  const upLegacy = await upstream((res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream' });
    end(res);
  });
  const tokLegacy = randomUUID();
  const daemonLegacy = await startDaemon({
    gateway: new RelayGateway([channel('a', upLegacy.url)], policy, async () => 'fixture'),
    databaseFile: legacyDbFile,
    bootToken: tokLegacy,
  });
  t.after(async () => {
    try {
      await daemonLegacy.close();
      await upLegacy.close();
    } finally {
      await remove(legacyDir);
    }
  });
  const apiLegacy = client(daemonLegacy.url, tokLegacy);

  // 中文双字词 "熔断" + 代码标识符 "capability_bus" + 驼峰拆分 "Routing" 均可命中，半截消息不命中，密钥已脱敏
  const hitCjk = await apiLegacy('/api/sessions/search?query=' + encodeURIComponent('熔断'));
  assert.equal(hitCjk.status, 200);
  assert.equal(hitCjk.data.length, 1);
  assert.equal(hitCjk.data[0].matchedIn, 'title');

  const hitIdent = await apiLegacy('/api/sessions/search?query=' + encodeURIComponent('capability_bus'));
  assert.equal(hitIdent.data.length, 1);
  assert.equal(hitIdent.data[0].matchedIn, 'message');
  assert.ok(!hitIdent.data[0].snippet.includes('legacysecret1234567890abcdef'), 'FTS 摘要不得回显明文密钥');

  const hitPartial = await apiLegacy('/api/sessions/search?query=PARTIAL_NO_INDEX_TOKEN');
  assert.equal(hitPartial.data.length, 0, 'interrupted_partial 半截消息不得进入检索');

  // 2. 新库全生命周期：置顶排序、软删隔离、Purge 账本隔离、压缩与双栏对比
  const wsRoot = await folder();
  await writeFile(path.join(wsRoot, '.record-engine-input'), '1');

  const relayPayloads = [];
  const f = await fixture(
    t,
    (res, body) => {
      relayPayloads.push(body);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(frame({ content: '回复:' + (body.messages.at(-1)?.content ?? '') }));
      res.write(
        'data: ' +
          JSON.stringify({
            choices: [{ delta: {}, finish_reason: 'stop' }],
            usage: { prompt_tokens: 30, completion_tokens: 12, total_tokens: 42 },
          }) +
          '\n\ndata: [DONE]\n\n',
      );
      res.end();
    },
    {
      trustedRoots: [wsRoot],
      codexEngine: { executable: process.execPath, model: 'fixture' },
      engineFixture: fileURLToPath(new URL('./engine-fixture.mjs', import.meta.url)),
    },
  );
  t.after(() => remove(wsRoot));

  const s1 = (await f.api('/api/sessions', post({ title: '主线架构探索', workspacePath: wsRoot }))).data;
  const s2 = (await f.api('/api/sessions', post({ title: '次要测试会话' }))).data;

  // 置顶 s1 后即使更新 s2，s1 依然排第一
  await f.api(`/api/sessions/${s1.id}/lifecycle`, post({ action: 'pin', pinned: true }));
  await f.api(`/api/sessions/${s2.id}/lifecycle`, post({ action: 'rename', title: '次要测试已改名' }));
  const ordered = (await f.api('/api/sessions')).data;
  assert.equal(ordered[0].id, s1.id);
  assert.ok(ordered[0].pinnedAt);

  // 在 s1 跑 3 轮对话
  for (const text of ['第一轮数据库事务设计', '第二轮幂等重试队列', '第三轮流式背压验证']) {
    const r = (await f.api(`/api/sessions/${s1.id}/turns`, post({ clientTurnId: randomUUID(), text }))).data.run;
    await waitRun(f.api, r.runId, 'completed');
  }

  // 从第 2 条消息分叉出 child 分支并跑 1 轮，用于对比与后续父分支 Purge 测试
  const detailBefore = (await f.api(`/api/sessions/${s1.id}`)).data;
  const msg2 = detailBefore.messages.find((m) => m.ordinal === 2);
  const child = (
    await f.api(`/api/sessions/${s1.id}/fork`, post({ fromMessageId: msg2.id, title: '激进重构试验分支' }))
  ).data;
  const childRun = (
    await f.api(`/api/sessions/${child.id}/turns`, post({ clientTurnId: randomUUID(), text: '采用无锁环形缓冲方案' }))
  ).data.run;
  await waitRun(f.api, childRun.runId, 'completed');

  // 双栏谱系对比验证
  const cmp = await f.api(`/api/sessions/compare?left=${s1.id}&right=${child.id}`);
  assert.equal(cmp.status, 200);
  assert.equal(cmp.data.commonAncestorSessionId, s1.id);
  assert.equal(cmp.data.forkOrdinal, 2);
  assert.equal(cmp.data.left.turns.length, 4); // ordinal 3,4,5,6
  assert.equal(cmp.data.right.turns.length, 2); // ordinal 3,4
  assert.equal(cmp.data.left.knownInputTokens, 60); // 分叉点后的两轮各 30

  // 压缩 s1 前两轮（截止 ordinal 4）
  const msg4 = detailBefore.messages.find((m) => m.ordinal === 4);
  const cmpOpId = randomUUID();
  const compacted = await f.api(
    `/api/sessions/${s1.id}/compact`,
    post({ upToMessageId: msg4.id, operationId: cmpOpId }),
  );
  assert.equal(compacted.status, 201);
  assert.equal(compacted.data.toOrdinal, 4);
  assert.match(compacted.data.summarySha256, /^[a-f0-9]{64}$/);
  // 幂等重放相同 operationId 返回同一记录
  const replayCompact = await f.api(
    `/api/sessions/${s1.id}/compact`,
    post({ upToMessageId: msg4.id, operationId: cmpOpId }),
  );
  assert.equal(replayCompact.data.id, compacted.data.id);

  // 原历史消息仍保留且仍可从压缩边界之前的 msg #2 分叉
  const detailAfterCompact = (await f.api(`/api/sessions/${s1.id}`)).data;
  assert.equal(detailAfterCompact.messages.length, 6);
  const forkEarly = await f.api(
    `/api/sessions/${s1.id}/fork`,
    post({ fromMessageId: msg2.id, title: '从已压缩区间再次分叉' }),
  );
  assert.equal(forkEarly.status, 201);

  // 压缩后发起第 4 轮 porta-native：上游收到的 messages 仅含压缩摘要对 + 边界后的消息，不再携带第一轮原文
  const r4 = (
    await f.api(`/api/sessions/${s1.id}/turns`, post({ clientTurnId: randomUUID(), text: '压缩后第四轮追问' }))
  ).data.run;
  await waitRun(f.api, r4.runId, 'completed');
  const lastPayload = relayPayloads.at(-1);
  assert.ok(
    lastPayload.messages[0].content.includes('[上下文压缩摘要 #1..#4'),
    '压缩后首条模型消息应为带哈希的压缩摘要',
  );
  assert.ok(
    !lastPayload.messages.some((m) => m.role === 'user' && m.content === '第一轮数据库事务设计'),
    '已压缩覆盖的早期原始用户消息不得继续原样发往上游',
  );

  // 官方 Codex 引擎受控重建验证：先跑两轮建立旧线程，压缩后第三轮必须触发 thread/start 新线程且携带压缩摘要
  const sEngine = (await f.api('/api/sessions', post({ title: 'Codex引擎压缩验证', workspacePath: wsRoot }))).data;
  const engInfo = (await f.api(`/api/sessions/${sEngine.id}/engines`)).data.engines[1];
  assert.equal(engInfo.available, true);
  for (const text of ['codex-turn-1', 'codex-turn-2']) {
    const er = (
      await f.api(
        `/api/sessions/${sEngine.id}/turns`,
        post({
          clientTurnId: randomUUID(),
          text,
          engine: 'codex-app-server',
          billingFingerprint: engInfo.billingFingerprint,
        }),
      )
    ).data.run;
    await waitRun(f.api, er.runId, 'completed');
  }
  const logBefore = await readFile(path.join(wsRoot, '.engine-test-log'), 'utf8');
  assert.deepEqual(
    logBefore.trim().split('\n').filter((l) => l.startsWith('thread/')),
    ['thread/start', 'thread/resume'],
  );

  await f.api(`/api/sessions/${sEngine.id}/compact`, post({ customSummary: 'Codex 压缩检查点摘要' }));
  const er3 = (
    await f.api(
      `/api/sessions/${sEngine.id}/turns`,
      post({
        clientTurnId: randomUUID(),
        text: 'codex-turn-after-compact',
        engine: 'codex-app-server',
        billingFingerprint: engInfo.billingFingerprint,
      }),
    )
  ).data.run;
  await waitRun(f.api, er3.runId, 'completed');
  const logAfter = await readFile(path.join(wsRoot, '.engine-test-log'), 'utf8');
  assert.deepEqual(
    logAfter.trim().split('\n').filter((l) => l.startsWith('thread/')),
    ['thread/start', 'thread/resume', 'thread/start'],
    '压缩后官方 Codex 引擎不得继续向旧线程裸追加，必须重建新线程',
  );
  const engineInput = await readFile(path.join(wsRoot, '.last-engine-input'), 'utf8');
  assert.match(engineInput, /\[上下文压缩摘要 #1\.\.#/);
  assert.match(engineInput, /Codex 压缩检查点摘要/);
  assert.match(engineInput, /codex-turn-after-compact$/);

  // 软删与 Purge 验证：未进回收站禁止直接 Purge；软删后从列表与搜索消失；Purge 后保留累计 usage 与子分支谱系
  const usageBeforePurge = (await f.api('/api/insights/usage')).data.totalAttempts;
  assert.ok(usageBeforePurge >= 5);
  assert.equal(
    (await f.api(`/api/sessions/${s1.id}/lifecycle`, post({ action: 'purge' }))).error.code,
    'MUST_TRASH_BEFORE_PURGE',
  );
  await f.api(`/api/sessions/${s1.id}/lifecycle`, post({ action: 'trash' }));
  assert.equal((await f.api('/api/sessions/search?query=' + encodeURIComponent('流式背压'))).data.length, 0);
  assert.equal((await f.api('/api/sessions/trash')).data.some((x) => x.id === s1.id), true);

  // 恢复后再次可见可搜（用户消息与助手回显两条已提交消息均命中）
  await f.api(`/api/sessions/${s1.id}/lifecycle`, post({ action: 'restore' }));
  assert.equal((await f.api('/api/sessions/search?query=' + encodeURIComponent('流式背压'))).data.length, 2);

  // 再次移入回收站并彻底 Purge
  await f.api(`/api/sessions/${s1.id}/lifecycle`, post({ action: 'trash' }));
  const purged = await f.api(`/api/sessions/${s1.id}/lifecycle`, post({ action: 'purge' }));
  assert.equal(purged.status, 200);
  assert.equal(purged.data.deleted, true);
  assert.equal((await f.api(`/api/sessions/${s1.id}`)).status, 404);

  // 子分支仍正常存活且 usage 累计计数未减少
  const childStillOk = await f.api(`/api/sessions/${child.id}`);
  assert.equal(childStillOk.status, 200);
  const usageAfterPurge = (await f.api('/api/insights/usage')).data.totalAttempts;
  assert.equal(usageAfterPurge, usageBeforePurge, 'Purge 会话不得抹除已结算的 usage_logs 计费账本');
});
