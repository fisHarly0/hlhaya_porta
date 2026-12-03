import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { LocalMediaAdapter } from '@hlhaya-porta/media-channels';
import { startMediaMock } from './mock.mjs';
import { imageBytes } from '../mock/media-bytes.mjs';
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function fixture(t) {
  const mock = await startMediaMock();
  t.after(mock.close);
  const channels = ['A', 'B', 'C'].map((id, i) => ({
    id,
    name: id,
    kind: i === 0 ? 'image' : 'video',
    driver: 'local-mock',
    endpointUrl: mock.endpoint(id),
    modelMapping: { logical: id + '-v1' },
    enabled: true,
  }));
  const adapter = new LocalMediaAdapter(channels);
  const image = {
    idempotencyKey: 'a-item',
    channelId: 'A',
    kind: 'image',
    model: 'logical',
    strictPin: true,
    pinnedUpstreamModel: 'A-v1',
    prompt: 'fixture',
    params: { width: 24, height: 12, count: 1 },
  };
  const video = {
    idempotencyKey: 'b-item',
    channelId: 'B',
    kind: 'video',
    model: 'logical',
    strictPin: true,
    pinnedUpstreamModel: 'B-v1',
    prompt: 'fixture',
    params: { durationSec: 5 },
  };
  return { mock, channels, adapter, image, video };
}
test('A creates one measured PNG and B receives exactly the authorized first-frame bytes for a 5s video', async (t) => {
  const { adapter, mock, image, video } = await fixture(t),
    gates = [];
  assert.equal(new Set(['A', 'B', 'C'].map((id) => new URL(mock.endpoint(id)).origin)).size, 3);
  const a = await adapter.submit(image, [], { beforeSend: (i) => gates.push(i) });
  assert.equal(a.status, 'completed');
  assert.equal(a.reportedModel, 'A-v1');
  const asset = a.assets[0];
  assert.equal(asset.sha256, hash(asset.bytes));
  assert.deepEqual([asset.width, asset.height], [24, 12]);
  assert.deepEqual(gates[0].units, { calls: 1, images: 1, pixels: 288, videoSeconds: 0 });
  const transfer = {
    assetId: 'asset-1',
    role: 'first_frame',
    sourceJobId: 'job-A-current',
    bytes: Buffer.from(asset.bytes),
    expectedSha256: asset.sha256,
  };
  const b = await adapter.submit(video, [transfer], {
    async beforeSend(info) {
      gates.push(info);
      transfer.bytes.fill(0); // Gate 执行期间改变源缓冲区，实际发包仍须对应获准的 SHA。
      await Promise.resolve();
    },
  });
  assert.deepEqual([b.status, b.assets[0].kind, b.assets[0].durationSec], ['completed', 'video', 5]);
  assert.equal(b.assets[0].sha256, hash(b.assets[0].bytes));
  assert.deepEqual(gates[1].units, { calls: 1, images: 0, pixels: 0, videoSeconds: 5 });
  assert.deepEqual(gates[1].references, [
    {
      role: 'first_frame',
      assetId: 'asset-1',
      sourceJobId: 'job-A-current',
      sha256: asset.sha256,
      byteLength: asset.bytes.length,
    },
  ]);
  assert.deepEqual(
    mock.submissions.map((s) => s.channelId),
    ['A', 'B'],
  );
  assert.ok(mock.submissions[1].references[0].matches);
  assert.equal(mock.submissions[1].references[0].sha256, asset.sha256);
  assert.deepEqual(
    adapter.catalog().map((e) => e.capability),
    ['image', 'video', 'video'],
  );
});
test('denied materials, stale versions, unrecognized models and out-of-range durations produce zero POSTs', async (t) => {
  const { adapter, mock, video } = await fixture(t),
    bytes = Buffer.from('authorized'),
    input = { assetId: 'ref', role: 'first_frame', bytes, expectedSha256: hash(bytes) };
  const gate = { beforeSend() {} };
  await assert.rejects(adapter.submit(video, [], gate), { code: 'MISSING_FIRST_FRAME' });
  await assert.rejects(adapter.submit(video, [{ ...input, expectedSha256: '0'.repeat(64) }], gate), {
    code: 'ASSET_HASH_MISMATCH',
  });
  await assert.rejects(adapter.submit({ ...video, params: { durationSec: 61 } }, [input], gate), {
    code: 'INVALID_MEDIA_PARAMS',
  });
  await assert.rejects(adapter.submit({ ...video, pinnedUpstreamModel: 'C-v1' }, [input], gate), {
    code: 'PIN_CHANGED',
  });
  await assert.rejects(adapter.submit({ ...video, model: 'unknown' }, [input], gate), {
    code: 'PINNED_MODEL_UNAVAILABLE',
  });
  await assert.rejects(adapter.submit(video, [input], {}), { code: 'DISPATCH_GATE_REQUIRED' });
  await assert.rejects(
    adapter.submit(video, [input], {
      async beforeSend() {
        throw Error('Audit unavailable');
      },
    }),
    /Audit unavailable/,
  );
  const cancel = new AbortController();
  const stopped = await adapter.submit(video, [input], {
    signal: cancel.signal,
    beforeSend: () => cancel.abort(),
  });
  assert.equal(stopped.status, 'not_accepted');
  assert.equal(stopped.reason, 'LOCAL_DISPATCH_CANCELLED');
  assert.equal(mock.submissions.length, 0);
});
test('lost accepted receipt is queried by original key after reopening and never triggers another POST', async (t) => {
  const { adapter, mock, channels, video } = await fixture(t),
    bytes = Buffer.from('frame');
  mock.dropNextReceipt('B');
  const lost = await adapter.submit(
    video,
    [{ assetId: 'ref', role: 'first_frame', expectedSha256: hash(bytes), bytes }],
    { beforeSend() {} },
  );
  assert.equal(lost.status, 'submit_uncertain');
  const afterRestart = new LocalMediaAdapter(channels);
  const found = await afterRestart.lookup('B', video.idempotencyKey, undefined, undefined, video);
  assert.equal(found.status, 'completed');
  assert.equal(
    (await afterRestart.lookup('B', video.idempotencyKey, found.remoteTaskId)).assets[0].sha256,
    found.assets[0].sha256,
  );
  assert.equal((await afterRestart.lookup('B', 'never-seen')).status, 'submit_uncertain');
  assert.deepEqual(
    mock.submissions.map((s) => s.channelId),
    ['B'],
  );
  assert.deepEqual(
    mock.queries.map((q) => q.channelId),
    ['B', 'B', 'B'],
  );
});
test('only explicit rejection matching channel and original key confirms nonacceptance', async (t) => {
  const { mock, adapter, image } = await fixture(t);
  mock.denyNext('A', 503);
  assert.equal((await adapter.submit(image, [], { beforeSend() {} })).status, 'not_accepted');
  assert.equal((await adapter.lookup('A', image.idempotencyKey)).status, 'not_accepted');
  assert.deepEqual(
    mock.submissions.map((s) => s.channelId),
    ['A'],
  );
});
test('rejects external endpoints, redirects, mismatched receipt identity and mislabeled output bytes', async (t) => {
  const { channels, mock, image } = await fixture(t);
  for (const endpointUrl of [
    'https://example.invalid',
    'http://localhost:123',
    'http://127.0.0.1:80/?target=x',
  ])
    assert.throws(() => new LocalMediaAdapter([{ ...channels[0], endpointUrl }]));
  let method = 'redirect';
  const bytes = imageBytes(24, 12, Buffer.from([1, 2, 3]));
  const server = createServer((req, res) => {
    req.resume();
    if (method === 'redirect') return res.writeHead(307, { location: mock.endpoint('C') + '/jobs' }).end();
    const asset = {
      kind: 'image',
      width: method === 'wrong-size' ? 20 : 24,
      height: 12,
      mimeType: 'image/png',
      bytesBase64: bytes.toString('base64'),
      sha256: method === 'bad-hash' ? '0'.repeat(64) : hash(bytes),
    };
    res.writeHead(200, { 'content-type': 'application/json' }).end(
      JSON.stringify({
        channelId: 'A',
        idempotencyKey: method === 'wrong-key' ? 'different-key' : image.idempotencyKey,
        status: 'completed',
        remoteTaskId: 'r1',
        assets: [asset],
      }),
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise((done) => server.close(done));
  });
  const adapter = new LocalMediaAdapter([
    { ...channels[0], endpointUrl: 'http://127.0.0.1:' + server.address().port },
  ]);
  for (method of ['redirect', 'bad-hash', 'wrong-size', 'wrong-key'])
    assert.equal((await adapter.submit(image, [], { beforeSend() {} })).status, 'submit_uncertain');
  assert.equal(mock.submissions.length, 0);
});
