import { open, rename, rm, mkdir, lstat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  assertPreset,
  modelIdPattern,
  reasoningLevels,
  type CatalogReadOptions,
  type ModelMetadata,
  type ProviderModel,
} from './preset-types.js';
import { boundedJson, presetFetch, presetUrl } from './preset-network.js';

export const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const safeId = (v: string) =>
  modelIdPattern.test(v) && !['constructor', 'prototype', '__proto__'].includes(v);
const limit = 32 * 1024 * 1024;
const official = 'https://models.dev/api.json';
export function providerModel(id: string, raw: Record<string, unknown>, meta?: ProviderModel): ProviderModel {
  assertPreset(safeId(id), 'INVALID_MODEL_ID');
  const label = [raw.display_name, raw.displayName, raw.name, meta?.name, id].find(
    (v) => typeof v === 'string' && v !== '' && v.length <= 256 && !/[\u0000-\u001f\u007f]/.test(v),
  ) as string;
  // The public models.dev v1 catalog distinguishes effort from toggles or token budgets.
  const catalogEfforts = Array.isArray(raw.reasoning_options)
    ? raw.reasoning_options.flatMap((option) =>
        record(option) && option.type === 'effort' && Array.isArray(option.values) ? option.values : [],
      )
    : undefined;
  const known = raw.supported_reasoning_levels ?? raw.supportedReasoningLevels ?? catalogEfforts;
  const requested = Array.isArray(known)
    ? known.map((e) => (record(e) ? e.effort : e))
    : (meta?.supportedReasoningLevels ?? []);
  const supportedReasoningLevels = reasoningLevels.filter((e) => requested.includes(e));
  const reasoning =
    typeof raw.reasoning === 'boolean'
      ? raw.reasoning
      : supportedReasoningLevels.length > 0 || !!meta?.reasoning;
  return { id, name: label, reasoning, supportedReasoningLevels: reasoning ? supportedReasoningLevels : [] };
}
export function parseModelMetadata(raw: unknown): ModelMetadata {
  assertPreset(record(raw), 'INVALID_METADATA');
  const providers: ModelMetadata['providers'] = Object.create(null);
  for (const [providerId, provider] of Object.entries(raw)) {
    if (!safeId(providerId) || !record(provider) || !record(provider.models)) continue;
    const models: Record<string, ProviderModel> = Object.create(null);
    for (const [modelId, v] of Object.entries(provider.models)) {
      if (safeId(modelId) && record(v)) models[modelId] = providerModel(modelId, v);
    }
    if (Object.keys(models).length) providers[providerId] = models;
  }
  assertPreset(Object.keys(providers).length > 0, 'INVALID_METADATA');
  return { providers };
}
export async function readModelMetadata(cacheFile: string): Promise<ModelMetadata> {
  assertPreset(isAbsolute(cacheFile), 'INVALID_CACHE_PATH');
  let file;
  let before;
  try {
    before = await lstat(cacheFile, { bigint: true });
    assertPreset(before.isFile() && before.nlink === 1n, 'INVALID_METADATA');
    file = await open(cacheFile, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { providers: {} };
    throw e;
  }
  try {
    const stat = await file.stat({ bigint: true });
    assertPreset(
      stat.isFile() &&
        stat.nlink === 1n &&
        stat.dev === before.dev &&
        stat.ino === before.ino &&
        stat.size <= BigInt(limit),
      'INVALID_METADATA',
    );
    const data = Buffer.alloc(Number(stat.size) + 1);
    let used = 0;
    while (used < data.length) {
      const { bytesRead } = await file.read(data, used, data.length - used);
      if (bytesRead === 0) break;
      used += bytesRead;
    }
    assertPreset(used === Number(stat.size), 'INVALID_METADATA');
    return parseModelMetadata(
      JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, used))),
    );
  } finally {
    await file.close();
  }
}
export async function syncModelMetadata(
  cacheFile: string,
  options: CatalogReadOptions = {},
  sourceUrl = official,
): Promise<ModelMetadata> {
  assertPreset(isAbsolute(cacheFile), 'INVALID_CACHE_PATH');
  const u = presetUrl(sourceUrl);
  assertPreset(
    u.href === official || ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname),
    'METADATA_SOURCE_DENIED',
  );
  const raw = await boundedJson(await presetFetch(u.href, { signal: options.signal }), limit);
  const metadata = parseModelMetadata(raw);
  const bytes = Buffer.from(JSON.stringify(raw));
  assertPreset(bytes.length <= limit, 'CATALOG_TOO_LARGE');
  await mkdir(dirname(cacheFile), { recursive: true });
  const tmp = cacheFile + '.' + randomUUID() + '.tmp';
  const file = await open(tmp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(bytes);
      await file.sync();
    } finally {
      await file.close();
    }
    options.signal?.throwIfAborted();
    await rename(tmp, cacheFile);
  } finally {
    await rm(tmp, { force: true });
  }
  return metadata;
}
