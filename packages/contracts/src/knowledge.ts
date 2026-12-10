export interface KnowledgeEmbeddingOption {
  channelId: string;
  channelName: string;
  models: string[];
}

export interface KnowledgeVaultConfig {
  workspaceId: string;
  clientProjectIsolated: boolean;
  folders: string[];
  embedChannelId?: string;
  embedModel?: string;
  updatedAt: string;
}

export interface KnowledgeIndexedFile {
  relativePath: string;
  sha256: string;
  chunkCount: number;
  hasEmbedding: boolean;
  updatedAt: string;
}

export interface KnowledgeVaultState {
  config: KnowledgeVaultConfig;
  totalFiles: number;
  totalChunks: number;
  embeddedChunks: number;
  embeddingOptions: KnowledgeEmbeddingOption[];
  files: KnowledgeIndexedFile[];
}

export interface KnowledgeSyncSummary {
  workspaceId: string;
  scannedFiles: number;
  updatedFiles: number;
  unchangedFiles: number;
  removedFiles: number;
  totalFiles: number;
  totalChunks: number;
  embeddedChunks: number;
  syncedAt: string;
}

export interface KnowledgeCitation {
  chunkId: string;
  relativePath: string;
  startLine: number;
  endLine: number;
  heading: string;
  snippet: string;
  sha256: string;
  score: number;
  bm25Score: number;
  vectorScore?: number;
}

export interface KnowledgeQueryResult {
  workspaceId: string;
  clientProjectIsolated: boolean;
  modeUsed: 'hybrid' | 'bm25';
  indexStrategy?: 'exact' | 'ann-lsh' | 'bm25';
  hits: KnowledgeCitation[];
}

export interface SaveKnowledgeConfigInput {
  sessionId: string;
  folders: string[];
  embedChannelId?: string;
  embedModel?: string;
}

export interface QueryKnowledgeInput {
  sessionId: string;
  query: string;
  topK?: number;
}

export interface ImportKnowledgeUrlInput {
  sessionId: string;
  url: string;
  title?: string;
}

export interface KnowledgeUrlImportResult {
  relativePath: string;
  title: string;
  finalUrl: string;
  sha256: string;
  chunkCount: number;
  hasEmbedding: boolean;
  truncated: boolean;
  warning?: string;
}
