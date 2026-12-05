import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  StudioDrivers,
  assertCustomHttpTargetAllowed,
  isPublicIpAddress,
  normalizeVideoRequestByFamily,
  studioChannelSchema,
} from '../dist/index.js';
import { imageBytes } from '../mock/media-bytes.mjs';

const sha256 = (b) => createHash('sha256').update(b).digest('hex');

test('026 五类视频模型家族参数防呆吸附（Seedance / Wan / Veo / Kling / Sora）', () => {
  const seedance = normalizeVideoRequestByFamily({
    model: 'doubao-seedance-1-5-pro',
    prompt: 'ocean waves',
    size: '1024×1024',
    durationSec: '7',
    firstFrameDataUrl: 'data:image/png;base64,AAAA',
  });
  assert.equal(seedance.family, 'seedance');
  assert.equal(seedance.body.resolution, '1080p');
  assert.equal(seedance.body.duration, 5);
  assert.ok(seedance.snappedNote?.includes('seedance'));

  const wan = normalizeVideoRequestByFamily({
    model: 'wan2.2-i2v-plus',
    prompt: 'bamboo forest',
    size: '1280x720',
    durationSec: 8,
  });
  assert.equal(wan.family, 'wan');
  assert.equal(wan.body.parameters.resolution, '720P');
  assert.equal(wan.body.parameters.duration, 10);
  assert.ok(wan.snappedNote?.includes('wan'));

  const veo = normalizeVideoRequestByFamily({
    model: 'veo-3.1-generate-preview',
    prompt: 'city timelapse',
    size: '1024×1024',
    aspectRatio: '1:1',
    durationSec: '7',
  });
  assert.equal(veo.family, 'veo');
  assert.equal(veo.body.seconds, 6);
  assert.equal(veo.body.size, '1280x720');
  assert.equal('aspect_ratio' in veo.body, false);
  assert.ok(veo.snappedNote?.includes('1024×1024 -> 1280x720'));

  const kling = normalizeVideoRequestByFamily({
    model: 'kling-v1-6',
    prompt: 'mountain mist',
    size: '720x1280',
    durationSec: 9,
  });
  assert.equal(kling.family, 'kling');
  assert.equal(kling.body.aspect_ratio, '9:16');
  assert.equal(kling.body.duration, '10');

  const sora = normalizeVideoRequestByFamily({
    model: 'sora-2',
    prompt: 'neon street',
    size: '1024x1024',
    aspectRatio: '16:9',
    durationSec: 7,
  });
  assert.equal(sora.family, 'generic');
  assert.equal(sora.body.seconds, '8');
  assert.equal(sora.body.size, '1280x720');
  assert.equal('aspect_ratio' in sora.body, false);
});

test('026 自定义 HTTP 生图驱动：BlockList SSRF 防护、点路径提取与损坏产物确定性失败', async (t) => {
  assert.equal(isPublicIpAddress('8.8.8.8'), true);
  assert.equal(isPublicIpAddress('2606:4700:4700::1111'), true);
  assert.equal(isPublicIpAddress('127.0.0.1'), false);
  assert.equal(isPublicIpAddress('::ffff:127.0.0.1'), false);
  assert.equal(isPublicIpAddress('64:ff9b::a9fe:a9fe'), false);
  assert.equal(isPublicIpAddress('2002:7f00:1::1'), false);

  for (const blocked of [
    'https://10.0.0.8/gen',
    'https://172.20.0.1/gen',
    'https://192.168.1.10/gen',
    'https://169.254.169.254/latest/meta-data',
    'https://localhost./gen',
    'https://redis/gen',
    'https://svc.internal/gen',
    'https://[64:ff9b::a9fe:a9fe]/gen',
    'http://127.0.0.1:8188/gen',
  ]) {
    assert.throws(
      () => assertCustomHttpTargetAllowed(new URL(blocked), new URL('https://api.vendor.example'), false),
      { code: 'CUSTOM_HTTP_SSRF_BLOCKED' },
    );
  }

  assert.equal(
    studioChannelSchema.safeParse({
      id: 'bad-lan',
      name: 'Bad LAN',
      kind: 'image',
      driver: 'custom-http-image',
      endpointUrl: 'https://192.168.1.20',
      enabled: true,
      supportedModels: ['m1'],
      customHttpProvider: {
        id: 'p1',
        name: 'P1',
        submit: { path: '/v1/draw', result: { b64JsonPaths: ['data.0.b64'] } },
      },
    }).success,
    false,
  );

  const img1 = imageBytes(8, 6, Buffer.from([55, 110, 165]));
  const img2 = imageBytes(8, 6, Buffer.from([165, 110, 55]));
  let returnCorruptOnNextPoll = false;

  const customSrv = createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (u.pathname === '/custom/submit') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ task_id: 'custom-task-9' }));
      return;
    }
    if (u.pathname === '/custom/tasks/custom-task-9') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          state: 'SUCCEEDED',
          result: {
            items: returnCorruptOnNextPoll
              ? [{ url: '/out/corrupt.png' }]
              : [{ url: '/out/1.png' }, { url: '/out/2.png' }],
            seed: 777,
          },
        }),
      );
      return;
    }
    if (u.pathname === '/out/corrupt.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(Buffer.from('not-a-valid-png'));
      return;
    }
    if (u.pathname === '/out/1.png' || u.pathname === '/out/2.png') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(u.pathname.endsWith('1.png') ? img1 : img2);
      return;
    }
    res.writeHead(404).end();
  });
  customSrv.listen(0, '127.0.0.1');
  await once(customSrv, 'listening');
  t.after(async () => {
    customSrv.closeAllConnections();
    await new Promise((r) => customSrv.close(r));
  });
  const customOrigin = `http://127.0.0.1:${customSrv.address().port}`;

  const customDrivers = new StudioDrivers(
    [
      {
        id: 'custom-img',
        name: 'Custom Relay Image',
        kind: 'image',
        driver: 'custom-http-image',
        endpointUrl: customOrigin,
        enabled: true,
        supportedModels: ['mid-relay-v1'],
        customHttpProvider: {
          id: 'relay-spec',
          name: 'Relay Spec',
          allowLoopback: true,
          submit: { path: '/custom/submit', taskIdPath: 'task_id' },
          poll: {
            path: '/custom/tasks/{{taskId}}',
            statusPath: 'state',
            successValues: ['SUCCEEDED'],
            failureValues: ['FAILED'],
            result: { imageUrlPaths: ['result.items.*.url'], seedPath: 'result.seed' },
          },
        },
      },
    ],
    async () => undefined,
  );

  const customPrep = customDrivers.prepare({
    idempotencyKey: randomUUID(),
    channelId: 'custom-img',
    kind: 'image',
    model: 'mid-relay-v1',
    prompt: 'architectural sketch',
    batchCount: 2,
  });
  const customSub = await customDrivers.submit(customPrep);
  assert.equal(customSub.status, 'queued');

  const customDone = await customDrivers.poll('custom-img', customSub.remoteTaskId);
  assert.equal(customDone.status, 'completed');
  assert.equal(customDone.seed, 777);
  assert.deepEqual(
    customDone.assets.map((a) => a.sha256),
    [sha256(img1), sha256(img2)],
  );

  // Deterministic failure on corrupt completed asset (never throws out to infinite poll loop)
  returnCorruptOnNextPoll = true;
  const corruptReceipt = await customDrivers.poll('custom-img', customSub.remoteTaskId);
  assert.equal(corruptReceipt.status, 'failed');
  assert.equal(corruptReceipt.reason, 'INVALID_ASSET_FORMAT');
});
