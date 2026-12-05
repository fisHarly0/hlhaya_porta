import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import type { ComfyApiNode, ComfyLivePreviewEvent, StudioRecipeRecord } from '@hlhaya-porta/contracts';
import {
  extractComfyWorkflowFromPng,
  inferExposedFields,
  inferOutputNodeIds,
  preflightComfyWorkflow,
} from '@hlhaya-porta/media-channels';
import { ApiFault } from './store.js';
import type { StudioService } from './studio-service.js';

type Parse = <T>(req: IncomingMessage, schema: z.ZodType<T>, maxBytes?: number) => Promise<T>;

const comfyNodeSchema = z.strictObject({
  class_type: z.string().min(1).max(180),
  inputs: z.record(z.string(), z.unknown()),
  _meta: z.record(z.string(), z.unknown()).optional(),
});

const inspectInputSchema = z.strictObject({
  sessionId: z.uuid(),
  pngBase64: z.string().min(16).max(32 * 1024 * 1024).optional(),
  workflow: z.record(z.string().min(1).max(80), comfyNodeSchema).optional(),
});

const preflightInputSchema = z.strictObject({
  sessionId: z.uuid(),
  channelId: z.string().min(1).max(160).optional(),
  workflow: z.record(z.string().min(1).max(80), comfyNodeSchema),
  objectInfo: z.record(z.string(), z.unknown()).optional(),
});

const freeInputSchema = z.strictObject({
  sessionId: z.uuid(),
  channelId: z.string().min(1).max(160),
  unloadModels: z.boolean().default(true),
  freeMemory: z.boolean().default(true),
});

const interruptInputSchema = z.strictObject({
  sessionId: z.uuid(),
  channelId: z.string().min(1).max(160),
  promptId: z.string().min(1).max(192).optional(),
});

const saveRecipeInputSchema = z.strictObject({
  sessionId: z.uuid(),
  id: z.uuid().optional(),
  name: z.string().trim().min(1).max(160),
  channelId: z.string().min(1).max(160).optional(),
  workflow: z.record(z.string().min(1).max(80), comfyNodeSchema),
  outputNodes: z.array(z.string().min(1).max(80)).max(32).optional(),
});

