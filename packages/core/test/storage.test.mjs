import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { once } from 'node:events';
import path from 'node:path';
import { Store, startDaemon } from '@hlhaya-porta/core';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { folder, remove, upstream, channel, policy, client, post, waitRun, end, frame } from './util.mjs';

test('real SQLite writer waits for another connection and recovers after lock timeout', async (t) => {
  const dir = await folder(),
    file = path.join(dir, 'store.sqlite'),
    store = new Store(file, 500);
  t.after(async () => {
    store.close();
    await remove(dir);
  });
  const worker = new Worker(
    `
    const {parentPort,workerData}=require('node:worker_threads'),{DatabaseSync}=require('node:sqlite');
    const db=new DatabaseSync(workerData);db.exec('BEGIN IMMEDIATE');parentPort.postMessage('locked');
    parentPort.once('message',()=>setTimeout(()=>{db.exec('COMMIT');db.close();},100));`,
    { eval: true, workerData: file },
  );
  t.after(() => worker.terminate());
  await once(worker, 'message');
  worker.postMessage('release');
  const start = performance.now();
  assert.equal(store.create('wait', 'fixture').title, 'wait');
  assert.ok(performance.now() - start >= 70);
  const db = new DatabaseSync(file);
  try {
    assert.equal(db.prepare('pragma journal_mode').get().journal_mode, 'wal');
    db.exec('BEGIN IMMEDIATE');
    assert.throws(
      () => store.create('failed', 'fixture'),
      (e) => e.errcode === 5,
    );
    db.exec('ROLLBACK');
    assert.equal(store.create('after', 'fixture').title, 'after');
    assert.equal(store.sessions().length, 2);
  } finally {
    db.close();
  }
});
test('ownership, compactions and both orphan states survive reopen', async (t) => {
  const dir = await folder(),
    file = path.join(dir, 'store.sqlite');
  let store = new Store(file);
  t.after(async () => {
    store.close();
    await remove(dir);
  });
  const a = store.create('a', 'model'),
    b = store.create('b', 'model');
  const runA = store.accept(a.id, { clientTurnId: randomUUID(), text: 'a' }).run,
    runB = store.accept(b.id, { clientTurnId: randomUUID(), text: 'b' }).run;
  const compact = {
    id: randomUUID(),
    sessionId: a.id,
    compactedUpToMessageId: runA.userMessageId,
    summaryMarkdown: 'summary',
    createdAt: new Date().toISOString(),
  };
  store.addCompaction(compact);
  assert.throws(() => new Store(file));
  assert.equal(store.run(runA.runId).status, 'running');
  store.close();
  const db = new DatabaseSync(file);
  db.prepare("UPDATE runs SET status='waiting_approval' WHERE id=?").run(runB.runId);
  db.close();
  store = new Store(file);
  for (const r of [runA, runB]) {
    assert.equal(store.run(r.runId).status, 'interrupted');
    assert.equal(store.session(r.sessionId).activeRunId, undefined);
  }
  assert.deepEqual(store.detail(a.id).compactions, [compact]);
});
test('failover usage_logs contain one row per actual upstream attempt', async (t) => {
  const dir = await folder(),
    file = path.join(dir, 'store.sqlite');
  const a = await upstream((res) => res.writeHead(503).end()),
    b = await upstream((res) => {
      res.writeHead(200);
      res.write(frame({ content: 'ok' }));
      end(res);
    });
  const token = randomUUID(),
    daemon = await startDaemon({
      databaseFile: file,
      bootToken: token,
      gateway: new RelayGateway([channel('a', a.url), channel('b', b.url)], policy, async () => 'test'),
    });
  t.after(async () => {
    await daemon.close();
    await a.close();
    await b.close();
    await remove(dir);
  });
  const api = client(daemon.url, token),
    s = (await api('/api/sessions', post())).data;
  const r = (
    await api('/api/sessions/' + s.id + '/turns', post({ clientTurnId: randomUUID(), text: 'test' }))
  ).data.run;
  await waitRun(api, r.runId, 'completed');
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const logs = db
      .prepare('SELECT payload FROM usage_logs WHERE run_id=? ORDER BY attempt')
      .all(r.runId)
      .map((row) => JSON.parse(row.payload));
    assert.deepEqual(
      logs.map((l) => [l.channelId, l.status, l.usage.usageKnown]),
      [
        ['a', 'failed', false],
        ['b', 'succeeded', false],
      ],
    );
    assert.deepEqual([a.requests.length, b.requests.length], [1, 1]);
  } finally {
    db.close();
  }
});
