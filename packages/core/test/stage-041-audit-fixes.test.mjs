import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { ArenaService } from '../dist/arena-service.js';
import { schema } from '../dist/schema.js';
import { UsageLedger } from '../dist/usage-ledger.js';

test('041 Core：流式 iterate O(1) 内存 cacheSavings 精度/耗时、未知模型零虚构费用与 ArenaService 销毁快照零计时器泄漏', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(schema);

  const ledger = new UsageLedger(db);
  const insert = db.prepare(
    'INSERT INTO usage_logs(request_id, attempt, run_id, channel_id, payload) VALUES(?, 1, NULL, ?, ?)',
  );
  const createdAt = new Date().toISOString();

  // 插入 2000 条已知模型 (gpt-5.4) 与 1000 条未定价本地模型 (local-qwen-free)
  db.exec('BEGIN');
  for (let i = 0; i < 2000; i++) {
    insert.run(
      `priced-${i}`,
      'ch-openai',
      JSON.stringify({
        requestId: `priced-${i}`,
        attempt: 1,
        channelId: 'ch-openai',
        protocol: 'openai-chat',
        upstreamModel: 'gpt-5.4',
        reportedModel: 'gpt-5.4',
        status: 'succeeded',
        dispatched: true,
        outputStarted: true,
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
  for (let i = 0; i < 1000; i++) {
    insert.run(
      `free-${i}`,
      'ch-local',
      JSON.stringify({
        requestId: `free-${i}`,
        attempt: 1,
        channelId: 'ch-local',
        protocol: 'openai-chat',
        upstreamModel: 'local-qwen-free',
        reportedModel: 'local-qwen-free',
        status: 'succeeded',
        dispatched: true,
        outputStarted: true,
        createdAt,
        usage: {
          usageKnown: true,
          inputTokens: 4000,
          cachedInputTokens: 2000,
          outputTokens: 500,
        },
      }),
    );
  }
  db.exec('COMMIT');

  const t0 = performance.now();
  const savings = ledger.cacheSavings(30);
  const elapsedMs = performance.now() - t0;

  assert.equal(savings.totalCalls, 3000);
  assert.ok(elapsedMs < 50, `流式 iterate cacheSavings 3000 条应远快于 50ms，实测 ${elapsedMs.toFixed(2)}ms`);

  // 验证未定价本地模型仅统计调用次数和 token，不虚构 gpt-5.4 美元节省额（2000 条 gpt-5.4 应精确计价）
  // 2000 条 * ((500*2.5 + 1500*0.25 + 300*15)/1e6) = 2000 * 0.006125 = $12.25
  assert.ok(Math.abs(savings.totalActualCostUsd - 12.25) < 0.01, `actual=${savings.totalActualCostUsd}`);
  // 2000 条 * (1500 * (2.5 - 0.25) / 1e6) = 2000 * 0.003375 = $6.75
  assert.ok(Math.abs(savings.totalSavedUsd - 6.75) < 0.01, `saved=${savings.totalSavedUsd}`);

  // 测试仅含未知模型时不产生虚构 USD 金额
  const freeOnlyDb = new DatabaseSync(':memory:');
  freeOnlyDb.exec(schema);
  freeOnlyDb
    .prepare('INSERT INTO usage_logs(request_id, attempt, run_id, channel_id, payload) VALUES(?, 1, NULL, ?, ?)')
    .run(
      'only-free',
      'ch-local',
      JSON.stringify({
        requestId: 'only-free',
        attempt: 1,
        channelId: 'ch-local',
        protocol: 'openai-chat',
        upstreamModel: 'local-llama3',
        status: 'succeeded',
        dispatched: true,
        createdAt,
        usage: { usageKnown: true, inputTokens: 1000, cachedInputTokens: 800, outputTokens: 200 },
      }),
    );
  const freeSavings = new UsageLedger(freeOnlyDb).cacheSavings(7);
  assert.equal(freeSavings.totalActualCostUsd, 0);
  assert.equal(freeSavings.totalSavedUsd, 0);

  // 验证 ArenaService.subscribeGroup 在初始快照超出高水位销毁后不泄漏流/定时器
  const fakeResHighWater = {
    destroyed: false,
    writableEnded: false,
    writableLength: 300_000,
    writeHead() {},
    flushHeaders() {},
    write() { return false; },
    end() {},
    destroy() { this.destroyed = true; },
    once() {},
  };
  const fakeReq = { once() {} };
  const dummyArena = new ArenaService(
    db,
    {
      log() {},
      markOutput() {},
      assistant: { append() {}, update() {} },
    },
    { async invoke() {} },
  );
  // Seed a session + running arena group/candidate
  db.prepare(
    `INSERT INTO sessions(id,title,origin,model,run_status,created_at,updated_at) VALUES('sess-1','S','desktop','m1','idle',?,?)`,
  ).run(createdAt, createdAt);
  db.prepare(
    `INSERT INTO arena_groups(arena_group_id,session_id,client_turn_id,user_message_id,prompt_text,created_at) VALUES('grp-1','sess-1','ct-1','u-1','hi',?)`,
  ).run(createdAt);
  db.prepare(
    `INSERT INTO arena_candidates(run_id,arena_group_id,session_id,assistant_message_id,model,status,text) VALUES('r-1','grp-1','sess-1','a-1','m1','running','ok')`,
  ).run();

  dummyArena.subscribeGroup('sess-1', 'grp-1', fakeReq, fakeResHighWater);
  assert.equal(fakeResHighWater.destroyed, true, 'high-water snapshot write must destroy socket');
  assert.equal(dummyArena.streams.size, 0, 'destroyed socket must never be retained in streams');
});
