import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import type {
  ChatMessage,
  CreateTurnRequest,
  EditMessageRequest,
  ForkSessionRequest,
  SwipeMessageRequest,
} from '@hlhaya-porta/contracts';
import type { RelayGateway } from '@hlhaya-porta/relay-gateway';
import type { ArenaService } from './arena-service.js';
import type { AttachmentService } from './attachment-service.js';
import type { EngineProgram } from './engine-program.js';
import type { Engines } from './engine-service.js';
import type { KnowledgeVaultService } from './knowledge-vault.js';
import { editSessionMessage, swipeSessionMessage } from './message-swipes.js';
import type { Runs } from './runs.js';
import { ApiFault, type Store } from './store.js';
import type { WorkspaceFiles } from './workspace-files.js';

type Parse = <T>(req: IncomingMessage, shape: z.ZodType<T>, maxBytes?: number) => Promise<T>;

export const depthInjectionSchema = z.strictObject({
  role: z.enum(['system', 'user', 'assistant']),
  depth: z.number().int().min(0).max(64),
  content: z.string().min(1).max(32_000),
});

export const promptContextInputSchema = z.strictObject({
  systemPrefix: z.string().max(64_000).optional(),
  depthInjections: z.array(depthInjectionSchema).max(32).optional(),
  assistantPrefill: z.string().max(16_000).optional(),
  temperature: z.number().min(0).max(2).optional(),
});

export const editMessageInputSchema = z.strictObject({
  text: z.string().trim().min(1).max(256_000),
}) satisfies z.ZodType<EditMessageRequest>;

export const swipeMessageInputSchema = z.strictObject({
  action: z.enum(['prev', 'next', 'select', 'regenerate']),
  index: z.number().int().min(0).max(19).optional(),
  model: z.string().trim().min(1).max(300).optional(),
  promptContext: promptContextInputSchema.optional(),
}) satisfies z.ZodType<SwipeMessageRequest>;

export const arenaStartInputSchema = z.strictObject({
  clientTurnId: z.uuid(),
  text: z.string().trim().min(1).max(256_000),
  models: z.array(z.string().trim().min(1).max(300)).min(2).max(3),
  preferredChannelIds: z.record(z.string().max(300), z.string().max(300)).optional(),
  enableReasoning: z.boolean().optional(),
  promptContext: promptContextInputSchema.optional(),
  enableTools: z.boolean().optional(),
});

export const arenaSelectInputSchema = z.strictObject({
  winnerMessageId: z.uuid(),
});

