export interface ExtensionTool {
  name: string;
  remoteName: string;
  summary: string;
  loadingMode: 'deferred';
  requiresApproval: boolean;
}

export interface ExtensionServerState {
  id: string;
  label: string;
  transport: 'stdio' | 'http';
  enabled: boolean;
  status: 'stopped' | 'running' | 'unavailable' | 'suspended';
  tools: ExtensionTool[];
}

export interface ExtensionState {
  workspaceId: string;
  safeMode: boolean;
  servers: ExtensionServerState[];
  skills: { name: string; summary: string; enabled: boolean }[];
}

export interface WorkspaceAociStatus {
  workspaceId: string;
  rootPath: string;
  checkedAt: string;
  status: 'ok' | 'not_indexed' | 'unavailable';
  stage?: string;
  managedFiles?: number;
  missing?: number;
  stale?: number;
  unbaselined?: number;
  orphan?: number;
  source?: 'cli-deep' | 'volumes-v1';
  errorCode?: string;
}
