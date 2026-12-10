import type {
  ImportKnowledgeUrlInput,
  KnowledgeQueryResult,
  KnowledgeSyncSummary,
  KnowledgeUrlImportResult,
  KnowledgeVaultState,
  PortaDesktopBridge,
  QueryKnowledgeInput,
  SaveKnowledgeConfigInput,
} from '@hlhaya-porta/contracts';
import { requestEnvelope, requireBridge, type DaemonConnectionConfig } from './daemon-client';

export function knowledgeClient(cfg: DaemonConnectionConfig) {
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
    state: (sessionId: string): Promise<KnowledgeVaultState> =>
      rpc(
        (b) => b.knowledgeState(sessionId),
        '/api/knowledge/state?sessionId=' + encodeURIComponent(sessionId),
      ),
    saveConfig: (input: SaveKnowledgeConfigInput): Promise<KnowledgeVaultState> =>
      rpc((b) => b.knowledgeSaveConfig(input), '/api/knowledge/config', input),
    sync: (sessionId: string): Promise<KnowledgeSyncSummary> =>
      rpc((b) => b.knowledgeSync(sessionId), '/api/knowledge/sync', { sessionId }),
    query: (input: QueryKnowledgeInput): Promise<KnowledgeQueryResult> =>
      rpc((b) => b.knowledgeQuery(input), '/api/knowledge/query', input),
    importUrl: (input: ImportKnowledgeUrlInput): Promise<KnowledgeUrlImportResult> =>
      rpc((b) => b.knowledgeImportUrl(input), '/api/knowledge/import-url', input),
  };
}
export type KnowledgeClient = ReturnType<typeof knowledgeClient>;
