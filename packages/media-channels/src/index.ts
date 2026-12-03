import type { MediaChannelConfig, MediaSubmitRequest } from '@hlhaya-porta/contracts';
import { z } from 'zod';
import {
  MediaFault,
  hashBytes,
  maxBytes,
  model,
  parameters,
  receive,
  localRequest,
  requireMedia,
  token,
  type MediaDispatchInfo,
  type MediaReceipt,
  type MediaTransferInput,
} from './wire.js';
export { MediaFault };
export type { MediaDispatchInfo, MediaReceipt, MediaTransferInput, MediaBytesAsset } from './wire.js';
const localChannel = z.object({
  id: token,
  name: z.string(),
  kind: z.enum(['image', 'video']),
  driver: z.literal('local-mock'),
  enabled: z.boolean(),
  endpointUrl: z.url().refine((value) => {
    const u = new URL(value);
    return (
      u.protocol === 'http:' &&
      ['127.0.0.1', '[::1]'].includes(u.hostname) &&
      !u.search &&
      !u.hash &&
      !u.username &&
      !u.password
    );
  }),
  modelMapping: z.record(model, model).optional(),
  supportedModels: z.array(model).optional(),
});
type Channel = z.infer<typeof localChannel>;
export interface MediaSendOptions {
  beforeSend: (info: MediaDispatchInfo) => void | Promise<void>;
  signal?: AbortSignal;
}
function references(inputs: MediaTransferInput[], req: MediaSubmitRequest) {
  requireMedia(Array.isArray(inputs) && inputs.length <= 8, 'INVALID_MEDIA_REFERENCES');
  if (req.references)
    requireMedia(
      req.references.length === inputs.length &&
        req.references.every((r, i) => r.assetId === inputs[i].assetId && r.role === inputs[i].role),
      'REFERENCE_MISMATCH',
    );
  if (req.kind === 'video')
    requireMedia(
      inputs.some((r) => r.role === 'first_frame'),
      'MISSING_FIRST_FRAME',
    );
  const seen = new Set<string>();
  let size = 0;
  return inputs.map((input) => {
    requireMedia(
      token.safeParse(input.assetId).success &&
        (!input.sourceJobId || token.safeParse(input.sourceJobId).success) &&
        [
          'first_frame',
          'last_frame',
          'style_ref',
          'subject_ref',
          'mask',
          'controlnet',
          'audio_track',
        ].includes(input.role) &&
        !seen.has(input.role + '/' + input.assetId),
      'INVALID_MEDIA_REFERENCES',
    );
    seen.add(input.role + '/' + input.assetId);
    requireMedia(
      input.bytes instanceof Uint8Array &&
        input.bytes.byteLength > 0 &&
        input.bytes.byteLength <= maxBytes - size,
      'ASSET_SIZE',
    );
    // 从同一份副本算哈希并编码 HTTP 正文，授权期间原始缓冲区被修改也不会偷换出站字节。
    const bytes = Buffer.from(input.bytes),
      sha256 = hashBytes(bytes);
    size += bytes.byteLength;
    requireMedia(sha256 === input.expectedSha256, 'ASSET_HASH_MISMATCH');
    return {
      assetId: input.assetId,
      role: input.role,
      sourceJobId: input.sourceJobId,
      sha256,
      byteLength: bytes.length,
      bytesBase64: bytes.toString('base64'),
    };
  });
}
function unknown(e: unknown): MediaReceipt {
  return {
    status: 'submit_uncertain',
    reason: e instanceof MediaFault ? e.code : 'MISSING_RELIABLE_RECEIPT',
    assets: [],
  };
}
export class LocalMediaAdapter {
  private channels: Map<string, Channel>;
  constructor(config: MediaChannelConfig[]) {
    const parsed = localChannel.array().parse(config);
    this.channels = new Map(parsed.map((c) => [c.id, c]));
    requireMedia(this.channels.size === parsed.length, 'DUPLICATE_MEDIA_CHANNEL');
  }
  private channel(id: string) {
    const c = this.channels.get(id);
    requireMedia(c?.enabled, 'PINNED_CHANNEL_UNAVAILABLE');
    return c;
  }
  catalog() {
    return [...this.channels.values()]
      .filter((c) => c.enabled)
      .flatMap((c) =>
        [...new Set([...(c.supportedModels ?? []), ...Object.keys(c.modelMapping ?? {})])].map((model) => ({
          channelId: c.id,
          model,
          capability: c.kind,
        })),
      );
  }
  resolvePin(channelId: string, requestedModel: string) {
    const c = this.channel(channelId),
      mapped = Object.hasOwn(c.modelMapping ?? {}, requestedModel);
    requireMedia(
      model.safeParse(requestedModel).success && (mapped || c.supportedModels?.includes(requestedModel)),
      'PINNED_MODEL_UNAVAILABLE',
    );
    return mapped ? c.modelMapping![requestedModel] : requestedModel;
  }
  async submit(
    req: MediaSubmitRequest,
    inputs: MediaTransferInput[],
    options: MediaSendOptions,
  ): Promise<MediaReceipt> {
    const c = this.channel(req.channelId);
    requireMedia(req.strictPin === true && req.model && c.kind === req.kind, 'INVALID_MEDIA_PIN');
    const upstreamModel = this.resolvePin(c.id, req.model);
    requireMedia(upstreamModel === req.pinnedUpstreamModel, 'PIN_CHANGED');
    requireMedia(typeof options?.beforeSend === 'function', 'DISPATCH_GATE_REQUIRED');
    requireMedia(
      token.safeParse(req.idempotencyKey).success &&
        typeof req.prompt === 'string' &&
        req.prompt.length <= 16000,
      'INVALID_MEDIA_REQUEST',
    );
    const params = parameters(req),
      refs = references(inputs, req),
      key = req.idempotencyKey;
    const url = c.endpointUrl.replace(/\/+$/, '') + '/jobs';
    const body = JSON.stringify({
      channelId: c.id,
      idempotencyKey: key,
      kind: c.kind,
      model: upstreamModel,
      prompt: req.prompt,
      params,
      references: refs,
    });
    const info: MediaDispatchInfo = {
      channelId: c.id,
      idempotencyKey: key,
      requestedModel: req.model,
      upstreamModel,
      references: refs.map(({ bytesBase64, ...ref }) => ref),
      units: {
        calls: 1,
        images: 'count' in params ? params.count : 0,
        pixels: 'width' in params ? params.width * params.height : 0,
        videoSeconds: 'durationSec' in params ? params.durationSec : 0,
      },
    };
    options.signal?.throwIfAborted();
    await options.beforeSend(info);
    if (options.signal?.aborted)
      return { status: 'not_accepted', reason: 'LOCAL_DISPATCH_CANCELLED', assets: [] };
    try {
      const response = await localRequest(url, options.signal, body);
      return await receive(response, c.id, key, c.kind, undefined, params);
    } catch (e) {
      return unknown(e);
    }
  }
  async lookup(
    channelId: string,
    key: string,
    remoteTaskId?: string,
    signal?: AbortSignal,
    expected?: MediaSubmitRequest,
  ): Promise<MediaReceipt> {
    const c = this.channel(channelId);
    requireMedia(
      token.safeParse(key).success && (!remoteTaskId || token.safeParse(remoteTaskId).success),
      'INVALID_MEDIA_KEY',
    );
    const params = expected ? parameters(expected) : undefined;
    if (expected)
      requireMedia(
        expected.channelId === c.id && expected.kind === c.kind && expected.idempotencyKey === key,
        'RECEIPT_MISMATCH',
      );
    const suffix = remoteTaskId
      ? '/jobs/' + encodeURIComponent(remoteTaskId)
      : '/jobs/by-key/' + encodeURIComponent(key);
    try {
      const response = await localRequest(c.endpointUrl.replace(/\/+$/, '') + suffix, signal);
      return await receive(response, c.id, key, c.kind, remoteTaskId, params);
    } catch (e) {
      return unknown(e);
    }
  }
}
export * from './studio-drivers.js';
export { inspectAsset as inspectStudioAsset } from './studio-assets.js';
