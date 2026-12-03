import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { StudioDrivers, studioChannelSchema } from '../dist/index.js';
import { studioFixture, studioHash } from './studio-fixture.mjs';

async function setup(t) {
  const f = await studioFixture();
  t.after(() => f.close());
  const resolve = async (ref) => {
    assert.equal(ref, 'media-test');
    return 'synthetic-studio-token';
  };
  const create = () => new StudioDrivers(f.configs, resolve);
  const drivers = create();
  const req = (channelId, extra = {}) => ({
    channelId,
    model: channelId === 'video' ? 'video-model' : 'image-model',
    kind: channelId === 'video' ? 'video' : 'image',
    idempotencyKey: randomUUID(),
    prompt: 'a local frame',
    ...extra,
  });
  const ref = (role, assetId = randomUUID()) => ({
    assetId,
    role,
    expectedSha256: studioHash(f.png),
    bytes: Uint8Array.from(f.png),
    mimeType: 'image/png',
  });
  return { ...f, drivers, create, req, ref };
}
const grants = (refs) => refs.map(({ assetId, role }) => ({ assetId, role }));

test('OpenAI 提交真实 JSON 和 multipart 编辑，资产字节尺寸和 SHA 与上游原件一致', async (t) => {
  const f = await setup(t),
    plan = f.drivers.prepare(f.req('image', { params: { width: 8, height: 6 } }));
  const out = await f.drivers.submit(plan);
  assert.equal(out.status, 'completed');
  assert.deepEqual(
    [
      out.assets[0].width,
      out.assets[0].height,
      out.assets[0].sha256,
      out.revisedPrompt,
      out.reportedModel,
      out.seed,
    ],
    [8, 6, studioHash(f.png), 'upstream revision', 'reported-img', 41],
  );
  assert.equal(f.calls[0].path, '/v1/images/generations');
  assert.equal(f.calls[0].body.size, '8x6');
  await assert.rejects(f.drivers.submit(plan), { code: 'PREPARATION_INVALID_OR_USED' });
  const refs = [
    f.ref('subject_ref'),
    { ...f.ref('mask'), bytes: f.mask, expectedSha256: studioHash(f.mask) },
  ];
  const edit = f.drivers.prepare(f.req('image', { references: grants(refs) }), refs);
  refs[0].bytes.fill(0);
  assert.equal((await f.drivers.submit(edit)).status, 'completed');
  const call = f.calls.at(-1);
  assert.equal(call.path, '/v1/images/edits');
  const form = await new Response(call.bytes, { headers: { 'Content-Type': call.type } }).formData();
  for (const key of ['image', 'mask'])
    assert.equal(
      studioHash(Buffer.from(await form.get(key).arrayBuffer())),
      studioHash(key === 'mask' ? f.mask : f.png),
    );
  assert.ok(f.calls.every((c) => c.authorization === 'Bearer synthetic-studio-token'));
});

