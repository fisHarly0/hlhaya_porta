export type ReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export interface GroupMember {
  channelId: string;
  model: string;
  effort?: ReasoningEffort;
}
export interface RoutingGroup {
  id: string;
  members: GroupMember[];
  routing: 'smart' | 'order' | 'rotate' | 'usage';
  stays: 'auto' | 'session' | 'turn' | 'off';
}
export type AffinityWhy =
  | 'first'
  | 'off'
  | 'session'
  | 'turn'
  | 'cache'
  | 'cold'
  | 'no-cache'
  | 'new-turn'
  | 'resting'
  | 'spent'
  | 'gone';
export interface Cooldown {
  channelId: string;
  model?: string;
  by: 'credit' | 'quota' | 'resets' | 'window' | 'rate' | 'budget' | 'other';
  until: number;
}

export type PresetKind = 'vendor' | 'relay' | 'local';
export interface ProviderModel {
  id: string;
  name: string;
  reasoning: boolean;
  supportedReasoningLevels: ReasoningEffort[];
}
export interface PresetEndpoints {
  chat?: string;
  responses?: string;
  anthropic?: string;
  gemini?: string;
}
export interface PresetRegion extends PresetEndpoints {
  id: string;
  name: string;
  listUrl: string;
  noList: boolean;
  models: string[];
  catalog: string[];
}
export interface ProviderPreset {
  id: string;
  name: string;
  kind: PresetKind;
  noKey: boolean;
  regionLabel: 'Region' | 'Plan';
  defaultRegionId: string;
  regions: PresetRegion[];
  headerHints: string[];
}
export interface ResolvedPreset extends Omit<PresetRegion, 'id' | 'name'> {
  id: string;
  name: string;
  regionId: string;
  regionName: string;
  kind: PresetKind;
  noKey: boolean;
  headerHints: string[];
}
export interface ProviderImportDraft extends PresetEndpoints {
  id: string;
  name: string;
  presetId?: string;
  regionId?: string;
  models: string[];
  catalog: string[];
  targetOrigins: string[];
  hasKey: boolean;
}
export type ExternalCli = 'codex' | 'claude' | 'gemini' | 'opencode' | 'continue' | 'aider';
export interface SwitchboardCliChange {
  client: ExternalCli;
  mode: 'gateway' | 'native';
  model?: string;
  effort?: ReasoningEffort;
  supportedReasoningLevels?: string[];
}
export interface SwitchboardConfigPreview {
  previewId: string;
  files: {
    client: ExternalCli;
    path: string;
    beforeSha256: string | null;
    afterSha256: string | null;
    edits: { key: string; before: string; after: string }[];
  }[];
}
export interface EngineSettingsView {
  source: 'config' | 'manual' | 'discovered' | 'none';
  model: string;
  executable?: string;
  available: boolean;
}
export interface CustomChannelInput {
  id: string;
  name: string;
  protocol: import('./relay.js').RelayProtocol;
  baseUrl: string;
  models: string[];
  modelMapping?: Record<string,string>;
  mode: 'create' | 'edit';
}
export interface ChannelProbe {
  checkedAt: string;
  connectivity: 'ok' | 'failed';
  ttftMs: number | null;
  tools: 'ok' | 'unsupported' | 'failed' | 'unknown';
  reasoning: 'ok' | 'unsupported' | 'failed' | 'unknown';
  diagnostic: string;
}
export interface SwitchboardChannel {
  managed?: boolean;
  credentialRevision?: string;
  baseUrl?: string;
  modelMapping?: Record<string,string>;
  probe?: ChannelProbe;
  id: string;
  channelId: string;
  name: string;
  enabled: boolean;
  protocol: string;
  credentialRef?: string;
  models: string[];
  modelDetails?: ProviderModel[];
  presetId?: string;
  regionId?: string;
}
export interface SwitchboardState {
  presets: ProviderPreset[];
  channels: SwitchboardChannel[];
  models: ProviderModel[];
  groups: (RoutingGroup & { supportedReasoningLevels: ReasoningEffort[] })[];
  cooldowns: Cooldown[];
  quotaWindows?: {channelId:string;model:string;spent:number;resets:number}[];
  gateway: { origin: string };
  clients: SwitchboardCliChange[];
  profiles: string[];
}
