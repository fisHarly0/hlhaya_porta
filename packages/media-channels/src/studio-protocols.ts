import { canonical, type StudioDriverReceipt, type StudioOutputAsset } from './studio-types.js';
import { hashBytes, MediaFault, requireMedia } from './wire.js';
import {
  api,
  asset,
  download,
  json,
  join,
  object,
  remoteId,
  seedValue,
  string,
  type StudioHttp,
} from './studio-http.js';
import type { DispatchData } from './studio-prepare.js';
import { uploadComfyReference } from './comfy-ws.js';
import { runCustomHttpImageDriver } from './custom-http-image.js';

const empty = (status: StudioDriverReceipt['status'], reason?: string): StudioDriverReceipt => ({
  status,
  assets: [],
  reason,
});

// 进入这里时已确认远端交付。传输失败仍可按原单取件，确定无效的资产不能无限下载。
async function confirmedOutput(
  read: () => Promise<StudioDriverReceipt>,
  remoteTaskId?: string,
): Promise<StudioDriverReceipt> {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof MediaFault) || error.code === 'ASSET_DOWNLOAD_FAILED') throw error;
    return { status: 'failed', reason: error.code, remoteTaskId, assets: [] };
  }
}

async function reply(
  http: StudioHttp,
  path: string,
  method: string,
  body?: string | FormData,
  key?: string,
  large = false,
) {
  const r = await api(http, join(http.channel, path), method, body, key);
  const out = await json(r, large);
  if (!r.ok) {
    if (
      r.status >= 400 &&
      r.status < 500 &&
      r.status !== 408 &&
      (typeof out.error === 'string' || (out.error && typeof out.error === 'object'))
    ) {
      return { ok: false as const, result: empty('failed', 'UPSTREAM_REJECTED') };
    }
    throw new MediaFault('UPSTREAM_HTTP_ERROR');
  }
  return { ok: true as const, out };
}

async function openai(http: StudioHttp, d: DispatchData) {
  const p = d.params,
    imageSize = p.size ?? (p.width ? p.width + 'x' + p.height : undefined),
    count = d.request.batchCount ?? p.n ?? p.count ?? 1;
  const options = {
    model: d.model,
    prompt: d.request.prompt,
    n: count,
    size: imageSize,
    quality: p.quality,
    background: p.background,
    output_format: p.output_format,
    response_format: p.response_format,
  };
  let body: string | FormData = JSON.stringify(options);
  if (d.refs.length) {
    const form = new FormData();
    for (const [k, v] of Object.entries(options)) if (v !== undefined) form.append(k, String(v));
    const sources = d.refs.filter((v) => v.role !== 'mask').length;
    d.refs.forEach((r, i) => {
      const name = r.role === 'mask' ? 'mask' : sources > 1 ? 'image[]' : 'image';
      const extension = r.mimeType.split('/')[1];
      form.append(
        name,
        new Blob([Uint8Array.from(r.bytes)], { type: r.mimeType }),
        'input-' + i + '.' + extension,
      );
    });
    body = form;
  }
  const base = new URL(http.channel.endpointUrl).pathname.replace(/\/$/, '');
  const prefix = base.endsWith('/v1') ? '' : 'v1/';
  const result = await reply(
    http,
    prefix + (d.refs.length ? 'images/edits' : 'images/generations'),
    'POST',
    body,
    undefined,
    true,
  );
  if (!result.ok) return result.result;
  const { out } = result;
  return confirmedOutput(async () => {
    requireMedia(
      Array.isArray(out.data) && out.data.length >= 1 && out.data.length <= 8,
      'INVALID_IMAGE_COUNT',
    );
    const assets: StudioOutputAsset[] = [];
    let firstRevised: string | undefined;
    let firstModel = string(out.model, 200);
    let firstSeed = seedValue(out.seed);
    for (const rawItem of out.data) {
      const item = object(rawItem);
      assets.push(await asset(http, item, 'image'));
      firstRevised ??= string(item.revised_prompt, 32000);
      firstModel ??= string(item.model, 200);
      firstSeed ??= seedValue(item.seed);
    }
    return {
      status: 'completed' as const,
      assets,
      reportedModel: firstModel,
      revisedPrompt: firstRevised,
      seed: firstSeed,
    };
  });
}

