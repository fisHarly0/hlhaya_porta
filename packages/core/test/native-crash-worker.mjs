import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CapabilityBus } from '@hlhaya-porta/capability-bus';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { LocalMediaAdapter } from '@hlhaya-porta/media-channels';
import { NativeLedger } from '../dist/native-ledger.js';
import { NativeService } from '../dist/native-service.js';
import { nativeSpecInput } from '../dist/native-policy.js';

const [dir, mode, cut] = process.argv.slice(2);
const { channels, spec } = JSON.parse(readFileSync(path.join(dir, 'config.json'), 'utf8'));
const bus = await CapabilityBus.open(path.join(dir, 'repo'), path.join(dir, 'blobs'));
const sql = new DatabaseSync(path.join(dir, 'core.sqlite'));
sql.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL');
const ledger = new NativeLedger(sql);
const gateway = new RelayGateway(
  [],
  {
    mode: 'failover',
    failoverQueue: [],
    retryOnStatusCodes: [],
    maxAttempts: 1,
    circuitBreaker: { failureThreshold: 1, cooldownMs: 100, halfOpenMaxCalls: 1 },
  },
  async () => null,
);
const service = new NativeService(ledger, gateway, new LocalMediaAdapter(channels), (sessionId) =>
  sessionId === spec.sessionId ? bus : undefined,
);

function op(kind, other = {}) {
  return { kind, specRev: 1, ...other };
}
function save(name, report) {
  const file = path.join(dir, name + '.json');
  writeFileSync(file + '.tmp', JSON.stringify(report));
  renameSync(file + '.tmp', file);
}
async function until(id, desired) {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const state = await service.detail(id);
    if (desired(state)) return state;
    await delay(10);
  }
  throw Error('状态未出现 ' + JSON.stringify(await service.detail(id)));
}

if (mode === 'crash') {
  const task = await service.create(nativeSpecInput.parse(spec));
  const original = ledger.change.bind(ledger);
  ledger.change = (id, mutate) => {
    const result = original(id, mutate);
    const record = ledger.get(id),
      attempt = record.attempts.at(-1);
    if (!attempt) return result;
    const match =
      cut === 'between'
        ? record.next === 1 && record.status === 'running' && attempt.status === 'completed'
        : attempt.status === cut;
    if (!match) return result;
    save('barrier', {
      id,
      cut,
      daemonPid: process.pid,
      workspaceIdentity: bus.workspace.identity,
      root: bus.workspace.root,
      attempt,
      workspaceKey: record.workspaceKey,
      budget: record.budget,
      events: ledger.view(id).audit.map((e) => e.event),
    });
    // 阻塞在真实 SQL COMMIT 返回后、调度器拿回控制权前。父测试随后强制终止此 PID。
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);
    throw Error('父测试未在指定边界终止子进程');
  };
  await service.act(task.id, op('start'));
  await until(task.id, () => false);
} else {
  const barrier = JSON.parse(readFileSync(path.join(dir, 'barrier.json'), 'utf8'));
  const id = barrier.id,
    initial = await service.detail(id),
    record = ledger.get(id);
  const first = record.attempts[0];
  assert.equal(first.id, barrier.attempt.id);
  assert.equal(first.instanceId, barrier.attempt.instanceId);
  assert.equal(first.idempotencyKey, barrier.attempt.idempotencyKey);
  assert.equal(record.workspaceKey, barrier.workspaceKey);
  assert.equal(bus.workspace.identity, barrier.workspaceIdentity);
  assert.equal(bus.workspace.root, barrier.root);
  assert.deepEqual(first.owner, barrier.attempt.owner);
  if (mode === 'recover' && cut !== 'between') {
    assert.equal(initial.status, 'dispatch_uncertain');
    assert.equal(first.status, 'dispatch_uncertain');
    assert.ok(first.held && !first.spent && !first.crossed);
    assert.deepEqual([initial.budget.held, initial.budget.spent], [1, 0]);
    const evidence = initial.audit.find(
      (e) => e.event === 'recovery_hold' && e.attemptId === first.id,
    )?.details;
    assert.ok(evidence);
    assert.equal(evidence.rootMatches, true);
    assert.equal(evidence.recordedOwnerMatches, cut === 'registered');
    assert.equal(evidence.pidStatus, cut === 'registered' ? 'absent' : 'unrecorded');
    assert.equal(evidence.parentReconnected, false);
    assert.deepEqual(evidence.owner, first.owner ?? null);
    assert.equal(evidence.workspace, record.workspaceKey);
    assert.equal(evidence.instance, first.instanceId);
    assert.equal(evidence.idempotencyKey, first.idempotencyKey);
    for (let n = 0; n < 2; n++)
      await assert.rejects(service.act(id, op('start')), { code: 'UNCERTAIN_HOLD' });
    const settled = await service.act(id, op('reconcile', { reason: '用户按预留上界核销测试' }));
    assert.equal(settled.attempts[0].status, 'reconciled');
    assert.deepEqual([settled.budget.held, settled.budget.spent], [0, 1]);
    await assert.rejects(service.act(id, op('reconcile', { reason: '重复核销' })), {
      code: 'NO_UNCERTAIN_ATTEMPT',
    });
    await assert.rejects(service.act(id, op('start')), { code: 'NEW_AUTHORIZATION_REQUIRED' });
    const final = await service.detail(id);
    assert.equal(final.attempts.length, 1);
    assert.deepEqual([final.budget.held, final.budget.spent], [0, 1]);
    save('recovered', {
      state: initial.status,
      budget: initial.budget,
      settled: final.budget,
      events: final.audit.map((e) => e.event),
      owner: first.owner,
      daemonPid: process.pid,
      idempotencyKey: first.idempotencyKey,
    });
  } else if (mode === 'recover') {
    assert.equal(initial.status, 'paused');
    await delay(150);
    const stopped = await service.detail(id);
    assert.deepEqual([stopped.attempts.length, stopped.budget.spent, stopped.budget.held], [1, 1, 0]);
    save('recovered', { state: stopped.status, budget: stopped.budget, daemonPid: process.pid });
  } else {
    await service.act(id, op('start'));
    const passed = await until(id, (s) => s.status === 'passed');
    assert.equal(passed.attempts.length, 2);
    assert.ok(passed.attempts.every((a) => a.status === 'completed'));
    assert.deepEqual([passed.budget.held, passed.budget.spent], [0, 2]);
    save('resumed', {
      state: passed.status,
      budget: passed.budget,
      daemonPid: process.pid,
      workerPids: ledger.get(id).attempts.map((a) => a.owner.pid),
    });
  }
  await service.close();
  sql.close();
}
