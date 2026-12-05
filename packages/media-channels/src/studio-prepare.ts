import type {
  ComfyApiNode,
  MediaRecipeSnapshot,
  MediaReferenceRole,
  MediaSubmitRequest,
} from '@hlhaya-porta/contracts';
import { z } from 'zod';
import {
  canonical,
  routeFingerprint,
  type ParsedStudioChannel,
  type PreparedStudioJob,
  type StudioInputRef,
  type StudioWorkflowTemplate,
} from './studio-types.js';
import { hasPngAlpha, inspectAsset, referenceLimit } from './studio-assets.js';
import { hashBytes, requireMedia, token } from './wire.js';
import { remoteId } from './studio-http.js';
import { inferExposedFields } from './comfy-inspector.js';
import { deriveVideoFamily, normalizeVideoRequestByFamily } from './video-snap.js';

export interface InputBytes {
  assetId: string;
  role: MediaReferenceRole;
  mimeType: string;
  sha256: string;
  bytes: Buffer;
}

export interface ComfyBoundRefSlot {
  refIndex: number;
  nodeId: string;
  input: string;
  deterministicName: string;
}

export interface DispatchData {
  channel: ParsedStudioChannel;
  request: MediaSubmitRequest;
  model: string;
  refs: InputBytes[];
  params: Params;
  workflow?: string;
  comfyGraph?: Record<string, ComfyApiNode>;
  comfyRefSlots?: ComfyBoundRefSlot[];
  snappedVideoBody?: Record<string, unknown>;
  snappedParamsNote?: string;
}

const dimension = z.number().int().min(1).max(8192);
const batchInt = z.number().int().min(1).max(8);
const inputParams = z.strictObject({
  width: dimension.optional(),
  height: dimension.optional(),
  size: z
    .string()
    .regex(/^(?:auto|[1-9][0-9]{0,3}[xX][1-9][0-9]{0,3})$/)
    .optional(),
  resolution: z.string().max(32).optional(),
  quality: z.enum(['auto', 'low', 'medium', 'high', 'standard', 'hd']).optional(),
  output_format: z.enum(['png', 'jpeg', 'webp']).optional(),
  response_format: z.enum(['b64_json', 'url']).optional(),
  background: z.enum(['auto', 'opaque', 'transparent']).optional(),
  n: batchInt.optional(),
  count: batchInt.optional(),
  durationSec: z.union([z.number().positive().max(120), z.string().min(1).max(16)]).optional(),
  steps: z.number().int().positive().max(300).optional(),
  snapFamily: z.boolean().optional(),
  generateAudio: z.boolean().optional(),
});
type Params = z.infer<typeof inputParams>;

const COMFY_ROLES = new Set<MediaReferenceRole>([
  'first_frame',
  'last_frame',
  'style_ref',
  'subject_ref',
  'mask',
  'controlnet',
]);

function copyRefs(req: MediaSubmitRequest, items: readonly StudioInputRef[], driver: string) {
  const grant = req.references ?? [];
  requireMedia(items.length === grant.length && items.length <= 8, 'REFERENCE_MISMATCH');
  const roles = new Set<string>();
  let total = 0;
  const refs = items.map((v, i) => {
    const g = grant[i]!;
    requireMedia(g.weight === undefined, 'UNSUPPORTED_REFERENCE_WEIGHT');
    requireMedia(
      v.assetId === g.assetId && v.role === g.role && token.safeParse(v.assetId).success,
      'REFERENCE_MISMATCH',
    );
    requireMedia(
      v.bytes instanceof Uint8Array && (total += v.bytes.byteLength) <= referenceLimit,
      'ASSET_SIZE',
    );
    requireMedia(/^[a-f0-9]{64}$/.test(v.expectedSha256), 'ASSET_HASH_MISMATCH');
    const bytes = Buffer.from(v.bytes),
      sha256 = hashBytes(bytes);
    requireMedia(v.expectedSha256 === sha256, 'ASSET_HASH_MISMATCH');
    const img = inspectAsset(bytes, 'image', v.mimeType);
    const allowed =
      driver === 'openai-images'
        ? ['mask', 'subject_ref', 'style_ref'].includes(v.role)
        : driver === 'custom-http-image'
          ? ['mask', 'subject_ref', 'style_ref', 'first_frame'].includes(v.role)
          : driver === 'comfyui-local'
            ? COMFY_ROLES.has(v.role)
            : driver === 'http-async-video' && ['first_frame', 'last_frame'].includes(v.role);
    requireMedia(allowed, 'REFERENCE_ROLE_DENIED');
    const identity =
      driver === 'http-async-video' || v.role === 'mask' ? v.role : v.role + '/' + v.assetId;
    requireMedia(!roles.has(identity), 'DUPLICATE_REFERENCE');
    roles.add(identity);
    return { assetId: v.assetId, role: v.role, mimeType: img.mimeType, sha256, bytes };
  });
  if (driver === 'openai-images' && roles.has('mask')) {
    const mask = refs.find((v) => v.role === 'mask')!,
      source = refs.find((v) => v.role !== 'mask');
    requireMedia(source && mask.mimeType === 'image/png' && hasPngAlpha(mask.bytes), 'INVALID_IMAGE_MASK');
    const a = inspectAsset(source.bytes, 'image'),
      b = inspectAsset(mask.bytes, 'image');
    requireMedia(a.width === b.width && a.height === b.height, 'MASK_SIZE_MISMATCH');
  }
  return refs;
}

