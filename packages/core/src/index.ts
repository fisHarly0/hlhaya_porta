import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve, join, isAbsolute } from 'node:path';
import { CapabilityBus, CapabilityFault, parseDocumentBytes, type CheckProfile } from '@hlhaya-porta/capability-bus';
import { workflowRoute } from './workflow-api.js';
import { z } from 'zod';
import type {
  ApiEnvelope,
  CreateSessionRequest,
  CreateTurnRequest,
  ForkSessionRequest,
  DaemonSecurityConfig,
  DaemonRuntimeHandshake,
} from '@hlhaya-porta/contracts';
import { fetchWebPage, RelayGateway, WebFetchFault } from '@hlhaya-porta/relay-gateway';
import {
  LocalMediaAdapter,
  StudioDrivers,
  MediaFault,
  type StudioChannelConfig,
} from '@hlhaya-porta/media-channels';
import { StudioCas } from './studio-cas.js';
import { StudioService } from './studio-service.js';
import { studioRoute } from './studio-routes.js';
export { studioInput, studioActionInput, studioImportInput, studioSubmitInput } from './studio-inputs.js';
import type { MediaChannelConfig } from '@hlhaya-porta/contracts';
import { NativeService } from './native-service.js';
export { nativeSpecInput, nativeActionInput } from './native-policy.js';
export { teamSpecInput, teamActionInput } from './team-policy.js';
import { Store, ApiFault } from './store.js';
import { Runs } from './runs.js';
import { Engines } from './engine-service.js';
import { EngineSettings } from './engine-settings.js';
import type { EngineProgram } from './engine-program.js';
import { engineConfig,type EngineConfig } from './engine-rpc.js';
import { ExtensionService, extensionInputs } from './extension-service.js';
export { extensionInputs } from './extension-service.js';
import type { HostMcpConfig } from '@hlhaya-porta/capability-bus';
import { MemoryService, type TrustedMemoryPolicy } from './memory-service.js';
import { insightRoutes } from './insight-routes.js';
import { McpService } from './mcp-service.js';
import { mcpOpen, mcpCall, mcpClose } from './mcp-inputs.js';
export { memoryCommandInput, usageQueryInput } from './insight-routes.js';
import { guard, handshake } from './security.js';
import { readFileSync, realpathSync } from 'node:fs';
export { budgetMutationInput } from './model-rates.js';
export { configBundleInput } from './bundle-input.js';
export { Store } from './store.js';
export {gatewayTemplate} from '@hlhaya-porta/contracts';
export {previewProviderImport,groupSchema as switchboardGroupInput} from '@hlhaya-porta/relay-gateway';
export { workspaceKey, workspaceInputs, contextWorkspaceInputs, gitContextsInput, selectionsInput } from './file-inputs.js';
export { lifecycleInput, compactInput } from './session-workbench.js';
export { promptTemplateSchema, rewindExecuteInput } from './context-service.js';
export {
  registerCheckProfileInput,
  startTerminalCommandInput,
  writeCheckStdinInput,
} from './check-service.js';
export { storyboardExportInput, storyboardSaveInput, studioMaskUploadInput } from './studio-v2-service.js';
export { StudioCas } from './studio-cas.js';
export { StudioStore } from './studio-store.js';
export { CanvasStore, canvasApplyInputSchema, canvasOpSchema } from './canvas-store.js';
export { applyCanvasOperations, applyCanvasOperations as applyCanvasOpsPure } from './canvas-ops.js';
export { PersonaStore, savePersonaInputSchema } from './persona-store.js';
export { compileOmniPrompt } from './omni-compiler.js';
export { FfmpegService, probeMediaFile, resolveBundledFfmpeg, resolveFfmpegScratchRoot } from './ffmpeg-service.js';
export { timelineRenderInputSchema } from './timeline-routes.js';
export { loadWorkspaceDesignContract } from './design-contract.js';
export { HyperFramesService } from './hyperframes-service.js';
export { DesignContractSettings, hyperFramesRenderInputSchema } from './hyperframes-routes.js';
export { ArenaService } from './arena-service.js';
export {
  arenaSelectInputSchema,
  arenaStartInputSchema,
  editMessageInputSchema,
  promptContextInputSchema,
  swipeMessageInputSchema,
} from './turn-routes.js';
export {
  TWEAKS_SANDBOX_CSP,
  bakeTweaksValuesIntoHtml,
  extractAndInstrumentTweaksHtml,
  parseTweaksFromHtml,
  sanitizeTweaksValues,
  applyDisplayRegexRules,
  estimateLoreTokens,
  evaluateLorebook,
  isSafeLorebookRegex,
  computeDiffHunks,
  reconstructBaseFromGitPatch,
  revertSingleDiffHunk,
  type EvaluateLorebookInput,
} from '@hlhaya-porta/contracts';
import { CanvasStore } from './canvas-store.js';
import { PersonaStore } from './persona-store.js';
import { FfmpegService } from './ffmpeg-service.js';
import { dispatchPersonaAndTimelineRoutes } from './timeline-routes.js';
import { HyperFramesService } from './hyperframes-service.js';
import { DesignContractSettings } from './hyperframes-routes.js';
import { ArenaService } from './arena-service.js';
export {
  importKnowledgeUrlInput,
  queryKnowledgeInput,
  saveKnowledgeConfigInput,
  syncKnowledgeInput,
} from './knowledge-vault.js';
export { createPipelineInput, PipelineService } from './pipeline-service.js';
export {
  createHiveRoomInput,
  createHiveTaskInput,
  HiveService,
  runHiveRoundInput,
  updateHiveTaskInput,
} from './hive-service.js';
export { runEvalInput, EvalService } from './eval-service.js';
export { deriveApprovalConfirmCode, saveRemoteBridgeConfigInput, RemoteBridgeService } from './remote-bridge.js';
import { PipelineService } from './pipeline-service.js';
import { HiveService } from './hive-service.js';
import { EvalService } from './eval-service.js';
import { RemoteBridgeService } from './remote-bridge.js';
import { dispatchPhase4Routes } from './phase4-routes.js';
export { AttachmentService, uploadChatImageInput, prepareChatDocInput, chatImagesInput, chatDocsInput } from './attachment-service.js';
import { AttachmentService, chatImagesInput, chatDocsInput } from './attachment-service.js';
import { handleSessionAndRunRoutes, promptContextInputSchema } from './turn-routes.js';
import { gitContextsInput, selectionsInput } from './file-inputs.js';
import { WorkspaceFiles, workspaceId } from './workspace-files.js';
const version: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const label = z.string().trim().min(1).max(300);
const sessionInput = z.strictObject({
  title: label.optional(),
  model: label.optional(),
  workspacePath: z.string().min(1).max(4096).optional(),
}) satisfies z.ZodType<CreateSessionRequest>;
const turnInput = z.strictObject({
  clientTurnId: z.uuid(),
  text: z.string().min(1).max(256_000),
  model: label.optional(),
  preferredChannelId: label.optional(),
  enableReasoning: z.boolean().optional(),
  selections: selectionsInput.optional(),
  gitContexts: gitContextsInput.optional(),
  images: chatImagesInput.optional(),
  documents: chatDocsInput.optional(),
  useKnowledgeVault: z.boolean().optional(),
  promptContext: promptContextInputSchema.optional(),
  engine:z.enum(['porta-native','codex-app-server']).optional(),
  billingFingerprint:z.string().regex(/^[a-f0-9]{64}$/).optional(),
  maxSteps: z.number().int().min(1).max(40).optional(),
}) satisfies z.ZodType<CreateTurnRequest>;
const forkInput = z.strictObject({
  fromMessageId: z.uuid(),
  title: label.optional(),
}) satisfies z.ZodType<ForkSessionRequest>;

