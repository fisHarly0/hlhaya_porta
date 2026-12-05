import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import type {
  LorebookEntryRecord,
  PersonaPromptBlock,
  SavePersonaInput,
  UnifiedPersona,
} from '@hlhaya-porta/contracts';
import { ApiFault } from './store.js';
import type { StudioStore } from './studio-store.js';

const loreEntryInput = z.strictObject({
  id: z.string().trim().min(1).max(160),
  title: z.string().max(240),
  keywords: z.string().max(1000),
  content: z.string().max(16000),
  constant: z.boolean(),
  enabled: z.boolean(),
  recursive: z.boolean().optional(),
  position: z.enum(['before_char', 'after_char', 'at_depth']).optional(),
  depth: z.number().int().min(0).max(64).optional(),
  priorityOrder: z.number().int().min(0).max(9999).optional(),
});

const promptBlockInput = z.strictObject({
  id: z.string().trim().min(1).max(160),
  name: z.string().max(200),
  role: z.enum(['system', 'user', 'assistant']),
  position: z.enum(['before_input', 'after_input']),
  content: z.string().max(16000),
  enabled: z.boolean(),
});

export const savePersonaInputSchema = z.strictObject({
  sessionId: z.uuid().optional(),
  id: z.string().trim().min(1).max(160).optional(),
  entityKind: z.enum(['character', 'scene', 'prop']).optional(),
  name: z.string().trim().min(1).max(160),
  characterName: z.string().max(160).optional(),
  userName: z.string().max(160).optional(),
  tagline: z.string().max(300).optional(),
  characterPersona: z.string().max(32000).optional(),
  userPersona: z.string().max(16000).optional(),
  greeting: z.string().max(32000).optional(),
  alternateGreetings: z.array(z.string().max(32000)).max(32).optional(),
  authorsNote: z.string().max(8000).optional(),
  authorsNoteDepth: z.number().int().min(0).max(32).optional(),
  systemFraming: z.string().max(16000).optional(),
  assistantPrefill: z.string().max(4000).optional(),
  proseSerif: z.boolean().optional(),
  temperature: z.number().min(0).max(2).optional(),
  topP: z.number().min(0).max(1).optional(),
  visualAnchorPrompt: z.string().max(4000).optional(),
  avatarAssetId: z.uuid().nullable().optional(),
  sheetAssetIds: z.array(z.uuid()).max(16).optional(),
  voiceAssetId: z.uuid().nullable().optional(),
  displayRegexRules: z
    .array(
      z.strictObject({
        id: z.string().trim().min(1).max(120),
        pattern: z.string().max(256),
        replacement: z.string().max(1000),
        enabled: z.boolean(),
      }),
    )
    .max(32)
    .optional(),
  lorebook: z.array(loreEntryInput).max(256).optional(),
  promptBlocks: z.array(promptBlockInput).max(64).optional(),
}) satisfies z.ZodType<SavePersonaInput>;

