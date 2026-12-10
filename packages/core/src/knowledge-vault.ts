import { createHash, randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import type { z } from 'zod';
import { parseDocumentBytes, type CapabilityBus } from '@hlhaya-porta/capability-bus';
import type {
  ImportKnowledgeUrlInput,
  KnowledgeCitation,
  KnowledgeQueryResult,
  KnowledgeSyncSummary,
  KnowledgeUrlImportResult,
  KnowledgeVaultConfig,
  KnowledgeVaultState,
  QueryKnowledgeInput,
  SaveKnowledgeConfigInput,
  SessionDetail,
} from '@hlhaya-porta/contracts';
import { fetchWebPage, WebFetchFault, type RelayGateway } from '@hlhaya-porta/relay-gateway';
import {
  computeSimHashBuckets,
  expandMultiProbeBuckets,
  shouldUseAnnIndex,
} from './knowledge-ann.js';
import { chunkDocumentText, normalizeFolderInput, scanAuthorizedFolders } from './knowledge-chunker.js';
import {
  cosineSimilarity,
  decodeVec,
  encodeVec,
  importKnowledgeUrlInput,
  initKnowledgeSchema,
  queryKnowledgeInput,
  saveKnowledgeConfigInput,
  sessionIdSchema,
  syncKnowledgeInput,
} from './knowledge-schema.js';
import type { MemoryService } from './memory-service.js';
import { buildFtsMatchQuery, buildSnippet, tokenizeForFts } from './session-fts.js';
import { ApiFault } from './store.js';

export {
  importKnowledgeUrlInput,
  queryKnowledgeInput,
  saveKnowledgeConfigInput,
  syncKnowledgeInput,
} from './knowledge-schema.js';

type Parse = <T>(req: IncomingMessage, schema: z.ZodType<T>) => Promise<T>;

export interface KnowledgeServiceOptions {
  allowLoopbackWebFetch?: boolean;
  isSafeMode?: () => boolean;
}

export class KnowledgeVaultService {
  constructor(
    private readonly db: DatabaseSync,
    private readonly busFor: (sessionId: string) => CapabilityBus | undefined,
    private readonly memory: MemoryService,
    private readonly gateway: RelayGateway,
    private readonly options?: KnowledgeServiceOptions,
  ) {
    initKnowledgeSchema(this.db);
  }

  private async resolveContext(sessionId: string) {
    const bus = this.busFor(sessionId);
    if (!bus) throw new ApiFault(403, 'WORKSPACE_AUTHORIZATION_REQUIRED');
    return this.memory.boundContext(sessionId, bus);
  }

  private readConfig(workspaceId: string, isolated: boolean): KnowledgeVaultConfig {
    const row = this.db.prepare('SELECT * FROM knowledge_configs WHERE workspace_id = ?').get(workspaceId);
    if (!row) {
      return {
        workspaceId,
        clientProjectIsolated: isolated,
        folders: ['docs'],
        updatedAt: new Date().toISOString(),
      };
    }
    return {
      workspaceId,
      clientProjectIsolated: isolated,
      folders: JSON.parse(String(row.folders_json)) as string[],
      ...(row.embed_channel_id ? { embedChannelId: String(row.embed_channel_id) } : {}),
      ...(row.embed_model ? { embedModel: String(row.embed_model) } : {}),
      updatedAt: String(row.updated_at),
    };
  }

  async state(sessionId: string): Promise<KnowledgeVaultState> {
    const { ctx } = await this.resolveContext(sessionId);
    const isoFlag = ctx.isolated ? 1 : 0;
    const config = this.readConfig(ctx.workspaceId, ctx.isolated);
    const files = this.db
      .prepare(
        'SELECT rel_path, sha256, chunk_count, embedded_sig, updated_at FROM knowledge_files WHERE workspace_id = ? ORDER BY rel_path',
      )
      .all(ctx.workspaceId)
      .map((r) => ({
        relativePath: String(r.rel_path),
        sha256: String(r.sha256),
        chunkCount: Number(r.chunk_count),
        hasEmbedding: Boolean(r.embedded_sig),
        updatedAt: String(r.updated_at),
      }));
    const stats = this.db
      .prepare(
        `SELECT COUNT(*) AS totalChunks,
                COALESCE(SUM(CASE WHEN embedding IS NOT NULL THEN 1 ELSE 0 END), 0) AS embeddedChunks
         FROM knowledge_chunks WHERE workspace_id = ? AND isolated = ?`,
      )
      .get(ctx.workspaceId, isoFlag)!;
    const embeddingOptions = this.gateway
      .describeChannels()
      .filter((c) => c.enabled)
      .map((c) => ({
        channelId: c.id,
        channelName: c.name,
        models: c.models.length > 0 ? c.models : ['text-embedding-3-small', 'nomic-embed-text'],
      }));
    return {
      config,
      totalFiles: files.length,
      totalChunks: Number(stats.totalChunks ?? 0),
      embeddedChunks: Number(stats.embeddedChunks ?? 0),
      embeddingOptions,
      files,
    };
  }

  async saveConfig(input: SaveKnowledgeConfigInput): Promise<KnowledgeVaultState> {
    const { ctx } = await this.resolveContext(input.sessionId);
    let folders: string[];
    try {
      folders = [...new Set(input.folders.map((f) => normalizeFolderInput(f) || '.'))];
    } catch {
      throw new ApiFault(400, 'INVALID_KNOWLEDGE_FOLDER');
    }
    const embedChannelId = input.embedChannelId?.trim() || undefined;
    const embedModel = embedChannelId ? input.embedModel?.trim() || undefined : undefined;
    const at = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO knowledge_configs(workspace_id, isolated, folders_json, embed_channel_id, embed_model, updated_at)
         VALUES(?, ?, ?, ?, ?, ?)
         ON CONFLICT(workspace_id) DO UPDATE SET
           isolated = excluded.isolated,
           folders_json = excluded.folders_json,
           embed_channel_id = excluded.embed_channel_id,
           embed_model = excluded.embed_model,
           updated_at = excluded.updated_at`,
      )
      .run(ctx.workspaceId, ctx.isolated ? 1 : 0, JSON.stringify(folders), embedChannelId ?? null, embedModel ?? null, at);
    return this.state(input.sessionId);
  }

  async sync(sessionId: string): Promise<KnowledgeSyncSummary> {
    const { ctx, bus } = await this.resolveContext(sessionId);
    const isoFlag = ctx.isolated ? 1 : 0;
    const config = this.readConfig(ctx.workspaceId, ctx.isolated);
    const desiredEmbedSig =
      config.embedChannelId && config.embedModel ? `${config.embedChannelId}:${config.embedModel}` : '';

    const docs = await scanAuthorizedFolders(bus, config.folders.length ? config.folders : ['docs']);
    const existingRows = this.db
      .prepare('SELECT rel_path, sha256, embedded_sig FROM knowledge_files WHERE workspace_id = ?')
      .all(ctx.workspaceId);
    const existingByPath = new Map(
      existingRows.map((r) => [
        String(r.rel_path),
        { sha256: String(r.sha256), embeddedSig: String(r.embedded_sig) },
      ]),
    );

    const seenPaths = new Set<string>();
    let updatedFiles = 0;
    let unchangedFiles = 0;

    for (const doc of docs) {
      seenPaths.add(doc.relativePath);
      const prev = existingByPath.get(doc.relativePath);
      if (prev && prev.sha256 === doc.sha256 && prev.embeddedSig === desiredEmbedSig) {
        unchangedFiles++;
        continue;
      }

      const rawChunks = chunkDocumentText(doc.relativePath, doc.text);
      await this.persistIndexedDoc(
        ctx.workspaceId,
        isoFlag,
        doc.relativePath,
        doc.sha256,
        rawChunks,
        desiredEmbedSig,
        config.embedChannelId,
        config.embedModel,
      );
      updatedFiles++;
    }

    let removedFiles = 0;
    for (const oldPath of existingByPath.keys()) {
      if (oldPath.startsWith('web/')) continue;
      if (!seenPaths.has(oldPath)) {
        this.db.exec('BEGIN IMMEDIATE');
        try {
          this.deleteFileChunks(ctx.workspaceId, oldPath);
          this.db
            .prepare('DELETE FROM knowledge_files WHERE workspace_id = ? AND rel_path = ?')
            .run(ctx.workspaceId, oldPath);
          this.db.exec('COMMIT');
          removedFiles++;
        } catch (e) {
          this.db.exec('ROLLBACK');
          throw e;
        }
      }
    }

    const latest = await this.state(sessionId);
    return {
      workspaceId: ctx.workspaceId,
      scannedFiles: docs.length,
      updatedFiles,
      unchangedFiles,
      removedFiles,
      totalFiles: latest.totalFiles,
      totalChunks: latest.totalChunks,
      embeddedChunks: latest.embeddedChunks,
      syncedAt: new Date().toISOString(),
    };
  }

  private async persistIndexedDoc(
    workspaceId: string,
    isoFlag: number,
    relPath: string,
    sha256: string,
    rawChunks: ReturnType<typeof chunkDocumentText>,
    desiredEmbedSig: string,
    embedChannelId?: string,
    embedModel?: string,
  ): Promise<{ chunkCount: number; hasEmbedding: boolean }> {
    let vectors: Float32Array[] | null = null;
    if (desiredEmbedSig && embedChannelId && embedModel && rawChunks.length > 0) {
      try {
        vectors = await this.gateway.embed(
          embedChannelId,
          embedModel,
          rawChunks.map((c) => `${c.heading}\n${c.content}`),
        );
      } catch {
        vectors = null;
      }
    }
    const actualSig = vectors ? desiredEmbedSig : '';
    const at = new Date().toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.deleteFileChunks(workspaceId, relPath);
      const insChunk = this.db.prepare(
        `INSERT INTO knowledge_chunks(id, workspace_id, isolated, rel_path, start_line, end_line, heading, content, file_sha256, embedding)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const insFts = this.db.prepare(
        'INSERT INTO knowledge_fts(chunk_id, workspace_id, raw_text, tokens) VALUES(?, ?, ?, ?)',
      );
      const insAnn = this.db.prepare(
        'INSERT OR IGNORE INTO knowledge_ann_buckets(workspace_id, table_idx, bucket_key, chunk_id) VALUES(?, ?, ?, ?)',
      );
      for (const [idx, ch] of rawChunks.entries()) {
        const chunkId = randomUUID();
        const vec = vectors?.[idx];
        insChunk.run(
          chunkId,
          workspaceId,
          isoFlag,
          relPath,
          ch.startLine,
          ch.endLine,
          ch.heading,
          ch.content,
          sha256,
          vec ? encodeVec(vec) : null,
        );
        if (vec) {
          const buckets = computeSimHashBuckets(vec);
          for (let t = 0; t < buckets.length; t++) {
            insAnn.run(workspaceId, t, buckets[t]!, chunkId);
          }
        }
        const tokens = tokenizeForFts(`${relPath} ${ch.heading} ${ch.content}`);
        if (tokens) insFts.run(chunkId, workspaceId, ch.content, tokens);
      }
      this.db
        .prepare(
          `INSERT INTO knowledge_files(workspace_id, rel_path, sha256, chunk_count, embedded_sig, updated_at)
           VALUES(?, ?, ?, ?, ?, ?)
           ON CONFLICT(workspace_id, rel_path) DO UPDATE SET
             sha256 = excluded.sha256,
             chunk_count = excluded.chunk_count,
             embedded_sig = excluded.embedded_sig,
             updated_at = excluded.updated_at`,
        )
        .run(workspaceId, relPath, sha256, rawChunks.length, actualSig, at);
      this.db.exec('COMMIT');
      return { chunkCount: rawChunks.length, hasEmbedding: Boolean(vectors) };
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  async importUrl(input: ImportKnowledgeUrlInput, signal?: AbortSignal): Promise<KnowledgeUrlImportResult> {
    const { ctx, bus } = await this.resolveContext(input.sessionId);
    if (bus.isSafeMode() || this.options?.isSafeMode?.()) {
      throw new ApiFault(403, 'SAFE_MODE');
    }
    let fetched;
    try {
      fetched = await fetchWebPage(input.url, {
        signal,
        allowLoopbackForTests: Boolean(this.options?.allowLoopbackWebFetch),
      });
    } catch (err) {
      if (err instanceof WebFetchFault) {
        const status =
          err.code === 'WEB_FETCH_PRIVATE_BLOCKED'
            ? 403
            : err.code === 'WEB_FETCH_TOO_LARGE'
              ? 413
              : err.code === 'WEB_FETCH_UNAVAILABLE'
                ? 502
                : 400;
        throw new ApiFault(status, err.code);
      }
      throw new ApiFault(502, 'WEB_FETCH_UNAVAILABLE');
    }

    let markdown = fetched.markdown;
    let warning = fetched.warning;
    if (fetched.rawPdfBytes) {
      const parsed = parseDocumentBytes(`${fetched.title || 'remote'}.pdf`, fetched.rawPdfBytes, {
        maxChars: 46_000,
      });
      markdown = parsed.markdown;
      warning = parsed.warning;
    }
    if (!markdown.trim()) {
      throw new ApiFault(400, warning ? 'DOCUMENT_PARSE_FAILED' : 'WEB_FETCH_UNSUPPORTED_TYPE');
    }

    const parsedFinal = new URL(fetched.finalUrl);
    const hostSlug = parsedFinal.hostname.replace(/[^a-zA-Z0-9.-]/g, '_').slice(0, 60) || 'web';
    const pathTail = parsedFinal.pathname
      .replace(/^\/+|\/+$/g, '')
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .slice(0, 48);
    const urlHash = createHash('sha256').update(fetched.finalUrl).digest('hex').slice(0, 8);
    const relPath = `web/${hostSlug}/${pathTail || 'index'}-${urlHash}.md`;
    const title = (input.title?.trim() || fetched.title || parsedFinal.hostname).slice(0, 160);
    const fullDoc = `# ${title}\n\n> 来源网址: ${fetched.finalUrl}\n\n${markdown}`;
    const sha256 = createHash('sha256').update(fullDoc, 'utf8').digest('hex');

    const config = this.readConfig(ctx.workspaceId, ctx.isolated);
    const desiredEmbedSig =
      config.embedChannelId && config.embedModel ? `${config.embedChannelId}:${config.embedModel}` : '';
    const rawChunks = chunkDocumentText(relPath, fullDoc);
    const persisted = await this.persistIndexedDoc(
      ctx.workspaceId,
      ctx.isolated ? 1 : 0,
      relPath,
      sha256,
      rawChunks,
      desiredEmbedSig,
      config.embedChannelId,
      config.embedModel,
    );

    return {
      relativePath: relPath,
      title,
      finalUrl: fetched.finalUrl,
      sha256,
      chunkCount: persisted.chunkCount,
      hasEmbedding: persisted.hasEmbedding,
      truncated: fetched.truncated,
      ...(warning ? { warning } : {}),
    };
  }

  private deleteFileChunks(workspaceId: string, relPath: string) {
    const oldIds = this.db
      .prepare('SELECT id FROM knowledge_chunks WHERE workspace_id = ? AND rel_path = ?')
      .all(workspaceId, relPath)
      .map((r) => String(r.id));
    const delFts = this.db.prepare('DELETE FROM knowledge_fts WHERE chunk_id = ?');
    const delAnn = this.db.prepare('DELETE FROM knowledge_ann_buckets WHERE chunk_id = ?');
    for (const id of oldIds) {
      delFts.run(id);
      delAnn.run(id);
    }
    this.db
      .prepare('DELETE FROM knowledge_chunks WHERE workspace_id = ? AND rel_path = ?')
      .run(workspaceId, relPath);
  }

  private ensureAnnBucketsBackfilled(workspaceId: string, isoFlag: number) {
    const missing = this.db
      .prepare(
        `SELECT c.id, c.embedding
         FROM knowledge_chunks c
         WHERE c.workspace_id = ? AND c.isolated = ? AND c.embedding IS NOT NULL
           AND NOT EXISTS (
             SELECT 1 FROM knowledge_ann_buckets b
             WHERE b.workspace_id = c.workspace_id AND b.chunk_id = c.id
           )`,
      )
      .all(workspaceId, isoFlag) as Array<{ id: string; embedding: Uint8Array }>;
    if (missing.length === 0) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const insAnn = this.db.prepare(
        'INSERT OR IGNORE INTO knowledge_ann_buckets(workspace_id, table_idx, bucket_key, chunk_id) VALUES(?, ?, ?, ?)',
      );
      for (const r of missing) {
        const vec = decodeVec(r.embedding);
        if (!vec) continue;
        const buckets = computeSimHashBuckets(vec);
        for (let t = 0; t < buckets.length; t++) {
          insAnn.run(workspaceId, t, buckets[t]!, String(r.id));
        }
      }
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  async query(input: QueryKnowledgeInput): Promise<KnowledgeQueryResult> {
    const { ctx } = await this.resolveContext(input.sessionId);
    const isoFlag = ctx.isolated ? 1 : 0;
    const topK = Math.min(20, Math.max(1, input.topK ?? 5));
    const config = this.readConfig(ctx.workspaceId, ctx.isolated);

    const bm25Scores = new Map<string, number>();
    const ftsExpr = buildFtsMatchQuery(input.query);
    if (ftsExpr) {
      const orExpr = ftsExpr.replaceAll(' AND ', ' OR ');
      const ftsRows = this.db
        .prepare(
          `SELECT f.chunk_id AS chunkId, bm25(knowledge_fts) AS rank
           FROM knowledge_fts f
           JOIN knowledge_chunks c ON c.id = f.chunk_id
           WHERE f.tokens MATCH ? AND c.workspace_id = ? AND c.isolated = ?
           ORDER BY bm25(knowledge_fts)
           LIMIT 60`,
        )
        .all(orExpr, ctx.workspaceId, isoFlag);
      for (const r of ftsRows) {
        const rawRank = Math.abs(Number(r.rank ?? 0));
        bm25Scores.set(String(r.chunkId), rawRank / (1 + rawRank));
      }
    }

    let queryVec: Float32Array | null = null;
    if (config.embedChannelId && config.embedModel) {
      try {
        const res = await this.gateway.embed(config.embedChannelId, config.embedModel, [input.query]);
        queryVec = res[0] ?? null;
      } catch {
        queryVec = null;
      }
    }

    const candidates = new Map<
      string,
      {
        id: string;
        relPath: string;
        startLine: number;
        endLine: number;
        heading: string;
        content: string;
        sha256: string;
        bm25: number;
        vecSim?: number;
        score: number;
      }
    >();

    let indexStrategy: 'exact' | 'ann-lsh' | 'bm25' = queryVec ? 'exact' : 'bm25';
    if (queryVec) {
      const embCountRow = this.db
        .prepare(
          'SELECT COUNT(*) AS cnt FROM knowledge_chunks WHERE workspace_id = ? AND isolated = ? AND embedding IS NOT NULL',
        )
        .get(ctx.workspaceId, isoFlag) as { cnt: number };
      const embeddedCount = Number(embCountRow?.cnt ?? 0);
      let rows: Array<Record<string, unknown>> = [];

      if (shouldUseAnnIndex(embeddedCount)) {
        this.ensureAnnBucketsBackfilled(ctx.workspaceId, isoFlag);
        const queryBuckets = computeSimHashBuckets(queryVec);
        const candidateIds = new Set<string>(bm25Scores.keys());
        let annBucketHits = 0;
        const exactStmt = this.db.prepare(
          `SELECT DISTINCT chunk_id FROM knowledge_ann_buckets
           WHERE workspace_id = ? AND table_idx = ? AND bucket_key = ?`,
        );
        // 第 1 轮：跨全 4 表优先召回精确桶命中，避免单表近邻挤占 400 候选上限
        for (let t = 0; t < queryBuckets.length && candidateIds.size < 400; t++) {
          const hitIds = exactStmt.all(ctx.workspaceId, t, queryBuckets[t]!) as Array<{ chunk_id: string }>;
          for (const h of hitIds) {
            candidateIds.add(String(h.chunk_id));
            annBucketHits++;
            if (candidateIds.size >= 400) break;
          }
        }
        // 第 2 轮：对 4 张表执行 1-bit Hamming 多探测扩展
        for (let t = 0; t < queryBuckets.length && candidateIds.size < 400; t++) {
          const probeKeys = expandMultiProbeBuckets(queryBuckets[t]!).slice(1);
          const placeholders = probeKeys.map(() => '?').join(',');
          const hitIds = this.db
            .prepare(
              `SELECT DISTINCT chunk_id FROM knowledge_ann_buckets
               WHERE workspace_id = ? AND table_idx = ? AND bucket_key IN (${placeholders})`,
            )
            .all(ctx.workspaceId, t, ...probeKeys) as Array<{ chunk_id: string }>;
          for (const h of hitIds) {
            candidateIds.add(String(h.chunk_id));
            annBucketHits++;
            if (candidateIds.size >= 400) break;
          }
        }
        if (annBucketHits > 0 && candidateIds.size > 0) {
          const ids = [...candidateIds];
          const placeholders = ids.map(() => '?').join(',');
          rows = this.db
            .prepare(
              `SELECT id, rel_path, start_line, end_line, heading, content, file_sha256, embedding
               FROM knowledge_chunks WHERE workspace_id = ? AND isolated = ? AND id IN (${placeholders})`,
            )
            .all(ctx.workspaceId, isoFlag, ...ids) as Array<Record<string, unknown>>;
          if (rows.length > 0) {
            indexStrategy = 'ann-lsh';
          }
        }
      }

      if (rows.length === 0) {
        rows = this.db
          .prepare(
            `SELECT id, rel_path, start_line, end_line, heading, content, file_sha256, embedding
             FROM knowledge_chunks WHERE workspace_id = ? AND isolated = ?`,
          )
          .all(ctx.workspaceId, isoFlag) as Array<Record<string, unknown>>;
        indexStrategy = 'exact';
      }

      for (const r of rows) {
        const id = String(r.id);
        const bm25 = bm25Scores.get(id) ?? 0;
        const emb = decodeVec(r.embedding);
        const sim = emb ? Math.max(0, cosineSimilarity(queryVec, emb)) : undefined;
        const score = sim !== undefined ? 0.4 * bm25 + 0.6 * sim : bm25;
        if (score <= 0.02 && bm25 === 0) continue;
        candidates.set(id, {
          id,
          relPath: String(r.rel_path),
          startLine: Number(r.start_line),
          endLine: Number(r.end_line),
          heading: String(r.heading),
          content: String(r.content),
          sha256: String(r.file_sha256),
          bm25,
          vecSim: sim,
          score,
        });
      }
    } else if (bm25Scores.size > 0) {
      const getChunk = this.db.prepare(
        `SELECT id, rel_path, start_line, end_line, heading, content, file_sha256
         FROM knowledge_chunks WHERE id = ? AND workspace_id = ? AND isolated = ?`,
      );
      for (const [id, bm25] of bm25Scores) {
        const r = getChunk.get(id, ctx.workspaceId, isoFlag);
        if (!r) continue;
        candidates.set(id, {
          id,
          relPath: String(r.rel_path),
          startLine: Number(r.start_line),
          endLine: Number(r.end_line),
          heading: String(r.heading),
          content: String(r.content),
          sha256: String(r.file_sha256),
          bm25,
          score: bm25,
        });
      }
    }

    const hits: KnowledgeCitation[] = [...candidates.values()]
      .sort((a, b) => b.score - a.score || (a.relPath < b.relPath ? -1 : 1) || a.startLine - b.startLine)
      .slice(0, topK)
      .map((c) => ({
        chunkId: c.id,
        relativePath: c.relPath,
        startLine: c.startLine,
        endLine: c.endLine,
        heading: c.heading,
        snippet: buildSnippet(c.content, input.query, 150),
        sha256: c.sha256,
        score: Number(c.score.toFixed(4)),
        bm25Score: Number(c.bm25.toFixed(4)),
        ...(c.vecSim !== undefined ? { vectorScore: Number(c.vecSim.toFixed(4)) } : {}),
      }));

    return {
      workspaceId: ctx.workspaceId,
      clientProjectIsolated: ctx.isolated,
      modeUsed: queryVec ? 'hybrid' : 'bm25',
      indexStrategy,
      hits,
    };
  }

  async retrieveForTurn(sessionId: string, queryText: string) {
    if (!this.busFor(sessionId)) return undefined;
    const res = await this.query({ sessionId, query: queryText, topK: 4 });
    if (res.hits.length === 0) return undefined;
    const formatted = res.hits
      .map(
        (h, i) =>
          `[知识库证据 #${i + 1}] ${h.relativePath}:${h.startLine}-${h.endLine} (${h.heading}, sha256=${h.sha256.slice(0, 12)})\n${h.snippet}`,
      )
      .join('\n\n');
    return {
      evidence: `【本项目知识库检索证据（仅限当前授权工作区）】\n${formatted}`,
      hits: res.hits,
    };
  }

  saveMessageCitations(messageId: string, sessionId: string, hits: KnowledgeCitation[]) {
    if (!hits.length) return;
    this.db
      .prepare(
        'INSERT OR REPLACE INTO message_knowledge_citations(message_id, session_id, citations_json) VALUES(?, ?, ?)',
      )
      .run(messageId, sessionId, JSON.stringify(hits));
  }

  hydrateDetail(detail: SessionDetail): SessionDetail {
    const rows = this.db
      .prepare('SELECT message_id, citations_json FROM message_knowledge_citations WHERE session_id = ?')
      .all(detail.id);
    if (rows.length === 0) return detail;
    const byMsg = new Map(
      rows.map((r) => [String(r.message_id), JSON.parse(String(r.citations_json)) as KnowledgeCitation[]]),
    );
    return {
      ...detail,
      messages: detail.messages.map((m) => {
        const cites = byMsg.get(m.id);
        return cites ? { ...m, knowledgeCitations: cites } : m;
      }),
    };
  }

  async route(req: IncomingMessage, url: URL, parse: Parse, signal?: AbortSignal) {
    const p = url.pathname;
    const method = req.method;
    if (method === 'GET' && p === '/api/knowledge/state') {
      const sid = url.searchParams.get('sessionId') ?? '';
      if (!sessionIdSchema.safeParse(sid).success) throw new ApiFault(400, 'INVALID_REQUEST');
      return this.state(sid);
    }
    if (method === 'POST' && p === '/api/knowledge/config') {
      return this.saveConfig(await parse(req, saveKnowledgeConfigInput));
    }
    if (method === 'POST' && p === '/api/knowledge/sync') {
      const { sessionId } = await parse(req, syncKnowledgeInput);
      return this.sync(sessionId);
    }
    if (method === 'POST' && p === '/api/knowledge/query') {
      return this.query(await parse(req, queryKnowledgeInput));
    }
    if (method === 'POST' && p === '/api/knowledge/import-url') {
      return this.importUrl(await parse(req, importKnowledgeUrlInput), signal);
    }
    throw new ApiFault(404, 'NOT_FOUND');
  }
}
