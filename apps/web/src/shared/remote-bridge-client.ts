import type {
  PortaDesktopBridge,
  RemoteBridgePairTicket,
  RemoteBridgeState,
  SaveRemoteBridgeConfigInput,
} from '@hlhaya-porta/contracts';
import { requestEnvelope, requireBridge, type DaemonConnectionConfig } from './daemon-client';

export function remoteBridgeClient(cfg: DaemonConnectionConfig) {
  function rpc<T>(bridge: (b: PortaDesktopBridge) => Promise<T>, url: string, body?: unknown): Promise<T> {
    if (cfg.mode === 'desktop') return bridge(requireBridge());
    if (cfg.mode !== 'live') throw new Error('请连接本机 Core');
    return requestEnvelope(
      cfg,
      url,
      body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) },
    );
  }

  return {
    state: (): Promise<RemoteBridgeState> =>
      rpc((b) => b.remoteBridgeState(), '/api/remote-bridge/state'),
    saveConfig: (input: SaveRemoteBridgeConfigInput): Promise<RemoteBridgeState> =>
      rpc((b) => b.remoteBridgeSaveConfig(input), '/api/remote-bridge/config', input),
    saveToken: (botToken: string): Promise<{ saved: true }> => {
      if (cfg.mode !== 'desktop') throw new Error('凭据保险库仅在桌面宿主可用');
      return requireBridge().remoteBridgeSaveToken(botToken);
    },
    createPairCode: (): Promise<RemoteBridgePairTicket> =>
      rpc((b) => b.remoteBridgeCreatePairCode(), '/api/remote-bridge/pair-code', {}),
    unpair: (): Promise<RemoteBridgeState> =>
      rpc((b) => b.remoteBridgeUnpair(), '/api/remote-bridge/unpair', {}),
    pollOnce: (): Promise<RemoteBridgeState> =>
      rpc((b) => b.remoteBridgePollOnce(), '/api/remote-bridge/poll-once', {}),
    openQuickAsk: (): Promise<void> => {
      if (cfg.mode !== 'desktop') return Promise.resolve();
      return requireBridge().openQuickAsk();
    },
    expandQuickAskSession: (sessionId: string): Promise<void> => {
      if (cfg.mode !== 'desktop') return Promise.resolve();
      return requireBridge().expandQuickAskSession(sessionId);
    },
  };
}
