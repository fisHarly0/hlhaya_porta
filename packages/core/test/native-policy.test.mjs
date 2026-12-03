import test from 'node:test';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import { NativeLedger } from '../dist/native-ledger.js';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { writeFile, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startMediaMock } from '../../media-channels/test/mock.mjs';
import { post, fixture, folder, remove, client, policy } from './util.mjs';
import { startDaemon } from '@hlhaya-porta/core';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';

async function setup(t) {
  const root = await folder();
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { windowsHide: true, stdio: 'pipe' });
  git('init', '-b', 'main');
  await mkdir(path.join(root, 'src'));
  await writeFile(path.join(root, 'contract'), 'spec');
  git('add', 'contract');
  git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-m', 'baseline');
  t.after(() => remove(root));
  const remote = await startMediaMock();
  t.after(() => remote.close());
  const channels = ['A', 'B', 'C'].map((id) => ({
    id,
    name: id,
    kind: id === 'B' ? 'video' : 'image',
    enabled: true,
    driver: 'local-mock',
    supportedModels: [id + '-model'],
    endpointUrl: remote.endpoint(id),
  }));
  let sql;
  t.after(() => sql?.close());
  const f = await fixture(t, () => {}, { trustedRoots: [root], mediaChannels: channels });
  const session = (await f.api('/api/sessions', post({ workspacePath: root }))).data.id;
  const endpoint = '/api/collaboration/tasks';
  const spec = (steps) => ({
    requestId: randomUUID(),
    sessionId: session,
    instruction: '测试素材',
    contractPaths: [],
    checks: [],
    writableDirs: [],
    expiresAt: new Date(Date.now() + 3600000).toISOString(),
    maxCalls: 4,
    steps,
  });
  const image = {
    id: 'a',
    capability: 'image',
    targets: [{ channelId: 'A', model: 'A-model' }],
    maxCalls: 3,
    materials: [],
    width: 16,
    height: 16,
  };
  const video = {
    id: 'b',
    capability: 'video',
    targets: [{ channelId: 'B', model: 'B-model' }],
    maxCalls: 2,
    seconds: 5,
    materials: [{ kind: 'output', sourceStepId: 'a', role: 'first_frame' }],
  };
  const create = async (s) => await f.api(endpoint, post(s));
  const act = (id, kind, extra = {}) =>
    f.api(endpoint + '/' + id + '/actions', post({ kind, specRev: 1, ...extra }));
  async function state(id, status) {
    let r;
    for (let i = 0; i < 300; i++) {
      r = (await f.api(endpoint + '/' + id)).data;
      if (r?.status === status) return r;
      await delay(25);
    }
    assert.fail(JSON.stringify({ status: r?.status, reason: r?.reason, expected: status }));
  }
  sql = new DatabaseSync(f.databaseFile);
  return { sql, remote, spec, image, video, create, act, state, f, endpoint, root, channels };
}
test('受限目标、错误材料及越级动作均无出站；原单去重且撤权不可重试', async (t) => {
  const { remote, spec, image, video, create, act, state, f, endpoint } = await setup(t);
  assert.equal(
    (await create(spec([{ ...image, targets: [{ channelId: 'C', model: 'A-model' }] }]))).ok,
    false,
  );
  assert.equal((await create(spec([{ ...video, seconds: 6 }]))).ok, false);
  assert.equal(
    (
      await create(
        spec([{ ...image, materials: [{ kind: 'file', path: 'contract', expectedSha256: '0'.repeat(64) }] }]),
      )
    ).ok,
    true,
  );
  const bad = await create(
    spec([{ ...image, materials: [{ kind: 'file', path: 'contract', expectedSha256: '0'.repeat(64) }] }]),
  );
  await act(bad.data.id, 'start');
  assert.equal((await state(bad.data.id, 'paused')).budget.held, 0);
  const plan = spec([image, video]);
  const [one, two] = await Promise.all([create(plan), create(plan)]);
  assert.equal(one.data.id, two.data.id);
  const id = one.data.id;
  assert.equal(
    (await f.api(endpoint + '/' + id + '/actions', post({ kind: 'spawn', parentId: id, specRev: 1 }))).ok,
    false,
  );
  assert.equal((await act(id, 'start', { target: { channelId: 'C', model: 'C-model' } })).ok, false);
  await act(id, 'revoke');
  assert.equal((await act(id, 'start')).ok, false);
  assert.equal(remote.submissions.length, 0);
});
test('显式候选只在可证明拒单后换至池内；同轮材料来源、已有资产授权与二次字节核验', async (t) => {
  const { sql, remote, spec, image, video, create, act, state } = await setup(t);
  remote.denyNext('A', 503);
  const accepted = await create(
    spec([{ ...image, targets: [...image.targets, { channelId: 'C', model: 'C-model' }] }, video]),
  );
  await act(accepted.data.id, 'start');
  const done = await state(accepted.data.id, 'passed');
  assert.deepEqual(
    remote.submissions.map((c) => c.channelId),
    ['A', 'C', 'B'],
  );
  assert.equal(done.budget.spent, 2);
  const asset = done.attempts[1];
  const mediaRef = {
    kind: 'asset',
    assetId: asset.assetId,
    expectedSha256: asset.sha256,
    role: 'first_frame',
  };
  assert.equal(remote.submissions[2].references[0].sourceJobId, asset.id);
  const run = async (expected, ref = mediaRef) => {
    const task = (await create(spec([{ ...video, materials: [ref] }]))).data;
    await act(task.id, 'start');
    return state(task.id, expected);
  };
  const videoOnly = await run('passed');
  const clip = videoOnly.attempts[0];
  const wrongKind = await run('paused', { ...mediaRef, assetId: clip.assetId, expectedSha256: clip.sha256 });
  assert.equal(wrongKind.reason, 'INVALID_FIRST_FRAME');
  await run('paused', { ...mediaRef, expectedSha256: '1'.repeat(64) });
  sql
    .prepare('UPDATE native_assets SET bytes=? WHERE id=?')
    .run(Buffer.from('external corruption'), asset.assetId);
  const denied = await run('paused');
  assert.equal(denied.budget.held, 0);
  assert.equal(remote.submissions.length, 4);
});
test('动态首帧即使字节正确，只要来源作业不属于 A 当前尝试，B 收到零次', async (t) => {
  const { sql, remote, spec, image, video, create, act, state } = await setup(t);
  sql.exec(`CREATE TRIGGER stale_source AFTER INSERT ON native_assets BEGIN
    UPDATE native_assets SET job='previous-attempt' WHERE id=NEW.id; END;`);
  const { id } = (await create(spec([image, video]))).data;
  await act(id, 'start');
  const row = await state(id, 'paused');
  assert.deepEqual(
    remote.submissions.map((s) => s.channelId),
    ['A'],
  );
  assert.equal(row.budget.spent, 1);
  assert.equal(row.budget.held, 0);
  assert.equal(row.attempts[1].reason, 'INVALID_FIRST_FRAME');
});
test('外发前审计写失败直接退预留；恢复审计后可从记录定位拦截，撤权零次', async (t) => {
  const { sql, remote, spec, image, create, act, state } = await setup(t);
  const { id } = (await create(spec([image]))).data;
  sql.exec(`CREATE TRIGGER fail_audit BEFORE INSERT ON native_audit
    WHEN json_extract(NEW.entry,'$.event')='outbound_authorized' BEGIN SELECT RAISE(ABORT,'offline'); END;`);
  await act(id, 'start');
  const rejected = await state(id, 'paused');
  assert.deepEqual(rejected.budget, { limit: 4, held: 0, spent: 0 });
  assert.ok(rejected.audit.some((e) => e.event === 'execution_stopped'));
  assert.equal(remote.submissions.length, 0);
  sql.exec('DROP TRIGGER fail_audit');
  await act(id, 'revoke');
  assert.equal((await act(id, 'start')).ok, false);
  assert.equal(remote.submissions.length, 0);
});
test('最后一份额度由 SQLite 原子预留；并发派单和后续步骤只命中一次', async (t) => {
  const { remote, spec, image, video, create, act, state } = await setup(t);
  const s = { ...spec([image, video]), maxCalls: 1 };
  const { id } = (await create(s)).data;
  await Promise.all(Array.from({ length: 8 }, () => act(id, 'start')));
  const task = await state(id, 'paused');
  assert.equal(task.reason, 'ROOT_LIMIT');
  assert.equal(task.budget.spent, 1);
  assert.equal(task.attempts.length, 1);
  assert.equal(remote.submissions.length, 1);
});
test('两个子步骤分别持有独立 SQLite 连接，同时争最后一次额度，实际 POST 为一', async (t) => {
  const { sql, remote, spec, image, create, f, channels } = await setup(t);
  const { id } = (await create({ ...spec([image, { ...image, id: 'sibling' }]), maxCalls: 1 })).data;
  const db = new NativeLedger(sql);
  db.change(id, (r) => {
    r.status = 'running';
  });
  const start = new SharedArrayBuffer(4);
  const workers = [0, 1].map(
    (index) =>
      new Worker(new URL('./native-credit-worker.mjs', import.meta.url), {
        workerData: { file: f.databaseFile, task: id, index, start, channels },
      }),
  );
  t.after(() => Promise.all(workers.map((w) => w.terminate())));
  const ended = workers.map((w) => once(w, 'exit'));
  await Promise.all(workers.map((w) => once(w, 'message')));
  const results = workers.map((w) => once(w, 'message'));
  Atomics.store(new Int32Array(start), 0, 1);
  Atomics.notify(new Int32Array(start), 0);
  assert.deepEqual((await Promise.all(results)).flat().sort(), ['ROOT_LIMIT', 'received']);
  await Promise.all(ended);
  assert.deepEqual(db.view(id).budget, { limit: 1, spent: 1, held: 0 });
  assert.equal(remote.submissions.length, 1);
});
test('同版未知单按上界核销后禁止继续原目标，新的派单要另行授权', async (t) => {
  const { remote, spec, image, create, act, state } = await setup(t);
  const { id } = (await create(spec([image]))).data;
  remote.dropNextReceipt('A');
  await act(id, 'start');
  await state(id, 'submit_uncertain');
  await act(id, 'reconcile', { reason: '测试人工上界核销' });
  assert.equal((await act(id, 'start')).error.code, 'NEW_AUTHORIZATION_REQUIRED');
  assert.equal(remote.submissions.length, 1);
});
test('旧版媒体回执跨重启后只结算旧预留，新版保留待执行的首步', async (t) => {
  const { remote, spec, image, create, act, state, root, f, channels, endpoint } = await setup(t);
  const original = spec([image]);
  const { id } = (await create(original)).data;
  remote.dropNextReceipt('A');
  await act(id, 'start');
  await state(id, 'submit_uncertain');
  await act(id, 'revise', { spec: { ...original, instruction: '只执行新版本' } });
  await f.daemon.close();
  const next = await startDaemon({
    databaseFile: f.databaseFile,
    bootToken: f.token,
    trustedRoots: [root],
    mediaChannels: channels,
    gateway: new RelayGateway([], policy, async () => null),
  });
  try {
    const call = client(next.url, f.token);
    const action = (kind, props = {}) =>
      call(endpoint + '/' + id + '/actions', post({ kind, specRev: 2, ...props }));
    const receipt = await action('query');
    assert.equal(receipt.data.budget.spent, 1);
    assert.equal(receipt.data.status, 'paused');
    for (const role of ['executor', 'reviewer']) await action('ack', { role });
    assert.equal(remote.submissions.length, 1);
    const started = await action('start');
    assert.equal(started.ok, true);
    let row;
    for (let n = 0; n < 200; n++) {
      row = (await call(endpoint + '/' + id)).data;
      if (row.status === 'passed') break;
      await delay(20);
    }
    assert.equal(row.status, 'passed');
    assert.deepEqual(
      row.attempts.map((a) => a.boundSpecRev),
      [1, 2],
    );
    assert.equal(remote.submissions.length, 2);
  } finally {
    await next.close();
  }
});
test('版本接收分别确认，旧交付保留；待核销按上界一次记账', async (t) => {
  const { remote, spec, image, create, act, state } = await setup(t);
  const s = spec([image]);
  const { id } = (await create(s)).data;
  remote.dropNextReceipt('A');
  await act(id, 'start');
  const lost = await state(id, 'submit_uncertain');
  assert.equal(lost.budget.held, 1);
  const upd = await act(id, 'revise', { spec: { ...s, instruction: '版本二' } });
  assert.equal(upd.data.specRev, 2);
  assert.equal(upd.data.attempts[0].boundSpecRev, 1);
  assert.ok(!(await act(id, 'start')).ok);
  for (const role of ['executor', 'reviewer']) await act(id, 'ack', { specRev: 2, role });
  assert.ok(!(await act(id, 'start', { specRev: 2 })).ok);
  const settled = await act(id, 'reconcile', { specRev: 2, reason: '用户认可最高一次调用' });
  assert.equal(settled.data.budget.spent, 1);
  assert.equal(settled.data.budget.held, 0);
  assert.ok(!(await act(id, 'reconcile', { specRev: 2, reason: '重复核销' })).ok);
  assert.equal(remote.submissions.length, 1);
  const ledger = settled.data.audit;
  assert.ok(ledger.every((entry, i) => entry.prevHash === (ledger[i - 1]?.hash ?? '')));
  assert.ok(!JSON.stringify(ledger).includes(s.instruction));
});