async function videoReceipt(
  http: StudioHttp,
  out: Record<string, unknown>,
  expectedId?: string,
  key?: string,
  snappedParamsNote?: string,
): Promise<StudioDriverReceipt> {
  const id = remoteId(out.id ?? out.remoteTaskId);
  requireMedia(
    (!expectedId || expectedId === id) && (!key || out.idempotencyKey === key),
    'RECEIPT_MISMATCH',
  );
  const status = out.status;
  requireMedia(
    status === 'queued' ||
      status === 'running' ||
      status === 'completed' ||
      status === 'failed' ||
      status === 'cancelled',
    'INVALID_JOB_STATUS',
  );
  const progress = out.progressPercent ?? out.progress;
  requireMedia(
    progress === undefined ||
      (typeof progress === 'number' && Number.isFinite(progress) && progress >= 0 && progress <= 100),
    'INVALID_JOB_PROGRESS',
  );
  const result: StudioDriverReceipt = {
    status,
    remoteTaskId: id,
    progressPercent: progress as number | undefined,
    assets: [],
    reportedModel: string(out.model, 200),
    snappedParamsNote,
    seed: seedValue(out.seed),
  };
  if (status === 'completed') {
    try {
      return await confirmedOutput(async () => {
        requireMedia(
          Array.isArray(out.assets) && out.assets.length >= 1 && out.assets.length <= 8,
          'INVALID_ASSET_COUNT',
        );
        for (const rawAsset of out.assets) {
          result.assets.push(await asset(http, rawAsset, 'video'));
        }
        return result;
      }, id);
    } catch {
      return {
        status: 'running',
        remoteTaskId: id,
        snappedParamsNote,
        reason: 'ASSET_RECEIPT_PENDING',
        assets: [],
      };
    }
  }
  return result;
}

export async function submitProtocol(http: StudioHttp, d: DispatchData): Promise<StudioDriverReceipt> {
  const driver = canonical(d.channel.driver);
  if (driver === 'openai-images') return openai(http, d);
  if (driver === 'custom-http-image') {
    requireMedia(d.channel.customHttpProvider, 'MISSING_CUSTOM_HTTP_SPEC');
    return runCustomHttpImageDriver(http, d.channel.customHttpProvider, d);
  }
  if (driver === 'comfyui-local') {
    requireMedia(d.workflow && d.comfyGraph, 'WORKFLOW_TEMPLATE_REQUIRED');
    let workflowBytes = d.workflow;
    let workflowSha256: string | undefined;
    if (d.comfyRefSlots && d.comfyRefSlots.length > 0) {
      const graph = structuredClone(d.comfyGraph);
      let mutated = false;
      let primaryImageName: string | undefined;
      const orderedSlots = [...d.comfyRefSlots].sort((a, b) => {
        const aMask = d.refs[a.refIndex]!.role === 'mask' ? 1 : 0;
        const bMask = d.refs[b.refIndex]!.role === 'mask' ? 1 : 0;
        return aMask - bMask || a.refIndex - b.refIndex;
      });
      for (const slot of orderedSlots) {
        const ref = d.refs[slot.refIndex]!;
        const uploaded = await uploadComfyReference(
          http,
          ref,
          ref.role === 'mask' ? primaryImageName : undefined,
        );
        const resolvedRef = uploaded.subfolder
          ? `${uploaded.subfolder}/${uploaded.name}`
          : uploaded.name;
        if (ref.role !== 'mask' && !primaryImageName) {
          primaryImageName = uploaded.name;
        }
        if (resolvedRef !== slot.deterministicName) {
          graph[slot.nodeId]!.inputs[slot.input] = resolvedRef;
          mutated = true;
        }
      }
      if (mutated) {
        workflowBytes = JSON.stringify(graph);
        workflowSha256 = hashBytes(Buffer.from(workflowBytes));
      }
    }
    const body =
      '{"client_id":' +
      JSON.stringify(d.request.idempotencyKey) +
      ',"extra_data":{"porta_template_id":' +
      JSON.stringify(d.request.workflowTemplateId) +
      '},"prompt":' +
      workflowBytes +
      '}';
    const x = await reply(http, 'prompt', 'POST', body);
    return x.ok
      ? {
          status: 'queued',
          assets: [],
          remoteTaskId: remoteId(x.out.prompt_id),
          ...(workflowSha256 ? { workflowSnapshotJson: workflowBytes, workflowSha256 } : {}),
        }
      : x.result;
  }
  const r = d.request;
  const payload = {
    idempotencyKey: r.idempotencyKey,
    prompt: r.prompt,
    negativePrompt: r.negativePrompt,
    model: d.model,
    seed: r.seed,
    aspectRatio: r.aspectRatio,
    ...d.params,
    ...(d.snappedVideoBody ? { normalizedUpstream: d.snappedVideoBody } : {}),
    references: d.refs.map((v) => ({
      role: v.role,
      assetId: v.assetId,
      mimeType: v.mimeType,
      sha256: v.sha256,
      bytesBase64: v.bytes.toString('base64'),
    })),
  };
  const x = await reply(http, 'jobs', 'POST', JSON.stringify(payload), r.idempotencyKey, true);
  if (!x.ok) return x.result;
  requireMedia(
    x.out.idempotencyKey === undefined || x.out.idempotencyKey === r.idempotencyKey,
    'RECEIPT_MISMATCH',
  );
  return videoReceipt(http, x.out, undefined, undefined, d.snappedParamsNote);
}

