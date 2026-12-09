/**
 * 029 · 漫剧分镜三轨时间线（画面轨 / 配音轨 / SRT 字幕轨）与内置 LGPL FFmpeg 尾帧续接契约
 */

export interface TimelineVideoClip {
  id: string;
  assetId: string;
  kind: "video" | "image";
  trimStartSec: number;
  trimEndSec: number;
  durationSec: number;
  personaIds?: string[];
  label?: string;
}

export interface TimelineAudioClip {
  id: string;
  assetId: string;
  timelineStartSec: number;
  trimStartSec: number;
  durationSec: number;
  gainDb: number;
  label?: string;
}

export interface TimelineCaptionItem {
  id: string;
  startSec: number;
  endSec: number;
  speaker?: string;
  text: string;
}

export interface StudioTimelineSpec {
  videoClips: TimelineVideoClip[];
  audioClips: TimelineAudioClip[];
  captions: TimelineCaptionItem[];
}

export type TimelineSubtitleMode = "soft_mov_text" | "hard_burn_in" | "external_srt_only";

export interface TailFrameLinkRequest {
  sessionId: string;
  videoAssetId: string;
}

export interface TailFrameLinkResult {
  frameAssetId: string;
  frameSha256: string;
  width: number;
  height: number;
}

export interface TimelineRenderRequest {
  sessionId: string;
  width?: number;
  height?: number;
  fps?: 24 | 30 | 60;
  subtitleMode?: TimelineSubtitleMode;
  timeline: StudioTimelineSpec;
}

export interface TimelineRenderResult {
  videoAssetId: string;
  videoSha256: string;
  durationSec: number;
  srtText: string;
  encoderUsed: "libopenh264" | "h264_mf" | "mpeg4";
}

export interface BundledFfmpegInfo {
  available: boolean;
  ffmpegPath: string;
  ffprobePath: string;
  versionLine: string;
  videoEncoder: "libopenh264" | "h264_mf" | "mpeg4";
  isLgplCompliant: boolean;
}
