import { crc32, inflateSync } from 'node:zlib';
import type {
  ComfyApiNode,
  ComfyExposedControl,
  ComfyExposedField,
  ComfyFieldRoleHint,
  ComfyMissingModel,
  ComfyNodeDef,
  ComfyWorkflowPreflight,
  MediaReferenceRole,
} from '@hlhaya-porta/contracts';
import { MediaFault, requireMedia } from './wire.js';

const PNG_SIG = Buffer.from('89504e470d0a1a0a', 'hex');

const MODEL_INPUT_FIELDS = new Set([
  'ckpt_name',
  'unet_name',
  'lora_name',
  'vae_name',
  'clip_name',
  'clip_name1',
  'clip_name2',
  'control_net_name',
  'upscale_model',
  'model_name',
]);

const KNOWN_OUTPUT_CLASSES = new Set([
  'SaveImage',
  'PreviewImage',
  'VHS_VideoCombine',
  'SaveAnimatedWEBP',
  'SaveAnimatedPNG',
  'SaveWEBM',
  'SaveVideo',
]);

function isPlainNodeMap(raw: unknown): raw is Record<string, ComfyApiNode> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0 || entries.length > 512) return false;
  return entries.every(([, v]) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
    const rec = v as Record<string, unknown>;
    return (
      typeof rec.class_type === 'string' &&
      rec.class_type.length > 0 &&
      !!rec.inputs &&
      typeof rec.inputs === 'object' &&
      !Array.isArray(rec.inputs)
    );
  });
}

function decodeTextChunk(type: string, data: Buffer): { key: string; text: string } | null {
  if (type === 'tEXt') {
    const zero = data.indexOf(0);
    if (zero <= 0) return null;
    const key = data.subarray(0, zero).toString('latin1');
    if (key !== 'prompt' && key !== 'workflow') return null;
    return { key, text: data.subarray(zero + 1).toString('utf8') };
  }
  if (type === 'zTXt') {
    const zero = data.indexOf(0);
    if (zero <= 0 || zero + 2 > data.length || data[zero + 1] !== 0) return null;
    const key = data.subarray(0, zero).toString('latin1');
    if (key !== 'prompt' && key !== 'workflow') return null;
    try {
      const inflated = inflateSync(data.subarray(zero + 2), { maxOutputLength: 4 * 1024 * 1024 });
      return { key, text: inflated.toString('utf8') };
    } catch {
      throw new MediaFault('INVALID_PNG');
    }
  }
  if (type === 'iTXt') {
    const zero = data.indexOf(0);
    if (zero <= 0 || zero + 3 > data.length) return null;
    const key = data.subarray(0, zero).toString('latin1');
    if (key !== 'prompt' && key !== 'workflow') return null;
    const compFlag = data[zero + 1]!;
    const compMethod = data[zero + 2]!;
    if (compFlag !== 0 && compFlag !== 1) return null;
    const langEnd = data.indexOf(0, zero + 3);
    if (langEnd < 0) return null;
    const transEnd = data.indexOf(0, langEnd + 1);
    if (transEnd < 0) return null;
    const payload = data.subarray(transEnd + 1);
    if (compFlag === 1) {
      if (compMethod !== 0) return null;
      try {
        const inflated = inflateSync(payload, { maxOutputLength: 4 * 1024 * 1024 });
        return { key, text: inflated.toString('utf8') };
      } catch {
        throw new MediaFault('INVALID_PNG');
      }
    }
    return { key, text: payload.toString('utf8') };
  }
  return null;
}