export async function videoQuery(http: StudioHttp, value: string, mode: 'poll' | 'lookup' | 'cancel') {
  const id = encodeURIComponent(remoteId(value)),
    route = mode === 'lookup' ? 'jobs/by-key/' + id : 'jobs/' + id + (mode === 'cancel' ? '/cancel' : '');
  const r = await api(http, join(http.channel, route), mode === 'cancel' ? 'POST' : 'GET');
  if (r.status === 404 && mode === 'lookup') {
    await r.body?.cancel();
    return empty('submit_uncertain', 'ORIGINAL_JOB_NOT_FOUND');
  }
  if (!r.ok) {
    await r.body?.cancel();
    throw new MediaFault('JOB_REQUEST_FAILED');
  }
  return videoReceipt(
    http,
    await json(r, true),
    mode === 'lookup' ? undefined : value,
    mode === 'lookup' ? value : undefined,
  );
}

export async function comfyPoll(http: StudioHttp, id: string): Promise<StudioDriverReceipt> {
  const r = await api(http, join(http.channel, 'history/' + encodeURIComponent(remoteId(id))), 'GET');
  if (!r.ok) {
    await r.body?.cancel();
    throw new MediaFault('HISTORY_REQUEST_FAILED');
  }
  const out = await json(r, true),
    base = { remoteTaskId: id, assets: [] };
  if (!Object.hasOwn(out, id)) return { ...base, status: 'running' };
  const item = object(out[id]),
    state = object(item.status);
  if (state.status_str === 'error') return { ...base, status: 'failed', reason: 'WORKFLOW_FAILED' };
  if (state.completed !== true) return { ...base, status: 'running' };
  return confirmedOutput(async () => {
    const output = object(item.outputs);
    const templates = http.channel.workflowTemplates!;
    const historyPrompt = item.prompt;
    const extra =
      Array.isArray(historyPrompt) && historyPrompt[3] && typeof historyPrompt[3] === 'object'
        ? object(historyPrompt[3])
        : {};
    const template =
      templates.find((t) => t.id === extra.porta_template_id) ??
      (templates.length === 1 && !extra.porta_template_id ? templates[0] : undefined);
    requireMedia(template, 'WORKFLOW_IDENTITY_MISMATCH');
    const registered = new Set(template.outputNodes);
    const keys = http.channel.kind === 'image' ? ['images'] : ['videos', 'gifs'];
    const files: Record<string, unknown>[] = [];
    for (const [node, group] of Object.entries(output))
      if (registered.has(node)) {
        const record = object(group);
        for (const k of keys) if (Array.isArray(record[k])) for (const f of record[k]) files.push(object(f));
      }
    requireMedia(files.length >= 1 && files.length <= 8, 'UNEXPECTED_WORKFLOW_OUTPUT');
    const assets: StudioOutputAsset[] = [];
    for (const f of files) {
      const filename = string(f.filename, 255),
        folder = f.subfolder ?? '';
      requireMedia(
        filename && typeof folder === 'string' && folder.length < 1024 && f.type === 'output',
        'INVALID_WORKFLOW_OUTPUT',
      );
      const parts = [...folder.split('/').filter(Boolean), filename];
      requireMedia(
        !folder.startsWith('/') &&
          parts.every((part) => part !== '.' && part !== '..' && !/[\\/:\x00-\x1f]/.test(part)),
        'INVALID_WORKFLOW_OUTPUT',
      );
      const url = join(http.channel, 'view');
      url.search = new URLSearchParams({ filename, subfolder: folder, type: 'output' }).toString();
      assets.push(await download(http, url.href, http.channel.kind));
    }
    const seedBinding = template.bindings.seed;
    const historyGraph = Array.isArray(historyPrompt) ? historyPrompt[2] : undefined;
    let seed: number | undefined;
    if (seedBinding && historyGraph && typeof historyGraph === 'object') {
      const node = (historyGraph as Record<string, { inputs?: Record<string, unknown> }>)[
        seedBinding.nodeId
      ];
      seed = seedValue(node?.inputs?.[seedBinding.input]);
    }
    return {
      status: 'completed',
      remoteTaskId: id,
      seed,
      assets,
    };
  }, id);
}
