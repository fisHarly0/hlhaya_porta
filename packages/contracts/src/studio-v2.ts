import type { StudioDocument } from './studio.js';

export interface StudioMaskUploadInput {
  sessionId: string;
  parentAssetId?: string;
  bytesBase64: string;
}

export interface StoryboardShotDrift {
  kind: 'doc_changed';
  oldSha256: string;
  currentSha256: string;
}

export interface StoryboardShot {
  id: string;
  title: string;
  prompt: string;
  document?: StudioDocument;
  boundDocSha256?: string;
  excerpt?: string;
  firstFrameJobId?: string;
  firstFrameAssetId?: string;
  videoJobId?: string;
  videoAssetId?: string;
  drift?: StoryboardShotDrift;
}

export interface StoryboardProject {
  id: string;
  workspaceId: string;
  title: string;
  shots: StoryboardShot[];
  updatedAt: string;
}

export interface SaveStoryboardInput {
  sessionId: string;
  title: string;
  shots: Array<{
    id: string;
    title: string;
    prompt: string;
    document?: StudioDocument;
    boundDocSha256?: string;
    firstFrameJobId?: string;
    firstFrameAssetId?: string;
    videoJobId?: string;
    videoAssetId?: string;
  }>;
}

export interface ExportStoryboardInput {
  sessionId: string;
  relativeDir: string;
}

export interface ExportStoryboardResult {
  relativeDir: string;
  lineageRelativePath: string;
  lineageSha256: string;
  exportedFiles: string[];
  shotCount: number;
}
