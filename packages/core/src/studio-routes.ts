import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { studioActionInput, studioImportInput, studioInput, studioSubmitInput } from './studio-inputs.js';
import { StudioService } from './studio-service.js';
import { ApiFault } from './store.js';
type Parse = <T>(req: IncomingMessage, schema: z.ZodType<T>) => Promise<T>;
export async function studioRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  service: StudioService,
  parse: Parse,
) {
  const [, , , resource, id, op, ...extra] = url.pathname.split('/'),
    session = url.searchParams.get('sessionId') ?? '';
  if (extra.length) throw new ApiFault(404, 'NOT_FOUND');
  const post = req.method === 'POST',
    get = req.method === 'GET';
  if (!id) {
    if (resource === 'catalog' && get) return service.drivers.catalog();
    if (resource === 'preview' && post) return service.preview(await parse(req, studioInput));
    if (resource === 'import' && post) return service.importAsset(await parse(req, studioImportInput));
    if (resource === 'jobs' && post) {
      const p = await parse(req, studioSubmitInput);
      return service.submit(p.request, p.confirmation);
    }
    if ((resource === 'assets' || resource === 'jobs') && get) {
      const workspace = await service.key(session),
        kind = url.searchParams.get('kind');
      if (kind && kind !== 'image' && kind !== 'video') throw new ApiFault(400, 'INVALID_MEDIA_KIND');
      return resource === 'assets'
        ? service.store.assets(workspace).filter((a) => !kind || a.kind === kind)
        : service.store.jobs(workspace).filter((j) => !kind || j.request.kind === kind);
    }
  } else if (z.uuid().safeParse(id).success) {
    if (resource === 'jobs' && op === 'actions' && post) {
      const p = await parse(req, z.strictObject({ sessionId: z.uuid(), action: studioActionInput }));
      return service.action(p.sessionId, id, p.action);
    }
    if (resource === 'jobs' && !op && get) return service.store.job(id, await service.key(session));
    if (resource === 'assets' && get) {
      const asset = service.store.asset(id, await service.key(session));
      if (!op) return asset;
      if (op === 'bytes') {
        const bytes = await service.cas.read(asset.sha256);
        res.writeHead(200, {
          'Cache-Control': 'no-store',
          'Content-Type': asset.mimeType,
          'Content-Length': bytes.length,
          'X-Content-Type-Options': 'nosniff',
          'X-Porta-Sha256': asset.sha256,
          'Content-Security-Policy': "default-src 'none'",
        });
        res.end(bytes);
        return;
      }
    }
  }
  throw new ApiFault(404, 'NOT_FOUND');
}
