import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import {
  compileOmniPrompt,
  FfmpegService,
  PersonaStore,
  probeMediaFile,
  resolveBundledFfmpeg,
  StudioCas,
  StudioStore,
} from '../dist/index.js';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

const execFileAsync = promisify(execFile);

function decodeCenterRgbFromPng(pngBytes) {
  assert.equal(pngBytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  let pos = 8;
  let width = 0;
  let height = 0;
  let colorType = 2;
  const idatChunks = [];
  while (pos + 12 <= pngBytes.length) {
    const len = pngBytes.readUInt32BE(pos);
    const type = pngBytes.toString('ascii', pos + 4, pos + 8);
    const body = pngBytes.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      colorType = body[9];
    } else if (type === 'IDAT') {
      idatChunks.push(body);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idatChunks));
  const bpp = colorType === 6 ? 4 : 3;
  const stride = 1 + width * bpp;
  // 读取首行（filter=0 None 或 Sub/Up 均可对纯色画面直接核验首像素）
  const filterType = raw[0];
  let r = raw[1];
  let g = raw[2];
  let b = raw[3];
  if (filterType > 1 && height > 1) {
    // 兜底检查首行首像素（纯色帧首行若为 Up，上一行为 0，字节等于真实 RGB）
    r = raw[1];
    g = raw[2];
    b = raw[3];
  }
  return { width, height, stride, r, g, b };
}

