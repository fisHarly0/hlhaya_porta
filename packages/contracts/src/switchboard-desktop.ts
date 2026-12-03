import type {
  ChannelProbe, CustomChannelInput, EngineSettingsView,
  ProviderImportDraft,
  ProviderModel,
  RoutingGroup,
  SwitchboardCliChange,
  SwitchboardConfigPreview,
  SwitchboardState,
} from './switchboard.js';

export function gatewayTemplate(kind: 'curl' | 'env', origin: string): string {
  const url = new URL(origin);
  if (
    url.protocol !== 'http:' ||
    url.hostname !== '127.0.0.1' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  )
    throw Error('INVALID_GATEWAY_ORIGIN');
  if (kind === 'curl')
    return 'curl.exe "' + url.origin + '/v1/models" -H "Authorization: Bearer $env:PORTA_GW_TOKEN"';
  return "$env:OPENAI_BASE_URL = '" + url.origin + "/v1'\n$env:OPENAI_API_KEY = $env:PORTA_GW_TOKEN";
}

export interface SwitchboardDesktopBridge {
  engineSettings(): Promise<EngineSettingsView>;
  engineRescan(): Promise<EngineSettingsView>;
  engineSave(model: string, pickExecutable: boolean): Promise<EngineSettingsView | null>;
  customChannelSave(input: CustomChannelInput, key?: string): Promise<{channelId: string}>;
  customChannelEnabled(id: string, enabled: boolean): Promise<{channelId: string}>;
  customChannelDelete(id: string, detachGroups?: string[]): Promise<{deleted: boolean; groups: string[]}>;
  customChannelProbe(id: string): Promise<ChannelProbe>;
  switchboardCopyTemplate(kind: 'curl' | 'env'): Promise<void>;
  switchboardState(): Promise<SwitchboardState>;
  switchboardPreviewImport(raw: string): Promise<{ previewId: string; channel: ProviderImportDraft }>;
  switchboardDiscardImport(previewId: string): Promise<void>;
  switchboardConfirmImport(previewId: string): Promise<{ channelId: string; credentialRef?: string }>;
  switchboardAdd(
    input: { presetId: string; regionId?: string; channelId: string; name?: string; models?: string[] },
    key?: string,
  ): Promise<{ channelId: string; credentialRef?: string }>;
  switchboardDiscover(channelId: string): Promise<{ models: ProviderModel[] }>;
  switchboardSyncModels(): Promise<{ count: number }>;
  switchboardProbeMagpie(): Promise<{
    available: boolean;
    models: ProviderModel[];
    quotas: Array<{ providerId: string; name: string; usedPercent?: number; resetsAt?: string }>;
  }>;
  switchboardSaveGroup(group: RoutingGroup): Promise<void>;
  switchboardUnrest(channelId: string, model?: string): Promise<void>;
  switchboardRotate(): Promise<void>;
  switchboardPreviewCli(input: { changes: SwitchboardCliChange[] }): Promise<SwitchboardConfigPreview>;
  switchboardApplyCli(previewId: string): Promise<void>;
  switchboardSaveProfile(name: string): Promise<void>;
  switchboardPreviewProfile(name: string): Promise<SwitchboardConfigPreview>;
}