export function extractComfyWorkflowFromPng(pngBytes: Uint8Array): {
  apiPrompt?: Record<string, ComfyApiNode>;
  uiWorkflow?: unknown;
} {
  const buf = Buffer.from(pngBytes);
  requireMedia(buf.length >= 24 && buf.subarray(0, 8).equals(PNG_SIG), 'INVALID_PNG');
  let pos = 8;
  let apiPrompt: Record<string, ComfyApiNode> | undefined;
  let uiWorkflow: unknown;

  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const start = pos + 8;
    const end = start + len;
    requireMedia(end + 4 <= buf.length, 'INVALID_PNG');
    const expectedCrc = buf.readUInt32BE(end);
    requireMedia(crc32(buf.subarray(pos + 4, end)) === expectedCrc, 'INVALID_PNG');

    if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') {
      const entry = decodeTextChunk(type, buf.subarray(start, end));
      if (entry?.key === 'prompt') {
        try {
          const parsed = JSON.parse(entry.text);
          if (isPlainNodeMap(parsed)) apiPrompt = parsed;
        } catch {
          // 忽略损坏的非标准扩展文本块
        }
      } else if (entry?.key === 'workflow') {
        try {
          uiWorkflow = JSON.parse(entry.text);
        } catch {
          // 忽略损坏的 UI 布局块
        }
      }
    }
    pos = end + 4;
    if (type === 'IEND') break;
  }
  return { apiPrompt, uiWorkflow };
}

function comboOptionsFor(
  def: ComfyNodeDef | undefined,
  inputName: string,
): string[] | undefined {
  const spec = def?.input?.required?.[inputName] ?? def?.input?.optional?.[inputName];
  if (!Array.isArray(spec) || spec.length === 0) return undefined;
  const head = spec[0];
  if (Array.isArray(head) && head.every((x) => typeof x === 'string')) {
    return head as string[];
  }
  if (head === 'COMBO' && spec[1] && typeof spec[1] === 'object') {
    const v3Opts = (spec[1] as { options?: unknown }).options;
    if (Array.isArray(v3Opts) && v3Opts.every((x) => typeof x === 'string')) {
      return v3Opts as string[];
    }
  }
  return undefined;
}

function inferReferenceRole(title: string, classType: string): MediaReferenceRole {
  if (classType === 'LoadImageMask' || /mask|蒙版|遮罩/i.test(title)) return 'mask';
  if (/last_frame|last|end_frame|尾帧|末帧/i.test(title)) return 'last_frame';
  if (/style|风格/i.test(title)) return 'style_ref';
  if (/control|canny|depth|pose|线稿/i.test(title)) return 'controlnet';
  if (/subject|char|face|pulid|ipadapter|角色|主体/i.test(title)) return 'subject_ref';
  return 'first_frame';
}

function collectNegativeNodeIds(apiPrompt: Record<string, ComfyApiNode>): Set<string> {
  const negIds = new Set<string>();
  for (const node of Object.values(apiPrompt)) {
    const negLink = node.inputs.negative;
    if (Array.isArray(negLink) && typeof negLink[0] === 'string') {
      negIds.add(negLink[0]);
    }
  }
  return negIds;
}

function classifyField(
  nodeId: string,
  node: ComfyApiNode,
  input: string,
  value: unknown,
  negIds: Set<string>,
  def?: ComfyNodeDef,
): {
  control: ComfyExposedControl;
  roleHint?: ComfyFieldRoleHint;
  referenceRole?: MediaReferenceRole;
  options?: string[];
} | null {
  if (Array.isArray(value)) return null;
  const title = String(node._meta?.title ?? node.class_type);
  const options = comboOptionsFor(def, input);
  if (node.class_type === 'LoadImage' && input === 'image') {
    const refRole = inferReferenceRole(title, node.class_type);
    return {
      control: refRole === 'mask' ? 'mask' : 'image',
      roleHint: refRole === 'mask' ? 'mask' : 'reference',
      referenceRole: refRole,
      options,
    };
  }
  if (node.class_type === 'LoadImageMask' && input === 'image') {
    return { control: 'mask', roleHint: 'mask', referenceRole: 'mask', options };
  }
  if (options) return { control: 'combo', options };
  if (typeof value === 'boolean') return { control: 'boolean' };
  if (typeof value === 'number') {
    const roleHint: ComfyFieldRoleHint | undefined =
      input === 'seed' || input === 'noise_seed'
        ? 'seed'
        : input === 'steps'
          ? 'steps'
          : input === 'cfg'
            ? 'cfg'
            : input === 'width'
              ? 'width'
              : input === 'height'
                ? 'height'
                : input === 'batch_size'
                  ? 'batchCount'
                  : undefined;
    return { control: 'number', roleHint };
  }
  if (typeof value === 'string') {
    const isNeg = negIds.has(nodeId) || /neg|反向|负面/i.test(title);
    const isPrompt = input === 'text' || input === 'prompt';
    return {
      control: value.length > 60 || isPrompt ? 'textarea' : 'text',
      roleHint: isPrompt ? (isNeg ? 'negativePrompt' : 'prompt') : undefined,
    };
  }
  return null;
}