function resolveComfyReferenceSlots(
  template: StudioWorkflowTemplate,
  graph: Record<string, ComfyApiNode>,
  refs: InputBytes[],
): ComfyBoundRefSlot[] {
  if (refs.length === 0) return [];
  const usedSlots = new Set<string>();
  const autoFields = inferExposedFields(graph).filter(
    (f) => f.control === 'image' || f.control === 'mask',
  );
  return refs.map((ref, refIndex) => {
    const ext =
      ref.role === 'mask'
        ? 'png'
        : ref.mimeType === 'image/jpeg'
          ? 'jpg'
          : ref.mimeType === 'image/webp'
            ? 'webp'
            : 'png';
    const deterministicName = `porta_${ref.sha256.slice(0, 16)}.${ext}`;
    const explicit = (template.referenceBindings ?? []).find(
      (b) => b.role === ref.role && !usedSlots.has(`${b.nodeId}:${b.input}`),
    );
    const chosen =
      explicit ??
      autoFields.find(
        (f) =>
          f.referenceRole === ref.role && !usedSlots.has(`${f.nodeId}:${f.input}`),
      ) ??
      autoFields.find(
        (f) =>
          (ref.role === 'mask' ? f.control === 'mask' : f.control === 'image') &&
          !usedSlots.has(`${f.nodeId}:${f.input}`),
      );
    requireMedia(chosen, 'WORKFLOW_REF_BINDING_MISSING');
    usedSlots.add(`${chosen.nodeId}:${chosen.input}`);
    graph[chosen.nodeId]!.inputs[chosen.input] = deterministicName;
    return {
      refIndex,
      nodeId: chosen.nodeId,
      input: chosen.input,
      deterministicName,
    };
  });
}

