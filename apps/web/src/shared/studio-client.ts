import type {
  ArenaGroupSummary,
  ArenaStreamEvent,
  ArenaTurnRequest,
  CacheSavingsSummary,
  CanvasApplyRequest,
  CanvasApplyResponse,
  CanvasDocument,
  CanvasNodeGenerateResponse,
  CanvasStreamEvent,
  ComfyApiNode,
  ComfyExposedField,
  ComfyWorkflowPreflight,
  CompiledOmniBundle,
  DesignContractSummary,
  ExportStoryboardInput,
  HyperFramesRenderRequest,
  HyperFramesRenderResult,
  PortaDesktopBridge,
  SavePersonaInput,
  SaveStoryboardInput,
  StudioAsset,
  StudioImport,
  StudioJobAction,
  StudioMaskUploadInput,
  StudioQuery,
  StudioRecipeRecord,
  StudioRef,
  StudioRequest,
  TailFrameLinkRequest,
  TailFrameLinkResult,
  TimelineRenderRequest,
  TimelineRenderResult,
  UnifiedPersona,
} from '@hlhaya-porta/contracts';
import { requestEnvelope, requireBridge, type DaemonConnectionConfig } from './daemon-client';
const limit = 24 * 1024 * 1024;
export function studioClient(cfg: DaemonConnectionConfig) {
  const api = '/api/media/';
  function invoke<T>(
    desktop: (b: PortaDesktopBridge) => Promise<T>,
    url: string,
    body?: unknown,
  ): Promise<T> {
    if (cfg.mode === 'desktop') return desktop(requireBridge());
    if (cfg.mode !== 'live') throw Error('请连接本机 Core 后打开媒体工作台');
    return requestEnvelope(
      cfg,
      api + url,
      body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) },
    );
  }
  const q = (query: StudioQuery) => {
    const p = new URLSearchParams({ sessionId: query.sessionId });
    if (query.kind) p.set('kind', query.kind);
    return p.toString();
  };
  const byId = (collection: 'jobs' | 'assets', s: string, id: string) =>
    collection + '/' + encodeURIComponent(id) + '?' + q({ sessionId: s });
  return {
    catalog: () => invoke((b) => b.studioCatalog(), 'catalog'),
    preview: (request: StudioRequest) => invoke((b) => b.studioPreview(request), 'preview', request),
    submit: (request: StudioRequest, confirmation: string) =>
      invoke((b) => b.studioSubmit(request, confirmation), 'jobs', { request, confirmation }),
    jobs: (query: StudioQuery) => invoke((b) => b.studioJobs(query), 'jobs?' + q(query)),
    assets: (query: StudioQuery) => invoke((b) => b.studioAssets(query), 'assets?' + q(query)),
    job: (s: string, id: string) => invoke((b) => b.studioJob(s, id), byId('jobs', s, id)),
    asset: (s: string, id: string) => invoke((b) => b.studioAsset(s, id), byId('assets', s, id)),
    action: (sessionId: string, id: string, action: StudioJobAction) =>
      invoke((b) => b.studioJobAction(sessionId, id, action), 'jobs/' + encodeURIComponent(id) + '/actions', {
        sessionId,
        action,
      }),
    import: (input: StudioImport) => invoke((b) => b.studioImport(input), 'import', input),
    uploadMask: (input: StudioMaskUploadInput) =>
      invoke((b) => b.studioUploadMask(input), 'masks', input),
    storyboard: (sessionId: string) =>
      invoke((b) => b.studioStoryboard(sessionId), 'storyboards?' + q({ sessionId })),
    saveStoryboard: (input: SaveStoryboardInput) =>
      invoke((b) => b.studioSaveStoryboard(input), 'storyboards', input),
    exportStoryboard: (input: ExportStoryboardInput) =>
      invoke((b) => b.studioExportStoryboard(input), 'storyboards/export', input),
    startAssetDrag: (sessionId: string, assetId: string) =>
      cfg.mode === 'desktop'
        ? requireBridge().startAssetDrag({ sessionId, assetId })
        : Promise.resolve({ started: false }),
    comfyInspect: (input: {
      sessionId: string;
      pngBase64?: string;
      workflow?: Record<string, ComfyApiNode>;
    }) =>
      invoke<{
        apiPrompt: Record<string, ComfyApiNode>;
        uiWorkflow?: unknown;
        exposedFields: ComfyExposedField[];
        outputNodeIds: string[];
      }>((b) => b.studioComfyInspect(input) as Promise<never>, 'comfy/inspect', input),
    comfyPreflight: (input: {
      sessionId: string;
      channelId?: string;
      workflow: Record<string, ComfyApiNode>;
    }) =>
      invoke<ComfyWorkflowPreflight>(
        (b) => b.studioComfyPreflight(input) as Promise<never>,
        'comfy/preflight',
        input,
      ),
    comfyFree: (input: {
      sessionId: string;
      channelId: string;
      unloadModels?: boolean;
      freeMemory?: boolean;
    }) => invoke((b) => b.studioComfyFree(input), 'comfy/free', input),
    comfyInterrupt: (input: { sessionId: string; channelId: string; promptId?: string }) =>
      invoke((b) => b.studioComfyInterrupt(input), 'comfy/interrupt', input),
    comfyRecipes: (sessionId: string) =>
      invoke<StudioRecipeRecord[]>(
        (b) => b.studioComfyRecipes(sessionId) as Promise<never>,
        'comfy/recipes?' + q({ sessionId }),
      ),
    comfySaveRecipe: (input: {
      sessionId: string;
      id?: string;
      name: string;
      channelId?: string;
      workflow: Record<string, ComfyApiNode>;
      outputNodes?: string[];
    }) =>
      invoke<StudioRecipeRecord>(
        (b) => b.studioComfySaveRecipe(input) as Promise<never>,
        'comfy/recipes',
        input,
      ),
    canvasRead: (sessionId: string, summaryOnly = false): Promise<CanvasDocument> =>
      cfg.mode === 'desktop'
        ? requireBridge().studioCanvasRead(sessionId, summaryOnly)
        : requestEnvelope<CanvasDocument>(
            cfg,
            '/api/studio/canvas?sessionId=' +
              encodeURIComponent(sessionId) +
              (summaryOnly ? '&summaryOnly=1' : ''),
          ),
    canvasApply: (input: CanvasApplyRequest): Promise<CanvasApplyResponse> =>
      cfg.mode === 'desktop'
        ? requireBridge().studioCanvasApply(input)
        : requestEnvelope<CanvasApplyResponse>(cfg, '/api/studio/canvas/apply', {
            method: 'POST',
            body: JSON.stringify(input),
          }),
    canvasGenerateNode: (
      sessionId: string,
      nodeId: string,
      options?: { channelId?: string; model?: string },
    ): Promise<CanvasNodeGenerateResponse> =>
      cfg.mode === 'desktop'
        ? requireBridge().studioCanvasGenerateNode({ sessionId, nodeId, ...options })
        : requestEnvelope<CanvasNodeGenerateResponse>(
            cfg,
            '/api/studio/canvas/nodes/' + encodeURIComponent(nodeId) + '/generate',
            {
              method: 'POST',
              body: JSON.stringify({ sessionId, ...options }),
            },
          ),
    listPersonas: (sessionId?: string): Promise<UnifiedPersona[]> =>
      cfg.mode === 'desktop'
        ? requireBridge().personaList(sessionId)
        : requestEnvelope<UnifiedPersona[]>(
            cfg,
            '/api/personas' + (sessionId ? '?sessionId=' + encodeURIComponent(sessionId) : ''),
          ),
    savePersona: (input: SavePersonaInput): Promise<UnifiedPersona> =>
      cfg.mode === 'desktop'
        ? requireBridge().personaSave(input)
        : requestEnvelope<UnifiedPersona>(cfg, '/api/personas', {
            method: 'POST',
            body: JSON.stringify(input),
          }),
    removePersona: (id: string, sessionId?: string): Promise<{ deleted: true }> =>
      cfg.mode === 'desktop'
        ? requireBridge().personaRemove(id, sessionId)
        : requestEnvelope<{ deleted: true }>(
            cfg,
            '/api/personas/' +
              encodeURIComponent(id) +
              (sessionId ? '?sessionId=' + encodeURIComponent(sessionId) : ''),
            { method: 'DELETE' },
          ),
    omniCompile: (input: {
      sessionId: string;
      rawPrompt: string;
      mediaKind: 'image' | 'video';
      maxRefs?: number;
      explicitRefs?: StudioRef[];
    }): Promise<CompiledOmniBundle> =>
      cfg.mode === 'desktop'
        ? requireBridge().studioOmniCompile(input)
        : requestEnvelope<CompiledOmniBundle>(cfg, '/api/studio/omni-compile', {
            method: 'POST',
            body: JSON.stringify(input),
          }),
    extractTailFrame: (
      input: TailFrameLinkRequest,
    ): Promise<TailFrameLinkResult & { asset: StudioAsset }> =>
      cfg.mode === 'desktop'
        ? requireBridge().studioExtractTailFrame(input)
        : requestEnvelope<TailFrameLinkResult & { asset: StudioAsset }>(
            cfg,
            '/api/studio/shots/tail-link',
            {
              method: 'POST',
              body: JSON.stringify(input),
            },
          ),
    ingestAudio: (input: {
      sessionId: string;
      mimeType: string;
      bytesBase64: string;
      label?: string;
    }): Promise<StudioAsset> =>
      cfg.mode === 'desktop'
        ? requireBridge().studioIngestAudio(input)
        : requestEnvelope<StudioAsset>(cfg, '/api/studio/audio/ingest', {
            method: 'POST',
            body: JSON.stringify(input),
          }),
    renderTimeline: (
      input: TimelineRenderRequest,
    ): Promise<TimelineRenderResult & { asset: StudioAsset }> =>
      cfg.mode === 'desktop'
        ? requireBridge().studioRenderTimeline(input)
        : requestEnvelope<TimelineRenderResult & { asset: StudioAsset }>(
            cfg,
            '/api/studio/timeline/render',
            {
              method: 'POST',
              body: JSON.stringify(input),
            },
          ),
    sessionDesignContract: (
      sessionId: string,
    ): Promise<{ enabled: boolean; contract: DesignContractSummary | null }> =>
      cfg.mode === 'desktop'
        ? requireBridge().sessionDesignContract(sessionId)
        : requestEnvelope<{ enabled: boolean; contract: DesignContractSummary | null }>(
            cfg,
            '/api/sessions/' + encodeURIComponent(sessionId) + '/design-contract',
          ),
    toggleSessionDesignContract: (
      sessionId: string,
      enabled: boolean,
    ): Promise<{ enabled: boolean; contract: DesignContractSummary | null }> =>
      cfg.mode === 'desktop'
        ? requireBridge().toggleSessionDesignContract(sessionId, enabled)
        : requestEnvelope<{ enabled: boolean; contract: DesignContractSummary | null }>(
            cfg,
            '/api/sessions/' + encodeURIComponent(sessionId) + '/design-contract/toggle',
            {
              method: 'POST',
              body: JSON.stringify({ enabled }),
            },
          ),
    renderHyperFrames: (input: HyperFramesRenderRequest): Promise<HyperFramesRenderResult> =>
      cfg.mode === 'desktop'
        ? requireBridge().studioRenderHyperFrames(input)
        : requestEnvelope<HyperFramesRenderResult>(cfg, '/api/studio/hyperframes/render', {
            method: 'POST',
            body: JSON.stringify(input),
          }),
    arenaList: (sessionId: string): Promise<ArenaGroupSummary[]> =>
      cfg.mode === 'desktop'
        ? requireBridge().arenaList(sessionId)
        : requestEnvelope<ArenaGroupSummary[]>(
            cfg,
            '/api/sessions/' + encodeURIComponent(sessionId) + '/arena',
          ),
    arenaStart: (input: ArenaTurnRequest): Promise<ArenaGroupSummary> => {
      const { sessionId, ...body } = input;
      return cfg.mode === 'desktop'
        ? requireBridge().arenaStart(input)
        : requestEnvelope<ArenaGroupSummary>(
            cfg,
            '/api/sessions/' + encodeURIComponent(sessionId) + '/arena',
            { method: 'POST', body: JSON.stringify(body) },
          );
    },
    arenaWait: (sessionId: string, arenaGroupId: string): Promise<ArenaGroupSummary> =>
      cfg.mode === 'desktop'
        ? requireBridge().arenaWait(sessionId, arenaGroupId)
        : requestEnvelope<ArenaGroupSummary>(
            cfg,
            '/api/sessions/' +
              encodeURIComponent(sessionId) +
              '/arena/' +
              encodeURIComponent(arenaGroupId) +
              '/wait',
            { method: 'POST', body: '{}' },
          ),
    arenaSelectWinner: (input: {
      sessionId: string;
      arenaGroupId: string;
      winnerMessageId: string;
    }): Promise<ArenaGroupSummary> =>
      cfg.mode === 'desktop'
        ? requireBridge().arenaSelectWinner(input)
        : requestEnvelope<ArenaGroupSummary>(
            cfg,
            '/api/sessions/' +
              encodeURIComponent(input.sessionId) +
              '/arena/' +
              encodeURIComponent(input.arenaGroupId) +
              '/select',
            { method: 'POST', body: JSON.stringify({ winnerMessageId: input.winnerMessageId }) },
          ),
    subscribeArena: async (
      sessionId: string,
      arenaGroupId: string,
      onEvent: (ev: ArenaStreamEvent) => void,
      signal: AbortSignal,
    ): Promise<void> => {
      if (signal.aborted) return;
      if (cfg.mode === 'desktop') {
        await new Promise<void>((resolve, reject) => {
          const dispose = requireBridge().subscribeArenaEvents(
            sessionId,
            arenaGroupId,
            onEvent,
            (error) => {
              signal.removeEventListener('abort', onAbort);
              if (error) reject(new Error(error));
              else resolve();
            },
          );
          function onAbort() {
            dispose();
            signal.removeEventListener('abort', onAbort);
            resolve();
          }
          signal.addEventListener('abort', onAbort, { once: true });
          if (signal.aborted) onAbort();
        });
        return;
      }
      if (cfg.mode !== 'live') return;
      const res = await fetch(
        cfg.baseUrl.replace(/\/$/, '') +
          '/api/sessions/' +
          encodeURIComponent(sessionId) +
          '/arena/' +
          encodeURIComponent(arenaGroupId) +
          '/events',
        {
          headers: {
            Accept: 'text/event-stream',
            ...(cfg.bootToken.trim() ? { 'X-Porta-Token': cfg.bootToken.trim() } : {}),
          },
          signal,
        },
      );
      if (!res.ok || !res.body) throw new Error('ARENA_SSE_UNAVAILABLE');
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const frames = buf.split('\n\n');
          buf = frames.pop() ?? '';
          for (const f of frames) {
            for (const ln of f.split('\n')) {
              if (ln.startsWith('data:')) {
                const raw = ln.slice(5).trim();
                if (raw) onEvent(JSON.parse(raw) as ArenaStreamEvent);
              }
            }
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    },
    relayCacheSavings: (days = 90): Promise<CacheSavingsSummary> =>
      cfg.mode === 'desktop'
        ? requireBridge().relayCacheSavings(days)
        : requestEnvelope<CacheSavingsSummary>(
            cfg,
            '/api/insights/cache-savings?days=' + encodeURIComponent(String(days)),
          ),
    async subscribeCanvas(
      sessionId: string,
      onEvent: (ev: CanvasStreamEvent) => void,
      signal: AbortSignal,
    ): Promise<void> {
      if (cfg.mode !== 'live' || signal.aborted) return;
      const res = await fetch(
        cfg.baseUrl.replace(/\/$/, '') +
          '/api/studio/canvas/stream?sessionId=' +
          encodeURIComponent(sessionId),
        {
          headers: {
            Accept: 'text/event-stream',
            ...(cfg.bootToken.trim() ? { 'X-Porta-Token': cfg.bootToken.trim() } : {}),
          },
          signal,
        },
      );
      if (!res.ok || !res.body) return;
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          const frames = buf.split('\n\n');
          buf = frames.pop() ?? '';
          for (const f of frames) {
            for (const ln of f.split('\n')) {
              if (ln.startsWith('data:')) {
                const raw = ln.slice(5).trim();
                if (raw) onEvent(JSON.parse(raw) as CanvasStreamEvent);
              }
            }
          }
        }
      } finally {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    },
    async bytes(sessionId: string, asset: StudioAsset, signal: AbortSignal): Promise<Blob> {
      if (!asset.byteLength || asset.byteLength > limit) throw Error('MEDIA_BYTES_LIMIT');
      let data: Uint8Array<ArrayBuffer>;
      if (cfg.mode === 'desktop') {
        const r = await requireBridge().studioBytes(sessionId, asset.id);
        signal.throwIfAborted();
        if (
          r.sha256 !== asset.sha256 ||
          r.mimeType !== asset.mimeType ||
          r.bytesBase64.length !== Math.ceil(asset.byteLength / 3) * 4
        )
          throw Error('ASSET_HASH_MISMATCH');
        const binary = atob(r.bytesBase64);
        data = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      } else {
        if (cfg.mode !== 'live') throw Error('请连接 Core');
        const res = await fetch(
          cfg.baseUrl.replace(/\/$/, '') +
            api +
            'assets/' +
            encodeURIComponent(asset.id) +
            '/bytes?' +
            q({ sessionId }),
          {
            headers: { 'X-Porta-Token': cfg.bootToken },
            redirect: 'error',
            signal,
          },
        );
        if (!res.ok || !res.body) throw Error('MEDIA_BYTES_UNAVAILABLE');
        const reader = res.body.getReader();
        try {
          if (res.headers.get('content-type')?.split(';')[0] !== asset.mimeType)
            throw Error('MEDIA_MIME_MISMATCH');
          data = new Uint8Array(asset.byteLength);
          let offset = 0;
          for (;;) {
            const r = await reader.read();
            if (r.done) break;
            if (offset + r.value.length > asset.byteLength) throw Error('MEDIA_BYTES_LIMIT');
            data.set(r.value, offset);
            offset += r.value.length;
          }
          if (offset !== asset.byteLength) throw Error('MEDIA_BYTES_LENGTH');
        } finally {
          await reader.cancel().catch(() => {});
          reader.releaseLock();
        }
      }
      const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), (v) =>
        v.toString(16).padStart(2, '0'),
      ).join('');
      if (data.length !== asset.byteLength || digest !== asset.sha256) throw Error('ASSET_HASH_MISMATCH');
      signal.throwIfAborted();
      return new Blob([data], { type: asset.mimeType });
    },
  };
}
export type StudioClient = ReturnType<typeof studioClient>;
