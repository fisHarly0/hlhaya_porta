import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { crc32 } from 'node:zlib';
import { imageBytes } from '../../../packages/media-channels/mock/media-bytes.mjs';
import { git } from './file-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

function pngChunk(tag, data) {
  const name = Buffer.from(tag, 'ascii');
  const len = Buffer.alloc(4);
  const crc = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  crc.writeUInt32BE(crc32(data, crc32(name)), 0);
  return Buffer.concat([len, name, data, crc]);
}

test(
  '027 正式窗口：五栏创作工坊、380ms 弹簧拖拽切区、@图1 提及、涂鸦批注、连通域抠图、2x2切分与 ComfyUI PNG 反解',
  { skip: process.platform !== 'win32', timeout: 210000 },
  async (t) => {
    const base = resolveTestRoot("tests");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'studio-v3-027-'));
    const repo = path.join(dir, 'repo');
    const dataDir = path.join(dir, 'hlhaya_porta');
    t.after(() => fs.rm(dir, { force: true, recursive: true, maxRetries: 8, retryDelay: 200 }));

    await fs.mkdir(repo, { recursive: true });
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(path.join(dir, 'electron-user'), { recursive: true });

    const samplePng = imageBytes(12, 12, Buffer.from([240, 240, 240]));
    const comfyGraph = {
      1: {
        class_type: 'CLIPTextEncode',
        inputs: { text: 'misty mountain pavilion' },
        _meta: { title: '$expose:正向提示词' },
      },
      3: { class_type: 'KSampler', inputs: { seed: 88, steps: 12 } },
      9: { class_type: 'SaveImage', inputs: { images: ['3', 0] } },
    };
    const promptChunk = pngChunk(
      'tEXt',
      Buffer.concat([Buffer.from('prompt\0', 'latin1'), Buffer.from(JSON.stringify(comfyGraph), 'utf8')]),
    );
    const comfySamplePng = Buffer.concat([
      samplePng.subarray(0, samplePng.length - 12),
      promptChunk,
      samplePng.subarray(samplePng.length - 12),
    ]);

    await fs.writeFile(path.join(repo, 'grid.png'), samplePng);
    await fs.writeFile(path.join(repo, 'comfy_sample.png'), comfySamplePng);
    git(repo, 'init', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'Init 027 studio repo');

    let freeCalls = 0;
    let imageCalls = 0;
    const mockSrv = createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      req.resume();
      if (u.pathname === '/v1/chat/completions') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end('data: {"choices":[{"delta":{"content":"已收到参考图"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
        return;
      }
      if (u.pathname.endsWith('/images/generations') || u.pathname.endsWith('/images/edits')) {
        imageCalls += 1;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            model: 'gpt-image-mock',
            data: [{ b64_json: samplePng.toString('base64'), seed: 108 }],
          }),
        );
        return;
      }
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
        res.writeHead(200, { 'content-type': 'application/json' }).end('{}');
        return;
      }
      res.writeHead(404).end();
    });
    mockSrv.listen(0, '127.0.0.1');
    await once(mockSrv, 'listening');
    t.after(async () => {
      mockSrv.closeAllConnections();
      await new Promise((r) => mockSrv.close(r));
    });
    const mockOrigin = `http://127.0.0.1:${mockSrv.address().port}`;

    await fs.writeFile(
      path.join(dir, 'config.json'),
      JSON.stringify({
        trustedRoots: [repo],
        channels: [
          {
            id: 'chat-027',
            name: 'Chat 027',
            protocol: 'openai-chat',
            baseUrl: mockOrigin + '/v1',
            credentialRef: 'no-key',
            noKey: true,
            enabled: true,
            priority: 1,
            supportedModels: ['gpt-5.4'],
          },
        ],
        policy: {
          mode: 'failover',
          primaryChannelId: 'chat-027',
          failoverQueue: ['chat-027'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 3, cooldownMs: 200, halfOpenMaxCalls: 1 },
        },
        mediaChannels: [
          {
            id: 'img-027',
            name: '快创生图通道',
            kind: 'image',
            driver: 'openai-images',
            endpointUrl: mockOrigin,
            enabled: true,
            supportedModels: ['gpt-image-mock'],
          },
          {
            id: 'comfy-027',
            name: '本地 ComfyUI',
            kind: 'image',
            driver: 'comfyui-local',
            endpointUrl: mockOrigin,
            enabled: true,
            supportedModels: ['flux-local'],
            workflowTemplates: [
              {
                id: 'tpl-027',
                workflow: comfyGraph,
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
      }),
      'utf8',
    );

    const { pids } = await runTestElectron(dir, 'phase5-027', 'STUDIO_V3_DRAG_GALLERY_PASS');
    assert.ok(imageCalls >= 1, '快创悬浮舱应至少完成一次真实图像提交');
    assert.equal(freeCalls, 1, '释放显存按钮应触发 ComfyUI /free');
    t.diagnostic('027 实窗已退出 PID ' + pids.join(', '));
  },
);
