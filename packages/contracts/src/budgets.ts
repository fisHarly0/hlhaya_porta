import type { CustomChannelInput, RoutingGroup, SwitchboardCliChange } from './switchboard.js';

export interface ModelRate {
  channelId?: string;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite?: number;
}
export type BudgetScope = 'global' | 'channel' | 'group';
export interface BudgetLimit {
  scope: BudgetScope;
  id: string;
  limitUsd: number;
}
export interface CostSummary {
  knownUsd: number | null;
  priced: number;
  unknownUsage: number;
  partialUsage: number;
  unpriced: number;
}
export interface BudgetStatus extends BudgetLimit, CostSummary {
  state: 'ok' | 'warn' | 'hard_stop';
  passAvailable: boolean;
}
export interface BudgetView {
  day: string;
  currency: 'USD';
  rateSource: string;
  rates: ModelRate[];
  limits: BudgetStatus[];
  totals: CostSummary;
}
export type BudgetMutation =
  | { action: 'rate'; rate: ModelRate & { channelId: string } }
  | { action: 'limit'; rule: BudgetLimit }
  | { action: 'allow-once'; scope: BudgetScope; id: string; day: string; operationId: string }
  | { action: 'remove-limit'; scope: BudgetScope; id: string };

export interface ConfigBundle {
  version: 1;
  channels: Array<Omit<CustomChannelInput, 'mode'> & { enabled: boolean }>;
  groups: RoutingGroup[];
  profiles: Array<{ name: string; changes: SwitchboardCliChange[] }>;
}
export interface BundlePreview {
  previewId: string;
  channels: string[];
  groups: string[];
  profiles: string[];
  needsCredentials: string[];
  conflicts: string[];
}
export interface FinanceBridge {
  switchBudget(): Promise<BudgetView>;
  switchBudgetChange(input: BudgetMutation): Promise<BudgetView>;
  switchBundleExport(): Promise<ConfigBundle>;
  switchBundlePreview(bundle: ConfigBundle): Promise<BundlePreview>;
  switchBundleApply(previewId: string): Promise<{ imported: boolean }>;
}
