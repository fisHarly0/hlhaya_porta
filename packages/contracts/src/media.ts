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
  referenceAssetIds?: string[];
  params?: Record<string, unknown>;
  sessionId?: string;
}

export interface MediaAssetRef {
  id: string;
  kind: MediaKind;
  localPath: string;
  mimeType: string;
  width?: number;
  height?: number;
  durationSec?: number;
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
  assets: MediaAssetRef[];
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}
