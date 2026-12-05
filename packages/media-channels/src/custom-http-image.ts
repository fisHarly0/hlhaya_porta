/**
 * Declarative custom HTTP image provider driver inspired by CookSleep/gpt_image_playground
 * (MIT License, see THIRD_PARTY_NOTICES.md). Clean-room implementation for Porta StudioHttp
 * with strict BlockList + DNS private-network SSRF protection and CAS magic-byte verification.
 */
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import type {
  CustomHttpImageProviderSpec,
  CustomHttpResultMapping,
} from '@hlhaya-porta/contracts';
import { inspectAsset, assetLimit } from './studio-assets.js';
import { api, bounded, json, remoteId, seedValue, string, type StudioHttp } from './studio-http.js';
import type { DispatchData } from './studio-prepare.js';
import type { StudioDriverReceipt, StudioOutputAsset } from './studio-types.js';
import { MediaFault, requireMedia } from './wire.js';

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const EXCLUDED_NETS = new BlockList();
for (const [address, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
  ['168.63.129.16', 32],
] as const) {
  EXCLUDED_NETS.addSubnet(address, bits, 'ipv4');
}

const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet('2000::', 3, 'ipv6');
for (const [address, bits] of [
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['3fff::', 20],
  ['64:ff9b::', 96],
  ['2620:4f:8000::', 48],
] as const) {
  EXCLUDED_NETS.addSubnet(address, bits, 'ipv6');
}

export function isPublicIpAddress(address: string): boolean {
  const clean = address.replace(/^\[|\]$/g, '').trim().toLowerCase();
  const family = isIP(clean);
  if (family === 4) return !EXCLUDED_NETS.check(clean, 'ipv4');
  if (family === 6) {
    return GLOBAL_V6.check(clean, 'ipv6') && !EXCLUDED_NETS.check(clean, 'ipv6');
  }
  return false;
}

export function isPrivateOrLoopbackHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '').trim().toLowerCase();
  if (!h || h.endsWith('.')) return true;
  if (isIP(h)) return !isPublicIpAddress(h);
  if (!h.includes('.')) return true;
  if (/(^|\.)(localhost|local|internal|lan|home|test|invalid)$/i.test(h)) return true;
  return false;
}

function isStrictLoopbackHost(hostname: string): boolean {
  const h = hostname.replace(/^\[|\]$/g, '').trim().toLowerCase();
  return h === '127.0.0.1' || h === '::1' || h === 'localhost';
}

export function assertCustomHttpTargetAllowed(
  targetUrl: URL,
  channelEndpoint: URL,
  allowLoopback = false,
): void {
  requireMedia(
    !targetUrl.username &&
      !targetUrl.password &&
      !targetUrl.hash &&
      (targetUrl.protocol === 'https:' || targetUrl.protocol === 'http:'),
    'CUSTOM_HTTP_SSRF_BLOCKED',
  );
  if (isStrictLoopbackHost(targetUrl.hostname)) {
    requireMedia(
      allowLoopback && targetUrl.origin === channelEndpoint.origin,
      'CUSTOM_HTTP_SSRF_BLOCKED',
    );
    return;
  }
  requireMedia(
    !isPrivateOrLoopbackHost(targetUrl.hostname) && targetUrl.protocol === 'https:',
    'CUSTOM_HTTP_SSRF_BLOCKED',
  );
}

async function verifyTargetDns(
  targetUrl: URL,
  allowLoopback = false,
  signal?: AbortSignal,
): Promise<void> {
  if (allowLoopback && isStrictLoopbackHost(targetUrl.hostname)) return;
  const host = targetUrl.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host)) {
    requireMedia(isPublicIpAddress(host), 'CUSTOM_HTTP_SSRF_BLOCKED');
    return;
  }
  signal?.throwIfAborted();
  let records: Array<{ address: string }>;
  try {
    records = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new MediaFault('UPSTREAM_HTTP_ERROR');
  }
  signal?.throwIfAborted();
  requireMedia(
    records.length > 0 && records.every((r) => isPublicIpAddress(r.address)),
    'CUSTOM_HTTP_SSRF_BLOCKED',
  );
}

