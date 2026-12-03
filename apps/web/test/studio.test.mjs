import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createServer as viteServer } from 'vite';
import { folder, remove } from '../../../packages/core/test/util.mjs';
import { videoBytes } from '../../../packages/media-channels/mock/media-bytes.mjs';
const slice = (b) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
async function modules(t) {
  const dir = await folder();
  t.after(() => remove(dir));
  const vite = await viteServer({
    configFile: false,
    cacheDir: dir,
    server: { middlewareMode: true, hmr: { server: createServer() }, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    esbuild: { jsx: 'automatic' },
  });
  t.after(() => vite.close());
  return vite;
}
test('AVI 预览显示原始 BGR 字节、逐帧变化，拒绝越界尺寸与截断', async (t) => {
  const vite = await modules(t),
    { readAvi } = await vite.ssrLoadModule('/src/zones/studios/avi-preview.ts');
  const video = videoBytes(2, Buffer.from([5, 40, 80]));
  const avi = readAvi(slice(video));
  assert.equal(avi.count, 2);
  assert.equal(avi.width, 2);
  assert.equal(avi.height, 2);
  assert.deepEqual([...avi.frame(0).slice(0, 4)], [80, 40, 5, 255]);
  assert.deepEqual([...avi.frame(1).slice(0, 4)], [80, 40, 22, 255]);
  assert.throws(() => readAvi(slice(video.subarray(0, -1))));
  const malformed = Buffer.from(video);
  malformed.writeInt32LE(2147483647, malformed.indexOf('strf') + 12);
  assert.throws(() => readAvi(slice(malformed)));
});

test('跨区传来的首帧在首屏保留，资产查询未完成或工作区不匹配时不能退化为无参考提交', async (t) => {
  const vite = await modules(t),
    { initialDraft, buildRequest } = await vite.ssrLoadModule('/src/zones/studios/StudioForm.tsx');
  const channel = { channelId: 'local', models: ['clip'], workflowTemplateIds: [] },
    id = 'selected-frame';
  const form = initialDraft([channel], id, 'pan');
  assert.equal(form.first, id);
  const request = (assets) => buildRequest(form, 'session', 'video', assets, [channel]);
  assert.throws(() => request([]), /当前资产列表/);
  const asset = { id, kind: 'image', sha256: 'a'.repeat(64) };
  assert.deepEqual(request([asset]).references, [
    { assetId: id, role: 'first_frame', expectedSha256: asset.sha256 },
  ]);
  assert.deepEqual(buildRequest({ ...form, first: '' }, 'session', 'video', [], [channel]).references, []);
});
test('媒体 HTTP 客户端校验本地预览字节，原单重试保持相同提交键与确认指纹', async (t) => {
  const vite = await modules(t),
    { studioClient } = await vite.ssrLoadModule('/src/shared/studio-client.ts');
  const expected = videoBytes(2, Buffer.from([1, 2, 3])),
    sha256 = createHash('sha256').update(expected).digest('hex');
  const sent = [];
  let failed = false,
    changes = false;
  const server = createServer(async (req, res) => {
    if (req.headers['x-porta-token'] !== 'local-fixture') {
      res.writeHead(401).end();
      return;
    }
    if (req.url.endsWith('/bytes?sessionId=s')) {
      const bytes = Buffer.from(expected);
      if (changes) bytes[bytes.length - 1] ^= 1;
      res.writeHead(200, { 'content-type': 'video/x-msvideo' }).end(bytes);
      return;
    }
    if (req.url === '/api/media/jobs' && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      sent.push(JSON.parse(Buffer.concat(chunks)));
      if (!failed) {
        failed = true;
        res.destroy();
        return;
      }
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ ok: true, data: { id: 'accepted' } }));
      return;
    }
    res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });
  const api = studioClient({
    mode: 'live',
    baseUrl: 'http://127.0.0.1:' + server.address().port,
    bootToken: 'local-fixture',
  });
  const a = { id: 'picture', mimeType: 'video/x-msvideo', sha256, byteLength: expected.length };
  const signal = new AbortController().signal;
  const blob = await api.bytes('s', a, signal);
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()), expected);
  changes = true;
  await assert.rejects(api.bytes('s', a, signal), /ASSET_HASH_MISMATCH/);
  const request = { kind: 'video', requestId: crypto.randomUUID() };
  const confirmation = 'a'.repeat(64);
  await assert.rejects(api.submit(request, confirmation));
  assert.equal((await api.submit(request, confirmation)).id, 'accepted');
  assert.deepEqual(sent, [
    { request, confirmation },
    { request, confirmation },
  ]);
});
