import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { promisify } from 'node:util';
import { imageBytes } from '../../../packages/media-channels/mock/media-bytes.mjs';
import { resolveFfmpegExecutable, resolveTestRoot } from '../../../scripts/portable-paths.mjs';
import { git } from './file-fixture.mjs';
import { runTestElectron } from './run-test-electron.mjs';

const execFileAsync = promisify(execFile);
const DEV_FFMPEG = resolveFfmpegExecutable();

test(
  '029 正式窗口：跨区角色卡同步、@角色 全能参考编译、FFmpeg 尾帧续接下一镜与三轨合片导出 MP4/SRT',
  { skip: process.platform !== 'win32' || !DEV_FFMPEG, timeout: 240000 },
  async (t) => {
    const base = resolveTestRoot('tests');
    await fs.mkdir(base, { recursive: true });
    const dir = await fs.mkdtemp(path.join(base, 'timeline-029-'));
    const repo = path.join(dir, 'repo');
    const dataDir = path.join(dir, 'hlhaya_porta');
    t.after(() => fs.rm(dir, { force: true, recursive: true, maxRetries: 8, retryDelay: 200 }));

    await fs.mkdir(repo, { recursive: true });
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(path.join(dir, 'electron-user'), { recursive: true });
    await fs.writeFile(path.join(repo, 'README.md'), '# Timeline 029\n', 'utf8');
    git(repo, 'init', '-b', 'main');
    git(repo, 'add', '.');
    git(repo, 'commit', '-m', 'Init 029 repo');

    // 使用内置 LGPL FFmpeg 现场生成真实 MP4 与 WAV 供模拟视频渠道及配音轨测试
    const sampleMp4Path = path.join(dir, 'mock-shot.mp4');
    const sampleWavPath = path.join(dir, 'mock-voice.wav');
    await execFileAsync(DEV_FFMPEG, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=0xcc3322:s=320x180:d=0.6:r=24',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x2266dd:s=320x180:d=0.6:r=24',
      '-filter_complex',
      '[0:v][1:v]concat=n=2:v=1:a=0,format=yuv420p[v]',
      '-map',
      '[v]',
      '-c:v',
      'mpeg4',
      '-b:v',
      '1M',
      '-movflags',
      '+faststart',
      sampleMp4Path,
    ]);
    await execFileAsync(DEV_FFMPEG, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1.2:sample_rate=44100',
      '-ac',
      '2',
      sampleWavPath,
    ]);

    const mp4Bytes = await fs.readFile(sampleMp4Path);
    const wavBytes = await fs.readFile(sampleWavPath);
    const samplePng = imageBytes(24, 16, Buffer.from([50, 100, 200]));

    const videoSubmissions = [];
    let taskSeq = 0;
    const mockSrv = createServer((req, res) => {
      const u = new URL(req.url, 'http://127.0.0.1');
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        if (u.pathname.endsWith('/images/generations')) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              model: 'img-029',
              data: [{ b64_json: samplePng.toString('base64'), seed: 29 }],
            }),
          );
          return;
        }
        if (u.pathname.endsWith('/jobs') && req.method === 'POST') {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          videoSubmissions.push(body);
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              id: `vjob-${++taskSeq}`,
              idempotencyKey: body.idempotencyKey,
              status: 'completed',
              model: 'vid-029',
              assets: [{ b64_json: mp4Bytes.toString('base64'), mimeType: 'video/mp4' }],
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
            id: 'chat-029',
            name: 'Chat 029',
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
          primaryChannelId: 'chat-029',
          failoverQueue: ['chat-029'],
          maxAttempts: 1,
          retryOnStatusCodes: [],
          circuitBreaker: { failureThreshold: 3, cooldownMs: 200, halfOpenMaxCalls: 1 },
        },
        mediaChannels: [
          {
            id: 'img-chan-029',
            name: '生图通道 029',
            kind: 'image',
            driver: 'openai-images',
            endpointUrl: mockOrigin,
            enabled: true,
            supportedModels: ['img-029'],
          },
          {
            id: 'vid-chan-029',
            name: '分镜视频通道 029',
            kind: 'video',
            driver: 'http-async-video',
            endpointUrl: mockOrigin,
            enabled: true,
            supportedModels: ['vid-029'],
          },
        ],
      }),
      'utf8',
    );

    process.env.PORTA_029_WAV_B64 = wavBytes.toString('base64');
    try {
      const { pids } = await runTestElectron(dir, 'phase5-029', 'PERSONA_TIMELINE_029_OK');
      assert.equal(videoSubmissions.length, 1);
      assert.match(videoSubmissions[0].prompt, /黑色高领风衣，冷峻侧颜/);
      assert.equal(videoSubmissions[0].references.length, 1);
      assert.equal(videoSubmissions[0].references[0].role, 'first_frame');
      t.diagnostic('029 实窗已退出 PID ' + pids.join(', '));
    } finally {
      delete process.env.PORTA_029_WAV_B64;
    }
  },
);