export function extractByDotPath(root: unknown, dotPath: string): unknown {
  const parts = dotPath
    .split('.')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0 || parts.length > 16) return undefined;
  const walk = (curr: unknown, idx: number): unknown => {
    if (idx >= parts.length) return curr;
    if (curr === null || curr === undefined || typeof curr !== 'object') return undefined;
    const key = parts[idx]!;
    if (FORBIDDEN_KEYS.has(key)) return undefined;
    if (key === '*') {
      if (!Array.isArray(curr)) return undefined;
      return curr.flatMap((item) => {
        const v = walk(item, idx + 1);
        return v === undefined ? [] : Array.isArray(v) ? v : [v];
      });
    }
    if (Array.isArray(curr)) {
      const n = Number.parseInt(key, 10);
      if (!Number.isSafeInteger(n) || n < 0 || n >= curr.length) return undefined;
      return walk(curr[n], idx + 1);
    }
    const rec = curr as Record<string, unknown>;
    return Object.hasOwn(rec, key) ? walk(rec[key], idx + 1) : undefined;
  };
  return walk(root, 0);
}

function interpolateValue(
  template: unknown,
  vars: Record<string, unknown>,
  urlEncodeStrings = false,
): unknown {
  if (typeof template === 'string') {
    const exact = /^\{\{([a-zA-Z0-9_]+)\}\}$/.exec(template.trim());
    if (exact && !urlEncodeStrings) {
      const k = exact[1]!;
      return Object.hasOwn(vars, k) ? vars[k] : undefined;
    }
    return template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_, k: string) => {
      if (!Object.hasOwn(vars, k) || vars[k] === undefined || vars[k] === null) return '';
      const raw = String(vars[k]);
      return urlEncodeStrings ? encodeURIComponent(raw) : raw;
    });
  }
  if (Array.isArray(template)) {
    return template.map((v) => interpolateValue(v, vars, urlEncodeStrings)).filter((v) => v !== undefined);
  }
  if (template && typeof template === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(template as Record<string, unknown>)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      const next = interpolateValue(v, vars, urlEncodeStrings);
      if (next !== undefined) out[k] = next;
    }
    return out;
  }
  return template;
}

