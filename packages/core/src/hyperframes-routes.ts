import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import { loadWorkspaceDesignContract } from './design-contract.js';
import { workspaceId } from './file-ledger.js';
import type { HyperFramesService } from './hyperframes-service.js';
import { ApiFault } from './store.js';
import type { StudioService } from './studio-service.js';

type Parse = <T>(req: IncomingMessage, shape: z.ZodType<T>, maxBytes?: number) => Promise<T>;

export const hyperFramesRenderInputSchema = z.strictObject({
  sessionId: z.uuid(),
  html: z.string().min(1).max(512_000),
  title: z.string().max(120).optional(),
  width: z.number().int().min(160).max(1920).optional(),
  height: z.number().int().min(120).max(1080).optional(),
  fps: z.union([z.literal(24), z.literal(30), z.literal(60)]).optional(),
  durationSec: z.number().min(0.2).max(15).optional(),
});

export const hyperFramesEncodeInputSchema = z.strictObject({
  sessionId: z.uuid(),
  html: z.string().min(1).max(512_000),
  title: z.string().max(120).optional(),
  width: z.number().int().min(160).max(1920),
  height: z.number().int().min(120).max(1080),
  fps: z.union([z.literal(24), z.literal(30), z.literal(60)]),
  durationSec: z.number().min(0.2).max(15),
  framesBase64: z.array(z.string().min(16).max(8_000_000)).min(1).max(900),
  blockedRequests: z.array(z.string().max(2048)).max(500),
});

export class DesignContractSettings {
  constructor(private readonly db: DatabaseSync) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_design_settings (
        workspace_id TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );
    `);
  }

  isEnabled(wsId: string): boolean {
    const row = this.db
      .prepare(`SELECT enabled FROM workspace_design_settings WHERE workspace_id = ?`)
      .get(wsId) as { enabled: number } | undefined;
    return row ? Boolean(row.enabled) : true;
  }

  setEnabled(wsId: string, enabled: boolean): void {
    this.db
      .prepare(
        `INSERT INTO workspace_design_settings (workspace_id, enabled, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(workspace_id) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
      )
      .run(wsId, enabled ? 1 : 0, new Date().toISOString());
  }

  async resolvePromptPrefix(bus: CapabilityBus | undefined): Promise<string | undefined> {
    if (!bus) return undefined;
    await bus.workspace.verify();
    const wsId = workspaceId(bus);
    if (!this.isEnabled(wsId)) return undefined;
    const summary = await loadWorkspaceDesignContract(bus.workspace.root);
    return summary?.promptInjectionBlock;
  }
}

export async function dispatchHyperFramesAndDesignRoutes(
  req: IncomingMessage,
  url: URL,
  parse: Parse,
  deps: {
    designSettings: DesignContractSettings;
    hyperframes: HyperFramesService;
    studio: StudioService;
    busFor: (sessionId: string) => CapabilityBus | undefined;
  },
): Promise<{ status: number; data: unknown } | null> {
  const p = url.pathname;
  const method = req.method ?? 'GET';

  const mSessionDesign = /^\/api\/sessions\/([^/]+)\/design-contract(?:\/(toggle))?$/.exec(p);
  if (mSessionDesign) {
    const sid = mSessionDesign[1]!;
    const sub = mSessionDesign[2];
    if (!z.uuid().safeParse(sid).success) throw new ApiFault(400, 'INVALID_REQUEST');
    const bus = deps.busFor(sid);
    if (!bus) {
      if (method === 'GET' && !sub) return { status: 200, data: { enabled: true, contract: null } };
      throw new ApiFault(403, 'WORKSPACE_AUTHORIZATION_REQUIRED');
    }
    await bus.workspace.verify();
    const wsId = workspaceId(bus);
    if (method === 'POST' && sub === 'toggle') {
      const body = await parse(req, z.strictObject({ enabled: z.boolean() }));
      deps.designSettings.setEnabled(wsId, body.enabled);
    } else if (method !== 'GET' || sub) {
      throw new ApiFault(404, 'NOT_FOUND');
    }
    const enabled = deps.designSettings.isEnabled(wsId);
    const contract = await loadWorkspaceDesignContract(bus.workspace.root);
    return { status: 200, data: { enabled, contract } };
  }

  if (p === '/api/studio/hyperframes/render' && method === 'POST') {
    const body = await parse(req, hyperFramesRenderInputSchema, 2 * 1024 * 1024);
    const wsId = await deps.studio.key(body.sessionId);
    const res = await deps.hyperframes.renderToMp4Chip(body, wsId);
    return { status: 201, data: res };
  }

  if (p === '/api/studio/hyperframes/encode' && method === 'POST') {
    const body = await parse(req, hyperFramesEncodeInputSchema, 64 * 1024 * 1024);
    const wsId = await deps.studio.key(body.sessionId);
    const res = await deps.hyperframes.renderToMp4Chip(
      body,
      wsId,
      async (_meta, onFramePng) => {
        for (let i = 0; i < body.framesBase64.length; i++) {
          await onFramePng(i, Buffer.from(body.framesBase64[i]!, 'base64'));
        }
        return { blockedRequests: body.blockedRequests };
      },
    );
    return { status: 201, data: res };
  }

  return null;
}
