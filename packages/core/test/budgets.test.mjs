import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Store } from '@hlhaya-porta/core';
import { folder, remove } from './util.mjs';

const rate = { channelId: 'alpha', model: 'fixture', input: 1, output: 3, cacheRead: 0.25, cacheWrite: 1.25 };
const record = (usage, more = {}) => ({
  requestId: randomUUID(),
  attempt: 1,
  channelId: 'alpha',
  groupId: 'crew',
  protocol: 'openai-chat',
  upstreamModel: 'fixture',
  requestedModel: 'logical',
  status: 'succeeded',
  dispatched: true,
  outputStarted: true,
  latencyMs: 4,
  createdAt: new Date().toISOString(),
  usage,
  ...more,
});
const counts = (inputTokens, outputTokens, details = {}) => ({
  usageKnown: true,
  inputTokens,
  outputTokens,
  ...details,
});
async function fixture(t) {
  const dir = await folder(),
    file = join(dir, 'ledger.sqlite');
  const f = {
    store: new Store(file),
    file,
    reopen() {
      this.store.close();
      this.store = new Store(file);
    },
  };
  t.after(async () => {
    f.store.close();
    await remove(dir);
  });
  return f;
}
const change = (f, body) => f.store.budgets.change(body, () => true);

test('UTC daily cost freezes the rate per attempt and distinguishes unknown, partial, unpriced, and true zero', async (t) => {
  const f = await fixture(t);
  change(f, { action: 'rate', rate });
  const known = record(counts(100, 20, { cachedInputTokens: 40, reasoningTokens: 10 }));
  f.store.log(known);
  f.store.log(known);
  change(f, { action: 'rate', rate: { ...rate, input: 2 } });
  f.store.log(
    record(counts(10, 2, { cachedInputTokens: 4, cacheCreationInputTokens: 2 }), {
      protocol: 'anthropic-messages',
    }),
  );
  f.store.log(
    record(counts(10, 2, { cachedInputTokens: 4, reasoningTokens: 3 }), { protocol: 'gemini-native' }),
  );
  f.store.log(record({ usageKnown: false }));
  f.store.log(record({ usageKnown: true, inputTokens: 1 }));
  f.store.log(record(counts(2, 1), { reportedModel: 'unpriced' }));
  f.store.log(record(counts(0, 0)));
  f.store.log(record({ usageKnown: false }, { dispatched: false, errorCode: 'BUDGET_HARD_STOP' }));
  f.store.log(record(counts(300, 10), { createdAt: '2020-01-01T12:00:00Z' }));
  f.store.log(record(counts(300, 10), { engine: 'codex-cli' }));
  const expected = { knownUsd: 0.0001875, priced: 4, unknownUsage: 1, partialUsage: 1, unpriced: 1 };
  assert.deepEqual(f.store.budgets.view().totals, expected);
  f.reopen();
  assert.deepEqual(f.store.budgets.view().totals, expected);
  assert.equal(f.store.budgets.view().rates.find((r) => r.channelId === 'alpha').input, 2);
});

test('legacy missing receipts backfill exactly once and crash-recovered in-flight usage remains unknown', async (t) => {
  const f = await fixture(t),
    a = record(counts(1_000_000, 0), { upstreamModel: 'gpt-4o-mini' }),
    b = record({ usageKnown: false }, { status: 'in_flight', dispatched: false });
  const db = new DatabaseSync(f.file);
  try {
    const insert = db.prepare('INSERT INTO usage_logs VALUES(?,?,?,?,?)');
    for (const r of [a, b]) insert.run(r.requestId, 1, null, r.channelId, JSON.stringify(r));
  } finally {
    db.close();
  }
  for (let i = 0; i < 2; i++) {
    f.reopen();
    assert.deepEqual(f.store.budgets.view().totals, {
      knownUsd: 0.15,
      priced: 1,
      unknownUsage: 1,
      partialUsage: 0,
      unpriced: 0,
    });
  }
});

test('stacked scopes require all grants and consume only the actual dispatch; stale UTC grants stay closed', async (t) => {
  const f = await fixture(t),
    book = f.store.budgets;
  change(f, { action: 'rate', rate });
  for (const [scope, id] of [
    ['channel', 'alpha'],
    ['group', 'crew'],
    ['global', '*'],
  ])
    change(f, { action: 'limit', rule: { scope, id, limitUsd: 1 } });
  f.store.log(record(counts(800_000, 0)));
  assert.ok(book.view().limits.every((r) => r.state === 'warn'));
  const permitted = book.claim('alpha', 'crew');
  assert.equal(book.denial('beta'), 'BUDGET_IN_FLIGHT');
  permitted.release();
  f.store.log(record(counts(200_000, 0)));
  assert.ok(book.view().limits.every((r) => r.state === 'hard_stop'));
  assert.deepEqual(
    book
      .cooldowns()
      .map((c) => c.channelId)
      .sort(),
    ['*', 'alpha', 'group/crew'],
  );
  const grant = {
    action: 'allow-once',
    scope: 'global',
    id: '*',
    day: book.view().day,
    operationId: randomUUID(),
  };
  change(f, grant);
  assert.equal(book.denial('alpha', 'crew'), 'BUDGET_HARD_STOP');
  for (const [scope, id] of [
    ['channel', 'alpha'],
    ['group', 'crew'],
  ])
    change(f, { action: 'allow-once', scope, id, day: grant.day, operationId: randomUUID() });
  const abandoned = book.claim('alpha', 'crew');
  abandoned.release();
  assert.ok(book.view().limits.every((r) => r.passAvailable));
  const actual = book.claim('alpha', 'crew');
  actual.dispatch();
  actual.release();
  change(f, grant);
  assert.throws(() => change(f, { ...grant, id: 'alpha', scope: 'channel' }), /BUDGET_OPERATION_CONFLICT/);
  assert.throws(() => change(f, { ...grant, day: '2000-01-01' }), /BUDGET_DAY_CHANGED/);
  assert.ok(book.view().limits.every((r) => !r.passAvailable));
  const db = new DatabaseSync(f.file);
  try {
    assert.equal(db.prepare("SELECT count(*) n FROM budget_audit WHERE action='used-pass'").get().n, 3);
    db.exec("UPDATE budget_limits SET pass_day='2000-01-01'");
  } finally {
    db.close();
  }
  f.reopen();
  assert.equal(f.store.budgets.denial('alpha', 'crew'), 'BUDGET_HARD_STOP');
  assert.throws(() => change(f, { action: 'limit', rule: { scope: 'global', id: 'alpha', limitUsd: 1 } }));
  assert.throws(() => change(f, { action: 'rate', rate: { ...rate, input: -1 } }));
});
