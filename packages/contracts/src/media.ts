export type MediaKind = "image" | "video" | "audio";

export type MediaChannelDriver =
  | "local-mock"
  | "openai-images"
  | "http-async-video"
  | "comfyui-local"
  | "async-rest-poll"
  | "comfyui-workflow"
  | "custom-http-image"
  | "custom-plugin";

/**
 * MediaJobStatus 补充 submit_uncertain：
 * 当驱动不支持上游幂等键且崩溃发生在“请求已发出、remoteTaskId 尚未落盘”窗口时，
 * 重启恢复必须停在 submit_uncertain 待人工/查单核对，严禁自动重提导致双扣费。
 */
export type MediaJobStatus =
  | "queued"
  | "submitting"
  | "submit_uncertain"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type MediaCancelState = "none" | "local_polling_stopped" | "remote_confirmed";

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

export interface MediaDriverCapabilities {
  supportsUpstreamIdempotencyKey: boolean;
  supportsQueryByIdempotencyKey: boolean;
  supportsRemoteCancel: boolean;
}

export interface MediaChannelConfig {
  id: string;
  name: string;
  kind: MediaKind;
  driver: MediaChannelDriver;
  endpointUrl: string;
  credentialRef?: string;
  enabled: boolean;
  modelMapping?: Record<string, string>;
  supportedModels?: string[];
  pollIntervalMs?: number;
  capabilities?: MediaDriverCapabilities;
  defaultParams?: Record<string, unknown>;
}

export interface MediaSubmitRequest {
  idempotencyKey: string;
  channelId: string;
  kind: MediaKind;
  prompt: string;
  strictPin?: boolean;
  pinnedUpstreamModel?: string;
  negativePrompt?: string;
  aspectRatio?: string;
  model?: string;
  workflowTemplateId?: string;
  seed?: number;
  batchCount?: number;
  references?: MediaReferenceInput[];
  params?: Record<string, unknown>;
  sessionId?: string;
}

export interface MediaRecipeSnapshot {
  channelId: string;
  driver: MediaChannelDriver;
  model?: string;
  workflowTemplateId?: string;
  /** 固化提交时刻解析后的工作流 JSON 摘要或正文，防止后续修改模板后无法复现旧资产 */
  workflowSnapshotJson?: string;
  prompt: string;
  negativePrompt?: string;
  aspectRatio?: string;
  seed?: number;
  batchCount?: number;
  snappedParamsNote?: string;
  rawParams?: Record<string, unknown>;
}

export interface MediaAssetRef {
  id: string;
  kind: MediaKind;
  localPath: string;
  sha256: string;
  mimeType: string;
  width?: number;
  height?: number;
  durationSec?: number;
  sourceJobId?: string;
  parentRefs?: MediaReferenceInput[];
  /** 生成产物必填配方；用户从本地手工导入的外部参考图可为空 */
  recipe?: MediaRecipeSnapshot;
  createdAt: string;
}

export interface MediaJobRecord {
  jobId: string;
  idempotencyKey: string;
  requestHash: string;
  channelId: string;
  kind: MediaKind;
  status: MediaJobStatus;
  cancelState: MediaCancelState;
  progressPercent?: number;
  stageMessage?: string;
  remoteTaskId?: string;
  recipe: MediaRecipeSnapshot;
  references: MediaReferenceInput[];
  assets: MediaAssetRef[];
  snappedParamsNote?: string;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}
