import type { NativeCatalog, NativeTask, NativeTaskAction, NativeTaskSpec } from "./collaboration.js";
import type { CollaborationOverviewRow, OverviewQuery, TeamSpec, TeamCard, TeamAction } from "./team.js";
import type {
  WorkspaceDiagnosticsReport,
  WorkspaceFileBridge,
  WorkspaceReferenceMatch,
} from "./workspace-files.js";
import type {StudioAsset,StudioBytes,StudioChannel,StudioImport,StudioJob,StudioJobAction,StudioPreview,StudioQuery,StudioRequest} from "./studio.js";
import type { CanvasApplyRequest, CanvasApplyResponse, CanvasDocument, CanvasNodeGenerateResponse } from "./canvas.js";
import type {
  DesignContractSummary,
  HyperFramesRenderRequest,
  HyperFramesRenderResult,
} from "./tweaks.js";
import type {
  CreateHiveRoomInput,
  CreateHiveTaskInput,
  HiveRoom,
  RunHiveRoundInput,
  UpdateHiveTaskInput,
} from "./hive.js";
import type {
  ArenaGroupSummary,
  ArenaStreamEvent,
  ArenaTurnRequest,
  CacheSavingsSummary,
} from "./arena.js";
import type {
  ApprovalRequest,
  ConversationTreeNode,
  CreateTurnRequest,
  DaemonEvent,
  ForkSessionRequest,
  GitCommitDetail,
  GitGraphSnapshot,
  HealthStatusPayload,
  QueuedInputItem,
  RunRecord,
  SessionDetail,
  SessionSummary,
  SwipeMessageRequest,
  TurnAcceptedResponse,
} from "./index.js";

export interface ScheduleInput {
  sessionId:string;
  kind:'git'|'aoci'|'health'|'quota'|'daily'|'proposal';
  title:string;
  intervalMinutes:number;
  requestId?:string;
}
export interface ScheduleRule extends Omit<ScheduleInput,'requestId'> {
  id:string;
  paused:boolean;
  failures:number;
  nextAt:string;
  lastAt?:string;
  lastResult?:string;
}
export interface ScheduleProposal {
  id:string;
  sessionId:string;
  ruleId:string;
  title:string;
  summary?:string;
  status:'pending'|'acknowledged'|'dismissed';
  createdAt:string;
}

export type QueueEntryView = QueuedInputItem;

export type QueueOperation = "resume" | "send-now" | "remove";

export interface DesktopHostStatus {
  health: HealthStatusPayload;
  refs: string[];
  trustedRoots: string[];
}

export type RuntimeDaemonEvent = DaemonEvent;
export interface SubscriptionStatus {
  onOpen?(sequence: number): void;
  onClose?(error?: string): void;
}

import type {InsightsBridge} from './insights.js';
import type {ExtensionState,ExtensionTool,WorkspaceAociStatus} from './extensions.js';
import type { SwitchboardDesktopBridge } from './switchboard-desktop.js';
import type {
  BranchCompareView,
  CompiledOmniBundle,
  SavePersonaInput,
  StudioRef,
  TailFrameLinkRequest,
  TailFrameLinkResult,
  TimelineRenderRequest,
  TimelineRenderResult,
  UnifiedPersona,
  ChatDocAttachment,
  ChatImageAttachment,
  ChatImageBytes,
  CheckDiagnosticLocation,
  CheckFailureHandoff,
  CheckProfileSummary,
  CheckRunSnapshot,
  CheckTerminalEvent,
  CompactSessionRequest,
  CompactionRecord,
  CreatePipelineInput,
  EvalRunReport,
  ExportStoryboardInput,
  ExportStoryboardResult,
  GitContextPreview,
  GitContextTarget,
  ImportKnowledgeUrlInput,
  KnowledgeQueryResult,
  KnowledgeSyncSummary,
  KnowledgeUrlImportResult,
  KnowledgeVaultState,
  PipelineRunRecord,
  PrepareChatDocInput,
  PromptTemplateItem,
  QueryKnowledgeInput,
  RegisterCheckProfileInput,
  RemoteBridgePairTicket,
  RemoteBridgeState,
  RewindExecuteRequest,
  RewindExecuteResponse,
  RewindPreviewResponse,
  RunEvalInput,
  SaveKnowledgeConfigInput,
  SaveRemoteBridgeConfigInput,
  SaveStoryboardInput,
  SessionLifecycleCommand,
  SessionSearchHit,
  StartTerminalCommandInput,
  StoryboardProject,
  StudioMaskUploadInput,
  UploadChatImageInput,
  WorkspaceChecksState,
  WorkspaceFileMatch,
  WorkspaceSymbolMatch,
  WriteCheckStdinInput,
} from "./index.js";
import type { FinanceBridge } from './budgets.js';
import type { McpClient, McpLaunch } from './mcp-config.js';
export type PlazaCommand =
  | { action:'login' | 'logout' }
  | { action:'refresh' | 'clear' | 'cancel'; session:string }
  | { action:'ask'; session:string; groupId:number; model:string; text:string; stream?:boolean; requestId?:string };
