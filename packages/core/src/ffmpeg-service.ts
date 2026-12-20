import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  BundledFfmpegInfo,
  StudioAsset,
  StudioRef,
  TimelineCaptionItem,
  TimelineRenderRequest,
} from '@hlhaya-porta/contracts';
import { ApiFault } from './store.js';
import type { StudioCas } from './studio-cas.js';
import type { StudioStore } from './studio-store.js';

type VideoEncoderName = 'libopenh264' | 'h264_mf' | 'mpeg4';

export function resolveFfmpegScratchRoot(casRoot: string): string {
  const envScratch = process.env.HLHAYA_PORTA_FFMPEG_SCRATCH?.trim();
  if (envScratch) return path.resolve(envScratch);
  const envBuild = process.env.HLHAYA_PORTA_BUILD_ROOT?.trim();
  if (envBuild) return path.join(path.resolve(envBuild), 'ffmpeg-scratch');
  return path.join(path.dirname(casRoot), 'ffmpeg-scratch');
}

let cachedInfo: BundledFfmpegInfo | null = null;

function runExecFileBuffer(
  bin: string,
  args: string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ stdout: Buffer; stderr: Buffer }> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        encoding: 'buffer',
        maxBuffer: 32 * 1024 * 1024,
        windowsHide: true,
        signal: combined,
      },
      (err, stdout, stderr) => {
        if (err) {
          const msg = Buffer.isBuffer(stderr) ? stderr.toString('utf8').slice(-600) : err.message;
          reject(new Error(`FFMPEG_EXEC_FAILED: ${msg}`));
          return;
        }
        resolve({
          stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout ?? ''),
          stderr: Buffer.isBuffer(stderr) ? stderr : Buffer.from(stderr ?? ''),
        });
      },
    );
  });
}

function candidateBinDirs(): string[] {
  const list: string[] = [];
  const envDir = process.env.HLHAYA_PORTA_FFMPEG_DIR?.trim();
  if (envDir) {
    list.push(envDir, path.join(envDir, 'bin'));
  }
  const envBin = process.env.FFMPEG_PATH?.trim();
  if (envBin) {
    list.push(path.dirname(envBin));
  }
  const resPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  if (resPath) {
    list.push(path.join(resPath, 'portable-ffmpeg', 'bin'));
  }
  list.push(path.resolve(process.execPath, '..', 'resources', 'portable-ffmpeg', 'bin'));
  const cacheRoot = process.env.HLHAYA_PORTA_CACHE_ROOT?.trim();
  if (cacheRoot) {
    list.push(path.join(path.resolve(cacheRoot), 'release-tools', 'portable-ffmpeg', 'bin'));
  }
  let probeDir = process.cwd();
  for (let depth = 0; depth < 5; depth++) {
    list.push(path.join(probeDir, '.cache', 'release-tools', 'portable-ffmpeg', 'bin'));
    const parent = path.dirname(probeDir);
    if (parent === probeDir) break;
    probeDir = parent;
  }
  const pathEnv = process.env.PATH || process.env.Path || '';
  for (const dir of pathEnv.split(path.delimiter).filter(Boolean)) {
    list.push(dir);
  }
  return [...new Set(list)];
}

async function probeWorkingEncoder(ffmpegPath: string, encodersText: string): Promise<VideoEncoderName> {
  const candidates: VideoEncoderName[] = ['libopenh264', 'h264_mf', 'mpeg4'];
  for (const enc of candidates) {
    if (!new RegExp(`\\b${enc}\\b`).test(encodersText)) continue;
    try {
      await runExecFileBuffer(
        ffmpegPath,
        [
          '-v',
          'error',
          '-f',
          'lavfi',
          '-i',
          'color=c=black:s=64x64:d=0.1:r=10',
          '-frames:v',
          '1',
          '-pix_fmt',
          'yuv420p',
          '-c:v',
          enc,
          '-f',
          'null',
          '-',
        ],
        8000,
      );
      return enc;
    } catch {
      // 尝试下一个 LGPL 兼容编码器
    }
  }
  return 'mpeg4';
}

