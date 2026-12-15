import type { DatabaseSync } from 'node:sqlite';
import { redactSecrets, type SessionSearchHit } from '@hlhaya-porta/contracts';

const CJK_RUN = /[\u3400-\u9fff\uf900-\ufaff]+/g;
const IDENT_RUN = /[A-Za-z0-9_./:@-]+/g;
const CAMEL_SPLIT = /([a-z0-9])([A-Z])/g;

export function tokenizeForFts(raw: string): string {
  const safe = redactSecrets(raw).text;
  const out = new Set<string>();

  for (const m of safe.matchAll(IDENT_RUN)) {
    const token = m[0].toLowerCase();
    if (token.length >= 1) out.add(token);
    const expanded = m[0].replace(CAMEL_SPLIT, '$1 $2').toLowerCase();
    for (const part of expanded.split(/[^a-z0-9]+/)) {
      if (part.length >= 2 || /^\d+$/.test(part)) out.add(part);
    }
  }

  for (const m of safe.matchAll(CJK_RUN)) {
    const chars = Array.from(m[0]);
    for (let i = 0; i < chars.length; i++) {
      out.add(chars[i]!);
      if (i + 1 < chars.length) out.add(chars[i]! + chars[i + 1]!);
    }
  }

  return Array.from(out).join(' ');
}