export type PlazaStreamDelta = {
  session: string;
  requestId: string;
  delta: string;
};
export type PlazaGroup = {
  id:number; name:string; rate_multiplier:number; user_rate_multiplier?:number|null;
  models:{name:string; rate_multiplier?:number; fixed_sale_rate?:number}[];
};
export type PlazaResult =
  | { kind:'ready'; session:string; groups:PlazaGroup[]; expiresAt:number; report:PersonalReport|null }
  | { kind:'closed'; revoked?:boolean }
  | { kind:'answer'; text:string }
  | { kind:'error'; message:string; denied:boolean };

export type DesktopUpdateCommand =
  | { action: 'check' }
  | { action: 'open'; url: string }
  | { action: 'download'; url: string; expectedSha256?: string; filename?: string };

export interface DesktopUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  source: 'official' | 'github';
  downloadUrl?: string;
  releaseUrl: string;
  sha256?: string;
  sizeBytes?: number;
  publishedAt?: string;
  notes?: string;
}

export type DesktopUpdateResult =
  | { kind: 'checked'; info: DesktopUpdateInfo }
  | { kind: 'downloaded'; filePath: string; sha256: string; verified: boolean }
  | { kind: 'opened' }
  | { kind: 'error'; message: string; code?: string };

export type PersonalCommand =
  | { action: 'authorize'; key: string }
  | { action: 'logout' }
  | { action: 'refresh' | 'clear'; session: string }
  | { action: 'ask'; session: string; model: string; text: string };

export type PersonalMetric = {
  requests: number;
  tokens: number | null;
  cost: number | null;
};
export interface PersonalReport {
  unit?: 'USD' | 'CNY';
  label: string;
  balance: number | null;
  unlimited: boolean;
  days: (PersonalMetric & { date: string })[] | null;
  models: (PersonalMetric & { model: string })[];
  total: PersonalMetric | null;
  end: string;
}
export type PersonalResult =
  | { kind: 'error'; message: string; denied: boolean }
  | { kind: 'closed' }
  | { kind: 'answer'; text: string }
  | { kind: 'ready'; session: string; models: string[]; report: PersonalReport | null };

