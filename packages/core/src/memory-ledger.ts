import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { randomUUID, createHash } from 'node:crypto';
import type { MemoryItem, MemoryCommand, MemoryScope, MemoryCategory } from '@hlhaya-porta/contracts';
import { ApiFault } from './store.js';
export interface MemoryContext {
  sessionId: string;
  workspaceId: string;
  root: string;
  isolated: boolean;
}
export interface Provenance {
  branch: string;
  commitSha: string;
}
export const memorySchema = `
CREATE TABLE IF NOT EXISTS memories(
 id TEXT PRIMARY KEY,scope TEXT NOT NULL,workspace TEXT,session TEXT,category TEXT NOT NULL,content TEXT NOT NULL,
 root TEXT,branch TEXT,sha TEXT,status TEXT NOT NULL,successor TEXT,created TEXT NOT NULL,updated TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS memory_visibility ON memories(scope,workspace,session,status);
CREATE TABLE IF NOT EXISTS memory_operations(id TEXT PRIMARY KEY,session TEXT NOT NULL,workspace TEXT NOT NULL,signature TEXT NOT NULL);
CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(content,content='memories',content_rowid='rowid',tokenize='trigram');
CREATE TRIGGER IF NOT EXISTS memory_added AFTER INSERT ON memories BEGIN INSERT INTO memory_fts(rowid,content) VALUES(new.rowid,new.content); END;
CREATE TRIGGER IF NOT EXISTS memory_removed AFTER DELETE ON memories BEGIN INSERT INTO memory_fts(memory_fts,rowid,content) VALUES('delete',old.rowid,old.content); END;
CREATE TABLE IF NOT EXISTS insight_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);`;
const fields =
  'id,scope,category,content,root AS repoRoot,branch,sha AS commitSha,session AS sourceSessionId,status,successor AS supersededById,created AS recordedAt,updated AS updatedAt';
function scope(ctx: MemoryContext, global: boolean) {
  const sql =
    "((scope='repo' AND workspace=?) OR (scope='session' AND workspace=? AND session=?)" +
    (!ctx.isolated && global ? " OR scope='global-user'" : '') +
    ')';
  return { sql, args: [ctx.workspaceId, ctx.workspaceId, ctx.sessionId] };
}
const item = (row: object) =>
  Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)) as unknown as MemoryItem;