async function parse<T>(req: IncomingMessage, shape: z.ZodType<T>, maxBytes = 1024 * 1024) {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const part of req) {
    size += part.length;
    if (size > maxBytes) throw new ApiFault(413, 'BODY_TOO_LARGE');
    chunks.push(part);
  }
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  } catch {
    throw new ApiFault(400, 'INVALID_JSON');
  }
  const parsed = shape.safeParse(body);
  if (!parsed.success) throw new ApiFault(400, 'INVALID_REQUEST');
  return parsed.data;
}
function json<T>(res: ServerResponse, status: number, value: ApiEnvelope<T>) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(value));
}
export interface DaemonOptions extends Partial<Omit<DaemonSecurityConfig, 'host'>> {
  databaseFile: string;
  codexEngine?: EngineConfig;
  engineFixture?: string;
  gateway: RelayGateway;
  switchboard?:import('./switchboard.js').SwitchOptions;
  defaultModel?: string;
  busyTimeoutMs?: number;
  trustedRoots?: string[];
  checkProfiles?: CheckProfile[];
  mcpServers?: HostMcpConfig[];
  aociExecutable?: string;
  workspacePolicies?: TrustedMemoryPolicy[];
  userMemoryDirectory?: string;
  mediaChannels?: StudioChannelConfig[];
  mediaDirectory?: string;
  mediaCredential?: (ref: string) => Promise<string | undefined>;
  allowLoopbackWebFetch?: boolean;
}
export async function startDaemon(options: DaemonOptions) {
  const token =
    options.bootToken ?? process.env.HLHAYA_PORTA_BOOT_TOKEN ?? randomBytes(32).toString('base64url');
  if (!token) throw new Error('Empty boot token');
  const extensionConfigs = extensionInputs.servers.parse(options.mcpServers ?? []);
  const aociProgram = extensionInputs.aociExecutable.optional().parse(options.aociExecutable);
  await mkdir(dirname(options.databaseFile), { recursive: true });
  const buses = new Map<string, CapabilityBus>();
  const foldedNames = new Set<string>();
  let files: WorkspaceFiles;
  const activeFileRequests = new Set<Promise<unknown>>();
  async function registerWorkspace(root: string) {
    const bus = await CapabilityBus.open(
      root,
      join(dirname(options.databaseFile), 'snapshots'),
      options.checkProfiles,
    );
    const canonical = resolve(bus.workspace.root);
    const existing = buses.get(canonical);
    const current = existing && workspaceId(existing) === workspaceId(bus) ? existing : bus;
    if (existing && existing !== current) {
      for (const [name, granted] of buses) if (granted === existing) buses.delete(name);
      files.unregister(existing);
    }
    buses.set(canonical, current);
    buses.set(resolve(root), current);
    foldedNames.add(canonical.toLowerCase());
    foldedNames.add(resolve(root).toLowerCase());
    files?.register(current);
    return bus.workspace.root;
  }
  for (const root of options.trustedRoots ?? []) await registerWorkspace(root);
  const nativeMedia = new LocalMediaAdapter(
    (options.mediaChannels ?? []).filter((c) => c.driver === 'local-mock') as MediaChannelConfig[],
  );
  const studioDrivers = new StudioDrivers(
    (options.mediaChannels ?? []).filter((c) => c.driver !== 'local-mock'),
    options.mediaCredential ?? (async () => undefined),
  );
  const cas = await StudioCas.open(options.mediaDirectory ?? join(dirname(options.databaseFile), 'media'));
  const attachments = new AttachmentService(cas);
  const store = new Store(options.databaseFile, options.busyTimeoutMs);
  options.gateway.budget = store.budgets;
  files = new WorkspaceFiles(store);
  for (const bus of buses.values()) files.register(bus);
  const authorized = (root?: string) => {
    if (!root || !isAbsolute(root)) return;
    const path = resolve(root);
    const exact = buses.get(path);
    if (exact || process.platform !== 'win32' || !foldedNames.has(path.toLowerCase())) return exact;
    // 普通 NTFS 卷的大小写别名由文件系统确认。大小写敏感目录里的同名兄弟仓仍有各自授权。
    try {
      return buses.get(realpathSync.native(path));
    } catch {
      return undefined;
    }
  };
  const busFor = (id: string) => {
    const session = store.session(id);
    const bus = authorized(session.workspacePath);
    if (!bus) return;
    const key = workspaceId(bus);
    if (session.workspaceId && session.workspaceId !== key) return;
    if (!session.workspaceId) store.bindWorkspace(id, key);
    extensions.attach(bus);
    bus.attachWebFetcher(async (input, sig) => {
      try {
        const fetched = await fetchWebPage(input.url, {
          maxChars: input.maxChars,
          signal: sig,
          allowLoopbackForTests: Boolean(options.allowLoopbackWebFetch),
        });
        if (fetched.rawPdfBytes) {
          const parsed = parseDocumentBytes(`${fetched.title || 'remote'}.pdf`, fetched.rawPdfBytes, {
            maxChars: input.maxChars,
          });
          return {
            finalUrl: fetched.finalUrl,
            title: parsed.title || fetched.title,
            contentType: fetched.contentType,
            markdown: parsed.markdown || parsed.warning || '',
            bytesRead: fetched.bytesRead,
            truncated: fetched.truncated || parsed.truncated,
            ...(parsed.warning ? { warning: parsed.warning } : {}),
          };
        }
        return fetched;
      } catch (err) {
        if (err instanceof WebFetchFault) {
          throw new CapabilityFault(err.code, err.message);
        }
        throw err;
      }
    });
    return bus;
  };
  const memory = await MemoryService.open(
    store.memories,
    busFor,
    options.workspacePolicies ?? [],
    options.userMemoryDirectory ?? dirname(options.databaseFile),
  ).catch((e) => {
    store.close();
    throw e;
  });
  const extensions = new ExtensionService(store.extensionSettings, busFor, extensionConfigs, aociProgram);
  const insights = insightRoutes(memory, store.usage, options.gateway);
  const engineSettings = new EngineSettings(engineConfig.optional().parse(options.codexEngine), store, () => buses.keys());
  const engines = new Engines(engineSettings, store, busFor, options.engineFixture);
  const designSettings = new DesignContractSettings(store.rawDb());
  const systemPrefixFor = async (id: string) => {
    const parts = (await Promise.all([memory.prefix(id), designSettings.resolvePromptPrefix(busFor(id))])).filter(Boolean);
    return parts.length ? parts.join('\n\n') : undefined;
  };
  const runs = new Runs(store, options.gateway, busFor, systemPrefixFor, engines, (m) => attachments.hydrateMessages(m));
  const arena = new ArenaService(
    store.rawDb(),
    store,
    options.gateway,
    systemPrefixFor,
    (m) => attachments.hydrateMessages(m),
    (sid) => runs.pump(sid),
    busFor,
  );
  const studio = new StudioService(
    store.studio,
    cas,
    studioDrivers,
    busFor,
    new Map(options.mediaChannels?.map((c) => [c.id, c.pollIntervalMs ?? 1000])),
  );
  let native: NativeService;
  try {
    native = new NativeService(store.native, options.gateway, nativeMedia, busFor, (t, role) =>
      store.log(t, role),
      engines);
  } catch (e) {
    await Promise.all([studio.close(), extensions.close()]);
    store.close();
    throw e;
  }
  let switchboard:Awaited<ReturnType<Store['openSwitchboard']>>|undefined;
  const schedules=store.schedules(busFor,options.gateway,aociProgram);
  const contextSvc=store.context(busFor);
  const knowledge = store.knowledge(busFor, memory, options.gateway, {
    allowLoopbackWebFetch: options.allowLoopbackWebFetch,
    isSafeMode: () => store.extensionSettings.safe(),
  });
  const pipelines=new PipelineService(store.rawDb(),store,options.gateway,files.checks,busFor);
  const hive=new HiveService(store.rawDb(),store,options.gateway);
  const evals=new EvalService(store.rawDb(),store,options.gateway);
  const remoteBridge=new RemoteBridgeService(store.rawDb(),store,runs,busFor,async()=>
    (await options.mediaCredential?.('remote-bridge/bot'))??process.env.HLHAYA_PORTA_CREDENTIAL_REMOTE_BRIDGE_BOT);
  const canvasStore = new CanvasStore(store.rawDb());
  const personas = new PersonaStore(store.rawDb(), store.studio);
  const ffmpeg = new FfmpegService(store.studio, cas);
  const hyperframes = new HyperFramesService(store.studio, cas);
  const mcp=new McpService({store,gateway:options.gateway,memory,schedules,authorized,
    canvas:canvasStore,switchboard:()=>switchboard,program:aociProgram,token});
  const diagnostics=store.diagnostics(options.gateway,version,busFor,aociProgram);
  let port = 0,
    closing = false;
  let cleanHandshake: (() => Promise<void>) | undefined;
  const server = createServer(async (req, res) => {
    try {
      if (closing) throw new ApiFault(503, 'SHUTTING_DOWN');
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      // 当前 API 无查询参数。拒绝把令牌混入 URL，即使调用方同时发送了合法鉴权头。
      if (
        [...url.searchParams.keys()].some((k) =>
          ['token', 'boottoken', 'boot_token', 'x-porta-token', 'access_token', 'authorization'].includes(
            k.toLowerCase(),
          ),
        )
      )
        throw new ApiFault(403, 'FORBIDDEN');
      const p = url.pathname,
        method = req.method;
      const hosts = options.allowedHosts?.map((h) => h.toLowerCase()) ?? [
        '127.0.0.1:' + port,
        'localhost:' + port,
      ];
      guard(req, res, p, token, hosts, options.allowedOrigins ?? ['http://127.0.0.1:' + port, 'app://porta']);
      if (res.writableEnded) return;
      const ok = (status: number, data: unknown) => json(res, status, { ok: true, data });
      if (method === 'GET' && p === '/health') return ok(200, { status: 'ok', version });
      if (method === 'GET' && p === '/api/activity') return ok(200, { state: store.trayActivity() });
      if (p === '/api/engine/settings' && method === 'GET') return ok(200, engineSettings.view());
      if (p === '/api/engine/settings' && method === 'POST')
        return ok(200, engineSettings.saveModel(await parse(req, z.unknown())));
      if (p === '/api/engine/rescan' && method === 'POST') {
        await parse(req, z.strictObject({}));
        return ok(200, engineSettings.rescan());
      }
      if (p.startsWith('/api/mcp/')) {
        if (method!=='POST'||url.search) throw new ApiFault(400,'INVALID_REQUEST');
        const disconnected = new AbortController();
        const onClose = () => disconnected.abort();
        res.once('close', onClose);
        const task = p==='/api/mcp/open' ? parse(req,mcpOpen).then(v=>mcp.open(v,disconnected.signal))
          : p==='/api/mcp/call' ? parse(req,mcpCall).then(v=>mcp.call(v,disconnected.signal))
          : p==='/api/mcp/close' ? parse(req,mcpClose).then(v=>mcp.release(v.bindingId)) : undefined;
        if (!task) throw new ApiFault(404,'NOT_FOUND');
        activeFileRequests.add(task);
        try {return ok(200,await task);}
        finally {res.off('close',onClose);activeFileRequests.delete(task);}
      }
      if(p==='/api/diagnostics' && method==='GET'){
        const task=diagnostics.snapshot(url);activeFileRequests.add(task);
        try{return ok(200,await task);}finally{activeFileRequests.delete(task);}
      }
      if(p==='/api/schedules'||p.startsWith('/api/schedules/')){
        const task=schedules.route(req,url,parse);activeFileRequests.add(task);
        try{return ok(200,await task);}finally{activeFileRequests.delete(task);}
      }
      if (p.startsWith('/api/switchboard/') && switchboard) {
        if (method==='GET' && p==='/api/switchboard/state')return ok(200,switchboard.state());
        if (method==='POST'){
          const svc=switchboard;
          const task=parse(req,z.unknown()).then(body=>svc.action(p.slice('/api/switchboard/'.length),body));
          activeFileRequests.add(task);try{return ok(200,await task);}finally{activeFileRequests.delete(task);}
        }
        throw new ApiFault(404,'NOT_FOUND');
      }
      if (p === '/api/personas' || p.startsWith('/api/personas/') || p.startsWith('/api/studio/') || p.includes('/design-contract')) {
        const ctl029 = new AbortController();
        const abort029 = () => ctl029.abort();
        res.once('close', abort029);
        const task029 = dispatchPersonaAndTimelineRoutes(
          req, res, url, parse, { personas, ffmpeg, studio, memory, busFor, designSettings, hyperframes }, ctl029.signal,
        );
        activeFileRequests.add(task029);
        const p029 = await task029.finally(() => { res.off('close', abort029); activeFileRequests.delete(task029); });
        if (p029 === 'handled') return;
        if (p029) return ok(p029.status, p029.data);
      }
      if (p.startsWith('/api/media/') || p.startsWith('/api/studio/')) {
        const task = studioRoute(req, res, url, studio, parse, canvasStore);
        activeFileRequests.add(task);
        try {
          const data = await task;
          if (!res.writableEnded && !res.headersSent) ok(200, data);
          return;
        } finally {
          activeFileRequests.delete(task);
        }
      }
      if (p.startsWith('/api/insights/')) {
        const task = insights(req, url, parse);
        activeFileRequests.add(task);
        try {
          return ok(200, await task);
        } finally {
          activeFileRequests.delete(task);
        }
      }
      if (/^\/api\/sessions\/[^/]+\/extensions(?:\/|$)/.test(p)) {
        const task = extensions.route(req, url, parse);
        activeFileRequests.add(task);
        try {
          return ok(200, await task);
        } finally {
          activeFileRequests.delete(task);
        }
      }
      if (p.startsWith('/api/collaboration/')) {
        const task = native.route(req, url, parse);
        activeFileRequests.add(task);
        try {
          return ok(200, await task);
        } finally {
          activeFileRequests.delete(task);
        }
      }
      const wb = await store.workbench.route(req, url, parse);
      if (wb) return ok(wb.status, wb.data);
      const acP4 = new AbortController();
      const abortP4 = () => acP4.abort();
      res.once('close', abortP4);
      let p4;
      try {
        p4 = await dispatchPhase4Routes({
          req,
          url,
          parse,
          activeFileRequests,
          knowledge,
          attachments,
          contextSvc,
          pipelines,
          hive,
          evals,
          remoteBridge,
          signal: acP4.signal,
        });
      } finally {
        res.removeListener('close', abortP4);
      }
      if (p4) return ok(p4.status, p4.data);
      if (p === '/api/sessions') {
        if (method === 'GET') return ok(200, store.sessions());
        if (method === 'POST') {
          const input = await parse(req, sessionInput);
          const bus = authorized(input.workspacePath);
          if (bus) await bus.workspace.verify();
          return ok(
            201,
            store.create(
              input.title ?? '新会话',
              input.model ?? options.defaultModel ?? 'default',
              bus?.workspace.root ?? input.workspacePath,
              bus && workspaceId(bus),
            ),
          );
        }
      }
      if (method === 'GET' && p === '/api/sessions/tree') return ok(200, store.tree());
      if (await handleSessionAndRunRoutes({ req, res, pathname: p, parse, turnInput, forkInput, store, runs, arena, gateway: options.gateway, systemPrefixFor, hydrateMessages: (m) => attachments.hydrateMessages(m), engines, files, attachments, knowledge, busFor, ok })) return;
      if (method === 'GET') {
        const checkEvents = /^\/api\/workspaces\/([^/]+)\/checks\/runs\/([^/]+)\/events$/.exec(p);
        if (checkEvents) {
          files.checks.streamRunEvents(
            decodeURIComponent(checkEvents[1]!),
            decodeURIComponent(checkEvents[2]!),
            req,
            res,
          );
          return;
        }
      }
      if (p === '/api/workspaces' || p.startsWith('/api/workspaces/')) {
        const ac = new AbortController();
        const abortRoute = () => ac.abort();
        res.once('close', abortRoute);
        const task = files.route(req, url, parse, ac.signal);
        activeFileRequests.add(task);
        try {
          const result = await task;
          if (result) return ok(result.status, result.data);
        } finally {
          res.removeListener('close', abortRoute);
          activeFileRequests.delete(task);
        }
      }
      const workflow = await workflowRoute(req, url, store, runs, busFor, parse);
      if (workflow) return ok(workflow.status, workflow.data);
      throw new ApiFault(404, 'NOT_FOUND');
    } catch (e) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const busy = (e as { errcode?: number })?.errcode === 5;
      const fault =
        e instanceof MediaFault
          ? new ApiFault(400, e.code)
          : e instanceof CapabilityFault
            ? new ApiFault(
                ['STALE_CURSOR', 'PREIMAGE_CONFLICT', 'WRITE_BUSY'].includes(e.code) ? 409 : 400,
                e.code,
              )
            : e instanceof ApiFault
              ? e
              : new ApiFault(busy ? 503 : 500, busy ? 'STORAGE_BUSY' : 'INTERNAL_ERROR');
      json(res, fault.status, {
        ok: false,
        error: { code: fault.code, message: fault.code, retryable: fault.status === 503 },
      });
    }
  });
  try {
    if(options.switchboard)switchboard=await store.openSwitchboard(dirname(options.databaseFile),options.gateway,options.switchboard);
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(options.port ?? 0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected loopback TCP');
    port = address.port;
    const info: DaemonRuntimeHandshake = {
      pid: process.pid,
      host: '127.0.0.1',
      port,
      bootToken: token,
      version,
      startedAt: new Date().toISOString(),
    };
    if (options.runtimeHandshakeFile) cleanHandshake = await handshake(options.runtimeHandshakeFile, info);
    let closeTask: Promise<void> | undefined;
    function close() {
      return (closeTask ??= (async () => {
        closing = true;
        mcp.close();
        diagnostics.close();
        const stopped = new Promise<void>((resolve) => server.close(() => resolve()));
        try {
          await Promise.all([files.close(),schedules.close(),switchboard?.close(),native.close(),pipelines.close(),hive.close(),remoteBridge.close(), runs.close(), arena.close(), studio.close(), extensions.close()]);
        } finally {
          server.closeAllConnections();
          await stopped;
          // 请求方断线后仍要完成已经授权的文件写入与收据，随后才关闭 SQLite。
          await Promise.allSettled(activeFileRequests);
          try {
            await cleanHandshake?.();
          } finally {
            store.close();
          }
        }
      })());
    }
    return { port, url: 'http://127.0.0.1:' + port, close, registerWorkspace,
      enginePick: (model: string, executable: string) => engineSettings.pick(model, executable) };
  } catch (e) {
    diagnostics.close();
    server.closeAllConnections();
    server.close();
    await Promise.all([files.close(),schedules.close(),switchboard?.close(),studio.close(), extensions.close(), native.close(), pipelines.close(), hive.close(), remoteBridge.close(), runs.close(), arena.close()]);
    store.close();
    throw e;
  }
}
