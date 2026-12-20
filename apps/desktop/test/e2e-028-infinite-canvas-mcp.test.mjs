import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { imageBytes } from '../../../packages/media-channels/mock/media-bytes.mjs';
import { git } from './file-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

test(
  '028 正式窗口 + MCP 双端：无限画布节点连线、松手派生生成卡、节点内联生图、Undo/Redo 与外部 MCP 实时注入',
  { skip: process.platform !== 'win32', timeout: 210000 },
  async (t) => {
    const base = resolveTestRoot("tests");
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'canvas-028-'));
    const repo = path.join(dir, 'repo');
    const dataDir = path.join(dir, 'hlhaya_porta');
    t.after(() => fs.rm(dir, { force: true, recursive: true, maxRetries: 8, retryDelay: 200 }));

    await fs.mkdir(repo, { recursive: true });
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(path.join(dir, 'electron-user'), { recursive: true });
    await fs.writeFile(path.join(repo, 'README.md'), '# Canvas 028\n', 'utf8');
    git(repo, 'init', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'Init 028 canvas repo');

    const samplePng = imageBytes(24, 16, Buffer.from([60, 120, 180]));
    const receivedPrompts = [];
    const mockSrv = createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        if (u.pathname.endsWith('/images/generations')) {
          try {
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            receivedPrompts.push(body.prompt);
          } catch {}
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              model: 'canvas-image-v1',
              data: [{ b64_json: samplePng.toString('base64'), seed: 208 }],
            }),
          );
          return;
        }
        res.writeHead(404).end();
      });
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
            id: 'chat-028',
            name: 'Chat 028',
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
          primaryChannelId: 'chat-028',
          failoverQueue: ['chat-028'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 3, cooldownMs: 200, halfOpenMaxCalls: 1 },
        },
        mediaChannels: [
          {
            id: 'canvas-img',
            name: '画布生图通道',
            kind: 'image',
            driver: 'openai-images',
            endpointUrl: mockOrigin,
            enabled: true,
            supportedModels: ['canvas-image-v1'],
          },
        ],
      }),
      'utf8',
    );

    const { pids } = await runTestElectron(dir, 'phase5-028', 'CANVAS_028_E2E_OK');
    assert.equal(receivedPrompts.length, 1);
    assert.match(receivedPrompts[0], /晨雾竹林古亭水墨构图/);
    t.diagnostic('028 实窗已退出 PID ' + pids.join(', '));
  },
);
