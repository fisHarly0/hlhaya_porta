import type { ParsedStudioChannel, StudioOutputAsset } from './studio-types.js';
import { MediaFault, requireMedia } from './wire.js';
import { assetLimit, inspectAsset } from './studio-assets.js';

export type Credential = (ref: string) => Promise<string | undefined>;
export interface StudioHttp {
  channel: ParsedStudioChannel;
  credential: Credential;
  signal?: AbortSignal;
}
const jsonLimit = Math.ceil(assetLimit / 3) * 4 + 1024 * 1024;
export function join(c: ParsedStudioChannel, route: string) {
  const url = new URL(c.endpointUrl);
  url.pathname = url.pathname.replace(/\/+$/, '') + '/' + route;
  return url;
}
export async function api(
  http: StudioHttp,
  url: URL,
  method: string,
  body?: string | FormData,
  idempotencyKey?: string,
) {
  const { channel, credential, signal } = http;
  requireMedia(url.origin === new URL(channel.endpointUrl).origin, 'ORIGIN_DENIED');
  const headers = new Headers({ accept: 'application/json' });
  if (channel.credentialRef) {
    const value = await credential(channel.credentialRef).catch(() => undefined);
    requireMedia(value && !/[\r\n]/.test(value), 'CREDENTIAL_UNAVAILABLE');
    headers.set('authorization', 'Bearer ' + value);
  }
  if (idempotencyKey) headers.set('idempotency-key', idempotencyKey);
  if (typeof body === 'string') headers.set('content-type', 'application/json');
  return fetch(url, { method, body, headers, redirect: 'error', signal: timed(signal) });
}
function timed(signal?: AbortSignal) {
  const deadline = AbortSignal.timeout(120000);
  return signal ? AbortSignal.any([signal, deadline]) : deadline;
}
export async function bounded(r: Response, max: number) {
  if (Number(r.headers.get('content-length') ?? 0) > max) {
    await r.body?.cancel();
    throw new MediaFault('MEDIA_BODY_LIMIT');
  }
  const reader = r.body?.getReader();
  requireMedia(reader, 'EMPTY_RESPONSE');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) {
        await reader.cancel();
        throw new MediaFault('MEDIA_BODY_LIMIT');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}
export function object(v: unknown): Record<string, unknown> {
  requireMedia(v && typeof v === 'object' && !Array.isArray(v), 'INVALID_PROVIDER_RESPONSE');
  return v as Record<string, unknown>;
}
export async function json(r: Response, large = false) {
  const data = await bounded(r, large ? jsonLimit : 1024 * 1024);
  try {
    return object(JSON.parse(data.toString('utf8')));
  } catch {
    throw new MediaFault('INVALID_PROVIDER_RESPONSE');
  }
}
export const string = (v: unknown, max = 1024): string | undefined =>
  typeof v === 'string' && v.length > 0 && v.length <= max ? v : undefined;
export function remoteId(v: unknown) {
  requireMedia(
    typeof v === 'string' && /^[A-Za-z0-9_.:@+-]{1,192}$/.test(v) && v !== '.' && v !== '..',
    'INVALID_REMOTE_ID',
  );
  return v;
}
export const seedValue = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) ? v : undefined);
export async function download(
  http: StudioHttp,
  link: string,
  kind: 'image' | 'video',
): Promise<StudioOutputAsset> {
  const base = new URL(http.channel.endpointUrl);
  requireMedia(URL.canParse(link, base.href), 'ASSET_ORIGIN_DENIED');
  const url = new URL(link, base);
  requireMedia(
    !url.username && !url.password && !url.hash && url.origin === base.origin,
    'ASSET_ORIGIN_DENIED',
  );
  // A same-origin object store can sit behind a different access boundary. Never forward the API credential.
  const r = await fetch(url, { redirect: 'manual', credentials: 'omit', signal: timed(http.signal) });
  if (!r.ok) {
    await r.body?.cancel();
    requireMedia(r.status < 300 || r.status >= 400, 'ASSET_REDIRECT_DENIED');
    throw new MediaFault('ASSET_DOWNLOAD_FAILED');
  }
  return inspectAsset(await bounded(r, assetLimit), kind, r.headers.get('content-type') ?? undefined);
}
export async function asset(http: StudioHttp, raw: unknown, kind: 'image' | 'video') {
  const data = object(raw);
  if (typeof data.b64_json === 'string') {
    const encoded = data.b64_json;
    requireMedia(encoded.length <= Math.ceil(assetLimit / 3) * 4 && encoded.length > 0, 'MEDIA_BODY_LIMIT');
    const bytes = Buffer.from(encoded, 'base64');
    requireMedia(bytes.toString('base64') === encoded, 'INVALID_ASSET_BASE64');
    return inspectAsset(bytes, kind, string(data.mimeType));
  }
  const url = string(data.url, 8192);
  requireMedia(url, 'MISSING_ASSET');
  return download(http, url, kind);
}