export function buildFtsMatchQuery(rawQuery: string): string {
  const trimmed = rawQuery.trim();
  if (!trimmed) return '';
  const terms = new Set<string>();

  for (const m of trimmed.matchAll(IDENT_RUN)) {
    const clean = m[0].toLowerCase().replace(/"/g, '');
    if (!clean) continue;
    for (const sub of clean.split(/[^a-z0-9_]+/).filter(Boolean)) {
      terms.add(`"${sub}"*`);
    }
  }

  for (const m of trimmed.matchAll(CJK_RUN)) {
    const chars = Array.from(m[0]);
    if (chars.length === 1) {
      terms.add(`"${chars[0]}"`);
    } else {
      for (let i = 0; i + 1 < chars.length; i++) {
        terms.add(`"${chars[i]! + chars[i + 1]!}"`);
      }
    }
  }

  return Array.from(terms).slice(0, 24).join(' AND ');
}

export function buildSnippet(rawText: string, rawQuery: string, maxLen = 110): string {
  const safe = redactSecrets(rawText).text.replace(/\s+/g, ' ').trim();
  if (!safe) return '';
  const q = rawQuery.trim().toLowerCase();
  const firstTerm = safe.toLowerCase().includes(q) ? q : q.split(/\s+/).filter(Boolean)[0] ?? q;
  const idx = firstTerm ? safe.toLowerCase().indexOf(firstTerm) : -1;
  if (idx <= 24) return safe.length > maxLen ? safe.slice(0, maxLen) + '…' : safe;
  const start = Math.max(0, idx - 24);
  const slice = safe.slice(start, start + maxLen);
  return (start > 0 ? '…' : '') + slice + (start + maxLen < safe.length ? '…' : '');
}

export class SessionFts {
  constructor(private db: DatabaseSync) {}

  initAndBackfill() {
    this.db.exec(`
      CREATE VIRTUAL TABLE IF NOT EXISTS session_fts USING fts5(
        session_id UNINDEXED,
        message_id UNINDEXED,
        kind UNINDEXED,
        raw_text UNINDEXED,
        tokens,
        tokenize = 'unicode61 tokenchars ''_.-'''
      );
    `);
    const missingTitles = this.db
      .prepare(
        `SELECT s.id, s.title FROM sessions s
         WHERE NOT EXISTS (SELECT 1 FROM session_fts f WHERE f.session_id = s.id AND f.kind = 'title')`,
      )
      .all();
    for (const row of missingTitles) {
      this.indexTitle(String(row.id), String(row.title));
    }

    const missingMessages = this.db
      .prepare(
        `SELECT m.id, m.session_id FROM messages m
         WHERE m.commit_state = 'committed' AND m.role IN ('user', 'assistant')
           AND NOT EXISTS (SELECT 1 FROM session_fts f WHERE f.message_id = m.id AND f.kind = 'message')`,
      )
      .all();
    for (const row of missingMessages) {
      this.indexMessage(String(row.session_id), String(row.id));
    }
  }

  indexTitle(sessionId: string, title: string) {
    const safe = redactSecrets(title).text;
    this.db.prepare("DELETE FROM session_fts WHERE session_id = ? AND kind = 'title'").run(sessionId);
    const tokens = tokenizeForFts(safe);
    if (!safe.trim()) return;
    this.db
      .prepare("INSERT INTO session_fts(session_id, message_id, kind, raw_text, tokens) VALUES(?, '', 'title', ?, ?)")
      .run(sessionId, safe, tokens);
  }

  indexMessage(sessionId: string, messageId: string) {
    const parts = this.db
      .prepare('SELECT payload FROM message_parts WHERE message_id = ? ORDER BY n')
      .all(messageId);
    const texts: string[] = [];
    for (const p of parts) {
      try {
        const parsed = JSON.parse(String(p.payload)) as { type?: string; text?: string };
        if (parsed.type === 'text' && typeof parsed.text === 'string') texts.push(parsed.text);
      } catch {
        // ignore malformed payload
      }
    }
    const joined = redactSecrets(texts.join('\n').trim()).text;
    this.db.prepare("DELETE FROM session_fts WHERE message_id = ? AND kind = 'message'").run(messageId);
    if (!joined) return;
    const tokens = tokenizeForFts(joined);
    this.db
      .prepare("INSERT INTO session_fts(session_id, message_id, kind, raw_text, tokens) VALUES(?, ?, 'message', ?, ?)")
      .run(sessionId, messageId, joined, tokens);
  }

  removeSession(sessionId: string) {
    this.db.prepare('DELETE FROM session_fts WHERE session_id = ?').run(sessionId);
  }

  search(query: string, limit = 30): SessionSearchHit[] {
    const input = query.trim();
    const quoted = input.length >= 2 && (
      (input.startsWith('"') && input.endsWith('"')) ||
      (input.startsWith('“') && input.endsWith('”'))
    );
    const needle = quoted ? input.slice(1, -1).trim() : input;
    if (!needle) return [];
    const matchExpr = quoted ? '' : buildFtsMatchQuery(needle);
    if (!matchExpr && !quoted) return [];
    const capped = Math.min(100, Math.max(1, Math.trunc(limit)));
    // FTS narrows candidates, but overlapping Han bigrams may be far apart.
    // Explicit quotes search the redacted original, including unindexed punctuation.
    const phrases = quoted ? [needle] : Array.from(needle.matchAll(CJK_RUN),m=>m[0])
      .filter(term=>term.length > 2).slice(0,24);
    const filters = quoted ? ['instr(lower(f.raw_text), lower(?)) > 0'] :
      ['f.tokens MATCH ?', ...phrases.map(()=>'instr(f.raw_text, ?) > 0')];
    const rank = quoted ? '' : 'bm25(session_fts),';
    const rows = this.db
      .prepare(
        `SELECT f.session_id AS sessionId, f.message_id AS messageId, f.kind, f.raw_text AS rawText,
                s.title AS sessionTitle, s.workspace_path AS workspacePath, s.updated_at AS updatedAt,
                m.ordinal AS ordinal
         FROM session_fts f
         JOIN sessions s ON s.id = f.session_id
         LEFT JOIN messages m ON m.id = NULLIF(f.message_id, '') AND m.session_id = s.id
         WHERE ${filters.join(" AND ")} AND s.deleted_at IS NULL
           AND (f.kind = 'title' OR (f.kind = 'message' AND m.commit_state = 'committed'
                                    AND m.role IN ('user', 'assistant')))
         ORDER BY ${rank} s.pinned_at IS NOT NULL DESC, s.updated_at DESC, m.ordinal DESC, f.rowid DESC
         LIMIT ?`,
      )
      .all(...(quoted ? [] : [matchExpr]), ...phrases, capped);

    return rows.map((r) => ({
      sessionId: String(r.sessionId),
      sessionTitle: redactSecrets(String(r.sessionTitle)).text,
      ...(r.workspacePath ? { workspacePath: String(r.workspacePath) } : {}),
      ...(r.messageId ? { messageId: String(r.messageId) } : {}),
      ...(typeof r.ordinal === 'number' ? { ordinal: Number(r.ordinal) } : {}),
      matchedIn: r.kind === 'title' ? 'title' : 'message',
      snippet: buildSnippet(String(r.rawText), needle),
      updatedAt: String(r.updatedAt),
    }));
  }
}
