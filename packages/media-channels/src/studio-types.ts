import { z } from 'zod';
import { isIP } from 'node:net';
import type { MediaChannelConfig, MediaRecipeSnapshot, MediaReferenceRole } from '@hlhaya-porta/contracts';
import { MediaFault, hashBytes, requireMedia, token } from './wire.js';

export { MediaFault, requireMedia };
const drivers = [
  'openai-images',
  'http-async-video',
  'async-rest-poll',
  'comfyui-local',
  'comfyui-workflow',
] as const;
type InputDriver = (typeof drivers)[number];
export type StudioDriver = 'openai-images' | 'http-async-video' | 'comfyui-local';
export const canonical = (name: InputDriver): StudioDriver =>
  name === 'async-rest-poll' ? 'http-async-video' : name === 'comfyui-workflow' ? 'comfyui-local' : name;
const nodeId = z.string().regex(/^[a-zA-Z0-9_:-]{1,80}$/);
const field = z
  .string()
  .regex(/^[a-zA-Z_][a-zA-Z0-9_]{0,79}$/)
  .refine((k) => !['__proto__', 'constructor', 'prototype'].includes(k));
const binding = z.strictObject({ nodeId, input: field });
const node = z.strictObject({
  class_type: z.string().min(1).max(180),
  inputs: z.record(z.string(), z.unknown()),
  _meta: z.record(z.string(), z.unknown()).optional(),
});
const template = z
  .strictObject({
    id: token,
    workflow: z.record(nodeId, node),
    bindings: z.strictObject({
      prompt: binding,
      negativePrompt: binding.optional(),
      seed: binding.optional(),
      steps: binding.optional(),
      width: binding.optional(),
      height: binding.optional(),
    }),
    outputNodes: z.array(nodeId).min(1).max(32),
  })
  .refine((t) => {
    const slots = Object.values(t.bindings);
    return (
      Object.keys(t.workflow).length <= 256 &&
      Buffer.byteLength(JSON.stringify(t.workflow)) <= 256 * 1024 &&
      slots.every((s) => t.workflow[s.nodeId] && Object.hasOwn(t.workflow[s.nodeId]!.inputs, s.input)) &&
      new Set(slots.map((s) => JSON.stringify([s.nodeId, s.input]))).size === slots.length &&
      t.outputNodes.every((id) => Object.hasOwn(t.workflow, id))
    );
  });
export type StudioWorkflowTemplate = z.infer<typeof template>;

const modelName = z
  .string()
  .trim()
  .min(1)
  .max(160)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_./:+@-]*$/);
const caps = z.strictObject({
  supportsUpstreamIdempotencyKey: z.boolean(),
  supportsQueryByIdempotencyKey: z.boolean(),
  supportsRemoteCancel: z.boolean(),
});
function localAddress(hostname: string) {
  const h = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (h === 'localhost' || h === '::1') return true;
  if (isIP(h) === 4) {
    const [a, b] = h.split('.').map(Number);
    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b! >= 16 && b! <= 31);
  }
  return isIP(h) === 6 && /^(fc|fd)/.test(h);
}
export const studioChannelSchema = z
  .strictObject({
    id: token,
    name: z.string().min(1).max(160),
    kind: z.enum(['image', 'video']),
    driver: z.enum(drivers),
    endpointUrl: z.url(),
    credentialRef: token.optional(),
    enabled: z.boolean(),
    supportedModels: z.array(modelName).max(100).optional(),
    modelMapping: z.record(modelName, modelName).optional(),
    pollIntervalMs: z.number().int().min(100).max(3600000).optional(),
    capabilities: caps.optional(),
    defaultParams: z.record(z.string(), z.unknown()).optional(),
    workflowTemplates: z.array(template).max(32).optional(),
  })
  .refine((c) => {
    const u = new URL(c.endpointUrl);
    if (u.search || u.hash || u.username || u.password || !['http:', 'https:'].includes(u.protocol))
      return false;
    if (!localAddress(u.hostname) && (u.protocol !== 'https:' || canonical(c.driver) === 'comfyui-local'))
      return false;
    if (
      (canonical(c.driver) === 'openai-images' && c.kind !== 'image') ||
      (canonical(c.driver) === 'http-async-video' && c.kind !== 'video')
    )
      return false;
    const t = c.workflowTemplates ?? [];
    return (
      new Set(t.map((v) => v.id)).size === t.length &&
      (canonical(c.driver) === 'comfyui-local' ? t.length > 0 : t.length === 0)
    );
  });
export type ParsedStudioChannel = z.infer<typeof studioChannelSchema>;
export type StudioChannelConfig = Omit<MediaChannelConfig, 'driver'> & {
  driver: MediaChannelConfig['driver'] | InputDriver;
  workflowTemplates?: StudioWorkflowTemplate[];
};
export interface StudioChannelChoice {
  channelId: string;
  name: string;
  driver: StudioDriver;
  kind: 'image' | 'video';
  models: string[];
  workflowTemplateIds: string[];
  capabilities: z.infer<typeof caps>;
}
export interface StudioInputRef {
  assetId: string;
  role: MediaReferenceRole;
  expectedSha256: string;
  mimeType: string;
  bytes: Uint8Array;
}
export interface StudioOutputAsset {
  bytes: Uint8Array;
  sha256: string;
  mimeType: string;
  kind: 'image' | 'video';
  width?: number;
  height?: number;
  durationSec?: number;
}
export interface PreparedStudioJob {
  readonly channelId: string;
  readonly idempotencyKey: string;
  readonly recipe: MediaRecipeSnapshot;
  readonly workflowSha256?: string;
  readonly routeSha256: string;
}
export interface StudioDriverReceipt {
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'submit_uncertain';
  assets: StudioOutputAsset[];
  remoteTaskId?: string;
  progressPercent?: number;
  reportedModel?: string;
  revisedPrompt?: string;
  seed?: number;
  reason?: string;
}
export function routeFingerprint(c: ParsedStudioChannel) {
  const endpoint = new URL(c.endpointUrl);
  endpoint.pathname = endpoint.pathname.replace(/\/+$/, '') || '/';
  const outputs = (c.workflowTemplates ?? [])
    .map((t) => [t.id, [...t.outputNodes].sort()] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return hashBytes(
    Buffer.from(
      JSON.stringify([c.id, c.kind, canonical(c.driver), endpoint.href, c.credentialRef ?? null, outputs]),
    ),
  );
}
export function capabilities(c: ParsedStudioChannel) {
  const video = canonical(c.driver) === 'http-async-video';
  return {
    supportsUpstreamIdempotencyKey: video && c.capabilities?.supportsUpstreamIdempotencyKey === true,
    supportsQueryByIdempotencyKey: video && c.capabilities?.supportsQueryByIdempotencyKey === true,
    supportsRemoteCancel: video && c.capabilities?.supportsRemoteCancel === true,
  };
}
