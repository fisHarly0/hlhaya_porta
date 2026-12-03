import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startDaemon } from '@hlhaya-porta/core';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import { client, folder, policy, post, remove } from './util.mjs';
import { studioFixture } from '../../media-channels/test/studio-fixture.mjs';
const hash = (b) => createHash('sha256').update(b).digest('hex');
async function setup(t) {
  const dir = await folder(),
    one = path.join(dir, 'one'),
    two = path.join(dir, 'two'),
    cas = path.join(dir, 'cas');
  await mkdir(one);
  await mkdir(two);
  await writeFile(path.join(one, 'storyboard.md'), 'private upper\nframe text\nprivate lower\n');
  const remote = await studioFixture(),
    token = randomUUID();
  const options = {
    databaseFile: path.join(dir, 'db.sqlite'),
    trustedRoots: [one, two],
    bootToken: token,
    gateway: new RelayGateway([], policy, async () => null),
    mediaDirectory: cas,
    mediaChannels: remote.configs.map((c) => ({ ...c, pollIntervalMs: 110 })),
    mediaCredential: async () => 'studio-fixture',
  };
  let daemon = await startDaemon(options),
    api = client(daemon.url, token);
  t.after(async () => {
    await daemon.close();
    await remote.close();
    await remove(dir);
  });
  const sessionId = (await api('/api/sessions', post({ workspacePath: one }))).data.id,
    other = (await api('/api/sessions', post({ workspacePath: two }))).data.id;
  const req = () => ({
    sessionId,
    requestId: randomUUID(),
    kind: 'image',
    channelId: 'image',
    model: 'image-model',
    prompt: 'draw',
    references: [],
    document: { relativePath: 'storyboard.md', startLine: 2, endLine: 2 },
  });
  async function wait(id, pred) {
    const until = Date.now() + 10000;
    let last;
    while (Date.now() < until) {
      last = (await api('/api/media/jobs/' + id + '?sessionId=' + sessionId)).data;
      if (pred(last)) return last;
      await delay(30);
    }
    throw Error(JSON.stringify(last));
  }
  return {
    dir,
    one,
    two,
    remote,
    sessionId,
    other,
    req,
    wait,
    cas,
    token,
    api: (...a) => api(...a),
    url: () => daemon.url,
    restart: async (opts = {}) => {
      await daemon.close();
      daemon = await startDaemon({ ...options, ...opts });
      api = client(daemon.url, token);
    },
  };
}
test('两工作区资产与二进制隔离，重生成的源文稿版本与哈希确认，CAS 去重', async (t) => {
  const f = await setup(t),
    request = f.req(),
    call = (path, v) => f.api('/api/media/' + path, post(v));
  const preview = (await call('preview', request)).data;
  assert.equal(preview.source.excerpt, 'frame text');
  const receipt = await call('jobs', { request, confirmation: preview.confirmation });
  assert.ok(receipt.ok, JSON.stringify(receipt));
  const done = await f.wait(receipt.data.id, (j) => j.status === 'completed');
  const a = done.assets[0];
  assert.equal(a.sha256, hash(await readFile(path.join(f.cas, a.sha256))));
  assert.equal(a.source.sha256, hash(await readFile(path.join(f.one, 'storyboard.md'))));
  assert.ok(!a.recipe.prompt.includes('private upper'));
  const meta = '/api/media/assets/' + a.id;
  assert.equal((await f.api(meta + '?sessionId=' + f.other)).ok, false);
  const denied = await fetch(f.url() + meta + '/bytes?sessionId=' + f.other, {
    headers: { Authorization: 'Bearer ' + f.token },
  });
  assert.equal(denied.status, 404);
  assert.deepEqual((await f.api('/api/media/assets?sessionId=' + f.other)).data, []);
  assert.equal((await call('jobs', { request })).data.id, done.id);
  const originalCalls = f.remote.calls.length;
  await writeFile(path.join(f.one, 'storyboard.md'), 'upper\nchanged frame\nlower\n');
  const regen = { ...request, requestId: randomUUID(), fromAssetId: a.id };
  const drift = (await call('preview', regen)).data;
  assert.ok(drift.changes.some((d) => d.kind === 'doc_changed' && d.oldValue === a.source.sha256));
  assert.equal(
    (await call('jobs', { request: regen, confirmation: preview.confirmation })).error.code,
    'RECIPE_CONFIRMATION_REQUIRED',
  );
  assert.equal(f.remote.calls.length, originalCalls);
  const renewed = await call('jobs', { request: regen, confirmation: drift.confirmation });
  const next = await f.wait(renewed.data.id, (j) => j.status === 'completed');
  assert.equal(next.assets[0].sha256, a.sha256);
  assert.equal((await readdir(f.cas)).length, 1);
  await writeFile(path.join(f.cas, a.sha256), 'corrupt');
  assert.equal(
    (
      await fetch(f.url() + meta + '/bytes?sessionId=' + f.sessionId, {
        headers: { Authorization: 'Bearer ' + f.token },
      })
    ).status,
    409,
  );
});
test('已受理视频重启沿原号轮询；改变渠道目的地时原单冻结', async (t) => {
  const f = await setup(t);
  await writeFile(path.join(f.one, 'ref.png'), f.remote.png);
  const ref = (
    await f.api(
      '/api/media/import',
      post({ sessionId: f.sessionId, relativePath: 'ref.png', expectedSha256: hash(f.remote.png) }),
    )
  ).data;
  const req = {
    ...f.req(),
    kind: 'video',
    channelId: 'video',
    model: 'video-model',
    references: [{ assetId: ref.id, role: 'first_frame', expectedSha256: ref.sha256 }],
    params: { durationSec: 5 },
  };
  f.remote.controls.completeVideo = false;
  const unconfirmed = await f.api('/api/media/jobs', post({ request: req }));
  assert.equal(unconfirmed.error.code, 'RECIPE_CONFIRMATION_REQUIRED');
  assert.equal(f.remote.calls.length, 0);
  const confirm = (await f.api('/api/media/preview', post(req))).data.confirmation;
  const id = (await f.api('/api/media/jobs', post({ request: req, confirmation: confirm }))).data.id;
  const running = await f.wait(id, (j) => j.remoteTaskId);
  const replacement = await studioFixture();
  t.after(() => replacement.close());
  await f.restart({ mediaChannels: replacement.configs.map((c) => ({ ...c, pollIntervalMs: 100 })) });
  const frozen = await f.wait(id, (j) => j.reason === 'MEDIA_ROUTE_CHANGED');
  assert.equal(frozen.remoteTaskId, running.remoteTaskId);
  assert.equal(replacement.calls.length, 0);
  const cancel = await f.api(
    '/api/media/jobs/' + id + '/actions',
    post({ sessionId: f.sessionId, action: { kind: 'cancel' } }),
  );
  assert.equal(cancel.error.code, 'MEDIA_ROUTE_CHANGED');
  await f.restart();
  f.remote.controls.completeVideo = true;
  const recovered = await f.api(
    '/api/media/jobs/' + id + '/actions',
    post({ sessionId: f.sessionId, action: { kind: 'query' } }),
  );
  assert.equal(recovered.data.status, 'completed');
  assert.equal(recovered.data.remoteTaskId, running.remoteTaskId);
  assert.equal(recovered.data.assets[0].parentRefs[0].expectedSha256, ref.sha256);
});
test('截断 PNG 无法导入；凭据缺失在出网前失败，提交次数为零', async (t) => {
  const f = await setup(t);
  await writeFile(path.join(f.one, 'broken.png'), f.remote.png.subarray(0, 24));
  const imported = await f.api(
    '/api/media/import',
    post({ sessionId: f.sessionId, relativePath: 'broken.png' }),
  );
  assert.equal(imported.ok, false);
  assert.deepEqual((await f.api('/api/media/assets?sessionId=' + f.sessionId)).data, []);
  assert.deepEqual(await readdir(f.cas), []);
  await f.restart({ mediaCredential: async () => undefined });
  const request = f.req(),
    confirm = (await f.api('/api/media/preview', post(request))).data.confirmation;
  const created = await f.api('/api/media/jobs', post({ request, confirmation: confirm }));
  const job = await f.wait(created.data.id, (j) => j.status === 'failed');
  assert.equal(job.reason, 'CREDENTIAL_UNAVAILABLE');
  assert.equal(f.remote.calls.length, 0);
});
