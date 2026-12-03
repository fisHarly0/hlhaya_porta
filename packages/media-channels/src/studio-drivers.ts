import type { MediaSubmitRequest } from '@hlhaya-porta/contracts';
import { MediaFault, requireMedia } from './wire.js';
import {
  capabilities,
  canonical,
  routeFingerprint,
  studioChannelSchema,
  type ParsedStudioChannel,
  type PreparedStudioJob,
  type StudioChannelChoice,
  type StudioChannelConfig,
  type StudioDriverReceipt,
  type StudioInputRef,
} from './studio-types.js';
import { prepareData, type DispatchData } from './studio-prepare.js';
import { comfyPoll, submitProtocol, videoQuery } from './studio-protocols.js';
import type { Credential } from './studio-http.js';
export { studioChannelSchema } from './studio-types.js';
export type {
  PreparedStudioJob,
  StudioChannelChoice,
  StudioChannelConfig,
  StudioDriverReceipt,
  StudioInputRef,
  StudioOutputAsset,
  StudioWorkflowTemplate,
} from './studio-types.js';
export { inspectAsset } from './studio-assets.js';

export class StudioDrivers {
  private channels = new Map<string, ParsedStudioChannel>();
  private prepared = new WeakMap<PreparedStudioJob, DispatchData>();
  constructor(
    configs: readonly StudioChannelConfig[],
    private resolveCredential: Credential,
  ) {
    for (const cfg of configs) {
      if (cfg.driver === 'local-mock' || cfg.driver === 'custom-plugin') continue;
      const c = studioChannelSchema.parse(cfg);
      requireMedia(!this.channels.has(c.id), 'DUPLICATE_STUDIO_CHANNEL');
      this.channels.set(c.id, structuredClone(c));
    }
  }
  catalog(): StudioChannelChoice[] {
    return [...this.channels.values()]
      .filter((c) => c.enabled)
      .map((c) => ({
        channelId: c.id,
        name: c.name,
        kind: c.kind,
        driver: canonical(c.driver),
        models: [...new Set([...(c.supportedModels ?? []), ...Object.keys(c.modelMapping ?? {})])],
        workflowTemplateIds: (c.workflowTemplates ?? []).map((t) => t.id),
        capabilities: capabilities(c),
      }));
  }
  routeBinding(channelId: string): string {
    return routeFingerprint(this.http(channelId).channel);
  }
  private http(id: string, signal?: AbortSignal) {
    const channel = this.channels.get(id);
    requireMedia(channel?.enabled, 'STUDIO_CHANNEL_UNAVAILABLE');
    return { channel, credential: this.resolveCredential, signal };
  }
  prepare(request: MediaSubmitRequest, refs: readonly StudioInputRef[] = []): PreparedStudioJob {
    const channel = this.http(request.channelId).channel,
      { prepared, data } = prepareData(channel, request, refs);
    Object.freeze(prepared.recipe.rawParams);
    Object.freeze(prepared.recipe);
    Object.freeze(prepared);
    this.prepared.set(prepared, data);
    return prepared;
  }
  async submit(prepared: PreparedStudioJob, signal?: AbortSignal): Promise<StudioDriverReceipt> {
    const data = this.prepared.get(prepared);
    requireMedia(data, 'PREPARATION_INVALID_OR_USED');
    signal?.throwIfAborted();
    this.prepared.delete(prepared);
    try {
      return await submitProtocol(this.http(data.channel.id, signal), data);
    } catch (e) {
      if (e instanceof MediaFault && e.code === 'CREDENTIAL_UNAVAILABLE') throw e;
      return {
        status: 'submit_uncertain',
        assets: [],
        reason: e instanceof MediaFault ? e.code : 'UNCONFIRMED_MEDIA_SUBMISSION',
      };
    }
  }
  async poll(channelId: string, remoteTaskId: string, signal?: AbortSignal): Promise<StudioDriverReceipt> {
    const h = this.http(channelId, signal),
      d = canonical(h.channel.driver);
    requireMedia(d !== 'openai-images', 'POLL_NOT_SUPPORTED');
    return d === 'comfyui-local' ? comfyPoll(h, remoteTaskId) : videoQuery(h, remoteTaskId, 'poll');
  }
  async lookup(channelId: string, idempotencyKey: string, signal?: AbortSignal): Promise<StudioDriverReceipt> {
    const h = this.http(channelId, signal);
    requireMedia(capabilities(h.channel).supportsQueryByIdempotencyKey, 'LOOKUP_NOT_SUPPORTED');
    return videoQuery(h, idempotencyKey, 'lookup');
  }
  async cancel(channelId: string, remoteTaskId: string, signal?: AbortSignal): Promise<StudioDriverReceipt> {
    const h = this.http(channelId, signal);
    requireMedia(capabilities(h.channel).supportsRemoteCancel, 'CANCEL_NOT_SUPPORTED');
    return videoQuery(h, remoteTaskId, 'cancel');
  }
}
