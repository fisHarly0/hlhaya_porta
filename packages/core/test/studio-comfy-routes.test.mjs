import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { crc32 } from 'node:zlib';
import { imageBytes } from '../../media-channels/mock/media-bytes.mjs';
import { fixture } from './util.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

function pngChunk(tag, data) {
  const name = Buffer.from(tag, 'ascii');
  const len = Buffer.alloc(4);
  const crc = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  crc.writeUInt32BE(crc32(data, crc32(name)), 0);
  return Buffer.concat([len, name, data, crc]);
}

function encodeWsFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  const header =
    len < 126
      ? Buffer.from([0x80 | opcode, len])
      : (() => {
          const b = Buffer.alloc(4);
          b[0] = 0x80 | opcode;
          b[1] = 126;
          b.writeUInt16BE(len, 2);
          return b;
        })();
  return Buffer.concat([header, payloadBuf]);
}

test('026 Core：Comfy inspect/preflight/free/interrupt/recipes 与 SSE 潜空间预览流', async (t) => {
  const samplePng = imageBytes(8, 6, Buffer.from([70, 120, 190]));
  const previewPng = imageBytes(4, 4, Buffer.from([200, 100, 60]));
  const sockets = new Set();
  const prompts = new Map();
  let freeCalls = 0;
  let interruptCalls = 0;
  let finishPrompt = false;

  const comfySrv = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);

    if (u.pathname === '/object_info') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          CLIPTextEncode: { input: { required: { text: ['STRING'] } } },
          KSampler: { input: { required: { seed: ['INT'], steps: ['INT'] } } },
          SaveImage: { output_node: true },
        }),
      );
      return;
    }
    if (u.pathname === '/free') {
      freeCalls += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
      return;
    }
    if (u.pathname === '/interrupt') {
      interruptCalls += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
      return;
    }
    if (u.pathname === '/prompt') {
      const body = JSON.parse(raw.toString('utf8'));
      const pid = 'comfy-sse-1';
      prompts.set(pid, body);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ prompt_id: pid }));
      setTimeout(() => {
        const hdr = Buffer.alloc(8);
        hdr.writeUInt32BE(1, 0);
        hdr.writeUInt32BE(2, 4);
        const binFrame = Buffer.concat([hdr, previewPng]);
        for (const s of sockets) {
          s.write(encodeWsFrame(0x2, binFrame));
        }
        setTimeout(() => {
          finishPrompt = true;
        }, 80);
      }, 60);
      return;
    }
    if (u.pathname.startsWith('/history/')) {
      const pid = u.pathname.slice(9);
      const entry = prompts.get(pid);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify(
          entry && finishPrompt
            ? {
                [pid]: {
                  prompt: [1, pid, entry.prompt, entry.extra_data, ['9']],
                  status: { completed: true, status_str: 'success' },
                  outputs: {
                    9: { images: [{ filename: 'done.png', subfolder: '', type: 'output' }] },
                  },
                },
              }
            : {},
        ),
      );
      return;
    }
    if (u.pathname === '/view') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(samplePng);
      return;
    }
    res.writeHead(404).end();
  });

  comfySrv.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const accept = createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  comfySrv.listen(0, '127.0.0.1');
  await once(comfySrv, 'listening');
  t.after(async () => {
    for (const s of sockets) s.destroy();
    comfySrv.closeAllConnections();
    await new Promise((r) => comfySrv.close(r));
  });
  const comfyOrigin = `http://127.0.0.1:${comfySrv.address().port}`;

  const base = resolveTestRoot("tests");
  await fs.mkdir(base, { recursive: true });
  const dir = await fs.mkdtemp(path.join(base, 'core-comfy-026-'));
  const repo = path.join(dir, 'repo');
  const casDir = path.join(dir, 'cas');
  await fs.mkdir(repo, { recursive: true });
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }));

  const workflow = {
    1: { class_type: 'CLIPTextEncode', inputs: { text: 'init' }, _meta: { title: '$expose:Prompt' } },
    3: { class_type: 'KSampler', inputs: { seed: 7, steps: 6 } },
    9: { class_type: 'SaveImage', inputs: { images: ['3', 0] } },
  };

  const env = await fixture(
    t,
    (res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
    },
    {
      trustedRoots: [repo],
      mediaDirectory: casDir,
      mediaChannels: [
        {
          id: 'comfy-main',
          name: 'Comfy Main',
          kind: 'image',
          driver: 'comfyui-local',
          endpointUrl: comfyOrigin,
          enabled: true,
          pollIntervalMs: 100,
          supportedModels: ['flux-local'],
          workflowTemplates: [
            {
              id: 'tpl-1',
              workflow,
              bindings: {
                prompt: { nodeId: '1', input: 'text' },
                seed: { nodeId: '3', input: 'seed' },
                steps: { nodeId: '3', input: 'steps' },
              },
              outputNodes: ['9'],
            },
          ],
        },
      ],
    },
  );

  const post = (p, body) =>
    env.api(p, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  const sessRes = await post('/api/sessions', { title: 'Comfy 026', workspacePath: repo });
  assert.equal(sessRes.status, 201);
  const sessionId = sessRes.data.id;

  // 1) Inspect PNG with embedded tEXt prompt
  const promptChunk = pngChunk(
    'tEXt',
    Buffer.concat([Buffer.from('prompt\0', 'latin1'), Buffer.from(JSON.stringify(workflow), 'utf8')]),
  );
  const embedded = Buffer.concat([
    samplePng.subarray(0, samplePng.length - 12),
    promptChunk,
    samplePng.subarray(samplePng.length - 12),
  ]);
  const inspected = await post('/api/studio/comfy/inspect', {
    sessionId,
    pngBase64: embedded.toString('base64'),
  });
  assert.equal(inspected.status, 200);
  assert.equal(inspected.data.exposedFields.length, 1);
  assert.deepEqual(inspected.data.outputNodeIds, ['9']);

  // 2) Preflight against live /object_info
  const preflightOk = await post('/api/studio/comfy/preflight', {
    sessionId,
    channelId: 'comfy-main',
    workflow,
  });
  assert.equal(preflightOk.status, 200);
  assert.equal(preflightOk.data.ready, true);

  // 3) Save & list recipes in studio_recipes table
  const savedRecipe = await post('/api/studio/comfy/recipes', {
    sessionId,
    name: 'Flux 日常配方',
    channelId: 'comfy-main',
    workflow,
  });
  assert.equal(savedRecipe.status, 200);
  const recipeList = await env.api(`/api/studio/comfy/recipes?sessionId=${sessionId}`);
  assert.equal(recipeList.status, 200);
  assert.equal(recipeList.data.length, 1);
  assert.equal(recipeList.data[0].name, 'Flux 日常配方');

  // 4) Free & Interrupt endpoints
  assert.equal((await post('/api/studio/comfy/free', { sessionId, channelId: 'comfy-main' })).status, 200);
  assert.equal((await post('/api/studio/comfy/interrupt', { sessionId, channelId: 'comfy-main' })).status, 200);
  assert.equal(freeCalls, 1);
  assert.equal(interruptCalls, 1);

  // 5) Submit job & subscribe to memory-only SSE preview stream (/api/studio/jobs/:id/stream)
  const submitReq = {
    sessionId,
    requestId: randomUUID(),
    kind: 'image',
    channelId: 'comfy-main',
    model: 'flux-local',
    prompt: 'warm lantern alley',
    workflowTemplateId: 'tpl-1',
    references: [],
  };
  const jobRes = await post('/api/studio/jobs', { request: submitReq });
  assert.equal(jobRes.status, 200);

  const sseRes = await fetch(
    `${env.daemon.url}/api/studio/jobs/${jobRes.data.id}/stream?sessionId=${sessionId}`,
    { headers: { 'X-Porta-Token': env.token } },
  );
  assert.equal(sseRes.status, 200);
  const sseText = await sseRes.text();
  assert.ok(sseText.includes('event: preview_frame'));
  assert.ok(sseText.includes('event: completed'));

  // Ensure preview frame was NOT written into CAS or studio_assets (only the 1 final output image exists)
  const assetsRes = await env.api(`/api/studio/assets?sessionId=${sessionId}`);
  assert.equal(assetsRes.data.length, 1);
});
