import type { MemoryCommand, PortaDesktopBridge, RoutingMode } from '@hlhaya-porta/contracts';
import { requestEnvelope, requireBridge, type DaemonConnectionConfig } from './daemon-client';
type UsageOptions = NonNullable<Parameters<PortaDesktopBridge['relayUsage']>[0]>;
export function insightsClient(cfg: DaemonConnectionConfig) {
  function rpc<T>(bridge: (b: PortaDesktopBridge) => Promise<T>, url: string, body?: unknown): Promise<T> {
    if (cfg.mode === 'desktop') return bridge(requireBridge());
    if (cfg.mode !== 'live') throw Error('请连接本机 Core');
    return requestEnvelope(
      cfg,
      url,
      body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) },
    );
  }
  const insights = '/api/insights/',
    ext = (s: string) => '/api/sessions/' + encodeURIComponent(s) + '/extensions';
  return {
    memory: (sessionId: string, query?: string, includeGlobalUser?: boolean) => {
      const p = new URLSearchParams({ sessionId });
      if (query) p.set('query', query);
      if (includeGlobalUser !== undefined) p.set('includeGlobalUser', String(includeGlobalUser));
      return rpc((b) => b.workspaceMemory(sessionId, query, includeGlobalUser), insights + 'memory?' + p);
    },
    changeMemory: (sessionId: string, command: MemoryCommand) =>
      rpc((b) => b.changeMemory(sessionId, command), insights + 'memory', { sessionId, command }),
    routing: () => rpc((b) => b.routingStatus(), insights + 'routing'),
    mode: (mode: RoutingMode) => rpc((b) => b.switchRouting(mode), insights + 'routing', { mode }),
    usage: (options: UsageOptions = {}) => {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(options)) if (v !== undefined) p.set(k, String(v));
      return rpc((b) => b.relayUsage(options), insights + 'usage?' + p);
    },
    balance: (channelId: string) =>
      rpc((b) => b.channelBalance(channelId), insights + 'balance', { channelId }),
    extensions: (s: string) => rpc((b) => b.extensionsState(s), ext(s)),
    safeMode: (s: string, enabled: boolean) =>
      rpc((b) => b.setExtensionSafeMode(s, enabled), ext(s) + '/safe-mode', { enabled }),
    server: (s: string, id: string, enabled: boolean) =>
      rpc((b) => b.setMcpServer(s, id, enabled), ext(s) + '/servers/' + encodeURIComponent(id), { enabled }),
    skill: (s: string, name: string, enabled: boolean) =>
      rpc((b) => b.setWorkspaceSkill(s, name, enabled), ext(s) + '/skills/' + encodeURIComponent(name), {
        enabled,
      }),
    tools: (s: string, query: string) =>
      rpc((b) => b.searchExtensionTools(s, query), ext(s) + '/search', { query }),
    aoci: (s: string) => rpc((b) => b.workspaceAoci(s), ext(s) + '/aoci'),
  };
}
export type InsightsClient = ReturnType<typeof insightsClient>;
