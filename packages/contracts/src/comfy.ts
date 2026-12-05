import type { MediaReferenceRole } from './media.js';

export interface ComfyApiNode {
  class_type: string;
  inputs: Record<string, unknown>;
  _meta?: {
    title?: string;
    [key: string]: unknown;
  };
}

export type ComfyExposedControl =
  | 'text'
  | 'textarea'
  | 'number'
  | 'combo'
  | 'image'
  | 'mask'
  | 'boolean';

export type ComfyFieldRoleHint =
  | 'prompt'
  | 'negativePrompt'
  | 'seed'
  | 'steps'
  | 'cfg'
  | 'width'
  | 'height'
  | 'batchCount'
  | 'reference'
  | 'mask';

export interface ComfyExposedField {
  nodeId: string;
  input: string;
  label: string;
  classType: string;
  control: ComfyExposedControl;
  defaultValue?: string | number | boolean;
  options?: string[];
  explicitExpose: boolean;
  roleHint?: ComfyFieldRoleHint;
  referenceRole?: MediaReferenceRole;
}

export interface ComfyNodeDef {
  input?: {
    required?: Record<string, unknown>;
    optional?: Record<string, unknown>;
  };
  output?: unknown[];
  output_node?: boolean;
  display_name?: string;
}

export interface ComfyMissingModel {
  nodeId: string;
  field: string;
  modelName: string;
}

export interface ComfyWorkflowPreflight {
  ready: boolean;
  missingNodeTypes: string[];
  missingModels: ComfyMissingModel[];
  exposedFields: ComfyExposedField[];
  outputNodeIds: string[];
}

export interface ComfyReferenceBinding {
  role: MediaReferenceRole;
  nodeId: string;
  input: string;
}

export type ComfyLivePreviewEvent =
  | {
      type: 'status';
      jobId: string;
      remoteTaskId?: string;
      status: string;
      progressPercent?: number;
      nodeId?: string;
      nodeTitle?: string;
      snappedParamsNote?: string;
    }
  | {
      type: 'progress';
      jobId: string;
      promptId: string;
      nodeId?: string;
      step: number;
      maxSteps: number;
      progressPercent: number;
    }
  | {
      type: 'preview_frame';
      jobId: string;
      promptId?: string;
      eventType: 1 | 4;
      mimeType: 'image/jpeg' | 'image/png';
      dataUrl: string;
      byteLength: number;
      meta?: Record<string, unknown>;
    }
  | {
      type: 'completed' | 'failed' | 'cancelled';
      jobId: string;
      status: string;
      reason?: string;
      assetIds?: string[];
    };

export interface CustomHttpFileMapping {
  field: string;
  source: 'references' | 'mask';
  array?: boolean;
}

export interface CustomHttpResultMapping {
  imageUrlPaths?: string[];
  b64JsonPaths?: string[];
  revisedPromptPath?: string;
  seedPath?: string;
  modelPath?: string;
}

export interface CustomHttpSubmitMapping {
  path: string;
  method?: 'GET' | 'POST';
  contentType?: 'json' | 'multipart';
  query?: Record<string, string>;
  bodyTemplate?: Record<string, unknown>;
  files?: CustomHttpFileMapping[];
  taskIdPath?: string;
  result?: CustomHttpResultMapping;
}

export interface CustomHttpPollMapping {
  path: string;
  method?: 'GET' | 'POST';
  query?: Record<string, string>;
  statusPath: string;
  successValues: string[];
  failureValues: string[];
  progressPath?: string;
  errorPath?: string;
  result: CustomHttpResultMapping;
}

export interface CustomHttpImageProviderSpec {
  id: string;
  name: string;
  allowLoopback?: boolean;
  submit: CustomHttpSubmitMapping;
  editSubmit?: CustomHttpSubmitMapping;
  poll?: CustomHttpPollMapping;
}

export type VideoModelFamily = 'seedance' | 'wan' | 'veo' | 'kling' | 'generic';

export interface StudioRecipeRecord {
  id: string;
  workspaceId: string;
  name: string;
  channelId?: string;
  workflow: Record<string, ComfyApiNode>;
  exposedFields: ComfyExposedField[];
  outputNodes: string[];
  createdAt: string;
  updatedAt: string;
}
