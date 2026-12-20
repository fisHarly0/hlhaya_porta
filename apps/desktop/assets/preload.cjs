const { contextBridge, ipcRenderer } = require('electron');
const bindings = {
  plaza: 'plaza',
  personal: 'personal',
  desktopUpdate: 'desktopUpdate',
  mcpLaunch: 'mcpLaunch',
  copyMcpConfig: 'copyMcpConfig',
  switchBudget: 'switchBudget',
  switchBudgetChange: 'switchBudgetChange',
  switchBundleExport: 'switchBundleExport',
  switchBundlePreview: 'switchBundlePreview',
  switchBundleApply: 'switchBundleApply',
  engineSettings: 'engineSettings',
  engineRescan: 'engineRescan',
  engineSave: 'engineSave',
  customChannelSave: 'customChannelSave',
  customChannelEnabled: 'customChannelEnabled',
  customChannelDelete: 'customChannelDelete',
  customChannelProbe: 'customChannelProbe',
  switchboardState: 'switchboardState',
  switchboardCopyTemplate: 'switchboardCopyTemplate',
  switchboardPreviewImport: 'switchboardPreviewImport',
  switchboardDiscardImport: 'switchboardDiscardImport',
  switchboardConfirmImport: 'switchboardConfirmImport',
  switchboardAdd: 'switchboardAdd',
  switchboardDiscover: 'switchboardDiscover',
  switchboardSyncModels: 'switchboardSyncModels',
  switchboardProbeMagpie: 'switchboardProbeMagpie',
  switchboardSaveGroup: 'switchboardSaveGroup',
  switchboardUnrest: 'switchboardUnrest',
  switchboardRotate: 'switchboardRotate',
  switchboardPreviewCli: 'switchboardPreviewCli',
  switchboardApplyCli: 'switchboardApplyCli',
  switchboardSaveProfile: 'switchboardSaveProfile',
  switchboardPreviewProfile: 'switchboardPreviewProfile',
  exportDiagnostics: 'exportDiagnostics',
  exportSupportBundle: 'exportSupportBundle',
  schedules: 'schedules',
  createSchedule: 'createSchedule',
  scheduleAction: 'scheduleAction',
  scheduleProposal: 'scheduleProposal',
  engineStatus: 'engineStatus',
  workspaceMemory: 'workspaceMemory',
  changeMemory: 'changeMemory',
  routingStatus: 'routingStatus',
  switchRouting: 'switchRouting',
  relayUsage: 'relayUsage',
  channelBalance: 'channelBalance',
  extensionsState: 'extensionsState',
  setExtensionSafeMode: 'setExtensionSafeMode',
  setMcpServer: 'setMcpServer',
  setWorkspaceSkill: 'setWorkspaceSkill',
  searchExtensionTools: 'searchExtensionTools',
  workspaceAoci: 'workspaceAoci',
  knowledgeState: 'knowledgeState',
  knowledgeSaveConfig: 'knowledgeSaveConfig',
  knowledgeSync: 'knowledgeSync',
  knowledgeQuery: 'knowledgeQuery',
  knowledgeImportUrl: 'knowledgeImportUrl',
  studioCatalog: 'studioCatalog',
  studioPreview: 'studioPreview',
  studioSubmit: 'studioSubmit',
  studioJobs: 'studioJobs',
  studioJob: 'studioJob',
  studioAssets: 'studioAssets',
  studioAsset: 'studioAsset',
  studioJobAction: 'studioJobAction',
  studioImport: 'studioImport',
  studioBytes: 'studioBytes',
  studioUploadMask: 'studioUploadMask',
  studioStoryboard: 'studioStoryboard',
  studioSaveStoryboard: 'studioSaveStoryboard',
  studioExportStoryboard: 'studioExportStoryboard',
  startAssetDrag: 'startAssetDrag',
  studioComfyInspect: 'studioComfyInspect',
  studioComfyPreflight: 'studioComfyPreflight',
  studioComfyFree: 'studioComfyFree',
  studioComfyInterrupt: 'studioComfyInterrupt',
  studioComfyRecipes: 'studioComfyRecipes',
  studioComfySaveRecipe: 'studioComfySaveRecipe',
  studioCanvasRead: 'studioCanvasRead',
  studioCanvasApply: 'studioCanvasApply',
  studioCanvasGenerateNode: 'studioCanvasGenerateNode',
  personaList: 'personaList',
  personaSave: 'personaSave',
  personaRemove: 'personaRemove',
  studioOmniCompile: 'studioOmniCompile',
  studioExtractTailFrame: 'studioExtractTailFrame',
  studioIngestAudio: 'studioIngestAudio',
  studioRenderTimeline: 'studioRenderTimeline',
  collaborationOverview: 'collaborationOverview',
  teamCreate: 'teamCreate',
  teamDetail: 'teamDetail',
  teamAction: 'teamAction',
  teamDelivery: 'teamDelivery',
  collaborationCatalog: 'collaborationCatalog',
  collaborationCreate: 'collaborationCreate',
  collaborationList: 'collaborationList',
  collaborationTask: 'collaborationTask',
  collaborationAction: 'collaborationAction',
  pipelineList: 'pipelineList',
  pipelineGet: 'pipelineGet',
  pipelineStart: 'pipelineStart',
  pipelineCancel: 'pipelineCancel',
  hiveList: 'hiveList',
  hiveCreate: 'hiveCreate',
  hiveGet: 'hiveGet',
  hiveDelete: 'hiveDelete',
  hiveRunRound: 'hiveRunRound',
  hiveCancelRound: 'hiveCancelRound',
  hiveCreateTask: 'hiveCreateTask',
  hiveUpdateTask: 'hiveUpdateTask',
  hiveExecuteTask: 'hiveExecuteTask',
  evalList: 'evalList',
  evalRun: 'evalRun',
  remoteBridgeState: 'remoteBridgeState',
  remoteBridgeSaveConfig: 'remoteBridgeSaveConfig',
  remoteBridgeSaveToken: 'remoteBridgeSaveToken',
  remoteBridgeCreatePairCode: 'remoteBridgeCreatePairCode',
  remoteBridgeUnpair: 'remoteBridgeUnpair',
  remoteBridgePollOnce: 'remoteBridgePollOnce',
  openQuickAsk: 'openQuickAsk',
  expandQuickAskSession: 'expandQuickAskSession',
  pickWorkspace: 'pickWorkspace',
  listWorkspaces: 'listWorkspaces',
  listDirectory: 'listDirectory',
  readText: 'readText',
  fileChanges: 'fileChanges',
  workingDiff: 'workingDiff',
  previewRestore: 'previewRestore',
  saveText: 'saveText',
  undoFile: 'undoFile',
  restoreFile: 'restoreFile',
  status: 'status',
  saveCredential: 'save',
  createSession: 'create',
  turn: 'turn',
  run: 'run',
  cancel: 'cancel',
  sessions: 'sessions',
  sessionTree: 'sessionTree',
  sessionDetail: 'sessionDetail',
  forkSession: 'forkSession',
  sessionAction: 'sessionAction',
  trashedSessions: 'trashedSessions',
  searchSessions: 'searchSessions',
  compactSession: 'compactSession',
  compareBranches: 'compareBranches',
  searchWorkspaceFiles: 'searchWorkspaceFiles',
  searchWorkspaceSymbols: 'searchWorkspaceSymbols',
  findWorkspaceReferences: 'findWorkspaceReferences',
  workspaceDiagnostics: 'workspaceDiagnostics',
  readGitContext: 'readGitContext',
  promptTemplates: 'promptTemplates',
  savePromptTemplates: 'savePromptTemplates',
  previewRewind: 'previewRewind',
  executeRewind: 'executeRewind',
  uploadChatImage: 'uploadChatImage',
  readChatImage: 'readChatImage',
  prepareChatDocument: 'prepareChatDocument',
  workspaceChecks: 'workspaceChecks',
  saveWorkspaceCheckProfile: 'saveWorkspaceCheckProfile',
  deleteWorkspaceCheckProfile: 'deleteWorkspaceCheckProfile',
  startWorkspaceCheck: 'startWorkspaceCheck',
  getWorkspaceCheckRun: 'getWorkspaceCheckRun',
  cancelWorkspaceCheckRun: 'cancelWorkspaceCheckRun',
  handoffWorkspaceCheckFailure: 'handoffWorkspaceCheckFailure',
  listQueue: 'listQueue',
  enqueue: 'enqueue',
  queueAction: 'queueAction',
  getApproval: 'getApproval',
  decideApproval: 'decideApproval',
  gitHistory: 'gitHistory',
  gitCommit: 'gitCommit',
  sessionDesignContract: 'sessionDesignContract',
  toggleSessionDesignContract: 'toggleSessionDesignContract',
  startWorkspaceTerminal: 'startWorkspaceTerminal',
  writeWorkspaceCheckStdin: 'writeWorkspaceCheckStdin',
  studioRenderHyperFrames: 'studioRenderHyperFrames',
  arenaList: 'arenaList',
  arenaStart: 'arenaStart',
  arenaWait: 'arenaWait',
  arenaSelectWinner: 'arenaSelectWinner',
  editSessionMessage: 'editSessionMessage',
  swipeSessionMessage: 'swipeSessionMessage',
  relayCacheSavings: 'relayCacheSavings',
};
const api = Object.fromEntries(
  Object.entries(bindings).map(([name, topic]) => [
    name,
    (...args) => ipcRenderer.invoke('porta:' + topic, ...args),
  ]),
);
const streams = new Map();
ipcRenderer.on('porta:stream', (_event, id, msg) => streams.get(id)?.(msg));
ipcRenderer.on('porta:activate-session', (_event, sessionId) => {
  if (typeof sessionId === 'string') {
    window.dispatchEvent(new CustomEvent('porta:activate-session', { detail: sessionId }));
  }
});
ipcRenderer.on('porta:plaza-delta', (_event, detail) => {
  if (detail && typeof detail === 'object' && typeof detail.delta === 'string') {
    window.dispatchEvent(new CustomEvent('porta:plaza-delta', { detail }));
  }
});
api.subscribeRunEvents = (runId, onEvent, status) => {
  if (typeof onEvent !== 'function') throw new TypeError('Missing event callback');
  const id = crypto.randomUUID();
  function stop() {
    if (streams.delete(id)) void ipcRenderer.invoke('porta:unsubscribe', id).catch(() => {});
  }
  streams.set(id, (msg) => {
    if (msg.kind === 'open') status?.onOpen?.(msg.sequence);
    else if (msg.kind === 'event') {
      try {
        onEvent(msg.value);
      } finally {
        void ipcRenderer.invoke('porta:ack', id, msg.value.sequence).catch(() => {});
      }
    } else if (msg.kind === 'closed') {
      streams.delete(id);
      status?.onClose?.(msg.error);
    }
  });
  void ipcRenderer.invoke('porta:subscribe', id, runId).catch(() => {
    if (streams.delete(id)) status?.onClose?.('SUBSCRIBE_FAILED');
  });
  return stop;
};
const checkStreams = new Map();
ipcRenderer.on('porta:check-stream', (_event, id, msg) => checkStreams.get(id)?.(msg));
api.subscribeCheckRunEvents = (workspaceId, runId, onEvent, onClose) => {
  if (typeof onEvent !== 'function') throw new TypeError('Missing event callback');
  const id = crypto.randomUUID();
  function stop() {
    if (checkStreams.delete(id)) void ipcRenderer.invoke('porta:checkUnsubscribe', id).catch(() => {});
  }
  checkStreams.set(id, (msg) => {
    if (msg.kind === 'event') {
      onEvent(msg.value);
    } else if (msg.kind === 'closed') {
      checkStreams.delete(id);
      onClose?.(msg.error);
    }
  });
  void ipcRenderer.invoke('porta:checkSubscribe', id, workspaceId, runId).catch(() => {
    if (checkStreams.delete(id)) onClose?.('SUBSCRIBE_FAILED');
  });
  return stop;
};
const arenaStreams = new Map();
ipcRenderer.on('porta:arena-stream', (_event, id, msg) => arenaStreams.get(id)?.(msg));
api.subscribeArenaEvents = (sessionId, arenaGroupId, onEvent, onClose) => {
  if (typeof onEvent !== 'function') throw new TypeError('Missing event callback');
  const id = crypto.randomUUID();
  function stop() {
    if (arenaStreams.delete(id)) void ipcRenderer.invoke('porta:arenaUnsubscribe', id).catch(() => {});
  }
  arenaStreams.set(id, (msg) => {
    if (msg.kind === 'event') {
      onEvent(msg.value);
    } else if (msg.kind === 'closed') {
      arenaStreams.delete(id);
      onClose?.(msg.error);
    }
  });
  void ipcRenderer.invoke('porta:arenaSubscribe', id, sessionId, arenaGroupId).catch(() => {
    if (arenaStreams.delete(id)) onClose?.('SUBSCRIBE_FAILED');
  });
  return stop;
};
contextBridge.exposeInMainWorld('porta', Object.freeze(api));
