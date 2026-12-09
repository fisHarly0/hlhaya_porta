import { createParser } from 'eventsource-parser';
import type { WebContents } from 'electron';
import { z } from 'zod';
import { extractAndInstrumentTweaksHtml } from '@hlhaya-porta/contracts';
import {
  arenaSelectInputSchema,
  arenaStartInputSchema,
  canvasApplyInputSchema,
  hyperFramesRenderInputSchema,
  savePersonaInputSchema,
  storyboardExportInput,
  storyboardSaveInput,
  studioActionInput,
  studioImportInput,
  studioInput,
  studioMaskUploadInput,
  timelineRenderInputSchema,
} from '@hlhaya-porta/core';
import type { startHost } from './host.js';
import { handleNativeAssetDrag } from './native-drag.js';
import { renderHtmlFramesOffscreen } from './offscreen-hyperframes.js';

type Bind = <T extends unknown[]>(
  name: string,
  args: z.ZodType<T>,
  action: (...values: NoInfer<T>) => unknown,
) => void;

const id = z.uuid();
const media = '/api/media/';
const studioApi = '/api/studio/';
const mediaQuery = z.strictObject({
  sessionId: id,
  kind: z.enum(['image', 'video', 'audio']).optional(),
});
const comfyNodeSchema = z.strictObject({
  class_type: z.string().min(1).max(180),
  inputs: z.record(z.string(), z.unknown()),
  _meta: z.record(z.string(), z.unknown()).optional(),
});

class ArenaStreamSubscriptions {
  private active = new Map<string, AbortController>();
  constructor(private stream: (sessionId: string, arenaGroupId: string, signal: AbortSignal) => Promise<Response>) {}

  start(id: string, sid: string, gid: string, target: WebContents) {
    if (this.active.size >= 16 || this.active.has(id)) throw new Error('SUBSCRIPTION_LIMIT');
    const ctrl = new AbortController();
    this.active.set(id, ctrl);
    const emit = (payload: object) => {
      if (!ctrl.signal.aborted && !target.isDestroyed()) {
        target.send('porta:arena-stream', id, payload);
      }
    };
    void (async () => {
      try {
        const res = await this.stream(sid, gid, ctrl.signal);
        if (ctrl.signal.aborted) {
          await res.body?.cancel();
          return;
        }
        if (!res.ok || !res.body || !res.headers.get('content-type')?.startsWith('text/event-stream')) {
          throw new Error('STREAM_UNAVAILABLE');
        }
        let finished = false;
        const parser = createParser({
          onEvent: ({ data }) => {
            const ev = JSON.parse(data) as { type?: string };
            emit({ kind: 'event', value: ev });
            if (ev.type === 'group_done') finished = true;
          },
        });
        const decoder = new TextDecoder();
        const reader = res.body.getReader();
        try {
          while (!ctrl.signal.aborted) {
            const { value, done } = await reader.read();
            if (done) break;
            parser.feed(decoder.decode(value, { stream: true }));
          }
        } finally {
          reader.releaseLock();
        }
        parser.feed(decoder.decode());
        emit({ kind: 'closed', ...(finished ? {} : { error: 'STREAM_INTERRUPTED' }) });
      } catch {
        emit({ kind: 'closed', error: 'SSE_DISCONNECTED' });
      } finally {
        ctrl.abort();
        if (this.active.get(id) === ctrl) this.active.delete(id);
      }
    })();
  }

  stop(id: string) {
    this.active.get(id)?.abort();
    this.active.delete(id);
  }

  clear() {
    for (const id of [...this.active.keys()]) this.stop(id);
  }
}

