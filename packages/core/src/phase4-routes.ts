import type { IncomingMessage } from 'node:http';
import type { z } from 'zod';
import type { AttachmentService } from './attachment-service.js';
import type { ContextService } from './context-service.js';
import type { EvalService } from './eval-service.js';
import type { HiveService } from './hive-service.js';
import type { KnowledgeVaultService } from './knowledge-vault.js';
import type { PipelineService } from './pipeline-service.js';
import type { RemoteBridgeService } from './remote-bridge.js';

type Parse = <T>(req: IncomingMessage, schema: z.ZodType<T>, maxBytes?: number) => Promise<T>;

export async function dispatchPhase4Routes(opts: {
  req: IncomingMessage;
  url: URL;
  parse: Parse;
  activeFileRequests: Set<Promise<unknown>>;
  knowledge: KnowledgeVaultService;
  attachments: AttachmentService;
  contextSvc: ContextService;
  pipelines: PipelineService;
  hive: HiveService;
  evals: EvalService;
  remoteBridge: RemoteBridgeService;
  signal?: AbortSignal;
}): Promise<{ status: number; data: unknown } | undefined> {
  const { req, url, parse, activeFileRequests, knowledge, attachments, contextSvc, pipelines, hive, evals, remoteBridge, signal } =
    opts;
  const p = url.pathname;

  async function tracked<T>(task: Promise<T>): Promise<T> {
    activeFileRequests.add(task);
    try {
      return await task;
    } finally {
      activeFileRequests.delete(task);
    }
  }

  if (p.startsWith('/api/knowledge/')) {
    return { status: 200, data: await tracked(knowledge.route(req, url, parse, signal)) };
  }
  if (p.startsWith('/api/attachments/')) {
    const attRes = await attachments.route(req, url);
    if (attRes) return attRes;
  }
  if (p === '/api/templates' || p.endsWith('/rewind')) {
    const ctxRes = await tracked(contextSvc.route(req, url, parse));
    if (ctxRes) return ctxRes;
  }
  if (p.startsWith('/api/pipelines') || /^\/api\/sessions\/[^/]+\/pipelines$/.test(p)) {
    const pipeRes = await tracked(pipelines.route(req, url, parse));
    if (pipeRes) return pipeRes;
  }
  if (p.startsWith('/api/hive/')) {
    const hiveRes = await tracked(hive.route(req, url, parse));
    if (hiveRes) return hiveRes;
  }
  if (p.startsWith('/api/eval/')) {
    const evalRes = await tracked(evals.route(req, url, parse));
    if (evalRes) return evalRes;
  }
  if (p.startsWith('/api/remote-bridge/')) {
    const rbRes = await tracked(remoteBridge.route(req, url, parse));
    if (rbRes) return rbRes;
  }
  return undefined;
}