export interface PortaDesktopBridge extends WorkspaceFileBridge, InsightsBridge, SwitchboardDesktopBridge, FinanceBridge {
  plaza?(command: PlazaCommand): Promise<PlazaResult>;
  personal?(command: PersonalCommand): Promise<PersonalResult>;
  desktopUpdate?(command: DesktopUpdateCommand): Promise<DesktopUpdateResult>;
  uploadChatImage(input: UploadChatImageInput): Promise<ChatImageAttachment>;
  readChatImage(sha256: string): Promise<ChatImageBytes>;
  prepareChatDocument(input: PrepareChatDocInput): Promise<ChatDocAttachment>;
  workspaceChecks(workspaceId: string): Promise<WorkspaceChecksState>;
  saveWorkspaceCheckProfile(workspaceId: string, input: RegisterCheckProfileInput): Promise<CheckProfileSummary[]>;
  deleteWorkspaceCheckProfile(workspaceId: string, profileId: string): Promise<CheckProfileSummary[]>;
  startWorkspaceCheck(workspaceId: string, profileId: string): Promise<CheckRunSnapshot>;
  startWorkspaceTerminal(workspaceId: string, input: StartTerminalCommandInput): Promise<CheckRunSnapshot>;
  getWorkspaceCheckRun(workspaceId: string, runId: string): Promise<CheckRunSnapshot>;
  writeWorkspaceCheckStdin(workspaceId: string, runId: string, input: WriteCheckStdinInput): Promise<CheckRunSnapshot>;
  cancelWorkspaceCheckRun(workspaceId: string, runId: string): Promise<CheckRunSnapshot>;
  handoffWorkspaceCheckFailure(workspaceId: string, runId: string): Promise<CheckFailureHandoff>;
  subscribeCheckRunEvents(
    workspaceId: string,
    runId: string,
    onEvent: (ev: CheckTerminalEvent) => void,
    onClose?: (error?: string) => void,
  ): () => void;
  searchWorkspaceFiles(workspaceId: string, query: string, limit?: number): Promise<WorkspaceFileMatch[]>;
  searchWorkspaceSymbols(workspaceId: string, query: string, limit?: number): Promise<WorkspaceSymbolMatch[]>;
  findWorkspaceReferences(
    workspaceId: string,
    input: { symbol: string; subDir?: string; limit?: number },
  ): Promise<{ symbol: string; matches: WorkspaceReferenceMatch[]; truncated: boolean }>;
  workspaceDiagnostics(
    workspaceId: string,
    input?: { maxItems?: number; includeTsc?: boolean },
  ): Promise<WorkspaceDiagnosticsReport>;
  readGitContext(workspaceId: string, target: GitContextTarget): Promise<GitContextPreview>;
  promptTemplates(): Promise<PromptTemplateItem[]>;
  savePromptTemplates(items: PromptTemplateItem[]): Promise<PromptTemplateItem[]>;
  previewRewind(sessionId: string, fromMessageId: string): Promise<RewindPreviewResponse>;
  executeRewind(sessionId: string, payload: RewindExecuteRequest): Promise<RewindExecuteResponse>;
  sessionAction(sessionId: string, command: SessionLifecycleCommand): Promise<{ deleted?: boolean; session?: SessionSummary }>;
  trashedSessions(): Promise<SessionSummary[]>;
  searchSessions(query: string, limit?: number): Promise<SessionSearchHit[]>;
  compactSession(sessionId: string, payload?: CompactSessionRequest): Promise<CompactionRecord>;
  compareBranches(leftSessionId: string, rightSessionId: string): Promise<BranchCompareView>;
 mcpLaunch():Promise<McpLaunch>;
 copyMcpConfig(client:McpClient,workspacePath?:string):Promise<void>;
 extensionsState(sessionId:string):Promise<ExtensionState>;
 setExtensionSafeMode(sessionId:string,enabled:boolean):Promise<ExtensionState>;
 setMcpServer(sessionId:string,id:string,enabled:boolean):Promise<ExtensionState>;
 setWorkspaceSkill(sessionId:string,name:string,enabled:boolean):Promise<ExtensionState>;
 searchExtensionTools(sessionId:string,query:string):Promise<{tools:ExtensionTool[]}>;
 workspaceAoci(sessionId:string):Promise<WorkspaceAociStatus>;
  knowledgeState(sessionId:string):Promise<KnowledgeVaultState>;
  knowledgeSaveConfig(input:SaveKnowledgeConfigInput):Promise<KnowledgeVaultState>;
  knowledgeSync(sessionId:string):Promise<KnowledgeSyncSummary>;
  knowledgeQuery(input:QueryKnowledgeInput):Promise<KnowledgeQueryResult>;
  knowledgeImportUrl(input:ImportKnowledgeUrlInput):Promise<KnowledgeUrlImportResult>;
  studioCatalog():Promise<StudioChannel[]>;
  studioPreview(request:StudioRequest):Promise<StudioPreview>;
  studioSubmit(request:StudioRequest,confirmation?:string):Promise<StudioJob>;
  studioJobs(query:StudioQuery):Promise<StudioJob[]>;
  studioJob(sessionId:string,id:string):Promise<StudioJob>;
  studioAssets(query:StudioQuery):Promise<StudioAsset[]>;
  studioAsset(sessionId:string,id:string):Promise<StudioAsset>;
  studioJobAction(sessionId:string,id:string,action:StudioJobAction):Promise<StudioJob>;
  studioImport(input:StudioImport):Promise<StudioAsset>;
  studioBytes(sessionId:string,id:string):Promise<StudioBytes>;
  studioUploadMask(input:StudioMaskUploadInput):Promise<StudioAsset>;
  studioStoryboard(sessionId:string):Promise<StoryboardProject>;
  studioSaveStoryboard(input:SaveStoryboardInput):Promise<StoryboardProject>;
  studioExportStoryboard(input:ExportStoryboardInput):Promise<ExportStoryboardResult>;
  startAssetDrag(input:{sessionId:string;assetId:string}):Promise<{started:boolean;filePath?:string}>;
  studioComfyInspect(input:{sessionId:string;pngBase64?:string;workflow?:Record<string,unknown>}):Promise<unknown>;
  studioComfyPreflight(input:{sessionId:string;channelId?:string;workflow:Record<string,unknown>}):Promise<unknown>;
  studioComfyFree(input:{sessionId:string;channelId:string;unloadModels?:boolean;freeMemory?:boolean}):Promise<{ok:boolean}>;
  studioComfyInterrupt(input:{sessionId:string;channelId:string;promptId?:string}):Promise<{ok:boolean}>;
  studioComfyRecipes(sessionId:string):Promise<unknown[]>;
  studioComfySaveRecipe(input:{sessionId:string;id?:string;name:string;channelId?:string;workflow:Record<string,unknown>;outputNodes?:string[]}):Promise<unknown>;
  studioCanvasRead(sessionId:string,summaryOnly?:boolean):Promise<CanvasDocument>;
  studioCanvasApply(input:CanvasApplyRequest):Promise<CanvasApplyResponse>;
  studioCanvasGenerateNode(input:{sessionId:string;nodeId:string;channelId?:string;model?:string}):Promise<CanvasNodeGenerateResponse>;
  personaList(sessionId?:string):Promise<UnifiedPersona[]>;
  personaSave(input:SavePersonaInput):Promise<UnifiedPersona>;
  personaRemove(id:string,sessionId?:string):Promise<{deleted:true}>;
  studioOmniCompile(input:{sessionId:string;rawPrompt:string;mediaKind:'image'|'video';maxRefs?:number;explicitRefs?:StudioRef[]}):Promise<CompiledOmniBundle>;
  studioExtractTailFrame(input:TailFrameLinkRequest):Promise<TailFrameLinkResult & {asset:StudioAsset}>;
  studioIngestAudio(input:{sessionId:string;mimeType:string;bytesBase64:string;label?:string}):Promise<StudioAsset>;
  studioRenderTimeline(input:TimelineRenderRequest):Promise<TimelineRenderResult & {asset:StudioAsset}>;
  sessionDesignContract(sessionId:string):Promise<{enabled:boolean;contract:DesignContractSummary|null}>;
  toggleSessionDesignContract(sessionId:string,enabled:boolean):Promise<{enabled:boolean;contract:DesignContractSummary|null}>;
  studioRenderHyperFrames(input:HyperFramesRenderRequest):Promise<HyperFramesRenderResult>;
  arenaList(sessionId:string):Promise<ArenaGroupSummary[]>;
  arenaStart(input:ArenaTurnRequest):Promise<ArenaGroupSummary>;
  arenaWait(sessionId:string,arenaGroupId:string):Promise<ArenaGroupSummary>;
  arenaSelectWinner(input:{sessionId:string;arenaGroupId:string;winnerMessageId:string}):Promise<ArenaGroupSummary>;
  subscribeArenaEvents(
    sessionId: string,
    arenaGroupId: string,
    onEvent: (ev: ArenaStreamEvent) => void,
    onClose?: (error?: string) => void,
  ): () => void;
  editSessionMessage(sessionId: string, messageId: string, text: string): Promise<SessionDetail>;
  swipeSessionMessage(sessionId: string, messageId: string, payload: SwipeMessageRequest): Promise<SessionDetail>;
  relayCacheSavings(days?:number):Promise<CacheSavingsSummary>;
  collaborationOverview(query?: OverviewQuery): Promise<CollaborationOverviewRow[]>;
  teamCreate(spec: TeamSpec): Promise<TeamCard>;
  teamDetail(id: string): Promise<TeamCard>;
  teamAction(id: string, action: TeamAction): Promise<TeamCard>;
  teamDelivery(id: string, runId: string, sha?: string): Promise<GitCommitDetail>;
  collaborationCatalog(sessionId: string): Promise<NativeCatalog>;
  collaborationCreate(spec: NativeTaskSpec): Promise<NativeTask>;
  collaborationList(sessionId: string): Promise<NativeTask[]>;
  collaborationTask(id: string): Promise<NativeTask>;
  collaborationAction(id: string, action: NativeTaskAction): Promise<NativeTask>;
  pipelineList(sessionId: string): Promise<PipelineRunRecord[]>;
  pipelineGet(id: string): Promise<PipelineRunRecord>;
  pipelineStart(input: CreatePipelineInput): Promise<PipelineRunRecord>;
  pipelineCancel(id: string): Promise<PipelineRunRecord>;
  hiveList(): Promise<HiveRoom[]>;
  hiveCreate(input: CreateHiveRoomInput): Promise<HiveRoom>;
  hiveGet(roomId: string): Promise<HiveRoom>;
  hiveDelete(roomId: string): Promise<{ deleted: true }>;
  hiveRunRound(roomId: string, input: RunHiveRoundInput): Promise<HiveRoom>;
  hiveCancelRound(roomId: string): Promise<HiveRoom>;
  hiveCreateTask(roomId: string, input: CreateHiveTaskInput): Promise<HiveRoom>;
  hiveUpdateTask(roomId: string, taskId: string, input: UpdateHiveTaskInput): Promise<HiveRoom>;
  hiveExecuteTask(roomId: string, taskId: string): Promise<HiveRoom>;
  evalList(): Promise<EvalRunReport[]>;
  evalRun(input: RunEvalInput): Promise<EvalRunReport>;
  remoteBridgeState(): Promise<RemoteBridgeState>;
  remoteBridgeSaveConfig(input: SaveRemoteBridgeConfigInput): Promise<RemoteBridgeState>;
  remoteBridgeSaveToken(botToken: string): Promise<{ saved: true }>;
  remoteBridgeCreatePairCode(): Promise<RemoteBridgePairTicket>;
  remoteBridgeUnpair(): Promise<RemoteBridgeState>;
  remoteBridgePollOnce(): Promise<RemoteBridgeState>;
  openQuickAsk(): Promise<void>;
  expandQuickAskSession(sessionId: string): Promise<void>;
  pickWorkspace(): Promise<{ path: string } | null>;
  status(): Promise<DesktopHostStatus>;
  exportDiagnostics(sessionId:string,limit?:number):Promise<{saved:boolean;filename?:string}>;
  exportSupportBundle(
    sessionId?: string,
    options?: { limit?: number; maxLogBytes?: number },
  ): Promise<{ saved: boolean; filename?: string; logLines?: number }>;
  schedules(sessionId:string):Promise<{rules:ScheduleRule[];proposals:ScheduleProposal[]}>;
  createSchedule(input:ScheduleInput):Promise<ScheduleRule>;
  scheduleAction(sessionId:string,id:string,action:'pause'|'resume'|'run',requestId?:string):Promise<ScheduleRule>;
  scheduleProposal(sessionId:string,id:string,decision:'acknowledge'|'dismiss'):Promise<ScheduleProposal>;
  engineStatus(sessionId: string): Promise<{engines: Array<{
    engine: NonNullable<RunRecord['engine']>;
    available: boolean;
    version?: string;
    model?: string;
    billingLabel: string;
    billingFingerprint?: string;
    unavailableReason?: string;
  }>}>;