export async function handleSessionAndRunRoutes(opts: {
  req: IncomingMessage;
  res: ServerResponse;
  pathname: string;
  parse: Parse;
  turnInput: z.ZodType<CreateTurnRequest>;
  forkInput: z.ZodType<ForkSessionRequest>;
  store: Store;
  runs: Runs;
  arena: ArenaService;
  gateway: RelayGateway;
  systemPrefixFor?: (sessionId: string) => Promise<string | undefined>;
  hydrateMessages?: (messages: ChatMessage[]) => Promise<ChatMessage[]>;
  engines: Engines;
  files: WorkspaceFiles;
  attachments: AttachmentService;
  knowledge: KnowledgeVaultService;
  busFor: (id: string) => CapabilityBus | undefined;
  ok: (status: number, data: unknown) => void;
}): Promise<boolean> {
  const {
    req,
    res,
    pathname,
    parse,
    turnInput,
    forkInput,
    store,
    runs,
    arena,
    gateway,
    systemPrefixFor,
    hydrateMessages,
    engines,
    files,
    attachments,
    knowledge,
    busFor,
    ok,
  } = opts;
  const method = req.method;
  const [, api, resource, id, action, subId, subAction, ...extra] = pathname.split('/');
  if (api !== 'api' || !id || extra.length > 0) return false;

  if (resource === 'sessions' && action === 'arena') {
    if (!z.uuid().safeParse(id).success) throw new ApiFault(400, 'INVALID_REQUEST');
    if (method === 'GET' && !subId) {
      ok(200, arena.listSessionGroups(id));
      return true;
    }
    if (method === 'POST' && !subId) {
      const body = await parse(req, arenaStartInputSchema);
      const started = await arena.startArenaTurn({ ...body, sessionId: id });
      ok(started.deduplicated ? 200 : 201, started.group);
      return true;
    }
    if (method === 'GET' && subId && z.uuid().safeParse(subId).success && subAction === 'events') {
      arena.subscribeGroup(id, subId, req, res);
      return true;
    }
    if (method === 'POST' && subId && z.uuid().safeParse(subId).success) {
      if (subAction === 'wait') {
        await parse(req, z.strictObject({}));
        ok(200, await arena.waitForGroupCompletion(id, subId));
        return true;
      }
      if (subAction === 'cancel') {
        await parse(req, z.strictObject({}));
        ok(200, arena.cancelGroup(id, subId));
        return true;
      }
      if (subAction === 'select') {
        const body = await parse(req, arenaSelectInputSchema);
        ok(200, arena.selectArenaWinner({ sessionId: id, arenaGroupId: subId, winnerMessageId: body.winnerMessageId }));
        return true;
      }
    }
    throw new ApiFault(404, 'NOT_FOUND');
  }

  if (resource === 'sessions' && action === 'messages') {
    if (!z.uuid().safeParse(id).success || !subId || !z.uuid().safeParse(subId).success) {
      throw new ApiFault(400, 'INVALID_REQUEST');
    }
    if (method === 'POST' && subAction === 'edit') {
      const body = await parse(req, editMessageInputSchema);
      const updated = editSessionMessage(store.rawDb(), store, id, subId, body.text);
      ok(200, knowledge.hydrateDetail(updated));
      return true;
    }
    if (method === 'POST' && subAction === 'swipe') {
      const body = await parse(req, swipeMessageInputSchema);
      const updated = await swipeSessionMessage({
        db: store.rawDb(),
        store,
        gateway,
        sessionId: id,
        messageId: subId,
        req: body,
        systemPrefix: systemPrefixFor,
        hydrateMessages,
      });
      ok(200, knowledge.hydrateDetail(updated));
      return true;
    }
    throw new ApiFault(404, 'NOT_FOUND');
  }

  if (subId !== undefined) return false;

  if (resource === 'sessions') {
    if (method === 'GET' && !action) {
      ok(200, knowledge.hydrateDetail(store.detail(id)));
      return true;
    }
    if (method === 'GET' && action === 'engines') {
      ok(200, await engines.status(id));
      return true;
    }
    if (method === 'POST' && action === 'fork') {
      ok(201, knowledge.hydrateDetail(store.fork(id, await parse(req, forkInput))));
      return true;
    }
    if (method === 'POST' && action === 'turns') {
      const input = await parse(req, turnInput);
      const replay = store.replay(id, input);
      if (replay) {
        ok(200, replay);
        return true;
      }
      if (arena.hasActiveSessionArena(id)) {
        throw new ApiFault(409, 'SESSION_BUSY');
      }
      let program: EngineProgram | undefined;
      if (input.engine === 'codex-app-server') {
        if (
          input.selections?.length ||
          input.gitContexts?.length ||
          input.images?.length ||
          input.documents?.length ||
          input.useKnowledgeVault ||
          input.promptContext ||
          input.preferredChannelId
        ) {
          throw new ApiFault(400, 'ENGINE_OPTION_CONFLICT');
        }
        program = await engines.preflight(id, input);
      } else if (input.billingFingerprint) {
        throw new ApiFault(400, 'ENGINE_OPTION_CONFLICT');
      }

      const evParts: string[] = [];
      if (input.selections?.length) evParts.push(await files.selected(busFor(id), input.selections));
      if (input.gitContexts?.length) evParts.push(await files.gitContextEvidence(busFor(id), input.gitContexts));
      const docEv = await attachments.verifyAndBuildDocEvidence(input.images, input.documents);
      if (docEv) evParts.push(docEv);

      const rag = input.useKnowledgeVault ? await knowledge.retrieveForTurn(id, input.text) : undefined;
      if (rag) evParts.push(rag.evidence);

      const evidence = evParts.length ? evParts.join('\n\n') : undefined;
      const result = store.accept(id, input, false, evidence);
      if (!result.deduplicated) {
        if (rag) knowledge.saveMessageCitations(result.run.assistantMessageId, id, rag.hits);
        runs.start(result.run, input, program);
      }
      ok(result.deduplicated ? 200 : 201, result);
      return true;
    }
  }

  if (resource === 'runs') {
    if (method === 'GET' && !action) {
      ok(200, store.run(id));
      return true;
    }
    if (method === 'GET' && action === 'events') {
      runs.subscribe(id, res);
      return true;
    }
    if (method === 'POST' && action === 'cancel') {
      ok(200, runs.cancel(id));
      return true;
    }
  }
  return false;
}
