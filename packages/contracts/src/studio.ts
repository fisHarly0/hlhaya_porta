import type { MediaRecipeSnapshot, MediaJobStatus, MediaReferenceRole, MediaCancelState } from './media.js';
export interface StudioDocument {
  relativePath: string;
  startLine?: number;
  endLine?: number;
}
export interface StudioSource extends StudioDocument {
  workspaceId: string;
  sha256: string;
  excerpt: string;
}
export interface StudioRef {
  assetId: string;
  role: MediaReferenceRole;
  expectedSha256: string;
}
export interface StudioRequest {
  sessionId: string;
  requestId: string;
  kind: 'image' | 'video';
  channelId: string;
  model: string;
  prompt: string;
  negativePrompt?: string;
  seed?: number;
  batchCount?: number;
  workflowTemplateId?: string;
  params?: Record<string, string | number | boolean>;
  document?: StudioDocument;
  references: StudioRef[];
  fromAssetId?: string;
}
export interface StudioAsset {
  id: string;
  kind: 'image' | 'video' | 'audio';
  mimeType: string;
  sha256: string;
  byteLength: number;
  workspaceId: string;
  sourceJobId?: string;
  source?: StudioSource;
  recipe?: MediaRecipeSnapshot;
  parentRefs: StudioRef[];
  createdAt: string;
  workflowSha256?: string;
  reportedModel?: string;
  revisedPrompt?: string;
  actualSeed?: number;
}
export interface StudioJob {
  id: string;
  request: StudioRequest;
  status: MediaJobStatus;
  cancelState: MediaCancelState;
  workspaceId: string;
  routeSha256: string;
  remoteTaskId?: string;
  progressPercent?: number;
  assets: StudioAsset[];
  source?: StudioSource;
  recipe: MediaRecipeSnapshot;
  workflowSha256?: string;
  snappedParamsNote?: string;
  reason?: string;
  createdAt: string;
  updatedAt: string;
}
export interface StudioChannel {
  channelId: string;
  name: string;
  kind: 'image' | 'video';
  driver: string;
  models: string[];
  workflowTemplateIds: string[];
  capabilities: {
    supportsUpstreamIdempotencyKey: boolean;
    supportsQueryByIdempotencyKey: boolean;
    supportsRemoteCancel: boolean;
  };
}
export interface StudioPreview {
  source?: StudioSource;
  confirmation: string;
  changes: {
    kind: 'doc_changed' | 'model_changed' | 'seed_changed' | 'ref_asset_changed' | 'params_changed';
    oldValue: string;
    newValue: string;
  }[];
}
export interface StudioImport {
  sessionId: string;
  relativePath: string;
  expectedSha256?: string;
}
export interface StudioQuery {
  sessionId: string;
  kind?: 'image' | 'video' | 'audio';
}
export type StudioJobAction = { kind: 'query' | 'cancel' } | { kind: 'write-off'; reason: string };
export interface StudioBytes {
  mimeType: string;
  bytesBase64: string;
  sha256: string;
}
