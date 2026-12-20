import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { imageBytes } from '../../media-channels/mock/media-bytes.mjs';
import {
  bakeTweaksValuesIntoHtml,
  extractAndInstrumentTweaksHtml,
  HyperFramesService,
  loadWorkspaceDesignContract,
  probeMediaFile,
  resolveBundledFfmpeg,
  StudioCas,
  StudioStore,
} from '../dist/index.js';
import { resolveTestRoot } from '../../../scripts/portable-paths.mjs';

test('030 Core：DESIGN.md 品牌契约提取与越界软链拒绝、Tweaks HTML 双向参数固化与 HyperFrames 24fps image2pipe 合成', async (t) => {
  const testBase = resolveTestRoot("tests");
  const dir = await mkdtemp(path.join(testBase, '030-core-'));
  const db = new DatabaseSync(':memory:');

  try {
    // 1. 验证正常 DESIGN.md 提取与 <= 1200 字符上限
    const wsNormal = path.join(dir, 'ws-normal');
    await mkdir(wsNormal, { recursive: true });
    await writeFile(
      path.join(wsNormal, 'DESIGN.md'),
      [
        '# Brand Design System',
        '- Primary: #1f4e3d, Surface: #f8f6f0, Ink: #141917',
        '- Font Stack: Source Han Serif SC, Inter, monospace',
        '- Border Radius: 10px subtle architectural curve',
        '- Motion Rule: cubic-bezier(0.22, 1, 0.36, 1) under 240ms',
      ].join('\n'),
      'utf8',
    );
    const contract = await loadWorkspaceDesignContract(wsNormal);
    assert.ok(contract);
    assert.equal(contract.sourcePath, 'DESIGN.md');
    assert.ok(contract.colors.includes('#1f4e3d'));
    assert.ok(contract.colors.includes('#f8f6f0'));
    assert.ok(contract.fonts.length >= 1);
    assert.ok(contract.promptInjectionBlock.length <= 1200);
    assert.match(contract.promptInjectionBlock, /#1f4e3d/);

    // 2. 验证指向外部敏感文件的符号链接或目录联接被立即拒绝
    const wsEvil = path.join(dir, 'ws-evil');
    const outsideSecret = path.join(dir, 'outside-secret-dir');
    await mkdir(wsEvil, { recursive: true });
    await mkdir(outsideSecret, { recursive: true });
    await writeFile(path.join(outsideSecret, 'DESIGN.md'), 'SECRET=#ff00ff', 'utf8');
    // 使用 NTFS junction 测试 .porta 目录越界链接拦截（无需管理员权限）
    await symlink(outsideSecret, path.join(wsEvil, '.porta'), 'junction');
    const rejected = await loadWorkspaceDesignContract(wsEvil);
    assert.equal(rejected, null, '指向工作区外的软链或联接目录必须返回 null');

    // 3. 验证 extractAndInstrumentTweaksHtml 与 bakeTweaksValuesIntoHtml 钳制与幂等回写
    const sampleHtml = `<!doctype html><html><head><title>Poster</title></head><body>
      <h1 style="font-size: var(--tweak-titleSize, 24px); color: var(--tweak-brandColor, #1f4e3d)">Porta 3.0</h1>
      <script id="porta-tweaks-manifest" type="application/json">
        {
          "title": "海报微调",
          "controls": [
            { "key": "titleSize", "label": "标题字号", "kind": "range", "min": 16, "max": 64, "step": 2, "unit": "px", "defaultValue": 24 },
            { "key": "brandColor", "label": "品牌主色", "kind": "color", "defaultValue": "#1f4" },
            { "key": "headline", "label": "促销文案", "kind": "text", "defaultValue": "Porta 3.0" },
            { "key": "__proto__", "label": "非法键", "kind": "text", "defaultValue": "bad" }
          ]
        }
      </script>
    </body></html>`;

    assert.equal(await loadWorkspaceDesignContract(path.join(dir, 'nonexistent-root')), null);
    const inst = extractAndInstrumentTweaksHtml(sampleHtml);
    assert.ok(inst.manifest);
    assert.equal(inst.manifest.controls.length, 3, '非法键名必须被过滤');
    assert.equal(inst.currentValues.titleSize, 24);
    assert.equal(inst.currentValues.brandColor, '#11ff44', '#rgb 简写色值应规范化为 6 位 #rrggbb');
    assert.match(inst.sandboxedHtml, /Content-Security-Policy/);
    assert.match(inst.sandboxedHtml, /porta-tweaks-runtime/);

    const trickyHeadline = 'Pro $19 / $$ / $` / </script><!--';
    const baked = bakeTweaksValuesIntoHtml(sampleHtml, {
      titleSize: 999, // 超出上限 64，必须钳制为 64
      brandColor: '#2a6f57',
      headline: trickyHeadline,
    });
    const bakedTwice = bakeTweaksValuesIntoHtml(baked, {
      titleSize: null, // 非数值 null 必须回退至 defaultValue=24 而不得被转为 0 钳制为 16
      brandColor: '#2a6f57',
      headline: trickyHeadline,
    });
    const reParsed = extractAndInstrumentTweaksHtml(bakedTwice);
    assert.equal(reParsed.currentValues.titleSize, 24, 'null 输入必须安全回退至 defaultValue=24');
    assert.equal(reParsed.currentValues.brandColor, '#2a6f57');
    assert.equal(reParsed.currentValues.headline, trickyHeadline, '含 $1/$$/$`/script 的字符串必须无损幂等往返');
    assert.equal(bakeTweaksValuesIntoHtml(bakedTwice, reParsed.currentValues), bakedTwice);

    // 4. 验证 HyperFramesService 接收 24 帧 PNG 流并通过内置 LGPL ffmpeg.exe 产出 24fps 1.0s 合法 MP4
    const ffInfo = await resolveBundledFfmpeg(true);
    if (!ffInfo.available) {
      t.diagnostic('LGPL FFmpeg 未预置，跳过 24fps MP4 合成断言（可通过 HLHAYA_PORTA_FFMPEG_DIR 启用）');
      return;
    }
    const cas = await StudioCas.open(path.join(dir, 'cas'));
    const studio = new StudioStore(db);
    const hf = new HyperFramesService(studio, cas);

    const rendered = await hf.renderToMp4Chip(
      {
        html: baked,
        title: '24fps 确定性测试动效',
        width: 320,
        height: 180,
        fps: 24,
        durationSec: 1,
      },
      'ws-030',
      async (spec, onFramePng) => {
        assert.equal(spec.totalFrames, 24);
        for (let i = 0; i < spec.totalFrames; i++) {
          const g = Math.min(255, i * 10);
          const png = imageBytes(64, 36, Buffer.from([31, g, 61]));
          await onFramePng(i, png);
        }
        return { blockedRequests: ['http://127.0.0.1:9999/probe'] };
      },
    );

    assert.equal(rendered.frameCount, 24);
    assert.equal(rendered.fps, 24);
    assert.deepEqual(rendered.blockedRequests, ['http://127.0.0.1:9999/probe']);

    const mp4Bytes = await cas.read(rendered.videoSha256);
    const verifyMp4Path = path.join(dir, 'hf-out.mp4');
    await writeFile(verifyMp4Path, mp4Bytes);
    const probed = await probeMediaFile(verifyMp4Path);
    assert.equal(probed.hasVideo, true);
    assert.equal(probed.hasAudio, true);
    assert.equal(probed.width, 320);
    assert.equal(probed.height, 180);
    assert.ok(Math.abs(probed.durationSec - 1.0) < 0.2, `期望时长约 1.0s，实测 ${probed.durationSec}s`);

    // 5. 验证驱动中途抛错时不会触发未捕获拒绝或泄漏句柄
    await assert.rejects(
      () =>
        hf.renderToMp4Chip(
          { html: baked, width: 320, height: 180, fps: 24, durationSec: 1 },
          'ws-030',
          async () => {
            throw new Error('OFFSCREEN_TIMEOUT:frame_0');
          },
        ),
      /OFFSCREEN_TIMEOUT:frame_0/,
    );
  } finally {
    db.close();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});
