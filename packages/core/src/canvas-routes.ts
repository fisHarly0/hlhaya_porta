import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type {
  CanvasNode,
  CanvasNodeGenerateResponse,
  CanvasOp,
  StudioRef,
  StudioRequest,
} from '@hlhaya-porta/contracts';
import { ApiFault } from './store.js';
import type { StudioService } from './studio-service.js';
import { canvasApplyInputSchema, type CanvasStore } from './canvas-store.js';
import { fitMediaNodeSize } from './canvas-ops.js';

type Parse = <T>(req: IncomingMessage, schema: z.ZodType<T>, maxBytes?: number) => Promise<T>;

const canvasGenerateInput = z.strictObject({
  sessionId: z.uuid(),
  channelId: z.string().min(1).max(160).optional(),
  model: z.string().min(1).max(200).optional(),
});

export async function executeCanvasNodeGeneration(
  studio: StudioService,
  canvasStore: CanvasStore,
  sessionId: string,
  nodeId: string,
  overrideChannelId?: string,
  overrideModel?: string,
): Promise<CanvasNodeGenerateResponse> {
  const workspaceId = await studio.key(sessionId);
  const doc = canvasStore.readCanvas(workspaceId, false);
  const genNode = doc.nodes.find((n) => n.id === nodeId);
  if (!genNode) throw new ApiFault(404, 'CANVAS_NODE_NOT_FOUND');
  if (genNode.kind !== 'generator-card') {
    throw new ApiFault(400, 'NOT_GENERATOR_NODE');
  }

  const incomingEdges = doc.edges.filter((e) => e.targetNodeId === nodeId);
  const byId = new Map(doc.nodes.map((n) => [n.id, n]));

  const promptParts: string[] = [];
  const references: StudioRef[] = [];
  let mediaKind: 'image' | 'video' =
    genNode.data.mediaKind === 'video' ? 'video' : 'image';
  let workflowTemplateId =
    typeof genNode.data.workflowTemplateId === 'string'
      ? genNode.data.workflowTemplateId
      : undefined;

  for (const edge of incomingEdges) {
    const src = byId.get(edge.sourceNodeId);
    if (!src) continue;
    if (src.kind === 'text-card' && typeof src.data.text === 'string' && src.data.text.trim()) {
      promptParts.push(src.data.text.trim());
    } else if (src.kind === 'persona-card') {
      const look = typeof src.data.visualPrompt === 'string' ? src.data.visualPrompt.trim() : '';
      if (look) promptParts.push(look);
      const refAssetId = typeof src.data.avatarAssetId === 'string' ? src.data.avatarAssetId : '';
      const refSha = typeof src.data.avatarSha256 === 'string' ? src.data.avatarSha256 : '';
      if (refAssetId && /^[a-f0-9]{64}$/.test(refSha) && references.length < 8) {
        references.push({
          assetId: refAssetId,
          role: mediaKind === 'video' && references.length === 0 ? 'first_frame' : 'subject_ref',
          expectedSha256: refSha,
        });
      }
    } else if (src.kind === 'image-card') {
      const assetId = typeof src.data.assetId === 'string' ? src.data.assetId : '';
      const sha256 = typeof src.data.sha256 === 'string' ? src.data.sha256 : '';
      if (assetId && /^[a-f0-9]{64}$/.test(sha256) && references.length < 8) {
        references.push({
          assetId,
          role: mediaKind === 'video' ? (references.length === 0 ? 'first_frame' : 'last_frame') : 'subject_ref',
          expectedSha256: sha256,
        });
      }
    } else if (src.kind === 'comfy-recipe-card' && typeof src.data.templateId === 'string') {
      workflowTemplateId = src.data.templateId;
    }
  }

  const inlinePrompt = typeof genNode.data.prompt === 'string' ? genNode.data.prompt.trim() : '';
  if (inlinePrompt) promptParts.push(inlinePrompt);
  const finalPrompt = promptParts.join('\n').trim();
  if (!finalPrompt) {
    throw new ApiFault(400, 'EMPTY_CANVAS_PROMPT');
  }

  const catalog = studio.drivers.catalog().filter((c) => c.kind === mediaKind);
  const targetChannel =
    catalog.find((c) => c.channelId === (overrideChannelId ?? genNode.data.channelId)) ?? catalog[0];
  if (!targetChannel) {
    throw new ApiFault(400, 'STUDIO_CHANNEL_MISSING');
  }
  const targetModel =
    overrideModel ??
    (typeof genNode.data.model === 'string' && genNode.data.model ? genNode.data.model : targetChannel.models[0] ?? '');

  canvasStore.applyOps(workspaceId, {
    opBatchId: `gen-start-${randomUUID()}`,
    actor: 'agent',
    ops: [
      {
        type: 'update_node_data',
        id: genNode.id,
        patch: { status: 'running', error: null },
      },
    ],
  });

  const req: StudioRequest = {
    sessionId,
    requestId: randomUUID(),
    kind: mediaKind,
    channelId: targetChannel.channelId,
    model: targetModel,
    prompt: finalPrompt,
    workflowTemplateId: workflowTemplateId ?? targetChannel.workflowTemplateIds[0],
    references,
  };

  try {
    const preview = await studio.preview(req);
    const job = await studio.submit(req, preview.confirmation);

    let finalJob = job;
    for (
      let i = 0;
      i < 60 &&
      (finalJob.status === 'queued' ||
        finalJob.status === 'submitting' ||
        finalJob.status === 'running');
      i++
    ) {
      await new Promise((r) => setTimeout(r, 120));
      finalJob = studio.store.job(job.id, workspaceId);
    }

    if (finalJob.status === 'completed' && finalJob.assets.length > 0) {
      const firstAsset = studio.store.asset(finalJob.assets[0]!.id, workspaceId);
      const recParams = firstAsset.recipe?.rawParams ?? {};
      const dims = fitMediaNodeSize(
        typeof recParams.width === 'number' ? recParams.width : undefined,
        typeof recParams.height === 'number' ? recParams.height : undefined,
      );
      const outNodeId = `node-${firstAsset.kind}-${firstAsset.id.slice(0, 8)}`;
      const latestDoc = canvasStore.readCanvas(workspaceId, false);
      const latestGen = latestDoc.nodes.find((n) => n.id === genNode.id) ?? genNode;
      const ops: CanvasOp[] = [
        {
          type: 'update_node_data',
          id: genNode.id,
          patch: { status: 'completed', lastJobId: finalJob.id, lastAssetId: firstAsset.id },
        },
      ];
      if (!latestDoc.nodes.some((n) => n.id === outNodeId)) {
        const outNode: CanvasNode = {
          id: outNodeId,
          kind: firstAsset.kind === 'video' ? 'video-card' : 'image-card',
          x: latestGen.x + latestGen.width + 56,
          y: latestGen.y,
          width: dims.width,
          height: dims.height,
          zIndex: latestDoc.nodes.reduce((m, n) => Math.max(m, n.zIndex), 0) + 1,
          label: finalPrompt.slice(0, 32),
          data: {
            assetId: firstAsset.id,
            sha256: firstAsset.sha256,
            mimeType: firstAsset.mimeType,
            prompt: finalPrompt,
          },
        };
        ops.push({ type: 'add_node', node: outNode });
        ops.push({
          type: 'connect_edge',
          edge: {
            id: `edge-${genNode.id}-${outNodeId}`,
            sourceNodeId: genNode.id,
            sourcePort: firstAsset.kind === 'video' ? 'video' : 'image',
            targetNodeId: outNodeId,
            targetPort: firstAsset.kind === 'video' ? 'video' : 'image',
          },
        });
      }
      const applied = canvasStore.applyOps(workspaceId, {
        opBatchId: `gen-done-${finalJob.id}`,
        actor: 'agent',
        ops,
      });
      return {
        jobId: finalJob.id,
        status: finalJob.status,
        outputNodeId: outNodeId,
        assetId: firstAsset.id,
        revision: applied.revision,
      };
    }

    const updated = canvasStore.applyOps(workspaceId, {
      opBatchId: `gen-state-${finalJob.id}`,
      actor: 'agent',
      ops: [
        {
          type: 'update_node_data',
          id: genNode.id,
          patch: { status: finalJob.status, lastJobId: finalJob.id, error: finalJob.reason ?? null },
        },
      ],
    });
    return {
      jobId: finalJob.id,
      status: finalJob.status,
      revision: updated.revision,
    };
  } catch (err) {
    canvasStore.applyOps(workspaceId, {
      opBatchId: `gen-err-${randomUUID()}`,
      actor: 'agent',
      ops: [
        {
          type: 'update_node_data',
          id: genNode.id,
          patch: { status: 'failed', error: err instanceof Error ? err.message : String(err) },
        },
      ],
    });
    throw err;
  }
}