export function inferExposedFields(
  apiPrompt: Record<string, ComfyApiNode>,
  objectInfo?: Record<string, ComfyNodeDef>,
): ComfyExposedField[] {
  requireMedia(isPlainNodeMap(apiPrompt), 'INVALID_COMFY_WORKFLOW');
  const negIds = collectNegativeNodeIds(apiPrompt);
  const explicit: ComfyExposedField[] = [];
  const auto: ComfyExposedField[] = [];

  for (const [nodeId, node] of Object.entries(apiPrompt)) {
    const rawTitle = String(node._meta?.title ?? '').trim();
    const isExplicit = /\$expose|\[暴露\]/i.test(rawTitle);
    const cleanTitle = rawTitle.replace(/\$expose:?|\[暴露\]:?/gi, '').trim() || node.class_type;
    const def =
      objectInfo && Object.hasOwn(objectInfo, node.class_type)
        ? objectInfo[node.class_type]
        : undefined;

    for (const [input, val] of Object.entries(node.inputs)) {
      const meta = classifyField(nodeId, node, input, val, negIds, def);
      if (!meta) continue;
      const defaultValue =
        typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean'
          ? val
          : undefined;
      const item: ComfyExposedField = {
        nodeId,
        input,
        label: `${cleanTitle} · ${input}`,
        classType: node.class_type,
        control: meta.control,
        defaultValue,
        options: meta.options,
        explicitExpose: isExplicit,
        roleHint: meta.roleHint,
        referenceRole: meta.referenceRole,
      };
      if (isExplicit) {
        explicit.push(item);
      } else if (
        meta.roleHint !== undefined ||
        (node.class_type.includes('Sampler') && input === 'sampler_name')
      ) {
        auto.push(item);
      }
    }
  }
  return explicit.length > 0 ? explicit : auto;
}

export function inferOutputNodeIds(
  apiPrompt: Record<string, ComfyApiNode>,
  objectInfo?: Record<string, ComfyNodeDef>,
): string[] {
  const ids: string[] = [];
  for (const [nodeId, node] of Object.entries(apiPrompt)) {
    const isOutputByInfo =
      !!objectInfo &&
      Object.hasOwn(objectInfo, node.class_type) &&
      objectInfo[node.class_type]?.output_node === true;
    if (KNOWN_OUTPUT_CLASSES.has(node.class_type) || isOutputByInfo) {
      ids.push(nodeId);
    }
  }
  return ids;
}

export function preflightComfyWorkflow(
  apiPrompt: Record<string, ComfyApiNode>,
  objectInfo: Record<string, ComfyNodeDef>,
): ComfyWorkflowPreflight {
  requireMedia(isPlainNodeMap(apiPrompt), 'INVALID_COMFY_WORKFLOW');
  const missingTypes = new Set<string>();
  const missingModels: ComfyMissingModel[] = [];

  for (const [nodeId, node] of Object.entries(apiPrompt)) {
    if (!Object.hasOwn(objectInfo, node.class_type)) {
      missingTypes.add(node.class_type);
      continue;
    }
    const def = objectInfo[node.class_type];
    for (const [field, val] of Object.entries(node.inputs)) {
      if (!MODEL_INPUT_FIELDS.has(field) || typeof val !== 'string' || !val.trim()) continue;
      const choices = comboOptionsFor(def, field);
      if (choices && !choices.includes(val)) {
        missingModels.push({ nodeId, field, modelName: val });
      }
    }
  }

  const missingNodeTypes = [...missingTypes].sort();
  return {
    ready: missingNodeTypes.length === 0 && missingModels.length === 0,
    missingNodeTypes,
    missingModels,
    exposedFields: inferExposedFields(apiPrompt, objectInfo),
    outputNodeIds: inferOutputNodeIds(apiPrompt, objectInfo),
  };
}