export function prepareData(
  channel: ParsedStudioChannel,
  request: MediaSubmitRequest,
  inputs: readonly StudioInputRef[],
) {
  const req = structuredClone(request),
    driver = canonical(channel.driver),
    reqModel = req.model;
  requireMedia(
    req.channelId === channel.id &&
      req.kind === channel.kind &&
      reqModel &&
      (Object.hasOwn(channel.modelMapping ?? {}, reqModel) || channel.supportedModels?.includes(reqModel)),
    'MODEL_UNAVAILABLE',
  );
  const model = Object.hasOwn(channel.modelMapping ?? {}, reqModel)
    ? channel.modelMapping![reqModel]!
    : reqModel;
  requireMedia(!req.pinnedUpstreamModel || req.pinnedUpstreamModel === model, 'PIN_CHANGED');
  remoteId(req.idempotencyKey);
  requireMedia(
    typeof req.prompt === 'string' &&
      !!req.prompt.trim() &&
      req.prompt.length <= 32000 &&
      (!req.negativePrompt || req.negativePrompt.length <= 16000),
    'INVALID_PROMPT',
  );
  requireMedia(req.seed === undefined || (Number.isSafeInteger(req.seed) && req.seed >= 0), 'INVALID_SEED');
  requireMedia(
    req.batchCount === undefined || (Number.isInteger(req.batchCount) && req.batchCount >= 1 && req.batchCount <= 8),
    'INVALID_BATCH_COUNT',
  );

  const template =
    driver === 'comfyui-local'
      ? channel.workflowTemplates?.find((t) => t.id === req.workflowTemplateId)
      : undefined;
  const mergedRawParams: Record<string, unknown> = { ...channel.defaultParams, ...req.params };
  const dynamicEntries: Array<[string, string | number | boolean]> = [];
  if (template?.dynamicBindings) {
    for (const k of Object.keys(mergedRawParams)) {
      if (Object.hasOwn(template.dynamicBindings, k)) {
        const val = mergedRawParams[k];
        requireMedia(
          typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean',
          'UNSUPPORTED_WORKFLOW_PARAM',
        );
        dynamicEntries.push([k, val]);
        delete mergedRawParams[k];
      }
    }
  }

  const params = inputParams.parse(mergedRawParams);
  const batchCount = req.batchCount ?? params.n ?? params.count;
  requireMedia(
    (params.width === undefined) === (params.height === undefined) && !(params.width && params.size),
    'INVALID_DIMENSIONS',
  );

  const shouldSnapVideo =
    driver === 'http-async-video' &&
    (params.snapFamily === true ||
      params.size !== undefined ||
      params.resolution !== undefined ||
      typeof params.durationSec === 'string' ||
      deriveVideoFamily(model) !== 'generic' ||
      model.toLowerCase().startsWith('sora'));

  if (req.aspectRatio) {
    requireMedia(/^[1-9][0-9]?:[1-9][0-9]?$/.test(req.aspectRatio), 'INVALID_ASPECT_RATIO');
    if ((driver === 'openai-images' || driver === 'custom-http-image') && !params.size && !params.width) {
      const sizes: Record<string, string> = { '1:1': '1024x1024', '3:2': '1536x1024', '2:3': '1024x1536' };
      requireMedia(sizes[req.aspectRatio], 'UNSUPPORTED_ASPECT_RATIO');
      params.size = sizes[req.aspectRatio];
    }
    if (driver === 'comfyui-local') requireMedia(params.width && params.height, 'EXPLICIT_DIMENSIONS_REQUIRED');
    if (driver !== 'http-async-video') {
      const [w, h] = params.size ? params.size.toLowerCase().split('x').map(Number) : [params.width, params.height];
      const [a, b] = req.aspectRatio.split(':').map(Number);
      requireMedia(w && h && a && b && w * b === h * a, 'RATIO_SIZE_MISMATCH');
    }
  }

  const refs = copyRefs(req, inputs, driver),
    data: DispatchData = { channel, request: req, model, params, refs };
  let seed = req.seed,
    workflowSha256: string | undefined,
    snappedParamsNote: string | undefined;

  if (driver === 'comfyui-local') {
    requireMedia(template, 'WORKFLOW_TEMPLATE_REQUIRED');
    requireMedia(
      Object.keys(params).every((k) => ['width', 'height', 'steps', 'n', 'count'].includes(k)),
      'UNSUPPORTED_WORKFLOW_PARAM',
    );
    const graph = structuredClone(template.workflow) as Record<string, ComfyApiNode>,
      bindings = template.bindings;
    if (seed === undefined && bindings.seed) {
      const existing = graph[bindings.seed.nodeId]!.inputs[bindings.seed.input];
      requireMedia(
        typeof existing === 'number' && Number.isSafeInteger(existing) && existing >= 0,
        'WORKFLOW_SEED_REQUIRED',
      );
      seed = existing;
    }
    const values = {
      prompt: req.prompt,
      negativePrompt: req.negativePrompt,
      seed,
      steps: params.steps,
      width: params.width,
      height: params.height,
      batchCount,
    };
    for (const k of Object.keys(values) as (keyof typeof values)[]) {
      const v = values[k];
      if (v === undefined) continue;
      const slot = bindings[k];
      if (k === 'batchCount' && !slot) {
        const latentNode = Object.values(graph).find(
          (n) => Object.hasOwn(n.inputs, 'batch_size') && typeof n.inputs.batch_size === 'number',
        );
        if (latentNode) {
          latentNode.inputs.batch_size = v;
          continue;
        }
      }
      requireMedia(slot, 'WORKFLOW_BINDING_MISSING');
      graph[slot.nodeId]!.inputs[slot.input] = v;
    }
    for (const [dynKey, dynVal] of dynamicEntries) {
      const slot = template.dynamicBindings![dynKey]!;
      graph[slot.nodeId]!.inputs[slot.input] = dynVal;
    }
    data.comfyRefSlots = resolveComfyReferenceSlots(template, graph, refs);
    const steps = bindings.steps;
    if (steps && params.steps === undefined) {
      const actual = graph[steps.nodeId]!.inputs[steps.input];
      requireMedia(
        typeof actual === 'number' && Number.isSafeInteger(actual) && actual > 0,
        'INVALID_WORKFLOW_STEPS',
      );
      params.steps = actual;
    }
    if (bindings.negativePrompt && req.negativePrompt === undefined) {
      const n = graph[bindings.negativePrompt.nodeId]!.inputs[bindings.negativePrompt.input];
      requireMedia(typeof n === 'string' && n.length <= 16000, 'INVALID_WORKFLOW_NEGATIVE_PROMPT');
      req.negativePrompt = n;
    }
    data.comfyGraph = graph;
    data.workflow = JSON.stringify(graph);
    workflowSha256 = hashBytes(Buffer.from(data.workflow));
  } else {
    requireMedia(!req.workflowTemplateId && params.steps === undefined, 'UNSUPPORTED_WORKFLOW_PARAM');
    if (driver === 'openai-images') {
      requireMedia(
        params.durationSec === undefined && !req.negativePrompt && req.seed === undefined,
        'UNSUPPORTED_IMAGE_PARAM',
      );
    } else if (driver === 'custom-http-image') {
      requireMedia(params.durationSec === undefined, 'UNSUPPORTED_IMAGE_PARAM');
    } else {
      requireMedia(
        params.quality === undefined &&
          params.background === undefined &&
          params.output_format === undefined &&
          params.response_format === undefined,
        'UNSUPPORTED_VIDEO_PARAM',
      );
      if (!shouldSnapVideo) {
        requireMedia(params.size === undefined, 'UNSUPPORTED_VIDEO_PARAM');
      } else {
        const firstRef = refs.find((r) => r.role === 'first_frame');
        const lastRef = refs.find((r) => r.role === 'last_frame');
        const snapped = normalizeVideoRequestByFamily({
          model,
          prompt: req.prompt,
          durationSec: params.durationSec,
          size: params.size,
          resolution: params.resolution,
          aspectRatio: req.aspectRatio,
          seed: req.seed,
          generateAudio: params.generateAudio,
          firstFrameDataUrl: firstRef
            ? `data:${firstRef.mimeType};base64,${firstRef.bytes.toString('base64')}`
            : undefined,
          lastFrameDataUrl: lastRef
            ? `data:${lastRef.mimeType};base64,${lastRef.bytes.toString('base64')}`
            : undefined,
        });
        params.durationSec = snapped.durationSec;
        data.snappedVideoBody = snapped.body;
        data.snappedParamsNote = snapped.snappedNote;
        snappedParamsNote = snapped.snappedNote;
      }
    }
  }

  const rawParamsSnapshot: Record<string, unknown> = structuredClone(params);
  for (const [k, v] of dynamicEntries) rawParamsSnapshot[k] = v;

  const prepared: PreparedStudioJob = {
    channelId: channel.id,
    idempotencyKey: req.idempotencyKey,
    workflowSha256,
    snappedParamsNote,
    routeSha256: routeFingerprint(channel),
    recipe: {
      channelId: channel.id,
      driver: channel.driver as MediaRecipeSnapshot['driver'],
      model,
      prompt: req.prompt,
      workflowTemplateId: req.workflowTemplateId,
      workflowSnapshotJson: data.workflow,
      negativePrompt: req.negativePrompt,
      aspectRatio: req.aspectRatio,
      seed,
      batchCount,
      snappedParamsNote,
      rawParams: rawParamsSnapshot,
    },
  };
  return { prepared, data };
}
