import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, post, folder, remove } from './util.mjs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { Store } from '../dist/store.js';
test('诊断包只包含白名单计数，无会话名、原文、鉴权或本机路径', async (t) => {
  const f = await fixture(t, () => assert.fail());
  const id = (await f.api('/api/sessions', post({ title: 'private-x-api-key-canary' }))).data.id;
  const get = (limit) => f.api('/api/diagnostics?sessionId=' + id + '&limit=' + limit);
  const v = (await get(1)).data;
  assert.equal(v.snapshots.length, 1);
  assert.equal(v.sqliteSchema, 1);
  assert.deepEqual(v.cooldownCounts, { credit: 0, resets: 0, window: 0, quota: 0, rate: 0, other: 0 });
  const text = JSON.stringify(v);
  assert.doesNotMatch(text, /porta-gw-|X-Porta-Token|-----BEGIN|Bearer\s|DPAPI/i);
  for (const x of [f.token, f.dir, 'private-x-api-key-canary', 'credentials.sqlite', 'bootToken', id])
    assert.ok(!text.includes(x));
  assert.equal((await get(101)).status, 400);
  assert.deepEqual(
    Object.keys(v.snapshots[0]).sort(),
    ['at', 'channels', 'halfOpen', 'openCircuits', 'pending', 'running'].sort(),
  );
});

test('未知 SQLite 版本在业务建表前拒绝，退出后仍可重新打开原库', async (t) => {
  const root = await folder();
  t.after(() => remove(root));
  const file = path.join(root, 'future.sqlite');
  const future = new DatabaseSync(file);
  future.exec('PRAGMA user_version=2');
  future.close();
  assert.throws(() => new Store(file), /UNSUPPORTED_DATABASE_VERSION/);
  assert.throws(() => new Store(file), /UNSUPPORTED_DATABASE_VERSION/);
  const check = new DatabaseSync(file, {readOnly: true});
  try {
    assert.equal(check.prepare('PRAGMA user_version').get().user_version, 2);
    assert.equal(check.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table'").get().n, 0);
  } finally { check.close(); }
});