export class MemoryLedger {
  constructor(private db: DatabaseSync) {
    db.exec(memorySchema);
  }
  list(ctx: MemoryContext, global: boolean, query = '', active = false, limit = 201, only?: MemoryScope) {
    const access = scope(ctx, global),
      clauses = [access.sql],
      args: SQLInputValue[] = [...access.args];
    if (active) clauses.push("status='active' AND successor IS NULL");
    if (only) {
      clauses.push('scope=?');
      args.push(only);
    }
    const term = query.trim();
    if (term) {
      if ([...term].length >= 3) {
        clauses.push('rowid IN (SELECT rowid FROM memory_fts WHERE memory_fts MATCH ?)');
        args.push('"' + term.replaceAll('"', '""') + '"');
      } else {
        clauses.push('instr(lower(content),lower(?))>0');
        args.push(term);
      }
    }
    return this.db
      .prepare(
        'SELECT ' +
          fields +
          ' FROM memories WHERE ' +
          clauses.join(' AND ') +
          ' ORDER BY updated DESC,id LIMIT ?',
      )
      .all(...args, limit)
      .map(item);
  }
  histories(ctx: MemoryContext, query: string) {
    if (!query.trim()) return [];
    return this.db
      .prepare(
        `WITH relevant AS (
   SELECT s.id,s.title,
    coalesce((SELECT substr(summary,1,800) FROM compactions WHERE session_id=s.id ORDER BY created_at DESC LIMIT 1),'') ||
    coalesce((SELECT group_concat(snippet,char(10)) FROM (
      SELECT substr(json_extract(p.payload,'$.text'),1,200) AS snippet
      FROM messages m JOIN message_parts p ON m.id=p.message_id
      WHERE m.session_id=s.id AND m.commit_state='committed' AND m.role IN ('user','assistant')
        AND json_extract(p.payload,'$.type')='text' ORDER BY m.ordinal DESC,p.n DESC LIMIT 6)), '') AS summary
   FROM sessions s JOIN session_workspaces w ON w.session_id=s.id WHERE w.workspace_id=? AND s.deleted_at IS NULL)
   SELECT id,title,summary FROM relevant WHERE instr(lower(title||' '||summary),lower(?))>0 ORDER BY id LIMIT 40`,
      )
      .all(ctx.workspaceId, query) as unknown as Array<{ id: string; title: string; summary: string }>;
  }
  get(ctx: MemoryContext, id: string) {
    const access = scope(ctx, true),
      row = this.db
        .prepare('SELECT ' + fields + ' FROM memories WHERE id=? AND ' + access.sql)
        .get(id, ...access.args);
    if (!row) throw new ApiFault(404, 'MEMORY_NOT_FOUND');
    return item(row);
  }
  create(ctx: MemoryContext, command: Extract<MemoryCommand, { action: 'create' }>, git?: Provenance) {
    this.atomic(() => {
      const op = command.operationId;
      if (op) {
        const sig = JSON.stringify([command.scope, command.category, command.content]);
        const known = this.db
          .prepare('SELECT session,workspace,signature FROM memory_operations WHERE id=?')
          .get(op);
        const digest = createHash('sha256').update(sig).digest('hex');
        if (known) {
          if (
            known.session !== ctx.sessionId ||
            known.workspace !== ctx.workspaceId ||
            known.signature !== digest
          )
            throw new ApiFault(409, 'MEMORY_OPERATION_CONFLICT');
          return;
        }
        this.db
          .prepare('INSERT INTO memory_operations VALUES(?,?,?,?)')
          .run(op, ctx.sessionId, ctx.workspaceId, digest);
      }
      this.add(ctx, command.scope, command.category, command.content, git);
    });
  }
  add(ctx: MemoryContext, kind: MemoryScope, category: MemoryCategory, content: string, git?: Provenance) {
    if (kind === 'global-user' && ctx.isolated) throw new ApiFault(403, 'CLIENT_MEMORY_ISOLATED');
    if (kind === 'repo' && !git) throw new ApiFault(409, 'MEMORY_GIT_REQUIRED');
    const id = randomUUID(),
      t = new Date().toISOString();
    this.db
      .prepare('INSERT INTO memories VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(
        id,
        kind,
        kind === 'global-user' ? null : ctx.workspaceId,
        ctx.sessionId,
        category,
        content,
        kind === 'global-user' ? null : ctx.root,
        git?.branch ?? null,
        git?.commitSha ?? null,
        'active',
        null,
        t,
        t,
      );
    return id;
  }
  modify(
    ctx: MemoryContext,
    command: Extract<MemoryCommand, { action: 'delete' | 'status' | 'revise' }>,
    git?: Provenance,
  ) {
    const prior = this.get(ctx, command.id);
    if (command.action === 'delete') {
      this.atomic(() => {
        // 删除中间版本时接回后继，保留剩余版本的替代关系。
        this.db
          .prepare('UPDATE memories SET successor=? WHERE successor=?')
          .run(prior.supersededById ?? null, prior.id);
        this.db.prepare('DELETE FROM memories WHERE id=?').run(prior.id);
      });
      return;
    }
    if (prior.supersededById) throw new ApiFault(409, 'MEMORY_SUPERSEDED');
    if (command.action === 'status') {
      this.db
        .prepare('UPDATE memories SET status=?,updated=? WHERE id=?')
        .run(command.status, new Date().toISOString(), prior.id);
      return;
    }
    this.atomic(() => {
      const id = this.add(ctx, prior.scope, prior.category, command.content, git);
      this.db
        .prepare("UPDATE memories SET status='stale',successor=?,updated=? WHERE id=?")
        .run(id, new Date().toISOString(), prior.id);
    });
  }
  atomic<T>(fn: () => T) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const v = fn();
      this.db.exec('COMMIT');
      return v;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }
}
