import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { post } from './util.mjs';
import { accepted, answer, base, hash, patch, setup } from './team-fixture.mjs';

async function create(f) {
  const response = await f.api(base, post(f.spec));
  assert.ok(response.ok, JSON.stringify(response));
  return response.data.id;
}
async function ok(pending) {
  const result = await pending;
  assert.ok(result.ok, JSON.stringify(result.error));
  return result.data;
}

test('取消旧版在途请求后，撤权的角色跨重启保留可核销冻结项；重复核销和重启均不增发', async (t) => {
  const arrived = Promise.withResolvers();
  const f = await setup(t, (res, req) => {
    if (req.model === 'eng') {
      // 保持连接打开，由正式取消动作中断。回环服务已完整取得收费请求。
      arrived.resolve();
      return;
    }
    answer(res, req.model === 'design' ? patch('ui/after.txt') : accepted);
  });
  const id = await create(f);
  await ok(f.act(id, 'run', { role: 'engineering' }));
  const deadline = setTimeout(() => arrived.reject(new Error('上游未收到工程位请求')), 20000);
  try {
    await arrived.promise;
  } finally {
    clearTimeout(deadline);
  }
  await ok(
    f.act(id, 'revise', { spec: { ...f.spec, instruction: 'Updated acceptance' }, inFlight: 'cancel' }),
  );
  const card = await f.wait(id, (c) => c.runs[0]?.state === 'revoked' && c.runs[0].pendingSettlement);
  const old = card.runs[0].id;
  assert.deepEqual(card.budget, { limit: f.spec.maxCalls, held: 1, spent: 0 });
  await f.restart();
  const restored = await ok(f.api(base + '/' + id));
  assert.equal(restored.runs[0].id, old);
  assert.equal(restored.runs[0].state, 'revoked');
  assert.equal(restored.runs[0].pendingSettlement, true);
  assert.equal(restored.status, 'dispatch_uncertain');
  await ok(f.act(id, 'ack', { role: 'ui', specRev: 2 }));
  assert.equal((await f.act(id, 'run', { role: 'ui', specRev: 2 })).error.code, 'UNCERTAIN_HOLD');
  assert.deepEqual(f.calls, ['eng']);
  const reconcile = () => f.act(id, 'reconcile', { runId: old, reason: 'explicit upper bound', specRev: 2 });
  const done = await ok(reconcile());
  assert.equal(done.runs[0].pendingSettlement, false);
  assert.deepEqual(done.budget, { limit: f.spec.maxCalls, held: 0, spent: 1 });
  assert.equal((await reconcile()).error.code, 'NO_UNCERTAIN_ATTEMPT');
  assert.deepEqual(f.calls, ['eng']);
  await ok(f.act(id, 'run', { role: 'ui', specRev: 2 }));
  const after = await f.wait(id, (c) => c.runs.find((r) => r.role === 'ui')?.state === 'passed');
  assert.deepEqual(after.budget, { limit: f.spec.maxCalls, held: 0, spent: 3 });
  assert.deepEqual(f.calls, ['eng', 'design', 'review']);
});

test('普通角色返工不外发旧正文；显式确认当前尝试后才传获准材料和退回理由', async (t) => {
  const payloads = [],
    markers = [randomUUID(), randomUUID(), randomUUID()],
    reason = 'REVIEW-' + randomUUID();
  const f = await setup(t, (res, req) => {
    if (req.model === 'review') {
      answer(res, payloads.length < 3 ? { verdict: 'rework', reason } : accepted);
      return;
    }
    payloads.push(req.messages);
    answer(res, patch('engineering/round-' + payloads.length + '.txt', markers[payloads.length - 1]));
  });
  const id = await create(f),
    run = (extra = {}) => f.act(id, 'run', { role: 'engineering', ...extra });
  await ok(run());
  const first = (await f.wait(id, (c) => c.runs[0]?.state === 'needs_rework')).runs[0];
  assert.equal(first.feedback.reason, reason);
  assert.deepEqual(first.feedback.targets, [f.spec.slots.engineering.writer]);
  assert.deepEqual(first.feedback.files, [
    { relativePath: 'engineering/round-1.txt', sha256: hash(markers[0]) },
  ]);
  await ok(run());
  const second = (
    await f.wait(
      id,
      (c) =>
        c.runs[0]?.state === 'needs_rework' && c.runs[0]?.feedback?.attemptId !== first.feedback.attemptId,
    )
  ).runs[0];
  const plain = JSON.stringify(payloads[1]);
  assert.ok(!plain.includes(markers[0]));
  assert.ok(!plain.includes(reason));
  assert.ok(!plain.includes('engineering/round-1.txt'));
  assert.equal((await run({ feedbackAttemptId: first.feedback.attemptId })).error.code, 'STALE_FEEDBACK');
  assert.equal(payloads.length, 2);
  await ok(run({ feedbackAttemptId: second.feedback.attemptId }));
  await f.wait(id, (c) => c.runs[0]?.state === 'passed');
  const explicit = JSON.stringify(payloads[2]);
  assert.ok(explicit.includes(reason));
  assert.ok(explicit.includes(markers[0]) && explicit.includes(markers[1]));
  assert.deepEqual(f.calls, ['eng', 'review', 'eng', 'review', 'eng', 'review']);
});

test('同个子单两轮产生的真实历史 SHA 都能按关键词精确找回，并拒绝绑定该工作树的无关提交', async (t) => {
  let round = 0;
  const f = await setup(t, (res, req) => {
    if (req.model === 'review') {
      answer(res, round === 1 ? { verdict: 'rework', reason: 'second file needed' } : accepted);
      return;
    }
    round++;
    answer(res, patch('engineering/delivery-' + round + '.txt', 'output ' + round + '\n'));
  });
  const id = await create(f),
    seed = f.git(f.repo, 'rev-parse', 'HEAD');
  await ok(f.act(id, 'run', { role: 'engineering' }));
  const first = (await f.wait(id, (c) => c.runs[0]?.state === 'needs_rework')).runs[0];
  await ok(f.act(id, 'run', { role: 'engineering' }));
  const last = (await f.wait(id, (c) => c.runs[0]?.state === 'passed')).runs[0];
  assert.equal(first.id, last.id);
  assert.notEqual(first.deliveryCommit, last.deliveryCommit);
  await f.restart();
  const endpoint = base + '/' + id + '/delivery/' + first.id + '?sha=';
  for (const [i, sha] of [first.deliveryCommit, last.deliveryCommit].entries()) {
    const file = 'engineering/delivery-' + (i + 1) + '.txt';
    const results = await ok(
      f.api('/api/collaboration/overview?query=' + sha + '&workspaceId=' + first.workspaceId),
    );
    assert.deepEqual(
      results.map((row) => row.id),
      [id],
    );
    const found = results[0].deliveries.find((d) => d.sha === sha);
    assert.deepEqual(found, {
      workspaceId: first.workspaceId,
      role: 'engineering',
      runId: first.id,
      sha,
      specRev: 1,
    });
    const detail = await ok(f.api(endpoint + sha));
    assert.equal(detail.node.sha, sha);
    assert.deepEqual(
      detail.files.map((x) => x.path),
      [file],
    );
    const text = await readFile(path.join(f.repo, file), 'utf8'),
      delta = detail.files[0].patch;
    assert.equal(delta.kind, 'text');
    assert.ok(delta.hunks.some((h) => h.lines.includes('+' + text.trimEnd())));
  }
  assert.equal((await f.api(endpoint + seed)).error.code, 'DELIVERY_REQUIRED');
  assert.deepEqual(f.calls, ['eng', 'review', 'eng', 'review']);
});