async function confirmedCustomOutput(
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

async function fetchVerifiedImage(
  http: StudioHttp,
  link: string,
  allowLoopback?: boolean,
): Promise<StudioOutputAsset> {
  const base = new URL(http.channel.endpointUrl);
  requireMedia(URL.canParse(link, base.href), 'ASSET_ORIGIN_DENIED');
  const target = new URL(link, base);
  assertCustomHttpTargetAllowed(target, base, allowLoopback);
  await verifyTargetDns(target, allowLoopback, http.signal);
  const res = await fetch(target, {
    redirect: 'manual',
    credentials: 'omit',
    signal: http.signal
      ? AbortSignal.any([http.signal, AbortSignal.timeout(60000)])
      : AbortSignal.timeout(60000),
  });
  if (!res.ok) {
    await res.body?.cancel();
    requireMedia(res.status < 300 || res.status >= 400, 'ASSET_REDIRECT_DENIED');
    throw new MediaFault('ASSET_DOWNLOAD_FAILED');
  }
  const bytes = await bounded(res, assetLimit);
  return inspectAsset(bytes, 'image', res.headers.get('content-type') ?? undefined);
}

async function collectResultAssets(
  http: StudioHttp,
  payload: Record<string, unknown>,
  mapping: CustomHttpResultMapping,
  allowLoopback?: boolean,
): Promise<StudioOutputAsset[]> {
  const assets: StudioOutputAsset[] = [];
  for (const p of mapping.b64JsonPaths ?? []) {
    const raw = extractByDotPath(payload, p);
    const list = Array.isArray(raw) ? raw : raw !== undefined ? [raw] : [];
    for (const item of list) {
      if (typeof item !== 'string' || !item) continue;
      const cleaned = item.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
      requireMedia(cleaned.length <= Math.ceil(assetLimit / 3) * 4, 'MEDIA_BODY_LIMIT');
      assets.push(inspectAsset(Buffer.from(cleaned, 'base64'), 'image'));
      if (assets.length >= 8) break;
    }
  }
  for (const p of mapping.imageUrlPaths ?? []) {
    if (assets.length >= 8) break;
    const raw = extractByDotPath(payload, p);
    const list = Array.isArray(raw) ? raw : raw !== undefined ? [raw] : [];
    for (const item of list) {
      if (typeof item !== 'string' || !item) continue;
      assets.push(await fetchVerifiedImage(http, item, allowLoopback));
      if (assets.length >= 8) break;
    }
  }
  requireMedia(assets.length >= 1 && assets.length <= 8, 'INVALID_IMAGE_COUNT');
  return assets;
}

function buildTargetUrl(
  endpointUrl: string,
  pathTemplate: string,
  queryTemplate: Record<string, string> | undefined,
  vars: Record<string, unknown>,
  allowLoopback?: boolean,
): URL {
  const channelBase = new URL(endpointUrl);
  assertCustomHttpTargetAllowed(channelBase, channelBase, allowLoopback);
  const renderedPath = String(interpolateValue(pathTemplate, vars, true)).replace(/^\/+/, '');
  const segments = renderedPath.split('/').filter(Boolean);
  requireMedia(
    segments.length > 0 && segments.every((s) => s !== '.' && s !== '..' && !s.includes('\\')),
    'INVALID_CUSTOM_HTTP_PATH',
  );
  const url = new URL(channelBase.href);
  url.pathname = url.pathname.replace(/\/+$/, '') + '/' + segments.join('/');
  if (queryTemplate) {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(queryTemplate)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      const rendered = interpolateValue(v, vars, false);
      if (rendered !== undefined && rendered !== '') sp.set(k, String(rendered));
    }
    const qs = sp.toString();
    if (qs) url.search = qs;
  }
  assertCustomHttpTargetAllowed(url, channelBase, allowLoopback);
  return url;
}

