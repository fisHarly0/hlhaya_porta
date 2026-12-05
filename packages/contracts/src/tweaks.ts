/**
 * 030 · DESIGN.md 品牌设计契约、Tweaks 零 Token 实时微调与 HyperFrames 确定性动效契约
 */

export interface DesignContractSummary {
  sourcePath: "DESIGN.md" | ".porta/DESIGN.md";
  sha256: string;
  colors: string[];
  fonts: string[];
  radiusHint?: string;
  motionRule?: string;
  promptInjectionBlock: string;
}

export type TweaksControlKind = "range" | "color" | "select" | "boolean" | "text";

export interface TweaksSelectOption {
  label: string;
  value: string;
}

export interface TweaksControlDef {
  key: string;
  label: string;
  kind: TweaksControlKind;
  defaultValue: number | string | boolean;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: TweaksSelectOption[];
}

export interface TweaksManifest {
  title?: string;
  controls: TweaksControlDef[];
}

export interface HyperFramesRenderRequest {
  sessionId: string;
  html: string;
  title?: string;
  width?: number;
  height?: number;
  fps?: 24 | 30 | 60;
  durationSec?: number;
}

export interface HyperFramesRenderResult {
  videoAssetId: string;
  videoSha256: string;
  coverAssetId: string;
  coverSha256: string;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  frameCount: number;
  blockedRequests: string[];
}
