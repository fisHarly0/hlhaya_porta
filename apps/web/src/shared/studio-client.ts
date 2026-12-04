import type {
  ExportStoryboardInput,
  PortaDesktopBridge,
  SaveStoryboardInput,
  StudioAsset,
  StudioImport,
  StudioJobAction,
  StudioMaskUploadInput,
  StudioQuery,
  StudioRequest,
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