export async function studioCanvasRoute(
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  studio: StudioService,
  canvasStore: CanvasStore,
  parse: Parse,
) {
  const [, , , , sub, nodeId, leaf, ...extra] = url.pathname.split('/');
  if (extra.length) throw new ApiFault(404, 'NOT_FOUND');

  const sessionId = url.searchParams.get('sessionId') ?? '';

  // GET /api/studio/canvas?sessionId=<uuid>&summaryOnly=0|1
  if (!sub && req.method === 'GET') {
    if (!z.uuid().safeParse(sessionId).success) throw new ApiFault(400, 'INVALID_REQUEST');
    const workspaceId = await studio.key(sessionId);
    const summaryOnly = url.searchParams.get('summaryOnly') === '1';
    return canvasStore.readCanvas(workspaceId, summaryOnly);
  }

  // POST /api/studio/canvas/apply
  if (sub === 'apply' && !nodeId && req.method === 'POST') {
    const body = await parse(req, canvasApplyInputSchema, 8 * 1024 * 1024);
    if (!body.sessionId) throw new ApiFault(400, 'INVALID_REQUEST');
    const workspaceId = await studio.key(body.sessionId);
    return canvasStore.applyOps(workspaceId, {
      baseRevision: body.baseRevision,
      opBatchId: body.opBatchId,
      actor: body.actor,
      ops: body.ops,
    });
  }

  // GET /api/studio/canvas/stream?sessionId=<uuid>
  if (sub === 'stream' && !nodeId && req.method === 'GET') {
    if (!z.uuid().safeParse(sessionId).success) throw new ApiFault(400, 'INVALID_REQUEST');
    const workspaceId = await studio.key(sessionId);
    const initial = canvasStore.readCanvas(workspaceId, false);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(
      `data: ${JSON.stringify({
        type: 'canvas.snapshot',
        workspaceId,
        revision: initial.revision,
        canvas: initial,
      })}\n\n`,
    );
    await new Promise<void>((resolve) => {
      const heartbeat = setInterval(() => {
        if (!res.writableEnded && !res.destroyed) res.write(': keepalive\n\n');
      }, 15000);
      const unsubscribe = canvasStore.subscribe(workspaceId, (ev) => {
        if (!res.writableEnded && !res.destroyed) {
          res.write(`data: ${JSON.stringify(ev)}\n\n`);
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
    return undefined;
  }

  // POST /api/studio/canvas/nodes/:nodeId/generate
  if (sub === 'nodes' && nodeId && leaf === 'generate' && req.method === 'POST') {
    const body = await parse(req, canvasGenerateInput);
    return executeCanvasNodeGeneration(
      studio,
      canvasStore,
      body.sessionId,
      decodeURIComponent(nodeId),
      body.channelId,
      body.model,
    );
  }

  throw new ApiFault(404, 'NOT_FOUND');
}
