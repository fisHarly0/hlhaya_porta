import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type {
  ImportKnowledgeUrlInput,
  QueryKnowledgeInput,
  SaveKnowledgeConfigInput,
} from '@hlhaya-porta/contracts';

export const sessionIdSchema = z.uuid();

export const saveKnowledgeConfigInput = z.strictObject({
  sessionId: sessionIdSchema,
  folders: z.array(z.string().trim().min(1).max(240)).max(16),
  embedChannelId: z.string().trim().max(120).optional(),
  embedModel: z.string().trim().max(200).optional(),
}) satisfies z.ZodType<SaveKnowledgeConfigInput>;

export const queryKnowledgeInput = z.strictObject({
  sessionId: sessionIdSchema,
  query: z.string().trim().min(1).max(1000),
  topK: z.number().int().min(1).max(20).optional(),
}) satisfies z.ZodType<QueryKnowledgeInput>;

export const syncKnowledgeInput = z.strictObject({
  sessionId: sessionIdSchema,
});

export const importKnowledgeUrlInput = z.strictObject({
  sessionId: sessionIdSchema,
  url: z.string().trim().min(8).max(2048),
  title: z.string().trim().max(160).optional(),
}) satisfies z.ZodType<ImportKnowledgeUrlInput>;

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i]!;
    const vb = b[i]!;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 1e-9 ? dot / denom : 0;
}

export function encodeVec(vec: Float32Array): Uint8Array {
  return new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength);
}

export function decodeVec(blob: unknown): Float32Array | null {
  if (!(blob instanceof Uint8Array) || blob.byteLength < 8 || blob.byteLength % 4 !== 0) return null;
  const copy = new ArrayBuffer(blob.byteLength);
  new Uint8Array(copy).set(blob);
  return new Float32Array(copy);
}

export function initKnowledgeSchema(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS knowledge_configs (
      workspace_id TEXT PRIMARY KEY,
      isolated INTEGER NOT NULL,
      folders_json TEXT NOT NULL,
      embed_channel_id TEXT,
      embed_model TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS knowledge_files (
      workspace_id TEXT NOT NULL,
      rel_path TEXT NOT NULL,
      sha256 TEXT NOT NULL,
      chunk_count INTEGER NOT NULL,
      embedded_sig TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, rel_path)
    );
    CREATE TABLE IF NOT EXISTS knowledge_chunks (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      isolated INTEGER NOT NULL,
      rel_path TEXT NOT NULL,
      start_line INTEGER NOT NULL,
      end_line INTEGER NOT NULL,
      heading TEXT NOT NULL,
      content TEXT NOT NULL,
      file_sha256 TEXT NOT NULL,
      embedding BLOB
    );
    CREATE INDEX IF NOT EXISTS idx_knowledge_chunks_ws ON knowledge_chunks(workspace_id, isolated, rel_path);
    CREATE VIRTUAL TABLE IF NOT EXISTS knowledge_fts USING fts5(
      chunk_id UNINDEXED,
      workspace_id UNINDEXED,
      raw_text UNINDEXED,
      tokens,
      tokenize = 'unicode61 tokenchars ''_.-'''
    );
    CREATE TABLE IF NOT EXISTS knowledge_ann_buckets (
      workspace_id TEXT NOT NULL,
      table_idx INTEGER NOT NULL,
      bucket_key INTEGER NOT NULL,
      chunk_id TEXT NOT NULL,
      PRIMARY KEY (workspace_id, table_idx, bucket_key, chunk_id),
      FOREIGN KEY (chunk_id) REFERENCES knowledge_chunks(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_knowledge_ann_lookup
      ON knowledge_ann_buckets(workspace_id, table_idx, bucket_key);
    CREATE INDEX IF NOT EXISTS idx_knowledge_ann_chunk
      ON knowledge_ann_buckets(workspace_id, chunk_id);
    CREATE TABLE IF NOT EXISTS message_knowledge_citations (
      message_id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      citations_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_msg_knowledge_session ON message_knowledge_citations(session_id);
  `);
}
