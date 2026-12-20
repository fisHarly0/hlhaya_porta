import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { promisify } from 'node:util';
import { RelayGateway } from '@hlhaya-porta/relay-gateway';
import {
  FfmpegService,
  probeMediaFile,
  resolveBundledFfmpeg,
  startDaemon,
  StudioCas,
  StudioStore,
} from '../dist/index.js';
import { chunkDocumentText } from '../dist/knowledge-chunker.js';
import { folder, remove } from './util.mjs';

const execFileAsync = promisify(execFile);

test('036 Core：代码嵌套括号感知分块、>256 分块 SimHash ANN 索引命中与实测 FFmpeg 硬字幕像素烧录', async (t) => {
  // 1. 代码嵌套作用域感知分块（TS 花括号与 Python 顶层定义）
  const tsSample = [
    'export function alphaRouter(cfg: { nested: { ok: boolean } }) {',
    '  const inner = () => {',
    '    if (cfg.nested.ok) {',
    '      return { status: "ready" };',
    '    }',
    '    return { status: "idle" };',
    '  };',
    '  const a = 1;',
    '  const b = 2;',
    '  const c = 3;',
    '  const d = 4;',
    '  const e = 5;',
    '  const f = 6;',
    '  return inner();',
    '}',
    '',
    'export class BetaVault {',
    '  query(term: string) {',
    '    return term.trim();',
    '  }',
    '}',
  ].join('\n');

  const tsChunks = chunkDocumentText('src/router.ts', tsSample);
  assert.ok(tsChunks.length >= 2, 'should split top-level TS declarations into separate chunks');
  assert.match(tsChunks[0].heading, /alphaRouter/);
  assert.equal(tsChunks[0].startLine, 1);
  assert.ok(tsChunks[0].content.includes('return inner();'));
  assert.match(tsChunks[1].heading, /BetaVault/);
  assert.ok(tsChunks[1].content.includes('export class BetaVault'));

  const pySample = [
    'def first_worker(items):',
    '    out = []',
    '    for x in items:',
    '        out.append(x * 2)',
    '    return out',
    '',
    'class SecondPipeline:',
    '    def run(self):',
    '        return True',
  ].join('\n');
  const pyChunks = chunkDocumentText('scripts/worker.py', pySample);
  assert.ok(pyChunks.length >= 2, 'should split Python top-level def/class boundaries');
  assert.match(pyChunks[0].heading, /first_worker/);
  assert.match(pyChunks[1].heading, /SecondPipeline/);

  // 2. 规模 > 256 分块时启用 4x8bit SimHash Multi-Probe ANN 召回与策略回执
  const dir = await folder();
  const repoDir = path.join(dir, 'ann-repo');
  const smallRepo = path.join(dir, 'small-repo');
  await fs.mkdir(path.join(repoDir, 'docs'), { recursive: true });
  await fs.mkdir(path.join(smallRepo, 'docs'), { recursive: true });

  // 生成 18 个多节长文档，每篇产生 ~18 个分块（共 > 320 chunks，超过 256 阈值）
  for (let d = 0; d < 18; d++) {
    const sections = [];
    for (let s = 0; s < 18; s++) {
      const targetTag = d === 7 && s === 11 ? 'NEEDLE_CLUSTER_OMEGA' : `noise_${d}_${s}`;
      sections.push(`## 节 ${d}-${s} ${targetTag}\n这里是第 ${d} 卷第 ${s} 节的向量测试文本内容，用于验证高基数 ANN LSH 分桶召回。`);
    }
    await fs.writeFile(path.join(repoDir, 'docs', `doc-${String(d).padStart(2, '0')}.md`), sections.join('\n\n'), 'utf8');
  }
  await fs.writeFile(
    path.join(smallRepo, 'docs', 'tiny.md'),
    '# 小仓文档\n用于核验 <= 256 分块时走精确全量向量检索。\n',
    'utf8',
  );

  function embedText(text) {
    // 16 维确定性语义向量：目标群落集中在维度 [0..3] 与其余伪随机基正交分布
    const vec = new Array(16).fill(0);
    if (String(text).includes('NEEDLE_CLUSTER_OMEGA')) {
      vec[0] = 0.96;
      vec[1] = 0.24;
      vec[2] = 0.12;
      return vec;
    }
    let h = 2166136261;
    const str = String(text);
    for (let i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    }
    for (let k = 4; k < 16; k++) {
      h = Math.imul(h ^ (k * 31), 0x85ebca6b);
      vec[k] = ((h >>> 0) % 1000) / 1000 - 0.5;
    }
    const norm = Math.hypot(...vec) || 1;
    return vec.map((v) => v / norm);
  }

  const mockServer = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    if (req.url === '/v1/embeddings') {
      const inputs = Array.isArray(body.input) ? body.input : [body.input];
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          data: inputs.map((txt, index) => ({
            index,
            embedding: embedText(txt),
          })),
        }),
      );
      return;
    }
    res.writeHead(404).end();
  });
  mockServer.listen(0, '127.0.0.1');
  await once(mockServer, 'listening');

  let daemon;
  t.after(async () => {
    try {
      await daemon?.close();
    } finally {
      mockServer.closeAllConnections();
      mockServer.close();
      await remove(dir);
    }
  });

  const token = randomUUID();
  const origin = `http://127.0.0.1:${mockServer.address().port}`;
  const gateway = new RelayGateway(
    [
      {
        id: 'local-embed',
        name: 'Local ANN Embed',
        protocol: 'openai-chat',
        baseUrl: origin,
        credentialRef: 'no-key',
        noKey: true,
        enabled: true,
        priority: 1,
        supportedModels: ['bge-small'],
      },
    ],
    {
      mode: 'failover',
      primaryChannelId: 'local-embed',
      failoverQueue: ['local-embed'],
      maxAttempts: 1,
      retryOnStatusCodes: [],
      circuitBreaker: { failureThreshold: 3, cooldownMs: 500, halfOpenMaxCalls: 1 },
    },
    async () => undefined,
  );

  daemon = await startDaemon({
    databaseFile: path.join(dir, 'ann.sqlite'),
    bootToken: token,
    gateway,
    trustedRoots: [repoDir, smallRepo],
  });

  const api = async (p, body) => {
    const r = await fetch(daemon.url + p, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'X-Porta-Token': token, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, ...(await r.json()) };
  };

  const largeSess = (await api('/api/sessions', { title: '大仓ANN', workspacePath: repoDir })).data;
  const smallSess = (await api('/api/sessions', { title: '小仓Exact', workspacePath: smallRepo })).data;

  await api('/api/knowledge/config', {
    sessionId: largeSess.id,
    folders: ['docs'],
    embedChannelId: 'local-embed',
    embedModel: 'bge-small',
  });
  const syncLarge = await api('/api/knowledge/sync', { sessionId: largeSess.id });
  assert.equal(syncLarge.status, 200);
  assert.ok(syncLarge.data.embeddedChunks > 256, `expected >256 chunks, got ${syncLarge.data.embeddedChunks}`);

  const annQuery = await api('/api/knowledge/query', {
    sessionId: largeSess.id,
    query: 'NEEDLE_CLUSTER_OMEGA 召回目标',
    topK: 3,
  });
  assert.equal(annQuery.status, 200);
  assert.equal(annQuery.data.indexStrategy, 'ann-lsh');
  assert.ok(annQuery.data.hits.some((h) => h.heading.includes('NEEDLE_CLUSTER_OMEGA')));

  // 2b. 模拟旧库升级后部分增量同步场景：清掉旧桶后仅同步 1 篇新文件，query 仍应懒回填历史分块
  const dbCheck = new DatabaseSync(path.join(dir, 'ann.sqlite'));
  dbCheck.prepare('DELETE FROM knowledge_ann_buckets').run();
  dbCheck.close();
  await fs.writeFile(
    path.join(repoDir, 'docs', 'doc-18-new.md'),
    '## 新增章节\n仅触发一次局部文件增量同步。\n',
    'utf8',
  );
  const partialSync = await api('/api/knowledge/sync', { sessionId: largeSess.id });
  assert.equal(partialSync.status, 200);
  assert.equal(partialSync.data.updatedFiles, 1);

  const partialBackfillQuery = await api('/api/knowledge/query', {
    sessionId: largeSess.id,
    query: 'NEEDLE_CLUSTER_OMEGA 召回目标',
    topK: 3,
  });
  assert.equal(partialBackfillQuery.status, 200);
  assert.equal(partialBackfillQuery.data.indexStrategy, 'ann-lsh');
  assert.ok(partialBackfillQuery.data.hits.some((h) => h.heading.includes('NEEDLE_CLUSTER_OMEGA')));

  await api('/api/knowledge/config', {
    sessionId: smallSess.id,
    folders: ['docs'],
    embedChannelId: 'local-embed',
    embedModel: 'bge-small',
  });
  const syncSmall = await api('/api/knowledge/sync', { sessionId: smallSess.id });
  assert.ok(syncSmall.data.embeddedChunks <= 256);
  const exactQuery = await api('/api/knowledge/query', {
    sessionId: smallSess.id,
    query: '小仓文档',
  });
  assert.equal(exactQuery.status, 200);
  assert.equal(exactQuery.data.indexStrategy, 'exact');

  // 3. 真实 FFmpeg hard_burn_in 像素差异与零软字幕流核验
  const bundled = await resolveBundledFfmpeg(true);
  if (!bundled?.available || !bundled.ffmpegPath) {
    t.diagnostic('LGPL FFmpeg 未预置，跳过硬字幕像素烧录断言（可通过 HLHAYA_PORTA_FFMPEG_DIR 启用）');
    return;
  }
  const cas = await StudioCas.open(path.join(dir, 'cas'));
  const studio = new StudioStore(new DatabaseSync(':memory:'));
  const ffService = new FfmpegService(studio, cas);

  const srcPngPath = path.join(dir, 'dark-bg.png');
  await execFileAsync(bundled.ffmpegPath, [
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=0x101828:s=320x180:d=0.2',
    '-frames:v',
    '1',
    srcPngPath,
  ]);
  const pngBytes = await fs.readFile(srcPngPath);
  const storedPng = await cas.put(pngBytes, 'image', 'image/png');
  const imgAsset = studio.importAsset({
    id: randomUUID(),
    kind: 'image',
    mimeType: storedPng.mimeType,
    sha256: storedPng.sha256,
    byteLength: storedPng.byteLength,
    workspaceId: 'ws-test',
    parentRefs: [],
    createdAt: new Date().toISOString(),
  });

  const timelineSpec = {
    videoClips: [
      {
        id: 'vc-1',
        assetId: imgAsset.id,
        kind: 'image',
        trimStartSec: 0,
        trimEndSec: 1.5,
        durationSec: 1.5,
        label: '暗色背景',
      },
    ],
    audioClips: [],
    captions: [
      {
        id: 'cap-1',
        startSec: 0,
        endSec: 1.5,
        speaker: '',
        text: 'BURNED_SUBTITLE_036',
      },
    ],
  };

  const cleanExport = await ffService.composeTimelineToMp4Cas(
    { sessionId: largeSess.id, width: 320, height: 240, fps: 24, subtitleMode: 'external_srt_only', timeline: timelineSpec },
    'ws-test',
  );
  const burnExport = await ffService.composeTimelineToMp4Cas(
    { sessionId: largeSess.id, width: 320, height: 240, fps: 24, subtitleMode: 'hard_burn_in', timeline: timelineSpec },
    'ws-test',
  );

  assert.match(burnExport.srtText, /BURNED_SUBTITLE_036/);
  const cleanMp4Path = path.join(dir, 'clean.mp4');
  const burnMp4Path = path.join(dir, 'burn.mp4');
  await fs.writeFile(cleanMp4Path, await cas.read(cleanExport.videoAsset.sha256));
  await fs.writeFile(burnMp4Path, await cas.read(burnExport.videoAsset.sha256));

  const probedBurn = await probeMediaFile(burnMp4Path);
  assert.equal(probedBurn.hasVideo, true);
  assert.equal(probedBurn.hasSubtitles, false);

  const cleanRawPath = path.join(dir, 'clean.rgba');
  const burnRawPath = path.join(dir, 'burn.rgba');
  await execFileAsync(bundled.ffmpegPath, [
    '-y', '-ss', '0.5', '-i', cleanMp4Path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', cleanRawPath,
  ]);
  await execFileAsync(bundled.ffmpegPath, [
    '-y', '-ss', '0.5', '-i', burnMp4Path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', burnRawPath,
  ]);
  const cleanRgba = await fs.readFile(cleanRawPath);
  const burnRgba = await fs.readFile(burnRawPath);
  assert.equal(cleanRgba.length, 320 * 240 * 4);
  assert.equal(burnRgba.length, 320 * 240 * 4);

  let diffPixels = 0;
  let brightSubPixels = 0;
  for (let i = 0; i < burnRgba.length; i += 4) {
    const dr = Math.abs(burnRgba[i] - cleanRgba[i]);
    const dg = Math.abs(burnRgba[i + 1] - cleanRgba[i + 1]);
    const db = Math.abs(burnRgba[i + 2] - cleanRgba[i + 2]);
    if (dr + dg + db > 80) diffPixels++;
    if (burnRgba[i] > 180 && burnRgba[i + 1] > 180 && burnRgba[i + 2] > 180) brightSubPixels++;
  }
  assert.ok(diffPixels >= 40, `expected >= 40 burned pixels, got ${diffPixels}`);
  assert.ok(brightSubPixels >= 20, `expected bright subtitle glyph pixels, got ${brightSubPixels}`);
});
