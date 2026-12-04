export interface RemoteBridgeAuditEntry {
  id: number;
  at: string;
  event: string;
  chatId?: string;
  detail: string;
}

export interface RemoteBridgePairTicket {
  code: string;
  expiresAt: string;
}

export interface SaveRemoteBridgeConfigInput {
  enabled: boolean;
  apiBaseUrl: string;
  pollIntervalMs?: number;
}

export interface RemoteBridgeState {
  enabled: boolean;
  apiBaseUrl: string;
  pollIntervalMs: number;
  hasBotToken: boolean;
  pairedChatId: string | null;
  activePairTicket: RemoteBridgePairTicket | null;
  lastPolledAt?: string;
  lastError?: string;
  audit: RemoteBridgeAuditEntry[];
}
