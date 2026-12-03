export const reasoningLevels = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type PresetEffort = (typeof reasoningLevels)[number];
export type PresetKind = 'vendor' | 'relay' | 'local';
export interface ProviderModel {
  id: string;
  name: string;
  reasoning: boolean;
  supportedReasoningLevels: PresetEffort[];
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
export interface ModelMetadata {
  providers: Record<string, Record<string, ProviderModel>>;
}
export interface CatalogReadOptions {
  signal?: AbortSignal;
  metadata?: ModelMetadata;
  extraHeaders?: Record<string, string>;
}
export interface QuotaWindow {
  providerId: string;
  name: string;
  usedPercent?: number;
  resetsAt?: string;
}
export class PresetFault extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
export function assertPreset(value: unknown, code: string): asserts value {
  if (!value) throw new PresetFault(code);
}
export const modelIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9_./:@+~-]{0,199}$/;
