import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { crc32, deflateSync } from 'node:zlib';
import { imageBytes, videoBytes } from '../mock/media-bytes.mjs';

export const studioHash = (b) => createHash('sha256').update(b).digest('hex');
export async function studioFixture() {
  const png = imageBytes(8, 6, Buffer.from([30, 40, 120])),
    avi = videoBytes(3, Buffer.from([11, 22, 33]));
  const chunk = (tag, data) => {
    const name = Buffer.from(tag),
      len = Buffer.alloc(4),
      crc = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    crc.writeUInt32BE(crc32(data, crc32(name)));
    return Buffer.concat([len, name, data, crc]);
  };
  const hdr = Buffer.from(png.subarray(16, 29));
  hdr[9] = 6;
  const mask = Buffer.concat([
    png.subarray(0, 8),
    chunk('IHDR', hdr),
    chunk('IDAT', deflateSync(Buffer.alloc(6 * (1 + 8 * 4)))),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  const calls = [],
    jobs = new Map(),
    keys = new Map(),
    prompts = new Map();
  const controls = {
    completeVideo: false,
    completeComfy: false,
    loseNextVideo: false,
    rejectNextVideo: false,
    imageReply: 'base64',
    downloadUrl: undefined,
  };
  const json = (res, data, status = 200) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1'),
      chunks = [];
    for await (const c of req) chunks.push(c);
    const bytes = Buffer.concat(chunks),
      body = req.headers['content-type']?.startsWith('application/json') ? JSON.parse(bytes) : {};
    const call = {
      method: req.method,
      path: url.pathname,
      search: url.search,
      authorization: req.headers.authorization,
      key: req.headers['idempotency-key'],
      body,
      bytes,
      type: req.headers['content-type'],
    };
    calls.push(call);
    if (url.pathname === '/assets/result.png' || url.pathname === '/view') {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(controls.invalidView && url.pathname === '/view' ? png.subarray(0, 30) : png);
      return;
    }
    if (url.pathname === '/assets/result.avi') {
      res.writeHead(200, { 'content-type': 'video/x-msvideo' });
      res.end(avi);
      return;
    }
    if (url.pathname === '/redirect') {
      res.writeHead(302, { location: '/never-follow-this' });
      res.end();
      return;
    }
    if (url.pathname === '/huge') {
      res.writeHead(200, { 'content-length': (70 * 1024 * 1024).toString() });
      res.flushHeaders();
      return;
    }
    if (['/v1/images/generations', '/v1/images/edits'].includes(url.pathname)) {
      const item =
        controls.imageReply === 'url'
          ? { url: controls.downloadUrl ?? '/assets/result.png' }
          : {
              b64_json:
                controls.imageReply === 'corrupt'
                  ? Buffer.from('not a valid PNG').toString('base64')
                  : png.toString('base64'),
            };
      json(res, {
        model: 'reported-img',
        data: [{ ...item, revised_prompt: 'upstream revision', seed: 41 }],
      });
      return;
    }
    if (url.pathname === '/jobs' && req.method === 'POST') {
      if (controls.rejectNextVideo) {
        controls.rejectNextVideo = false;
        json(res, { error: 'rejected' }, 422);
        return;
      }
      if (!keys.has(body.idempotencyKey)) {
        const id = 'job-' + (jobs.size + 1);
        jobs.set(id, { id, idempotencyKey: body.idempotencyKey, status: 'running', progress: 36 });
        keys.set(body.idempotencyKey, id);
      }
      if (controls.loseNextVideo) {
        controls.loseNextVideo = false;
        res.destroy();
        return;
      }
      json(res, jobs.get(keys.get(body.idempotencyKey)));
      return;
    }
    if (url.pathname.startsWith('/jobs/')) {
      const [, , idOrKey, keyOrAction] = url.pathname.split('/');
      const id = idOrKey === 'by-key' ? keys.get(decodeURIComponent(keyOrAction)) : idOrKey;
      const row = jobs.get(id);
      if (!row) {
        json(res, { error: 'not found' }, 404);
        return;
      }
      if (keyOrAction === 'cancel') row.status = 'cancelled';
      if (row.status !== 'cancelled' && controls.completeVideo) {
        row.status = 'completed';
        row.progress = 100;
        row.assets = [{ url: controls.videoAssetUrl ?? '/assets/result.avi' }];
      }
      json(res, row);
      return;
    }
    if (url.pathname === '/prompt') {
      const id = 'workflow-' + (prompts.size + 1);
      prompts.set(id, body);
      json(res, { prompt_id: id, number: 1, node_errors: {} });
      return;
    }
    if (url.pathname.startsWith('/history/')) {
      const id = url.pathname.slice(9),
        entry = prompts.get(id);
      json(
        res,
        entry && controls.completeComfy
          ? {
              [id]: {
                prompt: [1, id, entry.prompt, entry.extra_data, ['9']],
                status: { completed: true, status_str: 'success' },
                outputs: {
                  9: { images: [{ filename: 'example.png', subfolder: 'sample', type: 'output' }] },
                },
              },
            }
          : {},
      );
      return;
    }
    json(res, { error: 'unrecognized path' }, 404);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const template = {
    id: 'host-graph',
    workflow: {
      1: { class_type: 'CLIPTextEncode', inputs: { text: '' } },
      3: { class_type: 'KSampler', inputs: { seed: 14, steps: 8 } },
      9: { class_type: 'SaveImage', inputs: { images: ['3', 0] } },
    },
    bindings: {
      prompt: { nodeId: '1', input: 'text' },
      seed: { nodeId: '3', input: 'seed' },
      steps: { nodeId: '3', input: 'steps' },
    },
    outputNodes: ['9'],
  };
  const channel = (id, kind, driver) => ({
    id,
    name: id,
    kind,
    driver,
    enabled: true,
    endpointUrl: origin,
    supportedModels: [id === 'video' ? 'video-model' : 'image-model'],
    credentialRef: 'media-test',
  });
  const configs = [
    channel('image', 'image', 'openai-images'),
    {
      ...channel('video', 'video', 'http-async-video'),
      capabilities: {
        supportsUpstreamIdempotencyKey: true,
        supportsQueryByIdempotencyKey: true,
        supportsRemoteCancel: true,
      },
    },
    { ...channel('comfy', 'image', 'comfyui-local'), workflowTemplates: [template] },
  ];
  return {
    origin,
    configs,
    template,
    png,
    mask,
    avi,
    calls,
    controls,
    async close() {
      const stopped = new Promise((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
      server.closeAllConnections();
      await stopped;
    },
  };
}
