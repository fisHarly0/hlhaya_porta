import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { startDaemon } from '@hlhaya-porta/core';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { fixture, folder, remove, post, client, policy } from './util.mjs';
test('重启后真实定时器恢复到期的配额巡检，全程没有模型调用', { timeout: 35000 }, async (t) => {
  const root = await folder();
  t.after(() => remove(root));
  const f = await fixture(t, () => assert.fail('定时巡检不允许发起推理'), { trustedRoots: [root] });
  const sessionId = (await f.api('/api/sessions', post({ workspacePath: root }))).data.id;
  const rule = (
    await f.api(
      '/api/schedules',
      post({ sessionId, kind: 'quota', title: '配额窗口', intervalMinutes: 15, requestId: randomUUID() }),
    )
  ).data;
  await f.daemon.close();
  const db = new DatabaseSync(f.databaseFile);
  try {
    db.prepare("UPDATE schedules SET body=json_set(body,'$.nextAt',?) WHERE id=?").run(
      '2000-01-01T00:00:00.000Z',
      rule.id,
    );
  } finally {
    db.close();
  }
  const daemon = await startDaemon({
    databaseFile: f.databaseFile,
    gateway: new RelayGateway([], policy, async () => null),
    bootToken: f.token,
    trustedRoots: [root],
  });
  try {
    const api = client(daemon.url, f.token);
    for (let i = 0; i < 120; i++) {
      const r = (await api('/api/schedules?sessionId=' + sessionId)).data.rules.find((r) => r.id === rule.id);
      if (r.lastAt) {
        assert.match(r.lastResult, /已知配额窗 0/);
        assert.equal(r.failures, 0);
        assert.equal(f.up.requests.length, 0);
        return;
      }
      await delay(200);
    }
    assert.fail('恢复的巡检未触发');
  } finally {
    await daemon.close();
  }
});
