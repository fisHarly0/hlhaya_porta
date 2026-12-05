import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { crc32, deflateSync } from 'node:zlib';
import {
  StudioDrivers,
  connectComfyPreviewStream,
  decodeComfyBinaryFrame,
  extractComfyWorkflowFromPng,
  inferExposedFields,
  preflightComfyWorkflow,
} from '../dist/index.js';
import { imageBytes } from '../mock/media-bytes.mjs';

const sha256 = (b) => createHash('sha256').update(b).digest('hex');

function pngChunk(tag, data) {
  const name = Buffer.from(tag, 'ascii');
  const len = Buffer.alloc(4);
  const crc = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  crc.writeUInt32BE(crc32(data, crc32(name)), 0);
  return Buffer.concat([len, name, data, crc]);
}

function buildComfyPng(basePng, apiPrompt, uiWorkflow, useItxt = false) {
  const promptChunk = useItxt
    ? pngChunk(
        'iTXt',
        Buffer.concat([
          Buffer.from('prompt\0\x01\x00\0\0', 'latin1'),
          deflateSync(Buffer.from(JSON.stringify(apiPrompt), 'utf8')),
        ]),
      )
    : pngChunk(
        'tEXt',
        Buffer.concat([Buffer.from('prompt\0', 'latin1'), Buffer.from(JSON.stringify(apiPrompt), 'utf8')]),
      );
  const workflowChunk = pngChunk(
    'tEXt',
    Buffer.concat([Buffer.from('workflow\0', 'latin1'), Buffer.from(JSON.stringify(uiWorkflow), 'utf8')]),
  );
  const head = basePng.subarray(0, basePng.length - 12);
  const tail = basePng.subarray(basePng.length - 12);
  return Buffer.concat([head, promptChunk, workflowChunk, tail]);
}

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  if (len < 126) return Buffer.concat([Buffer.from([0x80 | opcode, len]), payloadBuf]);
  const header = Buffer.alloc(4);
  header[0] = 0x80 | opcode;
  header[1] = 126;
  header.writeUInt16BE(len, 2);
  return Buffer.concat([header, payloadBuf]);
}

function buildType1Frame(pngBuf) {
  const hdr = Buffer.alloc(8);
  hdr.writeUInt32BE(1, 0);
  hdr.writeUInt32BE(2, 4);
  return Buffer.concat([hdr, pngBuf]);
}

function buildType4Frame(pngBuf, meta) {
  const metaBytes = Buffer.from(JSON.stringify(meta), 'utf8');
  const hdr = Buffer.alloc(8);
  hdr.writeUInt32BE(4, 0);
  hdr.writeUInt32BE(metaBytes.length, 4);
  return Buffer.concat([hdr, metaBytes, pngBuf]);
}

test('026 PNG tEXt/iTXt 反解、暴露字段识别与缺失节点/模型预检（含 V3 COMBO）', () => {
  const basePng = imageBytes(8, 6, Buffer.from([40, 80, 120]));
  const apiPrompt = {
    1: {
      class_type: 'CLIPTextEncode',
      inputs: { text: 'sunrise over harbor' },
      _meta: { title: '$expose:正向提示词' },
    },
    2: {
      class_type: 'LoadImage',
      inputs: { image: 'init.png' },
      _meta: { title: '[暴露]尾帧参考 last_frame' },
    },
    3: {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: 'flux1-dev-missing.safetensors' },
    },
    4: {
      class_type: 'PulidFluxCustomNode',
      inputs: { weight: 0.8 },
    },
    9: {
      class_type: 'SaveImage',
      inputs: { images: ['3', 0] },
    },
  };
  const uiWorkflow = { version: 0.4, nodes: [{ id: 1 }, { id: 9 }] };

  const parsedText = extractComfyWorkflowFromPng(buildComfyPng(basePng, apiPrompt, uiWorkflow, false));
  assert.deepEqual(parsedText.apiPrompt, apiPrompt);
  assert.deepEqual(parsedText.uiWorkflow, uiWorkflow);

  const parsedItxt = extractComfyWorkflowFromPng(buildComfyPng(basePng, apiPrompt, uiWorkflow, true));
  assert.deepEqual(parsedItxt.apiPrompt, apiPrompt);

  const exposed = inferExposedFields(parsedText.apiPrompt);
  assert.equal(exposed.length, 2);
  assert.equal(exposed[0].roleHint, 'prompt');
  assert.equal(exposed[1].referenceRole, 'last_frame');

  const objectInfo = {
    CLIPTextEncode: { input: { required: { text: ['STRING'] } } },
    LoadImage: { input: { required: { image: [['sample.png']] } } },
    CheckpointLoaderSimple: {
      input: {
        required: {
          ckpt_name: ['COMBO', { options: ['sdxl_base.safetensors', 'juggernaut.safetensors'] }],
        },
      },
    },
    SaveImage: { output_node: true },
  };
  const report = preflightComfyWorkflow(apiPrompt, objectInfo);
  assert.equal(report.ready, false);
  assert.deepEqual(report.missingNodeTypes, ['PulidFluxCustomNode']);
  assert.deepEqual(report.missingModels, [
    { nodeId: '3', field: 'ckpt_name', modelName: 'flux1-dev-missing.safetensors' },
  ]);
  assert.deepEqual(report.outputNodeIds, ['9']);
});

