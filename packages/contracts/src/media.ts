export type MediaKind = "image" | "video" | "audio";

export type MediaChannelDriver =
  | "openai-images"
  | "async-rest-poll"
  | "comfyui-workflow"
  | "custom-plugin";

export type MediaJobStatus =
  | "queued"
  | "submitting"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type MediaReferenceRole =
  | "first_frame"
  | "last_frame"
  | "style_ref"
  | "subject_ref"
  | "mask"
  | "controlnet"
  | "audio_track";

export interface MediaReferenceInput {
  assetId: string;
  role: MediaReferenceRole;
  weight?: number;
}

export interface MediaChannelConfig {
  id: string;
  name: string;
  kind: MediaKind;
  driver: MediaChannelDriver;
  endpointUrl: string;
  credentialRef?: string;
  enabled: boolean;
  pollIntervalMs?: number;
  defaultParams?: Record<string, unknown>;
}

export interface MediaSubmitRequest {
  /** 幂等键：重试时必须复用来防止重复扣费 */
  idempotencyKey: string;
  channelId: string;
  kind: MediaKind;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: string;
  model?: string;
  workflowTemplateId?: string;
  seed?: number;
  references?: MediaReferenceInput[];
  params?: Record<string, unknown>;
  sessionId?: string;
}

/**
 * 资产生成配方快照：保证任意生图/视频产物隔几天后仍可一键复现完整参数与上下游参考图血缘
 */
export interface MediaRecipeSnapshot {
  channelId: string;
  driver: MediaChannelDriver;
  model?: string;
  workflowTemplateId?: string;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: string;
  seed?: number;
  rawParams?: Record<string, unknown>;
}

export interface MediaAssetRef {
  id: string;
  kind: MediaKind;
  localPath: string;
  /** 文件内容哈希，用于去重与完整性校验 */
  sha256: string;
  mimeType: string;
  width?: number;
  height?: number;
  durationSec?: number;
  sourceJobId?: string;
  parentRefs?: MediaReferenceInput[];
  recipe?: MediaRecipeSnapshot;
  createdAt: string;
}

export interface MediaJobRecord {
  jobId: string;
  idempotencyKey: string;
  channelId: string;
  kind: MediaKind;
  status: MediaJobStatus;
  progressPercent?: number;
  stageMessage?: string;
  remoteTaskId?: string;
  recipe: MediaRecipeSnapshot;
  references: MediaReferenceInput[];
  assets: MediaAssetRef[];
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}
