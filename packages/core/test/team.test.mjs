import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { post } from './util.mjs';
import { accepted, answer, base, hash, patch, setup, teamClient } from './team-fixture.mjs';

test('双树夹具逐请求建连，已收写入但回执断开时不重发', async (t) => {
  const sockets = new Set(), observed = [];
  const server = createServer(async (req, res) => {
    for await (const _ of req) { /* wait for the complete request body */ }
    sockets.add(req.socket);
    observed.push(req.method);
    if (req.method === 'POST') return res.destroy();
    res.end(JSON.stringify({ok:true, data:'read'}));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });
  const send = teamClient('http://127.0.0.1:' + server.address().port, 'fixture-only');
  assert.equal((await send('/read')).data, 'read');
  assert.equal((await send('/read')).data, 'read');
  await assert.rejects(send('/record', post({id:'once'})), /Team fixture POST \/record failed:/);
  assert.deepEqual(observed, ['GET', 'GET', 'POST']);
  assert.equal(sockets.size, 3);
});
test('双树重叠零次出站，跨角色写入和直接派发子单均被拒', async (t) => {
  const f = await setup(t, (res) => answer(res, patch('engineering/forbidden.ts')));
  const { spec } = f;
  spec.slots.ui.writablePaths = ['engineering', 'ui'];
  const created = await f.api(base, post(spec));
  assert.ok(created.ok, JSON.stringify(created));
  const id = created.data.id;
  assert.deepEqual(
    created.data.conflicts.map((c) => c.path),
    ['engineering'],
  );
  assert.equal((await f.act(id, 'start')).error.code, 'TEAM_PATH_CONFLICT');
  assert.equal(f.calls.length, 0);
  await f.act(id, 'revise', {
    spec: { ...spec, owners: [{ path: 'engineering', ownerRole: 'engineering' }] },
    inFlight: 'finish',
  });
  await f.act(id, 'ack', { specRev: 2, role: 'ui' });
  await f.act(id, 'run', { specRev: 2, role: 'ui' });
  const card = await f.wait(id, (r) => r.runs.some((x) => x.reason === 'OWNER_ROLE_DENIED'));
  await assert.rejects(stat(path.join(f.ui, 'engineering', 'forbidden.ts')), { code: 'ENOENT' });
  const child = card.runs[0].id;
  assert.deepEqual(card.budget, { limit: 12, held: 0, spent: 1 });
  const denied = await f.api(
    '/api/collaboration/tasks/' + child + '/actions',
    post({ kind: 'start', specRev: 1 }),
  );
  assert.equal(denied.error.code, 'TEAM_SCOPE_REQUIRED');
  assert.deepEqual(f.calls, ['design']);
});
test('双树接线、只读复核、接收与脏树失效；重启后按独立根查历史提交', async (t) => {
  const f = await setup(t, (res, req) =>
    answer(
      res,
      req.model === 'review' ? accepted : patch((req.model === 'eng' ? 'engineering' : 'ui') + '/result.txt'),
    ),
  );
  const { data: c } = await f.api(base, post(f.spec));
  const id = c.id;
  const q = await f.act(id, 'request', {
    from: 'engineering',
    to: 'ui',
    contractPath: 'contract.md',
    expectedSha256: hash('v1\n'),
    description: 'bind relay',
  });
  const requestId = q.data.requests[0].id;
  await f.act(id, 'requestStatus', { requestId, status: 'acknowledged' });
  await f.act(id, 'start');
  const runs = await f.wait(id, (r) => r.runs.length === 2 && r.runs.every((x) => x.state === 'passed'));
  assert.ok(runs.blockers.some((b) => b.code === 'OPEN_CONNECTION_REQUEST'));
  assert.equal((await f.act(id, 'accept')).ok, false);
  const fulfilled = await f.act(id, 'requestStatus', { requestId, status: 'fulfilled' });
  assert.ok(
    fulfilled.ok,
    JSON.stringify({
      error: fulfilled.error,
      hashes: [
        hash(await readFile(path.join(f.repo, 'contract.md'))),
        hash(await readFile(path.join(f.ui, 'contract.md'))),
      ],
      blockers: runs.blockers,
    }),
  );
  const acceptedCard = await f.act(id, 'accept');
  assert.ok(
    acceptedCard.ok,
    JSON.stringify({ error: acceptedCard.error, blockers: fulfilled.data.blockers }),
  );
  assert.equal(acceptedCard.data.status, 'accepted');
  assert.equal(f.calls.length, 4);
  const result = runs.runs.find((x) => x.role === 'ui');
  assert.equal(result.deliveryCommit, f.git(f.ui, 'rev-parse', 'HEAD'));
  await f.restart();
  const rows = (
    await f.api('/api/collaboration/overview?query=two&status=completed&workspaceId=' + result.workspaceId)
  ).data;
  assert.deepEqual(
    rows.map((r) => r.id),
    [id],
  );
  assert.equal(rows[0].deliveries.length, 2);
  assert.ok((await f.api(base + '/' + id + '/delivery/' + result.id)).ok);
  await writeFile(path.join(f.ui, 'untracked.txt'), 'external');
  const stale = await f.wait(
    id,
    (r) => r.status === 'stale' || r.blockers.some((b) => b.role === 'ui' && b.code === 'DELIVERY_CHANGED'),
  );
  assert.ok(stale.blockers.some((b) => b.role === 'ui'));
  assert.equal(f.calls.length, 4);
  const report = (await f.api('/api/insights/usage')).data;
  assert.equal(report.totalAttempts, 4);
  for (const role of ['executor', 'reviewer']) {
    const subset = (await f.api('/api/insights/usage?role=' + role)).data;
    assert.equal(subset.totalAttempts, 2);
    assert.equal(subset.unknownUsage, 2);
    assert.ok(subset.attempts.every((a) => a.role === role && a.channelId === 'relay'));
  }
});
test('两树争同一逻辑调用根额度，只允许一笔上游请求', async (t) => {
  const f = await setup(t, (res, req) =>
    answer(res, patch((req.model === 'eng' ? 'engineering' : 'ui') + '/only.txt')),
  );
  f.spec.maxCalls = 1;
  const id = (await f.api(base, post(f.spec))).data.id;
  await f.act(id, 'start');
  const card = await f.wait(
    id,
    (r) =>
      r.runs.length === 2 &&
      r.budget.held === 0 &&
      r.budget.spent === 1 &&
      !r.runs.some((x) => x.state === 'running'),
  );
  assert.equal(f.calls.length, 1);
  assert.ok(card.runs.some((r) => r.reason === 'ROOT_LIMIT'));
});
test('改版前已出网的工程位保留旧提交，两边需确认新版并重验契约', async (t) => {
  let release,
    arrive,
    engFirst = true;
  const started = new Promise((r) => {
    arrive = r;
  });
  const gate = new Promise((r) => {
    release = r;
  });
  const f = await setup(t, async (res, req) => {
    if (req.model === 'eng' && engFirst) {
      engFirst = false;
      arrive();
      await gate;
      answer(res, patch('engineering/old.txt'));
      return;
    }
    answer(
      res,
      req.model === 'review' ? accepted : patch((req.model === 'eng' ? 'engineering' : 'ui') + '/new.txt'),
    );
  });
  t.after(() => release());
  const id = (await f.api(base, post(f.spec))).data.id;
  await f.act(id, 'run', { role: 'engineering' });
  await started;
  const v2 = { ...f.spec, instruction: 'new acceptance' };
  const revised = await f.act(id, 'revise', { spec: v2, inFlight: 'finish' });
  assert.equal(revised.data.specRev, 2);
  await f.act(id, 'ack', { specRev: 2, role: 'ui' });
  release();
  const returned = await f.wait(id, (c) => c.runs[0]?.deliveryCommit && c.runs[0]?.state !== 'running');
  assert.equal(returned.runs[0].boundSpecRev, 1);
  assert.ok(returned.blockers.some((b) => b.role === 'engineering' && b.code === 'OLD_DELIVERY_REVISION'));
  assert.ok(!(await f.act(id, 'accept', { specRev: 2 })).ok);
  assert.deepEqual(f.calls, ['eng']);
  await f.act(id, 'ack', { specRev: 2, role: 'engineering' });
  // 给界面位一份内容不同、Git 本身干净的契约。两边检查和复核都通过也不能合单。
  await writeFile(path.join(f.ui, 'contract.md'), 'different\n');
  // The manager, held relay and test client share an event loop. Yield while recording the independent edit.
  const git = promisify(execFile);
  await git('git', ['-C', f.ui, 'add', 'contract.md'], { windowsHide: true });
  await git('git', ['-C', f.ui, 'commit', '-m', 'independent contract'], { windowsHide: true });
  await f.act(id, 'start', { specRev: 2 });
  const mismatch = await f.wait(
    id,
    (c) => c.runs.length === 3 && c.runs.slice(1).every((r) => r.state === 'passed'),
  );
  assert.ok(mismatch.blockers.some((b) => b.code === 'CONTRACT_HASH_MISMATCH'));
  assert.ok(!(await f.act(id, 'accept', { specRev: 2 })).ok);
  assert.equal(f.calls.filter((m) => m === 'review').length, 2);
  await f.act(id, 'revoke', { specRev: 2 });
  const after = await f.act(id, 'run', { role: 'ui', specRev: 2 });
  assert.equal(after.error.code, 'REVOKED');
  assert.equal((await f.api('/api/collaboration/overview?status=revoked')).data[0].id, id);
});