export async function resolveBundledFfmpeg(forceRefresh = false): Promise<BundledFfmpegInfo> {
  if (cachedInfo && !forceRefresh) return cachedInfo;
  for (const dir of candidateBinDirs()) {
    const ffmpegPath = path.join(dir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
    const ffprobePath = path.join(dir, process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe');
    if (!existsSync(ffmpegPath) || !existsSync(ffprobePath)) continue;
    const ver = await runExecFileBuffer(ffmpegPath, ['-version'], 10000);
    const verText = ver.stdout.toString('utf8');
    const versionLine = verText.split(/\r?\n/)[0]?.trim() ?? 'ffmpeg';
    const isLgplCompliant = !/--enable-gpl\b|--enable-nonfree\b/i.test(verText);
    const encOut = await runExecFileBuffer(ffmpegPath, ['-hide_banner', '-encoders'], 10000);
    const videoEncoder = await probeWorkingEncoder(ffmpegPath, encOut.stdout.toString('utf8'));
    cachedInfo = {
      available: true,
      ffmpegPath,
      ffprobePath,
      versionLine,
      videoEncoder,
      isLgplCompliant,
    };
    return cachedInfo;
  }
  return {
    available: false,
    ffmpegPath: '',
    ffprobePath: '',
    versionLine: 'unavailable',
    videoEncoder: 'mpeg4',
    isLgplCompliant: false,
  };
}

async function requireCompliantFfmpeg(): Promise<BundledFfmpegInfo> {
  const info = await resolveBundledFfmpeg();
  if (!info.available) throw new ApiFault(503, 'BUNDLED_FFMPEG_UNAVAILABLE');
  if (!info.isLgplCompliant) throw new ApiFault(500, 'FFMPEG_NON_LGPL_BLOCKED');
  return info;
}

export interface MediaProbeSummary {
  durationSec: number;
  width?: number;
  height?: number;
  hasVideo: boolean;
  hasAudio: boolean;
  hasSubtitles: boolean;
}

export async function probeMediaFile(filePath: string, signal?: AbortSignal): Promise<MediaProbeSummary> {
  const info = await requireCompliantFfmpeg();
  const { stdout } = await runExecFileBuffer(
    info.ffprobePath,
    ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', filePath],
    15000,
    signal,
  );
  const parsed = JSON.parse(stdout.toString('utf8')) as {
    streams?: Array<{ codec_type?: string; width?: number; height?: number; duration?: string }>;
    format?: { duration?: string };
  };
  const streams = parsed.streams ?? [];
  const vStream = streams.find((s) => s.codec_type === 'video');
  const durRaw = Number(parsed.format?.duration ?? vStream?.duration ?? 0);
  return {
    durationSec: Number.isFinite(durRaw) && durRaw > 0 ? durRaw : 0,
    ...(vStream?.width ? { width: vStream.width } : {}),
    ...(vStream?.height ? { height: vStream.height } : {}),
    hasVideo: Boolean(vStream),
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
    hasSubtitles: streams.some((s) => s.codec_type === 'subtitle'),
  };
}

export function formatSrtTime(sec: number): string {
  const clamped = Math.max(0, sec);
  const totalMs = Math.round(clamped * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

export function buildSrtText(captions: TimelineCaptionItem[]): string {
  const valid = captions
    .filter((c) => c.text.trim() && c.endSec > c.startSec)
    .sort((a, b) => a.startSec - b.startSec);
  return valid
    .map((c, idx) => {
      const prefix = c.speaker?.trim() ? `${c.speaker.trim()}：` : '';
      const cleanBody = c.text.trim().replace(/\r?\n\s*\r?\n/g, '\n');
      return `${idx + 1}\n${formatSrtTime(c.startSec)} --> ${formatSrtTime(c.endSec)}\n${prefix}${cleanBody}\n`;
    })
    .join('\n');
}

export class FfmpegService {
  constructor(
    private readonly studio: StudioStore,
    private readonly cas: StudioCas,
  ) {}

  private async withScratch<T>(fn: (dir: string) => Promise<T>): Promise<T> {
    const dir = path.join(resolveFfmpegScratchRoot(this.cas.root), randomUUID());
    await mkdir(dir, { recursive: true, mode: 0o700 });
    try {
      return await fn(dir);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async extractVideoTailFrameToCas(
    videoAssetId: string,
    workspaceId: string,
    signal?: AbortSignal,
  ): Promise<{ frameAsset: StudioAsset; width: number; height: number }> {
    const info = await requireCompliantFfmpeg();
    const srcAsset = this.studio.asset(videoAssetId, workspaceId);
    if (srcAsset.kind !== 'video') throw new ApiFault(400, 'TAIL_FRAME_REQUIRES_VIDEO');
    const srcBytes = await this.cas.read(srcAsset.sha256);

    return this.withScratch(async (dir) => {
      const ext = srcAsset.mimeType === 'video/x-msvideo' ? '.avi' : '.mp4';
      const srcPath = path.join(dir, `source${ext}`);
      await writeFile(srcPath, srcBytes, { mode: 0o600 });
      const grab = (offset: string) =>
        runExecFileBuffer(
          info.ffmpegPath,
          ['-v', 'error', '-sseof', offset, '-i', srcPath, '-frames:v', '1', '-f', 'image2pipe', '-vcodec', 'png', 'pipe:1'],
          15000,
          signal,
        );
      let { stdout: pngBytes } = await grab('-0.15');
      if (pngBytes.length < 33) ({ stdout: pngBytes } = await grab('-1'));
      if (pngBytes.length < 33) throw new ApiFault(500, 'TAIL_FRAME_EMPTY');
      const width = pngBytes.readUInt32BE(16);
      const height = pngBytes.readUInt32BE(20);
      const stored = await this.cas.put(pngBytes, 'image', 'image/png');
      const frameAsset: StudioAsset = {
        id: randomUUID(),
        kind: 'image',
        mimeType: stored.mimeType,
        sha256: stored.sha256,
        byteLength: stored.byteLength,
        workspaceId,
        parentRefs: [
          {
            assetId: srcAsset.id,
            role: 'first_frame',
            expectedSha256: srcAsset.sha256,
          },
        ],
        recipe: {
          channelId: 'local-ffmpeg',
          driver: 'local-mock',
          prompt: `tail_frame_of:${srcAsset.id}`,
          rawParams: { sourceVideoAssetId: srcAsset.id, sseofSec: -0.15, width, height },
        },
        createdAt: new Date().toISOString(),
      };
      this.studio.importAsset(frameAsset);
      return { frameAsset, width, height };
    });
  }

  async composeTimelineToMp4Cas(
    req: Omit<TimelineRenderRequest, 'sessionId'>,
    workspaceId: string,
    signal?: AbortSignal,
  ): Promise<{
    videoAsset: StudioAsset;
    srtText: string;
    durationSec: number;
    encoderUsed: VideoEncoderName;
  }> {
    const info = await requireCompliantFfmpeg();
    const vClips = req.timeline.videoClips;
    if (!vClips.length || vClips.length > 64) throw new ApiFault(400, 'INVALID_TIMELINE_CLIPS');
    const width = Math.max(320, Math.min(1920, Math.floor((req.width ?? 1280) / 2) * 2));
    const height = Math.max(240, Math.min(1920, Math.floor((req.height ?? 720) / 2) * 2));
    const fps = req.fps ?? 30;
    const subtitleMode = req.subtitleMode ?? 'soft_mov_text';
    const srtText = buildSrtText(req.timeline.captions);

    return this.withScratch(async (dir) => {
      const segPaths: string[] = [];
      const parentRefs: StudioRef[] = [];
      const seenParents = new Set<string>();
      let totalDuration = 0;

      for (const [idx, clip] of vClips.entries()) {
        const asset = this.studio.asset(clip.assetId, workspaceId);
        if (asset.kind !== 'image' && asset.kind !== 'video') {
          throw new ApiFault(400, 'INVALID_TIMELINE_CLIPS');
        }
        const bytes = await this.cas.read(asset.sha256);
        if (!seenParents.has(asset.id) && parentRefs.length < 8) {
          seenParents.add(asset.id);
          parentRefs.push({
            assetId: asset.id,
            role: idx === 0 ? 'first_frame' : 'subject_ref',
            expectedSha256: asset.sha256,
          });
        }
        const inExt =
          asset.mimeType === 'image/png'
            ? '.png'
            : asset.mimeType === 'image/jpeg'
              ? '.jpg'
              : asset.mimeType === 'image/webp'
                ? '.webp'
                : asset.mimeType === 'video/x-msvideo'
                  ? '.avi'
                  : '.mp4';
        const inPath = path.join(dir, `in-v-${idx}${inExt}`);
        await writeFile(inPath, bytes, { mode: 0o600 });
        const segPath = path.join(dir, `seg-${idx}.mp4`);
        const vf = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=${fps},format=yuv420p`;

        let clipDur = Math.max(0.2, Math.min(60, clip.durationSec || 3));
        const segArgs = ['-y', '-v', 'error'];
        if (clip.kind === 'image' || asset.kind === 'image') {
          segArgs.push('-loop', '1', '-t', clipDur.toFixed(3), '-i', inPath);
        } else {
          const start = Math.max(0, clip.trimStartSec || 0);
          const end = clip.trimEndSec > start ? clip.trimEndSec : start + clipDur;
          clipDur = Math.max(0.2, end - start);
          segArgs.push('-ss', start.toFixed(3), '-t', clipDur.toFixed(3), '-i', inPath);
        }
        segArgs.push(
          '-an',
          '-vf',
          vf,
          '-c:v',
          info.videoEncoder,
          '-b:v',
          '4M',
          '-movflags',
          '+faststart',
          segPath,
        );
        await runExecFileBuffer(info.ffmpegPath, segArgs, 60000, signal);
        segPaths.push(segPath);
        totalDuration += clipDur;
      }

      const concatListPath = path.join(dir, 'concat.txt');
      await writeFile(
        concatListPath,
        segPaths.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'),
        'utf8',
      );

      const finalArgs = ['-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', concatListPath];
      // 输入 1: 静音基准轨，保障纯图片或局部配音时总音轨时长对齐
      finalArgs.push(
        '-f',
        'lavfi',
        '-t',
        totalDuration.toFixed(3),
        '-i',
        'anullsrc=channel_layout=stereo:sample_rate=44100',
      );

      const validAudioClips = req.timeline.audioClips.slice(0, 16);
      for (const [aIdx, aClip] of validAudioClips.entries()) {
        const aAsset = this.studio.asset(aClip.assetId, workspaceId);
        if (aAsset.kind !== 'audio') throw new ApiFault(400, 'INVALID_TIMELINE_CLIPS');
        const aBytes = await this.cas.read(aAsset.sha256);
        const aExt =
          aAsset.mimeType === 'audio/mpeg'
            ? '.mp3'
            : aAsset.mimeType === 'audio/ogg'
              ? '.ogg'
              : '.wav';
        const aPath = path.join(dir, `in-a-${aIdx}${aExt}`);
        await writeFile(aPath, aBytes, { mode: 0o600 });
        finalArgs.push('-i', aPath);
      }

      const attachSoftSub = subtitleMode === 'soft_mov_text' && srtText.trim().length > 0;
      const burnHardSub = subtitleMode === 'hard_burn_in' && srtText.trim().length > 0;
      const subInputIndex = 2 + validAudioClips.length;
      const srtPath = path.join(dir, 'captions.srt');
      if (attachSoftSub || burnHardSub) {
        await writeFile(srtPath, srtText, 'utf8');
        if (attachSoftSub) {
          finalArgs.push('-i', srtPath);
        }
      }
      const escapedSrt = srtPath
        .replaceAll('\\', '/')
        .replaceAll(':', '\\:')
        .replaceAll("'", "'\\\\\\''");
      const subFilter = `subtitles='${escapedSrt}':force_style='FontSize=20,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,BorderStyle=1,Outline=2'`;

      if (validAudioClips.length > 0) {
        const filterParts: string[] = [`[1:a]aresample=44100[abase]`];
        const mixRefs: string[] = ['[abase]'];
        validAudioClips.forEach((aClip, idx) => {
          const inIdx = 2 + idx;
          const trimStart = Math.max(0, aClip.trimStartSec || 0);
          const dur = Math.max(0.1, aClip.durationSec || totalDuration);
          const gain = Math.max(-24, Math.min(12, aClip.gainDb || 0));
          const delayMs = Math.max(0, Math.round((aClip.timelineStartSec || 0) * 1000));
          filterParts.push(
            `[${inIdx}:a]atrim=start=${trimStart.toFixed(3)}:duration=${dur.toFixed(3)},asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=stereo,volume=${gain}dB,adelay=${delayMs}|${delayMs}[a${idx}]`,
          );
          mixRefs.push(`[a${idx}]`);
        });
        filterParts.push(
          `${mixRefs.join('')}amix=inputs=${mixRefs.length}:duration=first:normalize=0[aout]`,
        );
        if (burnHardSub) {
          filterParts.push(`[0:v]${subFilter}[vout]`);
          finalArgs.push('-filter_complex', filterParts.join(';'), '-map', '[vout]', '-map', '[aout]');
        } else {
          finalArgs.push('-filter_complex', filterParts.join(';'), '-map', '0:v:0', '-map', '[aout]');
        }
      } else {
        if (burnHardSub) {
          finalArgs.push('-vf', subFilter);
        }
        finalArgs.push('-map', '0:v:0', '-map', '1:a:0');
      }

      if (attachSoftSub) {
        finalArgs.push('-map', `${subInputIndex}:s:0`, '-c:s', 'mov_text');
      }
      const outMp4 = path.join(dir, 'timeline-out.mp4');
      finalArgs.push(
        '-c:v',
        ...(burnHardSub ? [info.videoEncoder, '-b:v', '4M', '-pix_fmt', 'yuv420p'] : ['copy']),
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-shortest',
        '-movflags',
        '+faststart',
        outMp4,
      );
      await runExecFileBuffer(info.ffmpegPath, finalArgs, 180000, signal);

      const mp4Bytes = await readFile(outMp4);
      const probed = await probeMediaFile(outMp4, signal);
      const stored = await this.cas.put(mp4Bytes, 'video', 'video/mp4');
      const videoAsset: StudioAsset = {
        id: randomUUID(),
        kind: 'video',
        mimeType: stored.mimeType,
        sha256: stored.sha256,
        byteLength: stored.byteLength,
        workspaceId,
        parentRefs,
        recipe: {
          channelId: 'local-ffmpeg-timeline',
          driver: 'local-mock',
          prompt: `timeline_render:${vClips.length}_clips`,
          rawParams: {
            width,
            height,
            fps,
            subtitleMode,
            encoder: info.videoEncoder,
            durationSec: Number((probed.durationSec || totalDuration).toFixed(3)),
          },
        },
        createdAt: new Date().toISOString(),
      };
      this.studio.importAsset(videoAsset);
      return {
        videoAsset,
        srtText,
        durationSec: probed.durationSec || totalDuration,
        encoderUsed: info.videoEncoder,
      };
    });
  }
}