export class PersonaStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly studio?: StudioStore,
  ) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS personas (
        id TEXT PRIMARY KEY,
        workspace_scope TEXT NOT NULL DEFAULT '',
        entity_kind TEXT NOT NULL DEFAULT 'character',
        name TEXT NOT NULL,
        character_name TEXT NOT NULL,
        user_name TEXT NOT NULL,
        tagline TEXT NOT NULL,
        character_persona TEXT NOT NULL,
        user_persona TEXT NOT NULL,
        greeting TEXT NOT NULL,
        alt_greetings_json TEXT NOT NULL DEFAULT '[]',
        authors_note TEXT NOT NULL,
        authors_note_depth INTEGER NOT NULL DEFAULT 2,
        system_framing TEXT NOT NULL,
        assistant_prefill TEXT NOT NULL,
        prose_serif INTEGER NOT NULL DEFAULT 1,
        temperature REAL,
        top_p REAL,
        visual_anchor_prompt TEXT NOT NULL DEFAULT '',
        avatar_asset_id TEXT,
        avatar_sha256 TEXT,
        sheet_asset_ids_json TEXT NOT NULL DEFAULT '[]',
        voice_asset_id TEXT,
        display_regex_json TEXT NOT NULL DEFAULT '[]',
        prompt_blocks_json TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_personas_scope ON personas(workspace_scope, updated_at DESC);
      CREATE TABLE IF NOT EXISTS lorebook_entries (
        id TEXT NOT NULL,
        persona_id TEXT NOT NULL,
        title TEXT NOT NULL,
        keywords TEXT NOT NULL,
        content TEXT NOT NULL,
        constant INTEGER NOT NULL DEFAULT 0,
        enabled INTEGER NOT NULL DEFAULT 1,
        recursive INTEGER NOT NULL DEFAULT 0,
        position TEXT NOT NULL DEFAULT 'before_char',
        depth INTEGER NOT NULL DEFAULT 4,
        priority_order INTEGER NOT NULL DEFAULT 100,
        PRIMARY KEY (persona_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_lorebook_persona ON lorebook_entries(persona_id, priority_order ASC);
    `);
    const pkCols = this.db.prepare(`PRAGMA table_info(lorebook_entries)`).all() as Array<{ pk?: number }>;
    if (pkCols.filter((c) => Number(c.pk ?? 0) > 0).length === 1) {
      this.db.exec(`
        ALTER TABLE lorebook_entries RENAME TO lorebook_entries_v0;
        CREATE TABLE lorebook_entries (
          id TEXT NOT NULL, persona_id TEXT NOT NULL, title TEXT NOT NULL, keywords TEXT NOT NULL,
          content TEXT NOT NULL, constant INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1,
          recursive INTEGER NOT NULL DEFAULT 0, position TEXT NOT NULL DEFAULT 'before_char',
          depth INTEGER NOT NULL DEFAULT 4, priority_order INTEGER NOT NULL DEFAULT 100,
          PRIMARY KEY (persona_id, id)
        );
        INSERT OR REPLACE INTO lorebook_entries SELECT * FROM lorebook_entries_v0;
        DROP TABLE lorebook_entries_v0;
        CREATE INDEX IF NOT EXISTS idx_lorebook_persona ON lorebook_entries(persona_id, priority_order ASC);
      `);
    }
  }

  list(workspaceScope: string, isolatedClientRepo: boolean): UnifiedPersona[] {
    const sql = isolatedClientRepo
      ? `SELECT * FROM personas WHERE workspace_scope = ? ORDER BY updated_at DESC`
      : `SELECT * FROM personas WHERE workspace_scope = '' OR workspace_scope = ? ORDER BY updated_at DESC`;
    const rows = this.db.prepare(sql).all(workspaceScope) as Array<Record<string, unknown>>;
    return rows.map((r) => this.hydrate(r));
  }

  get(id: string, workspaceScope: string, isolatedClientRepo: boolean): UnifiedPersona {
    const row = this.db.prepare(`SELECT * FROM personas WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (!row) throw new ApiFault(404, 'PERSONA_NOT_FOUND');
    const rowScope = String(row.workspace_scope ?? '');
    if (isolatedClientRepo && rowScope !== workspaceScope) {
      throw new ApiFault(403, 'CLIENT_PERSONA_ISOLATED');
    }
    if (!isolatedClientRepo && rowScope !== '' && rowScope !== workspaceScope) {
      throw new ApiFault(403, 'PERSONA_OUTSIDE_WORKSPACE');
    }
    return this.hydrate(row);
  }

  save(input: SavePersonaInput, workspaceScope: string, isolatedClientRepo: boolean): UnifiedPersona {
    const id = input.id?.trim() || `persona-${randomUUID()}`;
    const existing = this.db.prepare(`SELECT * FROM personas WHERE id = ?`).get(id) as
      | Record<string, unknown>
      | undefined;
    if (existing) {
      const existingScope = String(existing.workspace_scope ?? '');
      if (isolatedClientRepo && existingScope !== workspaceScope) {
        throw new ApiFault(403, 'CLIENT_PERSONA_ISOLATED');
      }
      if (!isolatedClientRepo && existingScope !== '' && existingScope !== workspaceScope) {
        throw new ApiFault(409, 'PERSONA_SCOPE_CONFLICT');
      }
    }

    const hasExplicitAssets = Boolean(
      input.avatarAssetId || (input.sheetAssetIds && input.sheetAssetIds.length > 0) || input.voiceAssetId,
    );
    if (this.studio && hasExplicitAssets && !workspaceScope) {
      throw new ApiFault(403, 'WORKSPACE_GRANT_REQUIRED');
    }

    const avatarAssetId: string | null =
      input.avatarAssetId === undefined
        ? ((existing?.avatar_asset_id as string | null) ?? null)
        : input.avatarAssetId;
    let avatarSha256: string | null =
      input.avatarAssetId === undefined
        ? ((existing?.avatar_sha256 as string | null) ?? null)
        : null;

    if (this.studio && input.avatarAssetId) {
      const av = this.studio.asset(input.avatarAssetId, workspaceScope);
      if (av.kind !== 'image') throw new ApiFault(400, 'INVALID_AVATAR_ASSET_KIND');
      avatarSha256 = av.sha256;
    }
    const sheetIds: string[] =
      input.sheetAssetIds ?? (existing ? JSON.parse(String(existing.sheet_asset_ids_json)) : []);
    if (this.studio && input.sheetAssetIds && input.sheetAssetIds.length > 0) {
      for (const sId of input.sheetAssetIds) {
        if (this.studio.asset(sId, workspaceScope).kind !== 'image') {
          throw new ApiFault(400, 'INVALID_SHEET_ASSET_KIND');
        }
      }
    }
    if (this.studio && input.voiceAssetId) {
      if (this.studio.asset(input.voiceAssetId, workspaceScope).kind !== 'audio') {
        throw new ApiFault(400, 'INVALID_VOICE_ASSET_KIND');
      }
    }

    const effectiveScope = existing
      ? String(existing.workspace_scope ?? '') || (hasExplicitAssets ? workspaceScope : '')
      : isolatedClientRepo || hasExplicitAssets
        ? workspaceScope
        : workspaceScope || '';

    const now = new Date().toISOString();
    const createdAt = existing ? String(existing.created_at) : now;
    const prev = existing ? this.hydrate(existing) : undefined;

    this.db.exec('BEGIN IMMEDIATE');
    let committed = false;
    try {
      this.db
        .prepare(
          `INSERT INTO personas (
            id, workspace_scope, entity_kind, name, character_name, user_name, tagline,
            character_persona, user_persona, greeting, alt_greetings_json, authors_note,
            authors_note_depth, system_framing, assistant_prefill, prose_serif, temperature,
            top_p, visual_anchor_prompt, avatar_asset_id, avatar_sha256, sheet_asset_ids_json,
            voice_asset_id, display_regex_json, prompt_blocks_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET
            workspace_scope = excluded.workspace_scope,
            entity_kind = excluded.entity_kind, name = excluded.name,
            character_name = excluded.character_name, user_name = excluded.user_name,
            tagline = excluded.tagline, character_persona = excluded.character_persona,
            user_persona = excluded.user_persona, greeting = excluded.greeting,
            alt_greetings_json = excluded.alt_greetings_json, authors_note = excluded.authors_note,
            authors_note_depth = excluded.authors_note_depth, system_framing = excluded.system_framing,
            assistant_prefill = excluded.assistant_prefill, prose_serif = excluded.prose_serif,
            temperature = excluded.temperature, top_p = excluded.top_p,
            visual_anchor_prompt = excluded.visual_anchor_prompt, avatar_asset_id = excluded.avatar_asset_id,
            avatar_sha256 = excluded.avatar_sha256, sheet_asset_ids_json = excluded.sheet_asset_ids_json,
            voice_asset_id = excluded.voice_asset_id, display_regex_json = excluded.display_regex_json,
            prompt_blocks_json = excluded.prompt_blocks_json, updated_at = excluded.updated_at`,
        )
        .run(
          id,
          effectiveScope,
          input.entityKind ?? prev?.entityKind ?? 'character',
          input.name.trim(),
          input.characterName ?? prev?.characterName ?? input.name.trim(),
          input.userName ?? prev?.userName ?? '你',
          input.tagline ?? prev?.tagline ?? '',
          input.characterPersona ?? prev?.characterPersona ?? '',
          input.userPersona ?? prev?.userPersona ?? '',
          input.greeting ?? prev?.greeting ?? '',
          JSON.stringify(input.alternateGreetings ?? prev?.alternateGreetings ?? []),
          input.authorsNote ?? prev?.authorsNote ?? '',
          input.authorsNoteDepth ?? prev?.authorsNoteDepth ?? 2,
          input.systemFraming ?? prev?.systemFraming ?? '',
          input.assistantPrefill ?? prev?.assistantPrefill ?? '',
          (input.proseSerif ?? prev?.proseSerif ?? true) ? 1 : 0,
          input.temperature ?? prev?.temperature ?? null,
          input.topP ?? prev?.topP ?? null,
          input.visualAnchorPrompt ?? prev?.visualAnchorPrompt ?? '',
          avatarAssetId,
          avatarSha256,
          JSON.stringify(sheetIds),
          input.voiceAssetId === undefined ? (prev?.voiceAssetId ?? null) : input.voiceAssetId,
          JSON.stringify(input.displayRegexRules ?? prev?.displayRegexRules ?? []),
          JSON.stringify(input.promptBlocks ?? prev?.promptBlocks ?? []),
          createdAt,
          now,
        );

      if (input.lorebook !== undefined) {
        this.db.prepare(`DELETE FROM lorebook_entries WHERE persona_id = ?`).run(id);
        const ins = this.db.prepare(
          `INSERT INTO lorebook_entries (id, persona_id, title, keywords, content, constant, enabled, recursive, position, depth, priority_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const [idx, item] of input.lorebook.entries()) {
          ins.run(
            item.id || `lore-${id}-${idx}`,
            id,
            item.title,
            item.keywords,
            item.content,
            item.constant ? 1 : 0,
            item.enabled ? 1 : 0,
            item.recursive ? 1 : 0,
            item.position ?? 'before_char',
            item.depth ?? 4,
            item.priorityOrder ?? idx * 10,
          );
        }
      }
      this.db.exec('COMMIT');
      committed = true;
    } finally {
      if (!committed) {
        try {
          this.db.exec('ROLLBACK');
        } catch {}
      }
    }
    return this.get(id, workspaceScope, isolatedClientRepo);
  }

  remove(id: string, workspaceScope: string, isolatedClientRepo: boolean): { deleted: true } {
    this.get(id, workspaceScope, isolatedClientRepo);
    this.db.prepare(`DELETE FROM lorebook_entries WHERE persona_id = ?`).run(id);
    this.db.prepare(`DELETE FROM personas WHERE id = ?`).run(id);
    return { deleted: true };
  }

  private hydrate(row: Record<string, unknown>): UnifiedPersona {
    const id = String(row.id);
    const loreRows = this.db
      .prepare(`SELECT * FROM lorebook_entries WHERE persona_id = ? ORDER BY priority_order ASC`)
      .all(id) as Array<Record<string, unknown>>;
    const lorebook: LorebookEntryRecord[] = loreRows.map((l) => ({
      id: String(l.id),
      personaId: id,
      title: String(l.title ?? ''),
      keywords: String(l.keywords ?? ''),
      content: String(l.content ?? ''),
      constant: Number(l.constant) === 1,
      enabled: Number(l.enabled) === 1,
      recursive: Number(l.recursive) === 1,
      position: (l.position as LorebookEntryRecord['position']) ?? 'before_char',
      depth: Number(l.depth ?? 4),
      priorityOrder: Number(l.priority_order ?? 100),
    }));
    return {
      id,
      workspaceScope: String(row.workspace_scope ?? ''),
      entityKind: (row.entity_kind as UnifiedPersona['entityKind']) ?? 'character',
      name: String(row.name ?? ''),
      characterName: String(row.character_name ?? ''),
      userName: String(row.user_name ?? '你'),
      tagline: String(row.tagline ?? ''),
      characterPersona: String(row.character_persona ?? ''),
      userPersona: String(row.user_persona ?? ''),
      greeting: String(row.greeting ?? ''),
      alternateGreetings: JSON.parse(String(row.alt_greetings_json ?? '[]')) as string[],
      authorsNote: String(row.authors_note ?? ''),
      authorsNoteDepth: Number(row.authors_note_depth ?? 2),
      systemFraming: String(row.system_framing ?? ''),
      assistantPrefill: String(row.assistant_prefill ?? ''),
      proseSerif: Number(row.prose_serif ?? 1) === 1,
      ...(row.temperature != null ? { temperature: Number(row.temperature) } : {}),
      ...(row.top_p != null ? { topP: Number(row.top_p) } : {}),
      visualAnchorPrompt: String(row.visual_anchor_prompt ?? ''),
      ...(row.avatar_asset_id ? { avatarAssetId: String(row.avatar_asset_id) } : {}),
      ...(row.avatar_sha256 ? { avatarSha256: String(row.avatar_sha256) } : {}),
      sheetAssetIds: JSON.parse(String(row.sheet_asset_ids_json ?? '[]')) as string[],
      ...(row.voice_asset_id ? { voiceAssetId: String(row.voice_asset_id) } : {}),
      displayRegexRules: JSON.parse(String(row.display_regex_json ?? '[]')),
      lorebook,
      promptBlocks: JSON.parse(String(row.prompt_blocks_json ?? '[]')) as PersonaPromptBlock[],
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }
}