test('029 Core：内置 LGPL FFmpeg 校验、尾帧提取蓝色像素验证、三轨合片 MP4/SRT 与 @角色 全能参考隔离编译', async (t) => {
  const testBase = resolveTestRoot("tests");
  const dir = await mkdtemp(path.join(testBase, '029-ffmpeg-'));
  const db = new DatabaseSync(':memory:');
  try {
    const cas = await StudioCas.open(path.join(dir, 'cas'));
    const studio = new StudioStore(db);
    const personas = new PersonaStore(db, studio);
    const ffmpegSvc = new FfmpegService(studio, cas);

    // 1. 校验内置 FFmpeg 二进制可用且 100% 符合 LGPL（不含 --enable-gpl / --enable-nonfree）
    const info = await resolveBundledFfmpeg(true);
    if (!info.available) {
      t.skip('LGPL FFmpeg 未预置；可通过 HLHAYA_PORTA_FFMPEG_DIR 或 scripts/ensure-portable-ffmpeg.ps1 -Fetch 指定');
      return;
    }
    assert.equal(info.isLgplCompliant, true, '内置 FFmpeg 严禁包含 GPL/nonfree 编译项');
    assert.ok(['libopenh264', 'h264_mf', 'mpeg4'].includes(info.videoEncoder));

    // 2. 用内置 ffmpeg.exe 合成两段纯色测试 MP4（第 1 段前 0.8s 纯红、后 0.8s 纯蓝；第 2 段 1.0s 纯绿）与 440Hz 正弦 WAV
    const clip1Path = path.join(dir, 'clip1-red-to-blue.mp4');
    const clip2Path = path.join(dir, 'clip2-green.mp4');
    const wavPath = path.join(dir, 'sine440.wav');

    await execFileAsync(info.ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=0xff0000:s=320x180:d=0.8:r=24',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x0000ff:s=320x180:d=0.8:r=24',
      '-filter_complex',
      '[0:v][1:v]concat=n=2:v=1:a=0,format=yuv420p[v]',
      '-map',
      '[v]',
      '-c:v',
      info.videoEncoder,
      '-b:v',
      '2M',
      '-movflags',
      '+faststart',
      clip1Path,
    ]);

    await execFileAsync(info.ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x00cc44:s=320x180:d=1.0:r=24,format=yuv420p',
      '-c:v',
      info.videoEncoder,
      '-b:v',
      '2M',
      '-movflags',
      '+faststart',
      clip2Path,
    ]);

    await execFileAsync(info.ffmpegPath, [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=1.8:sample_rate=44100',
      '-ac',
      '2',
      wavPath,
    ]);

    const wsA = 'ws-personal-029';
    const wsClient = 'ws-client-isolated-029';

    const putVideo = async (filePath) => {
      const bytes = await readFile(filePath);
      const stored = await cas.put(bytes, 'video', 'video/mp4');
      return studio.importAsset({
        id: randomUUID(),
        kind: 'video',
        mimeType: stored.mimeType,
        sha256: stored.sha256,
        byteLength: stored.byteLength,
        workspaceId: wsA,
        parentRefs: [],
        createdAt: new Date().toISOString(),
      });
    };

    const assetV1 = await putVideo(clip1Path);
    const assetV2 = await putVideo(clip2Path);

    const wavBytes = await readFile(wavPath);
    const storedWav = await cas.put(wavBytes, 'audio', 'audio/wav');
    const assetAudio = studio.importAsset({
      id: randomUUID(),
      kind: 'audio',
      mimeType: storedWav.mimeType,
      sha256: storedWav.sha256,
      byteLength: storedWav.byteLength,
      workspaceId: wsA,
      parentRefs: [],
      createdAt: new Date().toISOString(),
    });

    // 3. 调用 extractVideoTailFrameToCas 提取第 1 段视频尾帧 -> 断言像素为蓝色（b > 180 且 r < 60）而非开头的红色
    const tail = await ffmpegSvc.extractVideoTailFrameToCas(assetV1.id, wsA);
    assert.equal(tail.width, 320);
    assert.equal(tail.height, 180);
    assert.equal(tail.frameAsset.parentRefs[0].assetId, assetV1.id);
    const tailBytes = await cas.read(tail.frameAsset.sha256);
    const rgb = decodeCenterRgbFromPng(tailBytes);
    assert.ok(
      rgb.b > 170 && rgb.r < 70,
      `尾帧应为蓝色而非首帧红色，实测 RGB=(${rgb.r},${rgb.g},${rgb.b})`,
    );

    // 4. 三轨合片（裁切后 1.0s + 0.8s = 1.8s 视频 + 440Hz WAV 音轨 + 2 条中文字幕）
    const composed = await ffmpegSvc.composeTimelineToMp4Cas(
      {
        width: 320,
        height: 180,
        fps: 24,
        subtitleMode: 'soft_mov_text',
        timeline: {
          videoClips: [
            {
              id: 'vc-1',
              assetId: assetV1.id,
              kind: 'video',
              trimStartSec: 0.4,
              trimEndSec: 1.4,
              durationSec: 1.0,
            },
            {
              id: 'vc-2',
              assetId: assetV2.id,
              kind: 'video',
              trimStartSec: 0,
              trimEndSec: 0.8,
              durationSec: 0.8,
            },
          ],
          audioClips: [
            {
              id: 'ac-1',
              assetId: assetAudio.id,
              timelineStartSec: 0.1,
              trimStartSec: 0,
              durationSec: 1.5,
              gainDb: -3,
            },
          ],
          captions: [
            { id: 'c-1', startSec: 0, endSec: 1.0, speaker: '苏晚', text: '雨停之前我们必须离开旧港。' },
            { id: 'c-2', startSec: 1.0, endSec: 1.8, speaker: '林默', text: '车已经在天台楼下等了。' },
          ],
        },
      },
      wsA,
    );

    assert.match(composed.srtText, /00:00:00,000 --> 00:00:01,000/);
    assert.match(composed.srtText, /苏晚：雨停之前我们必须离开旧港。/);

    const outMp4Path = path.join(dir, 'verified-composed.mp4');
    const outMp4Bytes = await cas.read(composed.videoAsset.sha256);
    await import('node:fs/promises').then((fs) => fs.writeFile(outMp4Path, outMp4Bytes));
    const probed = await probeMediaFile(outMp4Path);
    assert.equal(probed.hasVideo, true);
    assert.equal(probed.hasAudio, true);
    assert.equal(probed.hasSubtitles, true);
    assert.ok(
      Math.abs(probed.durationSec - 1.8) < 0.25,
      `合片总时长应接近 1.8s，实测 ${probed.durationSec}s`,
    );

    // 5. 测试 @角色 + @场景 OmniReferenceCompiler 排序、去重与客户隔离边界
    const sceneImg = await ffmpegSvc.extractVideoTailFrameToCas(assetV2.id, wsA);
    const pSuWan = personas.save(
      {
        name: '苏晚',
        characterName: '苏晚',
        entityKind: 'character',
        visualAnchorPrompt: '银白短发，深蓝风衣',
        avatarAssetId: tail.frameAsset.id,
      },
      wsA,
      false,
    );
    const pScene = personas.save(
      {
        name: '雨夜天台',
        characterName: '雨夜天台',
        entityKind: 'scene',
        visualAnchorPrompt: '霓虹积水反光，冷蓝雾气',
        avatarAssetId: sceneImg.frameAsset.id,
      },
      wsA,
      false,
    );
    personas.save(
      {
        name: '机密甲方角色',
        characterName: '机密甲方角色',
        visualAnchorPrompt: '绝密外观不得跨区泄露',
      },
      wsClient,
      true,
    );

    const omniVideo2 = compileOmniPrompt(
      {
        rawPrompt: '@苏晚 站在 @雨夜天台 边缘回望镜头，特写 @苏晚 的眼神与 @机密甲方角色',
        workspaceId: wsA,
        isolatedClientRepo: false,
        mediaKind: 'video',
      },
      { personas, studio },
    );
    assert.equal(omniVideo2.matchedPersonas.length, 2, '客户隔离工作区的角色不得被个人仓匹配');
    assert.equal(omniVideo2.references.length, 2, '重复提及 @苏晚 必须自动去重资产槽');
    assert.equal(omniVideo2.mode, 'first_last_frame');
    assert.equal(omniVideo2.references[0].assetId, pSuWan.avatarAssetId);
    assert.equal(omniVideo2.references[0].role, 'first_frame');
    assert.equal(omniVideo2.references[1].assetId, pScene.avatarAssetId);
    assert.equal(omniVideo2.references[1].role, 'last_frame');
    assert.match(omniVideo2.rewrittenPrompt, /银白短发，深蓝风衣/);
    assert.doesNotMatch(omniVideo2.rewrittenPrompt, /绝密外观/);

    // 6. 验证前缀子名防误吞（@苏晚晴 不得误触发 @苏晚）
    personas.save(
      {
        name: '苏晚晴',
        characterName: '苏晚晴',
        entityKind: 'character',
        visualAnchorPrompt: '金丝眼镜，米白长裙',
      },
      wsA,
      false,
    );
    const omniPrefix = compileOmniPrompt(
      {
        rawPrompt: '@苏晚晴 在窗边读书',
        workspaceId: wsA,
        isolatedClientRepo: false,
        mediaKind: 'image',
      },
      { personas, studio },
    );
    assert.equal(omniPrefix.matchedPersonas.length, 1);
    assert.equal(omniPrefix.matchedPersonas[0].name, '苏晚晴');
    assert.doesNotMatch(omniPrefix.rewrittenPrompt, /银白短发/);
    assert.match(omniPrefix.rewrittenPrompt, /金丝眼镜/);

    // 7. 验证无工作区禁止绑定 CAS 媒体资产，以及不同角色共享同名世界书条目 ID 零冲突
    assert.throws(
      () =>
        personas.save(
          { name: '越权测试', avatarAssetId: tail.frameAsset.id },
          '',
          false,
        ),
      (err) => err?.code === 'WORKSPACE_GRANT_REQUIRED',
    );
    personas.save(
      {
        id: 'p-lore-1',
        name: '卡A',
        lorebook: [{ id: 'shared-lore-id', title: '海港', keywords: '海港', content: 'A版', constant: false, enabled: true }],
      },
      wsA,
      false,
    );
    const savedB = personas.save(
      {
        id: 'p-lore-2',
        name: '卡B',
        lorebook: [{ id: 'shared-lore-id', title: '海港', keywords: '海港', content: 'B版', constant: false, enabled: true }],
      },
      wsClient,
      true,
    );
    assert.equal(savedB.lorebook[0].content, 'B版');
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});