test('026 ComfyUI 蒙版逆序上传重算哈希、8字节 Type1/Type4 预览解码、Batch 4 图与 interrupt/free', async (t) => {
  const batchPngs = [
    imageBytes(8, 6, Buffer.from([210, 40, 40])),
    imageBytes(8, 6, Buffer.from([40, 210, 40])),
    imageBytes(8, 6, Buffer.from([40, 40, 210])),
    imageBytes(8, 6, Buffer.from([210, 180, 40])),
  ];
  const previewPng = imageBytes(4, 4, Buffer.from([120, 140, 200]));
  const uploads = [];
  const prompts = new Map();
  const sockets = new Set();
  let interruptCount = 0;
  let freeCount = 0;

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);

    if (url.pathname === '/upload/image' || url.pathname === '/upload/mask') {
      const form = await new Response(raw, {
        headers: { 'content-type': req.headers['content-type'] },
      }).formData();
      const file = form.get('image');
      const originalRef = form.get('original_ref') ? JSON.parse(String(form.get('original_ref'))) : null;
      const renamed = url.pathname === '/upload/mask' ? `mask_${file.name}` : file.name;
      uploads.push({ route: url.pathname, name: renamed, originalRef });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ name: renamed, subfolder: '', type: 'input' }));
      return;
    }
    if (url.pathname === '/prompt' && req.method === 'POST') {
      const body = JSON.parse(raw.toString('utf8'));
      const id = 'prompt-batch-1';
      prompts.set(id, body);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ prompt_id: id }));
      return;
    }
    if (url.pathname.startsWith('/history/')) {
      const id = url.pathname.slice(9);
      const entry = prompts.get(id);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          [id]: {
            prompt: [1, id, entry.prompt, entry.extra_data, ['9']],
            status: { completed: true, status_str: 'success' },
            outputs: {
              9: {
                images: batchPngs.map((_, idx) => ({
                  filename: `out_${idx}.png`,
                  subfolder: 'batch',
                  type: 'output',
                })),
              },
            },
          },
        }),
      );
      return;
    }
    if (url.pathname === '/view') {
      const idx = Number.parseInt((url.searchParams.get('filename') ?? '').replace(/\D+/g, ''), 10) || 0;
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(batchPngs[idx]);
      return;
    }
    if (url.pathname === '/interrupt' && req.method === 'POST') {
      interruptCount += 1;
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
      return;
    }
    if (url.pathname === '/free' && req.method === 'POST') {
      freeCount += 1;
      res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
      return;
    }
    res.writeHead(404).end();
  });

  server.on('upgrade', (req, socket) => {
    const accept = createHash('sha1')
      .update(req.headers['sec-websocket-key'] + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    for (const s of sockets) s.destroy();
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });
  const origin = `http://127.0.0.1:${server.address().port}`;

  assert.equal(decodeComfyBinaryFrame(buildType1Frame(previewPng)).eventType, 1);
  assert.equal(
    decodeComfyBinaryFrame(buildType4Frame(previewPng, { prompt_id: 'prompt-batch-1', step: 3 })).eventType,
    4,
  );

  const receivedEvents = [];
  const wsStream = connectComfyPreviewStream({
    endpointUrl: origin,
    clientId: 'client-026',
    jobId: 'job-026',
    getPromptId: () => 'prompt-batch-1',
    maxFps: 20,
    onEvent: (ev) => receivedEvents.push(ev),
  });
  await wsStream.ready;
  const sock = [...sockets][0];
  sock.write(encodeWsFrame(0x2, buildType1Frame(previewPng)));
  await new Promise((r) => setTimeout(r, 70));
  sock.write(encodeWsFrame(0x2, buildType4Frame(previewPng, { prompt_id: 'prompt-batch-1' })));
  await new Promise((r) => setTimeout(r, 70));
  wsStream.close();
  assert.deepEqual(
    receivedEvents.filter((e) => e.type === 'preview_frame').map((e) => e.eventType),
    [1, 4],
  );

  const template = {
    id: 'wan-flf-graph',
    workflow: {
      1: { class_type: 'CLIPTextEncode', inputs: { text: '' } },
      2: { class_type: 'LoadImage', inputs: { image: 'a.png' }, _meta: { title: 'first_frame' } },
      3: { class_type: 'LoadImageMask', inputs: { image: 'm.png' }, _meta: { title: 'mask' } },
      4: { class_type: 'EmptyLatentImage', inputs: { width: 512, height: 512, batch_size: 1 } },
      5: { class_type: 'KSampler', inputs: { seed: 42, steps: 10 } },
      9: { class_type: 'SaveImage', inputs: { images: ['5', 0] } },
    },
    bindings: {
      prompt: { nodeId: '1', input: 'text' },
      seed: { nodeId: '5', input: 'seed' },
      steps: { nodeId: '5', input: 'steps' },
      batchCount: { nodeId: '4', input: 'batch_size' },
    },
    referenceBindings: [
      { role: 'first_frame', nodeId: '2', input: 'image' },
      { role: 'mask', nodeId: '3', input: 'image' },
    ],
    outputNodes: ['9'],
  };

  const drivers = new StudioDrivers(
    [
      {
        id: 'comfy-local',
        name: 'Comfy Local',
        kind: 'image',
        driver: 'comfyui-local',
        endpointUrl: origin,
        enabled: true,
        supportedModels: ['flux-dev'],
        workflowTemplates: [template],
      },
    ],
    async () => undefined,
  );

  const refImg = imageBytes(8, 6, Buffer.from([10, 20, 30]));
  const refMask = imageBytes(8, 6, Buffer.from([90, 80, 70]));
  const idMask = randomUUID();
  const idImg = randomUUID();

  // Pass mask BEFORE first_frame to verify non-mask uploads run first and workflowSha256 recomputes!
  const prepared = drivers.prepare(
    {
      idempotencyKey: randomUUID(),
      channelId: 'comfy-local',
      kind: 'image',
      model: 'flux-dev',
      prompt: 'smooth transition',
      workflowTemplateId: 'wan-flf-graph',
      batchCount: 4,
      references: [
        { assetId: idMask, role: 'mask' },
        { assetId: idImg, role: 'first_frame' },
      ],
    },
    [
      { assetId: idMask, role: 'mask', expectedSha256: sha256(refMask), mimeType: 'image/png', bytes: refMask },
      { assetId: idImg, role: 'first_frame', expectedSha256: sha256(refImg), mimeType: 'image/png', bytes: refImg },
    ],
  );

  const submitted = await drivers.submit(prepared);
  assert.equal(submitted.status, 'queued');
  assert.equal(uploads[0].route, '/upload/image');
  assert.equal(uploads[1].route, '/upload/mask');
  assert.equal(uploads[1].originalRef.filename, uploads[0].name);
  const sentGraph = prompts.get('prompt-batch-1').prompt;
  assert.equal(submitted.workflowSha256, sha256(Buffer.from(JSON.stringify(sentGraph))));

  const polled = await drivers.poll('comfy-local', submitted.remoteTaskId);
  assert.equal(polled.status, 'completed');
  assert.deepEqual(
    polled.assets.map((a) => a.sha256),
    batchPngs.map((b) => sha256(b)),
  );

  await drivers.comfyInterrupt('comfy-local', submitted.remoteTaskId);
  await drivers.comfyFree('comfy-local', { unloadModels: true, freeMemory: true });
  assert.equal(interruptCount, 1);
  assert.equal(freeCount, 1);
});
