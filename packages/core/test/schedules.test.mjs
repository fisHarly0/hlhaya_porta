import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fixture, folder, remove, post } from './util.mjs';
test('定时巡检隔离两棵树，提案幂等并只读，三次失败暂停，规则跨启动留存', async (t) => {
  const roots = [await folder(), await folder()];
  t.after(() => Promise.all(roots.map(remove)));
  const f = await fixture(t, () => assert.fail('scheduled job must not send a paid request'), {
    trustedRoots: roots,
  });
  const sessions = await Promise.all(
    roots.map(async (workspacePath) => (await f.api('/api/sessions', post({ workspacePath }))).data.id),
  );
  const sessionId = sessions[0],
    q = '/api/schedules',
    id = randomUUID();
  const make = (kind, requestId, intervalMinutes = 15) =>
    f.api(q, post({ sessionId, kind, requestId, title: '人工复核', intervalMinutes }));
  assert.equal((await make('git', randomUUID(), 14)).status, 400);
  const r = (await make('proposal', id)).data;
  assert.equal((await make('proposal', id)).data.id, r.id);
  assert.equal((await make('daily', id)).status, 409);
  const act = (id, sessionId, action, requestId) =>
    f.api(q + '/' + id + '/actions', post({ sessionId, action, requestId }));
  const pauseId = randomUUID(), resumeId = randomUUID();
  assert.equal((await act(r.id, sessionId, 'pause', pauseId)).data.paused, true);
  const resumed = (await act(r.id, sessionId, 'resume', resumeId)).data;
  assert.equal(resumed.paused, false);
  assert.equal((await act(r.id, sessionId, 'pause', pauseId)).data.paused, false);
  assert.equal((await act(r.id, sessionId, 'resume', resumeId)).data.nextAt, resumed.nextAt);
  assert.equal((await act(r.id, sessionId, 'pause', resumeId)).status, 409);
  const runKey = randomUUID();
  await act(r.id, sessionId, 'run', runKey);
  await act(r.id, sessionId, 'run', runKey);
  const view = () => f.api(q + '?sessionId=' + sessionId);
  const items = (await view()).data.proposals;
  assert.equal(items.length, 1);
  assert.equal(
    (await f.api(q + '/proposals/' + items[0].id, post({ sessionId, decision: 'acknowledge' }))).data.status,
    'acknowledged',
  );
  assert.equal((await f.api(q + '?sessionId=' + sessions[1])).data.rules.length, 0);
  assert.equal((await act(r.id, sessions[1], 'run', randomUUID())).status, 404);
  const g = (await make('git', randomUUID())).data;
  for (let i = 0; i < 3; i++) await act(g.id, sessionId, 'run', randomUUID());
  assert.equal((await view()).data.rules.find((x) => x.id === g.id).paused, true);
  await f.daemon.close();
  const db = new DatabaseSync(f.databaseFile, { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT count(*) n FROM schedules').get().n, 2);
    assert.equal(db.prepare('SELECT count(*) n FROM schedule_proposals').get().n, 1);
  } finally {
    db.close();
  }
  assert.equal(f.up.requests.length, 0);
});

test('Git 巡检仅在出现改动后生成一项待处理建议，重复执行保留文件原字节', async (t) => {
  const root = await folder();
  t.after(() => remove(root));
  execFileSync('git', ['init', '-q', root], {windowsHide: true});
  const f = await fixture(t, () => assert.fail('inspection generated inference'), {trustedRoots: [root]});
  const sessionId = (await f.api('/api/sessions', post({workspacePath: root}))).data.id;
  const rule = (await f.api('/api/schedules', post({
    sessionId, kind: 'git', title: '查看工作区', intervalMinutes: 15, requestId: randomUUID(),
  }))).data;
  const run = () => f.api('/api/schedules/' + rule.id + '/actions', post({sessionId, action: 'run', requestId: randomUUID()}));
  const view = async () => (await f.api('/api/schedules?sessionId=' + sessionId)).data;
  assert.match((await run()).data.lastResult, /0 项/);
  assert.equal((await view()).proposals.length, 0);
  const name = path.join(root, 'user.txt');
  await writeFile(name, 'keep\r\n');
  assert.match((await run()).data.lastResult, /1 项/);
  await run();
  const proposal = (await view()).proposals[0];
  assert.equal((await view()).proposals.length, 1);
  assert.match(proposal.summary, /1 项/);
  assert.equal(await readFile(name, 'utf8'), 'keep\r\n');
  assert.equal(f.up.requests.length, 0);
});