export function installStudioBridge(
  bind: Bind,
  host: Awaited<ReturnType<typeof startHost>>,
  getSender?: () => WebContents,
) {
  const arenaStreams = new ArenaStreamSubscriptions(host.arenaStream);
  bind('studioCatalog', z.tuple([]), () => host.api(media + 'catalog'));
  bind('studioPreview', z.tuple([studioInput]), (payload) => host.api(media + 'preview', payload));
  bind(
    'studioSubmit',
    z.tuple([
      studioInput,
      z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    ]),
    (request, confirmation?: string) => host.api(media + 'jobs', { request, confirmation }),
  );
  bind('studioImport', z.tuple([studioImportInput]), (payload) => host.api(media + 'import', payload));
  for (const [rpc, name] of [
    ['studioAssets', 'assets'],
    ['studioJobs', 'jobs'],
  ] as const) {
    bind(rpc, z.tuple([mediaQuery]), ({ sessionId, kind }) => {
      const q = new URLSearchParams({ sessionId });
      if (kind) q.set('kind', kind);
      return host.api(media + name + '?' + q);
    });
  }
  bind('studioJob', z.tuple([id, id]), (s, k) => host.api(media + 'jobs/' + k + '?sessionId=' + s));
  bind('studioAsset', z.tuple([id, id]), (s, k) => host.api(media + 'assets/' + k + '?sessionId=' + s));
  bind('studioBytes', z.tuple([id, id]), (s, k) => host.mediaBytes(s, k));
  bind('studioJobAction', z.tuple([id, id, studioActionInput]), (sessionId, k, action) =>
    host.api(media + 'jobs/' + k + '/actions', { sessionId, action }),
  );
  bind('studioUploadMask', z.tuple([studioMaskUploadInput]), (payload) =>
    host.api(media + 'masks', payload),
  );
  bind('studioStoryboard', z.tuple([id]), (sessionId) =>
    host.api(media + 'storyboards?sessionId=' + sessionId),
  );
  bind('studioSaveStoryboard', z.tuple([storyboardSaveInput]), (payload) =>
    host.api(media + 'storyboards', payload),
  );
  bind('studioExportStoryboard', z.tuple([storyboardExportInput]), (payload) =>
    host.api(media + 'storyboards/export', payload),
  );
  bind(
    'startAssetDrag',
    z.tuple([z.strictObject({ sessionId: id, assetId: id })]),
    async ({ sessionId, assetId }) => {
      const sender = getSender?.();
      if (!sender || sender.isDestroyed()) return { started: false };
      const asset = z
        .object({ id, sha256: z.string().regex(/^[a-f0-9]{64}$/), mimeType: z.string() })
        .parse(await host.api(media + 'assets/' + assetId + '?sessionId=' + sessionId));
      return handleNativeAssetDrag(sender, host.casRoot, host.dragStagingRoot, asset);
    },
  );
  bind(
    'studioComfyInspect',
    z.tuple([
      z.strictObject({
        sessionId: id,
        pngBase64: z.string().min(16).max(32 * 1024 * 1024).optional(),
        workflow: z.record(z.string().min(1).max(80), comfyNodeSchema).optional(),
      }),
    ]),
    (payload) => host.api(studioApi + 'comfy/inspect', payload),
  );
  bind(
    'studioComfyPreflight',
    z.tuple([
      z.strictObject({
        sessionId: id,
        channelId: z.string().min(1).max(160).optional(),
        workflow: z.record(z.string().min(1).max(80), comfyNodeSchema),
      }),
    ]),
    (payload) => host.api(studioApi + 'comfy/preflight', payload),
  );
  bind(
    'studioComfyFree',
    z.tuple([
      z.strictObject({
        sessionId: id,
        channelId: z.string().min(1).max(160),
        unloadModels: z.boolean().optional(),
        freeMemory: z.boolean().optional(),
      }),
    ]),
    (payload) => host.api(studioApi + 'comfy/free', payload),
  );
  bind(
    'studioComfyInterrupt',
    z.tuple([
      z.strictObject({
        sessionId: id,
        channelId: z.string().min(1).max(160),
        promptId: z.string().min(1).max(192).optional(),
      }),
    ]),
    (payload) => host.api(studioApi + 'comfy/interrupt', payload),
  );
  bind('studioComfyRecipes', z.tuple([id]), (sessionId) =>
    host.api(studioApi + 'comfy/recipes?sessionId=' + sessionId),
  );
  bind(
    'studioComfySaveRecipe',
    z.tuple([
      z.strictObject({
        sessionId: id,
        id: id.optional(),
        name: z.string().trim().min(1).max(160),
        channelId: z.string().min(1).max(160).optional(),
        workflow: z.record(z.string().min(1).max(80), comfyNodeSchema),
        outputNodes: z.array(z.string().min(1).max(80)).max(32).optional(),
      }),
    ]),
    (payload) => host.api(studioApi + 'comfy/recipes', payload),
  );
  bind('studioCanvasRead', z.tuple([id, z.boolean().optional()]), (sessionId, summaryOnly?: boolean) =>
    host.api(
      studioApi +
        'canvas?sessionId=' +
        sessionId +
        (summaryOnly ? '&summaryOnly=1' : ''),
    ),
  );
  bind('studioCanvasApply', z.tuple([canvasApplyInputSchema]), (payload) =>
    host.api(studioApi + 'canvas/apply', payload),
  );
  bind(
    'studioCanvasGenerateNode',
    z.tuple([
      z.strictObject({
        sessionId: id,
        nodeId: z.string().trim().min(1).max(160),
        channelId: z.string().min(1).max(160).optional(),
        model: z.string().min(1).max(200).optional(),
      }),
    ]),
    ({ nodeId, ...rest }) =>
      host.api(studioApi + 'canvas/nodes/' + encodeURIComponent(nodeId) + '/generate', rest),
  );
  bind('personaList', z.tuple([id.optional()]), (sessionId?: string) =>
    host.api('/api/personas' + (sessionId ? '?sessionId=' + sessionId : '')),
  );
  bind('personaSave', z.tuple([savePersonaInputSchema]), (payload) =>
    host.api('/api/personas', payload),
  );
  bind(
    'personaRemove',
    z.tuple([z.string().trim().min(1).max(160), id.optional()]),
    (personaId, sessionId?: string) =>
      host.api(
        '/api/personas/' +
          encodeURIComponent(personaId) +
          (sessionId ? '?sessionId=' + sessionId : ''),
        undefined,
        'DELETE',
      ),
  );
  bind(
    'studioOmniCompile',
    z.tuple([
      z.strictObject({
        sessionId: id,
        rawPrompt: z.string().max(16000),
        mediaKind: z.enum(['image', 'video']),
        maxRefs: z.number().int().min(1).max(8).optional(),
        explicitRefs: z
          .array(
            z.strictObject({
              assetId: id,
              role: z.enum([
                'first_frame',
                'last_frame',
                'style_ref',
                'subject_ref',
                'mask',
                'controlnet',
                'audio_track',
              ]),
              expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
            }),
          )
          .max(8)
          .optional(),
      }),
    ]),
    (payload) => host.api(studioApi + 'omni-compile', payload),
  );
  bind(
    'studioExtractTailFrame',
    z.tuple([z.strictObject({ sessionId: id, videoAssetId: id })]),
    (payload) => host.api(studioApi + 'shots/tail-link', payload),
  );
  bind(
    'studioIngestAudio',
    z.tuple([
      z.strictObject({
        sessionId: id,
        mimeType: z.enum(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/mpeg', 'audio/ogg']),
        bytesBase64: z.string().min(16).max(32 * 1024 * 1024),
        label: z.string().max(160).optional(),
      }),
    ]),
    (payload) => host.api(studioApi + 'audio/ingest', payload),
  );
  bind('studioRenderTimeline', z.tuple([timelineRenderInputSchema]), (payload) =>
    host.api(studioApi + 'timeline/render', payload),
  );
  bind('sessionDesignContract', z.tuple([id]), (sessionId) =>
    host.api('/api/sessions/' + sessionId + '/design-contract'),
  );
  bind('toggleSessionDesignContract', z.tuple([id, z.boolean()]), (sessionId, enabled) =>
    host.api('/api/sessions/' + sessionId + '/design-contract/toggle', { enabled }),
  );
  bind('studioRenderHyperFrames', z.tuple([hyperFramesRenderInputSchema]), async (payload) => {
    const width = Math.max(160, Math.min(1920, Math.floor((payload.width ?? 640) / 2) * 2));
    const height = Math.max(120, Math.min(1080, Math.floor((payload.height ?? 360) / 2) * 2));
    const fps = payload.fps ?? 30;
    const durationSec = Math.max(0.2, Math.min(15, payload.durationSec ?? 1));
    const totalFrames = Math.max(1, Math.min(900, Math.round(fps * durationSec)));
    const { sandboxedHtml } = extractAndInstrumentTweaksHtml(payload.html, { includeCspMeta: false });
    const framesBase64: string[] = [];
    const { blockedRequests } = await renderHtmlFramesOffscreen(
      { html: sandboxedHtml, width, height, fps, totalFrames },
      async (_idx, pngBytes) => {
        framesBase64.push(pngBytes.toString('base64'));
      },
    );
    return host.api(studioApi + 'hyperframes/encode', {
      sessionId: payload.sessionId,
      html: payload.html,
      ...(payload.title ? { title: payload.title } : {}),
      width,
      height,
      fps,
      durationSec,
      framesBase64,
      blockedRequests,
    });
  });
  bind('arenaList', z.tuple([id]), (sessionId) =>
    host.api('/api/sessions/' + sessionId + '/arena'),
  );
  bind(
    'arenaStart',
    z.tuple([arenaStartInputSchema.extend({ sessionId: id })]),
    ({ sessionId, ...body }) => host.api('/api/sessions/' + sessionId + '/arena', body),
  );
  bind('arenaWait', z.tuple([id, id]), (sessionId, arenaGroupId) =>
    host.api('/api/sessions/' + sessionId + '/arena/' + arenaGroupId + '/wait', {}),
  );
  bind(
    'arenaSelectWinner',
    z.tuple([arenaSelectInputSchema.extend({ sessionId: id, arenaGroupId: id })]),
    ({ sessionId, arenaGroupId, winnerMessageId }) =>
      host.api('/api/sessions/' + sessionId + '/arena/' + arenaGroupId + '/select', {
        winnerMessageId,
      }),
  );
  bind(
    'relayCacheSavings',
    z.tuple([z.number().int().min(1).max(365).optional()]),
    (days?: number) =>
      host.api('/api/insights/cache-savings' + (days ? '?days=' + days : '')),
  );
  bind('arenaSubscribe', z.tuple([id, id, id]), (subId, sessionId, arenaGroupId) => {
    const sender = getSender?.();
    if (!sender || sender.isDestroyed()) throw new Error('STREAM_UNAVAILABLE');
    arenaStreams.start(subId, sessionId, arenaGroupId, sender);
  });
  bind('arenaUnsubscribe', z.tuple([id]), (subId) => {
    arenaStreams.stop(subId);
  });
  return () => arenaStreams.clear();
}
