import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import type {
  HyperFramesRenderRequest,
  HyperFramesRenderResult,
  StudioAsset,
} from '@hlhaya-porta/contracts';
import { probeMediaFile, resolveBundledFfmpeg, resolveFfmpegScratchRoot } from './ffmpeg-service.js';
import { ApiFault } from './store.js';
import type { StudioCas } from './studio-cas.js';
import type { StudioStore } from './studio-store.js';
import { extractAndInstrumentTweaksHtml } from './tweaks-html.js';

export type OffscreenFrameCaptureDriver = (
  req: {
    html: string;
    width: number;
    height: number;
    fps: number;
    totalFrames: number;
  },
  onFramePng: (frameIndex: number, pngBytes: Buffer) => Promise<void>,
) => Promise<{ blockedRequests: string[] }>;

function waitDrainOrClose(child: ReturnType<typeof spawn>): Promise<void> {
  return new Promise<void>((resolve) => {
    if (!child.stdin || child.stdin.destroyed || child.exitCode !== null) {
      resolve();
      return;
    }
    const done = () => {
      child.stdin?.off('drain', done);
      child.stdin?.off('error', done);
      child.stdin?.off('close', done);
      child.off('close', done);
      resolve();
    };
    child.stdin.once('drain', done);
    child.stdin.once('error', done);
    child.stdin.once('close', done);
    child.once('close', done);
  });
}

export class HyperFramesService {
  constructor(
    private readonly studio: StudioStore,
    private readonly cas: StudioCas,
    private frameDriver?: OffscreenFrameCaptureDriver,
  ) {}

  setFrameDriver(driver: OffscreenFrameCaptureDriver) {
    this.frameDriver = driver;
  }

  async renderToMp4Chip(
    req: Omit<HyperFramesRenderRequest, 'sessionId'>,
    workspaceId: string,
    overrideDriver?: OffscreenFrameCaptureDriver,
  ): Promise<
    HyperFramesRenderResult & { videoAsset: StudioAsset; coverAsset: StudioAsset }
  > {
    const driver = overrideDriver ?? this.frameDriver;
    if (!driver) throw new ApiFault(503, 'HYPERFRAMES_OFFSCREEN_DRIVER_UNAVAILABLE');

    const ffmpegInfo = await resolveBundledFfmpeg();
    if (!ffmpegInfo.available) throw new ApiFault(503, 'BUNDLED_FFMPEG_UNAVAILABLE');
    if (!ffmpegInfo.isLgplCompliant) throw new ApiFault(500, 'FFMPEG_NON_LGPL_BLOCKED');

    const width = Math.max(160, Math.min(1920, Math.floor((req.width ?? 640) / 2) * 2));
    const height = Math.max(120, Math.min(1080, Math.floor((req.height ?? 360) / 2) * 2));
    const fps = req.fps ?? 30;
    const durationSec = Math.max(0.2, Math.min(15, req.durationSec ?? 2));
    const totalFrames = Math.max(1, Math.min(900, Math.round(fps * durationSec)));

    const { sandboxedHtml: instrumented } = extractAndInstrumentTweaksHtml(req.html, {
      includeCspMeta: false,
    });

    const scratchDir = path.join(resolveFfmpegScratchRoot(this.cas.root), `hf-${randomUUID()}`);
    await mkdir(scratchDir, { recursive: true, mode: 0o700 });
    try {
      const outMp4 = path.join(scratchDir, 'hyperframes.mp4');
      let firstFramePng: Buffer | null = null;
      let capturedCount = 0;

      const args = [
        '-y',
        '-v',
        'error',
        '-f',
        'image2pipe',
        '-vcodec',
        'png',
        '-framerate',
        String(fps),
        '-i',
        'pipe:0',
        '-f',
        'lavfi',
        '-t',
        (totalFrames / fps).toFixed(3),
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=44100',
        '-vf',
        `scale=${width}:${height}:flags=lanczos,format=yuv420p`,
        '-c:v',
        ffmpegInfo.videoEncoder,
        '-b:v',
        '4M',
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        '-shortest',
        '-movflags',
        '+faststart',
        outMp4,
      ];

      const child = spawn(ffmpegInfo.ffmpegPath, args, {
        stdio: ['pipe', 'ignore', 'pipe'],
        windowsHide: true,
      });
      child.stdin.on('error', () => {});

      const stderrChunks: Buffer[] = [];
      child.stderr.on('data', (c: Buffer) => stderrChunks.push(c));
      const exitPromise = new Promise<void>((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code) => {
          if (code === 0) resolve();
          else {
            reject(
              new Error(
                `HYPERFRAMES_FFMPEG_EXIT_${code}: ${Buffer.concat(stderrChunks).toString('utf8').slice(-400)}`,
              ),
            );
          }
        });
      });
      exitPromise.catch(() => {});