  saveCredential(ref: string, value: string): Promise<void>;
  createSession(title: string, options?: { model?: string; workspacePath?: string }): Promise<SessionSummary>;
  turn(
    sessionId: string,
    text: string,
    clientTurnId: string,
    options?: Omit<CreateTurnRequest,'clientTurnId'|'text'>,
  ): Promise<TurnAcceptedResponse>;
  run(id: string): Promise<RunRecord>;
  cancel(id: string): Promise<RunRecord>;

  sessions(): Promise<SessionSummary[]>;
  sessionTree(): Promise<ConversationTreeNode[]>;
  sessionDetail(id: string): Promise<SessionDetail>;
  forkSession(sessionId: string, payload: ForkSessionRequest): Promise<SessionDetail>;
  listQueue(sessionId: string): Promise<QueueEntryView[]>;
  enqueue(
    sessionId: string,
    payload: { clientTurnId: string; text: string; sendNow?: boolean; expectedRunId?: string },
  ): Promise<QueueEntryView>;
  queueAction(sessionId: string, entryId: string, action: QueueOperation, expectedRunId?:string): Promise<QueueEntryView>;
  getApproval(approvalId: string): Promise<ApprovalRequest>;
  decideApproval(approvalId: string, approve: boolean): Promise<ApprovalRequest>;
  gitHistory(sessionId: string, options?: { limit?: number; cursor?: string }): Promise<GitGraphSnapshot>;
  gitCommit(sessionId: string, sha: string): Promise<GitCommitDetail>;
  subscribeRunEvents(
    runId: string,
    onEvent: (ev: RuntimeDaemonEvent) => void,
    status?: SubscriptionStatus,
  ): () => void;
}
