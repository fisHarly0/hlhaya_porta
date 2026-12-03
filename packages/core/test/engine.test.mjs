import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { tracingChannel } from 'node:diagnostics_channel';
import path from 'node:path';
import { access, readFile, writeFile, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fixture, folder, remove, post, waitRun } from './util.mjs';
import { setTimeout as delay } from 'node:timers/promises';
test('官方 stdio 受控会话、计费来源、双审批、迟到引导与进程退出', { timeout: 120000 }, async (t) => {
  const root = await folder();
  const opt = {
    trustedRoots: [root],
    codexEngine: { executable: process.execPath, model: 'fixture' },
    engineFixture: fileURLToPath(new URL('./engine-fixture.mjs', import.meta.url)),
    checkProfiles: [
      { id: 'node-version', label: 'Node version', program: process.execPath, args: ['--version'] },
    ],
  };
  // Windows can give a finished engine's numeric PID to another concurrent test.
  // Hold each spawned ChildProcess and match it to the PID recorded by the fixture itself.
  const handles = [];
  const trace = tracingChannel('child_process.spawn').start;
  const onSpawn = ({process: child, options}) => {
    if (options.args?.includes(opt.engineFixture)) handles.push(child);
  };
  trace.subscribe(onSpawn);
  t.after(() => trace.unsubscribe(onSpawn));
  const f = await fixture(t, () => assert.fail('unexpected relay use'), opt);
  t.after(() => remove(root));
  const sid = (await f.api('/api/sessions', post({ workspacePath: root }))).data.id,
    base = '/api/sessions/' + sid;
  const marker = path.join(root, '.fixture-external-mcp');
  await writeFile(marker, 'fixture');
  assert.equal((await f.api(base + '/engines')).data.engines[1].available, false);
  await unlink(marker);
  const options = (await f.api(base + '/engines')).data.engines[1];
  assert.equal(options.available, true);
  assert.equal(options.billingLabel, 'ChatGPT 账号额度');
  const turn = (text, changes = {}) =>
    f.api(
      base + '/turns',
      post({
        text,
        clientTurnId: randomUUID(),
        engine: 'codex-app-server',
        billingFingerprint: options.billingFingerprint,
        ...changes,
      }),
    );
  assert.equal(
    (await turn('reject', { billingFingerprint: 'a'.repeat(64) })).error.code,
    'BILLING_FINGERPRINT_CHANGED',
  );
  assert.equal((await turn('reject-model', { model: 'unconfirmed' })).error.code, 'ENGINE_MODEL_MISMATCH');
  for (const text of ['file', 'command']) {
    const run = (await turn(text)).data.run;
    assert.equal(run.engine, 'codex-app-server');
    let approval;
    for (let i = 0; i < 400 && !approval; i++) {
      approval = (await f.api(base)).data.pendingApprovals?.[0];
      if (!approval) await delay(40);
    }
    assert.ok(approval);
    if (text === 'file') await assert.rejects(access(path.join(root, 'approved.txt')));
    await f.api('/api/approvals/' + approval.id + '/decision', post({ approve: true }));
    await f.api('/api/approvals/' + approval.id + '/decision', post({ approve: true }));
    await waitRun(f.api, run.runId, 'completed');
  }
  assert.equal(await readFile(path.join(root, 'approved.txt'), 'utf8'), 'hello');
  const hold = (await turn('wait')).data.run;
  const log = () => readFile(path.join(root, '.engine-test-log'), 'utf8');
  for (let i = 0; i < 200 && ((await log()).match(/^start$/gm) ?? []).length < 3; i++) await delay(50);
  const entry = await f.api(
    base + '/queue',
    post({ clientTurnId: randomUUID(), text: 'mismatch', sendNow: true, expectedRunId: hold.runId }),
  );
  assert.equal(entry.data.held, true);
  const sent = await f.api(
    base + '/queue',
    post({ clientTurnId: randomUUID(), text: 'accepted steer', sendNow: true, expectedRunId: hold.runId }),
  );
  assert.equal(sent.data.state, 'consumed');
  await f.api('/api/runs/' + hold.runId + '/cancel', post({}));
  await waitRun(f.api, hold.runId, 'cancelled');
  const waiting = (await turn('wait')).data.run;
  for (let i = 0; i < 200 && ((await log()).match(/^start$/gm) ?? []).length < 4; i++) await delay(50);
  const nextId = randomUUID();
  await f.api(
    base + '/queue',
    post({ clientTurnId: nextId, text: 'closed boundary', sendNow: true, expectedRunId: waiting.runId }),
  );
  await waitRun(f.api, waiting.runId, 'completed');
  let next;
  for (let i = 0; i < 200 && !next; i++) {
    next = (await f.api(base)).data.runs?.find((r) => r.clientTurnId === nextId);
    if (!next) await delay(50);
  }
  for (let i = 0; i < 200 && ((await log()).match(/^start$/gm) ?? []).length < 5; i++) await delay(50);
  assert.equal(((await log()).match(/^start$/gm) ?? []).length, 5, '跨过结束边界只启动一轮');
  assert.ok(next);
  await waitRun(f.api, next.runId, 'completed');
  const paused = (await turn('command')).data.run;
  let pending;
  for (let i = 0; i < 200 && !pending; i++) {
    pending = (await f.api(base)).data.pendingApprovals?.[0];
    if (!pending) await delay(50);
  }
  assert.ok(pending);
  await f.api(base + '/extensions/safe-mode', post({ enabled: true }));
  for (
    let i = 0;
    i < 200 &&
    ['running', 'waiting_approval'].includes((await f.api('/api/runs/' + paused.runId)).data.status);
    i++
  )
    await delay(50);
  assert.ok(
    !['running', 'waiting_approval'].includes((await f.api('/api/runs/' + paused.runId)).data.status),
  );
  await f.api('/api/approvals/' + pending.id + '/decision', post({ approve: true }));
  assert.equal((await turn('blocked')).error.code, 'SAFE_MODE');
  await f.daemon.close();
  const lines = await log();
  assert.equal((lines.match(/^decision accept$/gm) ?? []).length, 2);
  assert.ok(lines.includes('thread/resume'));
  const recorded = [...lines.matchAll(/^pid (\d+)$/gm)].map(match => Number(match[1])).sort((a,b)=>a-b);
  assert.ok(recorded.length >= 6);
  assert.deepEqual(handles.map(child=>child.pid).sort((a,b)=>a-b), recorded);
  for (const child of handles)
    assert.ok(child.exitCode !== null || child.signalCode !== null, `Engine instance ${child.pid} still running`);
  t.diagnostic('Exited engine child handles, PID ' + recorded.join(', '));
});