test('同源资产下载不携带渠道密钥，拒绝跨源、重定向、超限和伪装字节', async (t) => {
  const f = await setup(t),
    other = await studioFixture();
  t.after(() => other.close());
  f.controls.imageReply = 'url';
  const send = () => f.drivers.submit(f.drivers.prepare(f.req('image')));
  const valid = await send();
  assert.equal(valid.status, 'completed');
  assert.equal(f.calls.at(-1).authorization, undefined);
  for (const url of [other.origin + '/assets/result.png', '/redirect', '/huge']) {
    f.controls.downloadUrl = url;
    assert.equal((await send()).status, 'failed');
  }
  assert.equal(other.calls.length, 0);
  assert.equal(f.calls.filter((c) => c.path === '/never-follow-this').length, 0);
  f.controls.imageReply = 'corrupt';
  assert.equal((await send()).status, 'failed');
});
test('视频丢回执按旧键认领，重建驱动后只轮询原单；取消须由远端确认', async (t) => {
  const f = await setup(t),
    refs = [f.ref('first_frame'), f.ref('last_frame')];
  const spec = f.req('video', { references: grants(refs), params: { durationSec: 3 } });
  f.controls.loseNextVideo = true;
  assert.equal((await f.drivers.submit(f.drivers.prepare(spec, refs))).status, 'submit_uncertain');
  const recovered = f.create(),
    found = await recovered.lookup('video', spec.idempotencyKey);
  assert.equal(found.remoteTaskId, 'job-1');
  assert.equal(found.progressPercent, 36);
  f.controls.completeVideo = true;
  const complete = await recovered.poll('video', found.remoteTaskId);
  assert.equal(complete.status, 'completed');
  assert.equal(complete.assets[0].sha256, studioHash(f.avi));
  assert.equal(complete.assets[0].durationSec, 3);
  assert.equal(f.calls.filter((r) => r.method === 'POST' && r.path === '/jobs').length, 1);
  const sent = f.calls[0];
  assert.equal(sent.key, spec.idempotencyKey);
  for (const asset of sent.body.references) {
    assert.equal(asset.sha256, studioHash(f.png));
    assert.equal(studioHash(Buffer.from(asset.bytesBase64, 'base64')), asset.sha256);
  }
  assert.equal((await recovered.lookup('video', 'unknown')).status, 'submit_uncertain');
  assert.equal((await recovered.cancel('video', found.remoteTaskId)).status, 'cancelled');
  assert.equal(f.calls.at(-1).path, '/jobs/job-1/cancel');
});
test('Comfy 工作流哈希绑定发送图、宿主参数和采样 seed，经 history 与 view 取回原始图像', async (t) => {
  const f = await setup(t),
    spec = f.req('comfy', { workflowTemplateId: 'host-graph', seed: 19, params: { steps: 12 } });
  const prepared = f.drivers.prepare(spec);
  assert.equal(prepared.workflowSha256, studioHash(Buffer.from(prepared.recipe.workflowSnapshotJson)));
  const job = await f.drivers.submit(prepared);
  assert.equal(job.status, 'queued');
  const sent = f.calls[0];
  assert.equal(sent.path, '/prompt');
  assert.equal(sent.body.client_id, spec.idempotencyKey);
  assert.equal(JSON.stringify(sent.body.prompt), prepared.recipe.workflowSnapshotJson);
  assert.equal(sent.body.prompt['1'].inputs.text, spec.prompt);
  assert.deepEqual(sent.body.prompt['3'].inputs, { seed: 19, steps: 12 });
  assert.equal((await f.drivers.poll('comfy', job.remoteTaskId)).status, 'running');
  f.controls.completeComfy = true;
  const done = await f.create().poll('comfy', job.remoteTaskId);
  assert.equal(done.status, 'completed');
  assert.equal(done.seed, 19);
  assert.equal(done.assets[0].sha256, studioHash(f.png));
  assert.equal(f.calls.at(-1).path, '/view');
  assert.equal(f.calls.at(-1).authorization, undefined);
  assert.equal(f.calls.filter((c) => c.path === '/prompt').length, 1);
});
test('回执已确认的错误资产以原单号结案，临时下载故障保留原单查询', async (t) => {
  const f = await setup(t);
  const job = await f.drivers.submit(f.drivers.prepare(f.req('video')));
  f.controls.completeVideo = true;
  f.controls.videoAssetUrl = '/absent';
  const temporarilyUnavailable = await f.drivers.poll('video', job.remoteTaskId);
  assert.equal(temporarilyUnavailable.status, 'running');
  assert.equal(temporarilyUnavailable.remoteTaskId, job.remoteTaskId);
  f.controls.videoAssetUrl = '/huge';
  const invalid = await f.drivers.lookup('video', f.calls[0].body.idempotencyKey);
  assert.equal(invalid.status, 'failed');
  assert.equal(invalid.reason, 'MEDIA_BODY_LIMIT');
  assert.equal(invalid.remoteTaskId, job.remoteTaskId);
  assert.equal(f.calls.filter((c) => c.path === '/jobs' && c.method === 'POST').length, 1);
  const workflow = await f.drivers.submit(
    f.drivers.prepare(f.req('comfy', { workflowTemplateId: 'host-graph' })),
  );
  f.controls.completeComfy = true;
  f.controls.invalidView = true;
  const corrupt = await f.drivers.poll('comfy', workflow.remoteTaskId);
  assert.deepEqual(
    [corrupt.status, corrupt.reason, corrupt.remoteTaskId],
    ['failed', 'INVALID_PNG', workflow.remoteTaskId],
  );
});
test('目录只公开启用项，模板、角色、引用摘要、本机端点与渠道能力不符时无任何出站', async (t) => {
  const f = await setup(t),
    c = f.configs[2];
  assert.equal(
    studioChannelSchema.safeParse({ ...c, endpointUrl: 'https://example.invalid' }).success,
    false,
  );
  const choices = f.drivers.catalog();
  assert.equal(choices.length, 3);
  assert.equal(JSON.stringify(choices).includes('credentialRef'), false);
  assert.equal(JSON.stringify(choices).includes('endpointUrl'), false);
  const bad = f.ref('first_frame');
  bad.expectedSha256 = '0'.repeat(64);
  assert.throws(() => f.drivers.prepare(f.req('video', { references: grants([bad]) }), [bad]), {
    code: 'ASSET_HASH_MISMATCH',
  });
  for (const changes of [
    { workflowTemplateId: 'no-such-template' },
    { workflowTemplateId: 'host-graph', params: { workflow: {} } },
    { workflowTemplateId: 'host-graph', negativePrompt: 'unregistered binding' },
  ]) {
    assert.throws(() => f.drivers.prepare(f.req('comfy', changes)));
  }
  await assert.rejects(f.drivers.cancel('comfy', 'id'), { code: 'CANCEL_NOT_SUPPORTED' });
  await assert.rejects(f.drivers.lookup('image', 'key'), { code: 'LOOKUP_NOT_SUPPORTED' });
  assert.equal(f.calls.length, 0);
});
test('恢复使用相同实际目的地和输出白名单，变更配置可检测并阻止原单被错认', async (t) => {
  const f = await setup(t),
    spec = f.req('video'),
    job = f.drivers.prepare(spec);
  const route = job.routeSha256;
  assert.equal(route, f.drivers.routeBinding('video'));
  const mk = (opts = {}, resolve = async () => undefined) =>
    new StudioDrivers([{ ...f.configs[1], ...opts }], resolve);
  assert.equal(route, mk({ driver: 'async-rest-poll', endpointUrl: f.origin + '/' }).routeBinding('video'));
  assert.equal(route, mk({}, async () => 'rotated-value').routeBinding('video'));
  assert.notEqual(route, mk({ endpointUrl: f.origin + '/other' }).routeBinding('video'));
  assert.notEqual(route, mk({ credentialRef: 'another-ref' }).routeBinding('video'));
  const comfy = f.drivers.routeBinding('comfy');
  const other = new StudioDrivers(
    [{ ...f.configs[2], workflowTemplates: [{ ...f.template, outputNodes: ['3'] }] }],
    async () => undefined,
  );
  assert.notEqual(comfy, other.routeBinding('comfy'));
  f.controls.rejectNextVideo = true;
  const failed = await f.drivers.submit(job);
  assert.equal(failed.status, 'failed');
  assert.equal(f.calls.filter((c) => c.path === '/jobs' && c.method === 'POST').length, 1);
});