function writeSseEvent(res: ServerResponse, ev: ComfyLivePreviewEvent) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${ev.type}\ndata: ${JSON.stringify(ev)}\n\n`);
}

export async function streamStudioJobSse(
  req: IncomingMessage,
  res: ServerResponse,
  service: StudioService,
  sessionId: string,
  jobId: string,
): Promise<void> {
  if (!z.uuid().safeParse(sessionId).success || !z.uuid().safeParse(jobId).success) {
    throw new ApiFault(400, 'INVALID_REQUEST');
  }
  const workspace = await service.key(sessionId);
  const current = service.store.job(jobId, workspace);

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  writeSseEvent(res, {
    type: 'status',
    jobId: current.id,
    remoteTaskId: current.remoteTaskId,
    status: current.status,
    progressPercent: current.progressPercent,
    snappedParamsNote: current.snappedParamsNote,
  });

  if (['completed', 'failed', 'cancelled'].includes(current.status)) {
    writeSseEvent(res, {
      type: current.status as 'completed' | 'failed' | 'cancelled',
      jobId: current.id,
      status: current.status,
      reason: current.reason,
      assetIds: current.assets.map((a) => a.id),
    });
    res.end();
    return;
  }

  await new Promise<void>((resolve) => {
    const heartbeat = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) res.write(': keepalive\n\n');
    }, 15000);

    const unsubscribe = service.subscribePreview(jobId, (ev) => {
      writeSseEvent(res, ev);
      if (ev.type === 'completed' || ev.type === 'failed' || ev.type === 'cancelled') {
        cleanup();
      }
    });

    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
      if (!res.writableEnded && !res.destroyed) res.end();
      resolve();
    };

    req.once('close', cleanup);
    res.once('close', cleanup);
  });
}

export async function studioComfyRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  service: StudioService,
  parse: Parse,
) {
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length > 5) throw new ApiFault(404, 'NOT_FOUND');
  // 兼容 /api/studio/... 与 /api/media/... 两条前缀
  const [, , resource, sub, extra] = parts;
  const method = req.method ?? 'GET';
  const sessionId = url.searchParams.get('sessionId') ?? '';

  if (resource === 'jobs' && sub && extra === 'stream' && method === 'GET') {
    await streamStudioJobSse(req, res, service, sessionId, sub);
    return undefined;
  }

  if (resource !== 'comfy') throw new ApiFault(404, 'NOT_FOUND');

  if (sub === 'inspect' && !extra && method === 'POST') {
    const body = await parse(req, inspectInputSchema, 36 * 1024 * 1024);
    await service.key(body.sessionId);
    let apiPrompt = body.workflow as Record<string, ComfyApiNode> | undefined;
    let uiWorkflow: unknown;
    if (body.pngBase64) {
      const cleaned = body.pngBase64.replace(/^data:image\/png;base64,/, '');
      const extracted = extractComfyWorkflowFromPng(Buffer.from(cleaned, 'base64'));
      apiPrompt ??= extracted.apiPrompt;
      uiWorkflow = extracted.uiWorkflow;
    }
    if (!apiPrompt) throw new ApiFault(400, 'COMFY_WORKFLOW_NOT_FOUND');
    return {
      apiPrompt,
      uiWorkflow,
      exposedFields: inferExposedFields(apiPrompt),
      outputNodeIds: inferOutputNodeIds(apiPrompt),
    };
  }

  if (sub === 'preflight' && !extra && method === 'POST') {
    const body = await parse(req, preflightInputSchema, 8 * 1024 * 1024);
    await service.key(body.sessionId);
    const objectInfo =
      (body.objectInfo as Parameters<typeof preflightComfyWorkflow>[1] | undefined) ??
      (body.channelId ? await service.drivers.comfyObjectInfo(body.channelId) : {});
    return preflightComfyWorkflow(body.workflow as Record<string, ComfyApiNode>, objectInfo);
  }

  if (sub === 'free' && !extra && method === 'POST') {
    const body = await parse(req, freeInputSchema);
    await service.key(body.sessionId);
    return service.drivers.comfyFree(body.channelId, {
      unloadModels: body.unloadModels,
      freeMemory: body.freeMemory,
    });
  }

  if (sub === 'interrupt' && !extra && method === 'POST') {
    const body = await parse(req, interruptInputSchema);
    const workspace = await service.key(body.sessionId);
    if (body.promptId) {
      const foreign = service.store
        .jobs()
        .find((j) => j.remoteTaskId === body.promptId && j.workspaceId !== workspace);
      if (foreign) throw new ApiFault(403, 'FORBIDDEN');
    }
    return service.drivers.comfyInterrupt(body.channelId, body.promptId);
  }

  if (sub === 'recipes') {
    if (!extra && method === 'GET') {
      if (!z.uuid().safeParse(sessionId).success) throw new ApiFault(400, 'INVALID_REQUEST');
      const workspace = await service.key(sessionId);
      return service.store.recipes(workspace);
    }
    if (!extra && method === 'POST') {
      const body = await parse(req, saveRecipeInputSchema, 4 * 1024 * 1024);
      const workspace = await service.key(body.sessionId);
      const workflow = body.workflow as Record<string, ComfyApiNode>;
      const outputNodes =
        body.outputNodes && body.outputNodes.length > 0
          ? body.outputNodes
          : inferOutputNodeIds(workflow);
      if (outputNodes.length === 0) throw new ApiFault(400, 'COMFY_OUTPUT_NODE_REQUIRED');
      if (!outputNodes.every((id) => Object.hasOwn(workflow, id))) {
        throw new ApiFault(400, 'INVALID_COMFY_OUTPUT_NODES');
      }
      const now = new Date().toISOString();
      const record: StudioRecipeRecord = {
        id: body.id ?? randomUUID(),
        workspaceId: workspace,
        name: body.name,
        channelId: body.channelId,
        workflow,
        exposedFields: inferExposedFields(workflow),
        outputNodes,
        createdAt: now,
        updatedAt: now,
      };
      return service.store.saveRecipe(record);
    }
    if (extra && method === 'DELETE') {
      if (!z.uuid().safeParse(sessionId).success || !z.uuid().safeParse(extra).success) {
        throw new ApiFault(400, 'INVALID_REQUEST');
      }
      const workspace = await service.key(sessionId);
      return { deleted: service.store.deleteRecipe(extra, workspace) };
    }
  }

  throw new ApiFault(404, 'NOT_FOUND');
}