      let blockedRequests: string[] = [];
      try {
        const res = await driver(
          { html: instrumented, width, height, fps, totalFrames },
          async (_idx, pngBytes) => {
            if (!firstFramePng) firstFramePng = pngBytes;
            capturedCount += 1;
            if (child.exitCode !== null || child.stdin.destroyed) return;
            if (!child.stdin.write(pngBytes)) {
              await waitDrainOrClose(child);
            }
          },
        );
        blockedRequests = res.blockedRequests;
        if (!child.stdin.destroyed) child.stdin.end();
      } catch (err) {
        child.stdin.destroy();
        child.kill('SIGKILL');
        await exitPromise.catch(() => {});
        throw err;
      }

      await exitPromise;
      if (!firstFramePng || capturedCount === 0) {
        throw new ApiFault(500, 'HYPERFRAMES_ZERO_FRAMES');
      }

      const mp4Bytes = await readFile(outMp4);
      const probed = await probeMediaFile(outMp4);
      const storedCover = await this.cas.put(firstFramePng, 'image', 'image/png');
      const coverAsset: StudioAsset = {
        id: randomUUID(),
        kind: 'image',
        mimeType: storedCover.mimeType,
        sha256: storedCover.sha256,
        byteLength: storedCover.byteLength,
        workspaceId,
        parentRefs: [],
        recipe: {
          channelId: 'local-hyperframes',
          driver: 'local-mock',
          prompt: req.title ?? 'HyperFrames Cover',
        },
        createdAt: new Date().toISOString(),
      };
      this.studio.importAsset(coverAsset);

      const storedVideo = await this.cas.put(mp4Bytes, 'video', 'video/mp4');
      const videoAsset: StudioAsset = {
        id: randomUUID(),
        kind: 'video',
        mimeType: storedVideo.mimeType,
        sha256: storedVideo.sha256,
        byteLength: storedVideo.byteLength,
        workspaceId,
        parentRefs: [
          {
            assetId: coverAsset.id,
            role: 'first_frame',
            expectedSha256: coverAsset.sha256,
          },
        ],
        recipe: {
          channelId: 'local-hyperframes',
          driver: 'local-mock',
          prompt: req.title ?? 'HyperFrames Deterministic Motion',
          rawParams: {
            width,
            height,
            fps,
            durationSec: Number((probed.durationSec || totalFrames / fps).toFixed(3)),
            frameCount: capturedCount,
          },
        },
        createdAt: new Date().toISOString(),
      };
      this.studio.importAsset(videoAsset);

      return {
        videoAssetId: videoAsset.id,
        videoSha256: videoAsset.sha256,
        coverAssetId: coverAsset.id,
        coverSha256: coverAsset.sha256,
        width,
        height,
        fps,
        durationSec: probed.durationSec || totalFrames / fps,
        frameCount: capturedCount,
        blockedRequests,
        videoAsset,
        coverAsset,
      };
    } finally {
      await rm(scratchDir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