export async function runCustomHttpImageDriver(
  http: StudioHttp,
  spec: CustomHttpImageProviderSpec,
  d: DispatchData,
): Promise<StudioDriverReceipt> {
  const mapping = d.refs.length > 0 && spec.editSubmit ? spec.editSubmit : spec.submit;
  const size = d.params.size ?? (d.params.width ? `${d.params.width}x${d.params.height}` : undefined);
  const batchCount = d.request.batchCount ?? d.params.n ?? d.params.count ?? 1;
  const vars: Record<string, unknown> = {
    prompt: d.request.prompt,
    negativePrompt: d.request.negativePrompt,
    model: d.model,
    size,
    width: d.params.width,
    height: d.params.height,
    seed: d.request.seed,
    batchCount,
    aspectRatio: d.request.aspectRatio,
  };
  const url = buildTargetUrl(
    http.channel.endpointUrl,
    mapping.path,
    mapping.query,
    vars,
    spec.allowLoopback,
  );
  await verifyTargetDns(url, spec.allowLoopback, http.signal);
  const method = mapping.method ?? 'POST';
  const renderedBody = (interpolateValue(
    mapping.bodyTemplate ?? {
      model: '{{model}}',
      prompt: '{{prompt}}',
      n: '{{batchCount}}',
      size: '{{size}}',
    },
    vars,
    false,
  ) ?? {}) as Record<string, unknown>;

  let body: string | FormData | undefined;
  if (method === 'POST') {
    if (mapping.contentType === 'multipart') {
      const form = new FormData();
      for (const [k, v] of Object.entries(renderedBody)) {
        if (v !== undefined) form.append(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
      }
      for (const fm of mapping.files ?? []) {
        const matched =
          fm.source === 'mask'
            ? d.refs.filter((r) => r.role === 'mask')
            : d.refs.filter((r) => r.role !== 'mask');
        const targets = fm.array === false ? matched.slice(0, 1) : matched;
        targets.forEach((r, idx) => {
          const ext = r.mimeType.split('/')[1] ?? 'png';
          form.append(
            fm.field,
            new Blob([Uint8Array.from(r.bytes)], { type: r.mimeType }),
            `ref-${idx}.${ext}`,
          );
        });
      }
      body = form;
    } else {
      body = JSON.stringify(renderedBody);
    }
  }

  const res = await api(http, url, method, body, d.request.idempotencyKey);
  if (!res.ok) {
    await res.body?.cancel();
    if (res.status >= 400 && res.status < 500 && res.status !== 408) {
      return { status: 'failed', reason: 'UPSTREAM_REJECTED', assets: [] };
    }
    throw new MediaFault('UPSTREAM_HTTP_ERROR');
  }
  const payload = await json(res, true);

  if (spec.poll && mapping.taskIdPath) {
    const rawId = extractByDotPath(payload, mapping.taskIdPath);
    const taskId = remoteId(typeof rawId === 'number' ? String(rawId) : rawId);
    return { status: 'queued', remoteTaskId: taskId, assets: [] };
  }

  return confirmedCustomOutput(async () => {
    requireMedia(mapping.result, 'MISSING_RESULT_MAPPING');
    const assets = await collectResultAssets(http, payload, mapping.result, spec.allowLoopback);
    return {
      status: 'completed',
      assets,
      revisedPrompt: mapping.result.revisedPromptPath
        ? string(extractByDotPath(payload, mapping.result.revisedPromptPath), 32000)
        : undefined,
      seed: mapping.result.seedPath
        ? seedValue(extractByDotPath(payload, mapping.result.seedPath))
        : undefined,
      reportedModel: mapping.result.modelPath
        ? string(extractByDotPath(payload, mapping.result.modelPath), 200)
        : undefined,
    };
  });
}

export async function pollCustomHttpImageDriver(
  http: StudioHttp,
  spec: CustomHttpImageProviderSpec,
  taskId: string,
): Promise<StudioDriverReceipt> {
  requireMedia(spec.poll, 'POLL_NOT_SUPPORTED');
  const pollSpec = spec.poll;
  const validId = remoteId(taskId);
  const url = buildTargetUrl(
    http.channel.endpointUrl,
    pollSpec.path,
    pollSpec.query,
    { taskId: validId },
    spec.allowLoopback,
  );
  await verifyTargetDns(url, spec.allowLoopback, http.signal);
  const res = await api(http, url, pollSpec.method ?? 'GET');
  if (!res.ok) {
    await res.body?.cancel();
    throw new MediaFault('JOB_REQUEST_FAILED');
  }
  const payload = await json(res, true);

  const rawStatus = String(extractByDotPath(payload, pollSpec.statusPath) ?? '');
  if (pollSpec.failureValues.includes(rawStatus)) {
    const errText = pollSpec.errorPath
      ? string(extractByDotPath(payload, pollSpec.errorPath), 400)
      : undefined;
    return { status: 'failed', remoteTaskId: validId, reason: errText ?? 'UPSTREAM_FAILED', assets: [] };
  }
  if (!pollSpec.successValues.includes(rawStatus)) {
    const rawProg = pollSpec.progressPath
      ? extractByDotPath(payload, pollSpec.progressPath)
      : undefined;
    const progressPercent =
      typeof rawProg === 'number' && Number.isFinite(rawProg) && rawProg >= 0 && rawProg <= 100
        ? rawProg
        : undefined;
    return { status: 'running', remoteTaskId: validId, progressPercent, assets: [] };
  }

  return confirmedCustomOutput(async () => {
    const assets = await collectResultAssets(http, payload, pollSpec.result, spec.allowLoopback);
    return {
      status: 'completed',
      remoteTaskId: validId,
      assets,
      seed: pollSpec.result.seedPath
        ? seedValue(extractByDotPath(payload, pollSpec.result.seedPath))
        : undefined,
    };
  }, validId);
}
