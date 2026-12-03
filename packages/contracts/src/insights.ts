import type { MemoryItem, MemoryScope, MemoryCategory, MemoryStatus } from './memory.js';
import type { RelayAttemptTelemetry, RoutingMode, RelayProtocol } from './relay.js';
export type MemoryLock =
  | { clientProjectIsolated: true; includeGlobalUser?: false }
  | { clientProjectIsolated: false; includeGlobalUser?: boolean };
export interface MemoryView {
  sessionId: string;
  workspaceId: string;
  clientProjectIsolated: boolean;
  items: MemoryItem[];
  fileSha256: { repo?: string | null; globalUser?: string | null };
  fileErrors?: { repo?: string; globalUser?: string };
  sessions: Array<{ id: string; title: string; summary: string }>;
}
export type MemoryCommand =
  | { action: 'create'; operationId?: string; scope: MemoryScope; category: MemoryCategory; content: string }
  | { action: 'revise'; id: string; content: string }
  | { action: 'status'; id: string; status: MemoryStatus }
  | { action: 'delete'; id: string }
  | { action: 'import' | 'export'; scope: 'global-user' | 'repo'; expectedSha256?: string | null };
export type UsageRole = 'planner' | 'executor' | 'reviewer';
export interface RelayChannelStatus {
  id: string;
  name: string;
  protocol: RelayProtocol;
  enabled: boolean;
  health: 'healthy' | 'degraded' | 'open' | 'half_open';
  canReadBalance: boolean;
}
export interface RoutingView {
  mode: RoutingMode;
  channels: RelayChannelStatus[];
}
export interface UsageGroup {
  role: UsageRole;
  channelId: string;
  model: string;
  protocol: RelayAttemptTelemetry['protocol'];
  basis: string;
  attempts: number;
  unknownUsage: number;
  cacheSamples: number;
  avgTtftMs: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  cacheRatio: number | null;
}
export interface UsageReport {
  groups: UsageGroup[];
  attempts: Array<RelayAttemptTelemetry & { role: UsageRole }>;
  totalAttempts: number;
  unknownUsage: number;
}
export interface InsightsBridge {
  workspaceMemory(sessionId: string, query?: string, includeGlobalUser?: boolean): Promise<MemoryView>;
  changeMemory(sessionId: string, command: MemoryCommand): Promise<MemoryView>;
  routingStatus(): Promise<RoutingView>;
  switchRouting(mode: RoutingMode): Promise<RoutingView>;
  relayUsage(options?: {
    hours?: number;
    role?: UsageRole;
    channelId?: string;
    model?: string;
  }): Promise<UsageReport>;
  channelBalance(channelId: string): Promise<{ amount: number; currency: string }>;
}
