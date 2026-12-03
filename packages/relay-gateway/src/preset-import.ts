import { createHash } from 'node:crypto';
import { presetUrl } from './preset-network.js';
import { resolvePreset } from './preset-table.js';
import {
  assertPreset,
  modelIdPattern,
  PresetFault,
  type ProviderImportDraft,
  type PresetEndpoints,
} from './preset-types.js';

const endpoints = ['chat', 'responses', 'anthropic', 'gemini'] as const;
const allowed = new Set(['preset', 'region', 'name', 'id', 'key', 'models', 'catalog', ...endpoints]);
const idPattern = /^[a-z0-9][a-z0-9_-]{0,63}$/;
function values(raw: string | null, defaults: string[], pattern: RegExp) {
  if (raw === null) return [...defaults];
  const items = raw.split(',').map((v) => v.trim());
  assertPreset(items.length <= 256 && items.every((v) => pattern.test(v)), 'INVALID_IMPORT_LIST');
  return [...new Set(items)];
}
export function previewProviderImport(link: string): { channel: ProviderImportDraft; secret?: string } {
  assertPreset(
    typeof link === 'string' && link.length <= 16384 && !/[\u0000-\u0020\u007f\\]/.test(link),
    'INVALID_IMPORT',
  );
  let u: URL;
  try {
    u = new URL(link);
  } catch {
    throw new PresetFault('INVALID_IMPORT');
  }
  const app =
    ['porta:', 'magpie:'].includes(u.protocol) && u.host === 'import' && ['', '/'].includes(u.pathname);
  const web =
    u.origin === 'https://usemagpie.ai' &&
    ['/import', '/import/'].includes(u.pathname) &&
    !u.search &&
    !!u.hash;
  assertPreset((app || web) && !u.username && !u.password, 'INVALID_IMPORT');
  const params = new URLSearchParams();
  for (const set of [u.searchParams, new URLSearchParams(u.hash.slice(1).replace(/^\?/, ''))]) {
    for (const [k, v] of set) {
      assertPreset(allowed.has(k) && !params.has(k), 'INVALID_IMPORT_PARAMETER');
      params.set(k, v);
    }
  }
  const presetId = params.get('preset'),
    regionId = params.get('region');
  assertPreset(!regionId || presetId, 'REGION_NEEDS_PRESET');
  const preset = presetId === null ? undefined : resolvePreset(presetId, regionId ?? undefined);
  const name = (params.get('name') ?? preset?.name ?? '').trim();
  assertPreset(
    name.length > 0 && name.length <= 128 && !/[\u0000-\u001f\u007f]/.test(name),
    'INVALID_PROVIDER_NAME',
  );
  const asciiName = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
  const id =
    params.get('id') ??
    preset?.id ??
    (asciiName || 'custom-' + createHash('sha256').update(name).digest('hex').slice(0, 12));
  assertPreset(idPattern.test(id), 'INVALID_PROVIDER_ID');
  const resolved: PresetEndpoints = {},
    origins = new Set<string>();
  for (const k of endpoints) {
    const raw = params.get(k) ?? preset?.[k];
    if (raw === undefined) continue;
    const url = presetUrl(raw);
    resolved[k] = url.href.replace(/\/+$/, '');
    origins.add(url.origin);
  }
  assertPreset(origins.size > 0, 'NO_ENDPOINT');
  const key = params.get('key');
  assertPreset(
    key === null || (key.length > 0 && key.length <= 4096 && !/[\u0000-\u001f\u007f]/.test(key)),
    'INVALID_KEY',
  );
  const channel: ProviderImportDraft = {
    id,
    name,
    ...(preset && { presetId: preset.id, regionId: preset.regionId }),
    ...resolved,
    models: values(params.get('models'), preset?.models ?? [], modelIdPattern),
    catalog: values(params.get('catalog'), preset?.catalog ?? [], idPattern),
    targetOrigins: [...origins],
    hasKey: !!key,
  };
  return key === null ? { channel } : { channel, secret: key };
}
