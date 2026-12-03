import { createHash } from 'node:crypto';
import { request, type IncomingMessage } from 'node:http';
import { z } from 'zod';
import type { MediaReferenceRole, MediaSubmitRequest } from '@hlhaya-porta/contracts';

export class MediaFault extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
export function requireMedia(ok: unknown, code: string): asserts ok {
  if (!ok) throw new MediaFault(code);
}
export const hashBytes = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');
export const maxBytes = 4 * 1024 * 1024;
export const token = z.string().regex(/^[a-zA-Z0-9_.:@+-]{1,128}$/);
export const model = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:/@+-]{0,254}$/);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const imageParams = z.strictObject({
  width: z.int().positive().max(4096),
  height: z.int().positive().max(4096),
  count: z.literal(1).default(1),
});
const videoParams = z.strictObject({ durationSec: z.int().positive().max(60) });
export function parameters(req: Pick<MediaSubmitRequest, 'kind' | 'params'>) {
  requireMedia(req.kind === 'image' || req.kind === 'video', 'INVALID_MEDIA_KIND');
  const parsed = (req.kind === 'image' ? imageParams : videoParams).safeParse(req.params);
  requireMedia(parsed.success, 'INVALID_MEDIA_PARAMS');
  return parsed.data;
}
export interface MediaTransferInput {
  assetId: string;
  role: MediaReferenceRole;
  sourceJobId?: string;
  expectedSha256: string;
  bytes: Uint8Array;
}
export interface MediaDispatchInfo {
  channelId: string;
  requestedModel: string;
  upstreamModel: string;
  idempotencyKey: string;
  references: {
    assetId: string;
    role: MediaReferenceRole;
    sourceJobId?: string;
    sha256: string;
    byteLength: number;
  }[];
  units: { calls: 1; images: number; pixels: number; videoSeconds: number };
}
export interface MediaBytesAsset {
  kind: 'image' | 'video';
  bytes: Uint8Array;
  mimeType: string;
  sha256: string;
  width?: number;
  height?: number;
  durationSec?: number;
}
export interface MediaReceipt {
  status: 'completed' | 'running' | 'submit_uncertain' | 'not_accepted';
  assets: MediaBytesAsset[];
  remoteTaskId?: string;
  reportedModel?: string;
  reason?: string;
}
const mediaAsset = z.strictObject({
  kind: z.enum(['image', 'video']),
  bytesBase64: z.string().max(Math.ceil(maxBytes / 3) * 4),
  sha256: digest,
  mimeType: z.enum(['image/png', 'video/x-msvideo']),
  width: z.int().positive().max(4096),
  height: z.int().positive().max(4096),
  durationSec: z.int().positive().max(60).optional(),
});
const wireReceipt = z.strictObject({
  channelId: token,
  idempotencyKey: token,
  status: z.enum(['running', 'completed', 'not_accepted']),
  remoteTaskId: token.optional(),
  reportedModel: model.optional(),
  assets: z.array(mediaAsset).max(1),
});
// 模拟渠道直接连已校验的回环 IP；不读取全局 fetch dispatcher 或环境代理。
export function localRequest(url: string, signal?: AbortSignal, body?: string) {
  const timeout = AbortSignal.timeout(15000);
  return new Promise<IncomingMessage>((resolve, reject) => {
    const req = request(
      url,
      {
        agent: false,
        method: body === undefined ? 'GET' : 'POST',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers:
          body === undefined
            ? {}
            : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      },
      resolve,
    );
    req.once('error', reject);
    req.end(body);
  });
}
export async function receive(
  response: IncomingMessage,
  channelId: string,
  key: string,
  kind: 'image' | 'video',
  remoteTaskId?: string,
  expectedParams?: ReturnType<typeof parameters>,
): Promise<MediaReceipt> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const b of response) {
    size += b.length;
    requireMedia(size <= Math.ceil(maxBytes / 3) * 4 + 8192, 'RECEIPT_TOO_LARGE');
    chunks.push(b);
  }
  const status = response.statusCode ?? 0;
  const result = wireReceipt.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
  requireMedia(result.success, 'INVALID_RECEIPT');
  const r = result.data;
  requireMedia(
    r.channelId === channelId &&
      r.idempotencyKey === key &&
      (!remoteTaskId || r.remoteTaskId === remoteTaskId),
    'RECEIPT_MISMATCH',
  );
  if (r.status === 'not_accepted') {
    requireMedia(
      r.assets.length === 0 && !r.remoteTaskId && status >= 400 && status < 600,
      'INVALID_REJECTION',
    );
    return { status: r.status, assets: [] };
  }
  requireMedia(
    status >= 200 &&
      status < 300 &&
      r.remoteTaskId &&
      (r.status === 'running' ? !r.assets.length : r.assets.length === 1),
    'INVALID_RECEIPT',
  );
  const assets = r.assets.map(({ bytesBase64, ...a }) => {
    const bytes = Buffer.from(bytesBase64, 'base64');
    requireMedia(
      bytes.length > 0 &&
        bytes.length <= maxBytes &&
        bytes.toString('base64') === bytesBase64 &&
        hashBytes(bytes) === a.sha256 &&
        a.kind === kind,
      'ASSET_INTEGRITY',
    );
    if (a.kind === 'image') {
      requireMedia(
        a.mimeType === 'image/png' &&
          a.durationSec === undefined &&
          bytes.length >= 33 &&
          bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
          bytes.toString('ascii', 12, 16) === 'IHDR' &&
          bytes.readUInt32BE(16) === a.width &&
          bytes.readUInt32BE(20) === a.height,
        'ASSET_FORMAT',
      );
      if (expectedParams)
        requireMedia(
          'width' in expectedParams && expectedParams.width === a.width && expectedParams.height === a.height,
          'ASSET_DIMENSIONS',
        );
    } else {
      // 本地模拟驱动的 AVI 固定以 LIST hdrl/avih 开头，校验帧数、微秒时基和实际尺寸。
      requireMedia(
        a.mimeType === 'video/x-msvideo' &&
          bytes.length >= 88 &&
          bytes.toString('ascii', 0, 4) === 'RIFF' &&
          bytes.readUInt32LE(4) === bytes.length - 8 &&
          bytes.toString('ascii', 8, 16) === 'AVI LIST' &&
          bytes.toString('ascii', 20, 28) === 'hdrlavih' &&
          bytes.readUInt32LE(64) === a.width &&
          bytes.readUInt32LE(68) === a.height &&
          bytes.readUInt32LE(32) * bytes.readUInt32LE(48) === Number(a.durationSec) * 1_000_000,
        'ASSET_FORMAT',
      );
      if (expectedParams)
        requireMedia(
          'durationSec' in expectedParams && a.durationSec === expectedParams.durationSec,
          'ASSET_DURATION',
        );
    }
    return { ...a, bytes };
  });
  return { status: r.status, assets, remoteTaskId: r.remoteTaskId, reportedModel: r.reportedModel };
}
