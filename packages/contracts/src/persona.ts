/**
 * 029 · 跨区单真源角色与场景设定库（UnifiedPersona & LorebookEntryRecord）契约
 */

import type { StudioRef } from "./studio.js";

export type PersonaEntityKind = "character" | "scene" | "prop";

export type LorebookPosition = "before_char" | "after_char" | "at_depth";

export interface LorebookEntryRecord {
  id: string;
  personaId: string;
  title: string;
  keywords: string;
  content: string;
  constant: boolean;
  enabled: boolean;
  recursive?: boolean;
  position?: LorebookPosition;
  depth?: number;
  priorityOrder?: number;
}

export interface PersonaPromptBlock {
  id: string;
  name: string;
  role: "system" | "user" | "assistant";
  position: "before_input" | "after_input";
  content: string;
  enabled: boolean;
}

export interface UnifiedPersona {
  id: string;
  workspaceScope: string;
  entityKind: PersonaEntityKind;
  name: string;
  characterName: string;
  userName: string;
  tagline: string;
  characterPersona: string;
  userPersona: string;
  greeting: string;
  alternateGreetings: string[];
  authorsNote: string;
  authorsNoteDepth?: number;
  systemFraming: string;
  assistantPrefill: string;
  proseSerif: boolean;
  temperature?: number;
  topP?: number;
  visualAnchorPrompt: string;
  avatarAssetId?: string;
  avatarSha256?: string;
  sheetAssetIds: string[];
  voiceAssetId?: string;
  displayRegexRules?: Array<{
    id: string;
    pattern: string;
    replacement: string;
    enabled: boolean;
  }>;
  lorebook: LorebookEntryRecord[];
  promptBlocks: PersonaPromptBlock[];
  createdAt: string;
  updatedAt: string;
}

export interface SavePersonaInput {
  sessionId?: string;
  id?: string;
  entityKind?: PersonaEntityKind;
  name: string;
  characterName?: string;
  userName?: string;
  tagline?: string;
  characterPersona?: string;
  userPersona?: string;
  greeting?: string;
  alternateGreetings?: string[];
  authorsNote?: string;
  authorsNoteDepth?: number;
  systemFraming?: string;
  assistantPrefill?: string;
  proseSerif?: boolean;
  temperature?: number;
  topP?: number;
  visualAnchorPrompt?: string;
  avatarAssetId?: string | null;
  sheetAssetIds?: string[];
  voiceAssetId?: string | null;
  displayRegexRules?: Array<{
    id: string;
    pattern: string;
    replacement: string;
    enabled: boolean;
  }>;
  lorebook?: Array<Omit<LorebookEntryRecord, "personaId">>;
  promptBlocks?: PersonaPromptBlock[];
}

export interface CompiledOmniBundle {
  rewrittenPrompt: string;
  matchedPersonas: Array<{ id: string; name: string; entityKind: PersonaEntityKind }>;
  mode: "none" | "first_last_frame" | "omni_multi_ref";
  references: StudioRef[];
}
