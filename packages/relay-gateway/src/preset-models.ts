import { boundedJson, presetFetch, presetUrl } from './preset-network.js';
import { providerModel, record } from './preset-metadata.js';
import { resolvePreset } from './preset-table.js';
import {
  assertPreset,
  modelIdPattern,
  PresetFault,
  type CatalogReadOptions,
  type ModelMetadata,
  type ProviderModel,
  type QuotaWindow,
  type ResolvedPreset,
} from './preset-types.js';

export function presetExtraHeaders(
  p: Pick<ResolvedPreset, 'headerHints'>,
  extra: Record<string, string> = {},
): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(extra)) {
    const name = k.toLowerCase();
    assertPreset(
      ['http-referer', 'x-openrouter-title', 'anthropic-workspace-id'].includes(name) &&
        p.headerHints.some((h) => h.toLowerCase() === name) &&
        !Object.hasOwn(headers, name),
      'UNSAFE_HEADER',
    );
    assertPreset(
      typeof v === 'string' && v.length > 0 && v.length <= 512 && /^[\u0020-\u007e]+$/.test(v),
      'INVALID_HEADER',
    );
    headers[name] = v;
  }
  return headers;
}
function metadataFor(p: ResolvedPreset, id: string, metadata?: ModelMetadata) {
  for (const cat of p.catalog) {
    const entry = metadata?.providers[cat];
    if (entry && Object.hasOwn(entry, id)) return entry[id];
  }
  return undefined;
}
function listHeaders(p: ResolvedPreset, key?: string, extras?: Record<string, string>) {
  const headers: Record<string, string> = { accept: 'application/json', ...presetExtraHeaders(p, extras) };
  if (p.noKey) {
    if (p.id === 'magpie-local') headers.authorization = 'Bearer magpie';
    return headers;
  }
  assertPreset(
    typeof key === 'string' && key.trim().length > 0 && key.length <= 4096 && /^[\u0020-\u007e]+$/.test(key),
    'MISSING_CREDENTIAL',
  );
  if (p.id === 'google') headers['x-goog-api-key'] = key;
  else if (!p.chat && !p.responses && p.anthropic) {
    headers['x-api-key'] = key;
    headers['anthropic-version'] = '2023-06-01';
  } else headers.authorization = 'Bearer ' + key;
  return headers;
}
export async function providerModels(
  p: ResolvedPreset,
  key?: string,
  options: CatalogReadOptions = {},
): Promise<ProviderModel[]> {
  options.signal?.throwIfAborted();
  if (p.noList) return p.models.map((id) => providerModel(id, {}, metadataFor(p, id, options.metadata)));
  const url = presetUrl(p.listUrl);
  const origins = [p.chat, p.responses, p.gemini, p.anthropic]
    .filter((e): e is string => typeof e === 'string')
    .map((e) => presetUrl(e).origin);
  assertPreset(origins.includes(url.origin), 'MODEL_LIST_ORIGIN_DENIED');
  const headers = listHeaders(p, key, options.extraHeaders);
  const result = new Map<string, ProviderModel>(),
    seen = new Set<string>();
  for (let page = 0; page < 32; page++) {
    const response = await presetFetch(url.href, { headers, signal: options.signal });
    if (response.status === 404 && p.models.length) {
      await response.body?.cancel();
      return p.models.map((id) => providerModel(id, {}, metadataFor(p, id, options.metadata)));
    }
    const payload = await boundedJson(response, 4 * 1024 * 1024);
    assertPreset(record(payload), 'INVALID_PROVIDER_MODELS');
    const list = payload.data ?? payload.models;
    assertPreset(Array.isArray(list) && list.length <= 20000, 'INVALID_PROVIDER_MODELS');
    for (const row of list) {
      if (!record(row)) continue;
      const id =
        typeof row.id === 'string'
          ? row.id
          : typeof row.name === 'string' && row.name.startsWith('models/')
            ? row.name.slice(7)
            : undefined;
      if (!id || !modelIdPattern.test(id) || ['constructor', 'prototype'].includes(id)) continue;
      const normalized = row.name === 'models/' + id ? { ...row, name: row.displayName ?? id } : row;
      result.set(id, providerModel(id, normalized, metadataFor(p, id, options.metadata)));
    }
    assertPreset(result.size <= 25000, 'CATALOG_TOO_LARGE');
    const next = payload.nextPageToken ?? (payload.has_more === true ? payload.last_id : undefined);
    if (next === undefined || next === null || next === '') {
      assertPreset(payload.has_more !== true, 'INVALID_PROVIDER_CURSOR');
      return [...result.values()];
    }
    assertPreset(
      typeof next === 'string' && next.length <= 1024 && !seen.has(next),
      'INVALID_PROVIDER_CURSOR',
    );
    seen.add(next);
    url.searchParams.set(payload.nextPageToken === undefined ? 'after_id' : 'pageToken', next);
  }
  throw new PresetFault('CATALOG_TOO_LARGE');
}
export async function probeMagpieLocal(
  baseUrl = 'http://127.0.0.1:3425',
  signal?: AbortSignal,
): Promise<{ models: ProviderModel[]; quotas: QuotaWindow[]; quotasAvailable: boolean }> {
  const u = presetUrl(baseUrl);
  assertPreset(
    ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) && u.pathname === '/',
    'LOCAL_GATEWAY_REQUIRED',
  );
  const base = u.origin,
    p = resolvePreset('magpie-local');
  const models = await providerModels({ ...p, chat: base + '/v1', listUrl: base + '/v1/models' }, undefined, {
    signal,
  });
  const quotas: QuotaWindow[] = [];
  try {
    const payload = await boundedJson(
      await presetFetch(base + '/v1/magpie/quotas', { headers: { authorization: 'Bearer magpie' }, signal }),
      1024 * 1024,
    );
    assertPreset(
      record(payload) && Array.isArray(payload.data) && payload.data.length <= 1000,
      'INVALID_QUOTAS',
    );
    for (const v of payload.data) {
      if (
        !record(v) ||
        typeof v.provider !== 'string' ||
        !modelIdPattern.test(v.provider) ||
        !Array.isArray(v.windows)
      )
        continue;
      for (const r of v.windows) {
        if (
          !record(r) ||
          typeof r.name !== 'string' ||
          r.name.length === 0 ||
          r.name.length > 128 ||
          /[\u0000-\u001f\u007f]/.test(r.name)
        )
          continue;
        const usedPercent =
          typeof r.used === 'number' && Number.isFinite(r.used) && r.used >= 0 && r.used <= 100
            ? r.used
            : undefined;
        const reset =
          typeof r.resetsAt === 'string' && r.resetsAt.length <= 40 ? Date.parse(r.resetsAt) : NaN;
        quotas.push({
          providerId: v.provider,
          name: r.name,
          ...(usedPercent !== undefined && { usedPercent }),
          ...(Number.isFinite(reset) && { resetsAt: new Date(reset).toISOString() }),
        });
      }
    }
    return { models, quotas, quotasAvailable: true };
  } catch {
    signal?.throwIfAborted();
    return { models, quotas: [], quotasAvailable: false };
  }
}
