import { useCallback, useEffect, useRef, useState } from "react";
import type { SavePersonaInput, UnifiedPersona } from "@hlhaya-porta/contracts";
import type { DaemonConnectionConfig } from "../../../shared/daemon-client";
import { studioClient } from "../../../shared/studio-client";
import {
  DEFAULT_TAVERN_PRESETS,
  loadTavernState,
  saveTavernState,
  type TavernCardPreset,
  type TavernStudioState,
} from "./tavernTypes";

const MIGRATION_FLAG = "hlhaya_porta.tavern.migrated_v29";

export function unifiedPersonaToPreset(p: UnifiedPersona): TavernCardPreset {
  return {
    id: p.id,
    name: p.name,
    characterName: p.characterName,
    userName: p.userName,
    tagline: p.tagline,
    characterPersona: p.characterPersona,
    userPersona: p.userPersona,
    greeting: p.greeting,
    alternateGreetings: p.alternateGreetings,
    authorsNote: p.authorsNote,
    systemFraming: p.systemFraming,
    assistantPrefill: p.assistantPrefill,
    proseSerif: p.proseSerif,
    ...(p.temperature !== undefined ? { temperature: p.temperature } : {}),
    ...(p.topP !== undefined ? { topP: p.topP } : {}),
    lorebook: p.lorebook.map((l) => ({
      id: l.id,
      title: l.title,
      keywords: l.keywords,
      content: l.content,
      constant: l.constant,
      enabled: l.enabled,
    })),
    promptBlocks: p.promptBlocks,
  };
}

export function presetToSaveInput(
  preset: TavernCardPreset,
  sessionId?: string,
): SavePersonaInput {
  return {
    ...(sessionId ? { sessionId } : {}),
    id: preset.id,
    entityKind: "character",
    name: preset.name || preset.characterName || "未命名角色",
    characterName: preset.characterName,
    userName: preset.userName,
    tagline: preset.tagline,
    characterPersona: preset.characterPersona,
    userPersona: preset.userPersona,
    greeting: preset.greeting,
    alternateGreetings: preset.alternateGreetings ?? [],
    authorsNote: preset.authorsNote,
    systemFraming: preset.systemFraming,
    assistantPrefill: preset.assistantPrefill,
    proseSerif: preset.proseSerif,
    ...(preset.temperature !== undefined ? { temperature: preset.temperature } : {}),
    ...(preset.topP !== undefined ? { topP: preset.topP } : {}),
    lorebook: preset.lorebook.map((l, idx) => ({
      id: l.id,
      title: l.title,
      keywords: l.keywords,
      content: l.content,
      constant: l.constant,
      enabled: l.enabled,
      priorityOrder: idx * 10,
    })),
    promptBlocks: preset.promptBlocks ?? [],
  };
}

function presetSignature(preset: TavernCardPreset): string {
  return JSON.stringify(presetToSaveInput(preset));
}

export function useTavernPersonaSync(
  conn: DaemonConnectionConfig,
  activeSessionId?: string,
): [TavernStudioState, (next: TavernStudioState | ((prev: TavernStudioState) => TavernStudioState)) => void] {
  const [tavern, setTavernState] = useState<TavernStudioState>(() => loadTavernState());
  const tavernRef = useRef<TavernStudioState>(tavern);
  tavernRef.current = tavern;
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const syncedSigsRef = useRef<Map<string, string>>(new Map());
  const loadedScopeRef = useRef<string | null>(null);

  useEffect(() => {
    // 仅在纯预览或未绑定会话时同步全局 localStorage，杜绝受隔离客户工作区角色写入全局存储
    if (conn.mode === "mock" || !activeSessionId) {
      saveTavernState(tavern);
    }
  }, [activeSessionId, conn.mode, tavern]);

  useEffect(() => {
    const scopeKey = `${conn.mode}:${activeSessionId ?? ""}`;
    if (conn.mode === "mock") {
      loadedScopeRef.current = scopeKey;
      return;
    }
    loadedScopeRef.current = null;
    const api = studioClient(conn);
    let cancelled = false;
    void (async () => {
      try {
        let remote = await api.listPersonas(activeSessionId || undefined);
        const migrated = localStorage.getItem(MIGRATION_FLAG) === "1";
        if (remote.length === 0 && !migrated && !activeSessionId) {
          const initialLocal = loadTavernState();
          for (const preset of initialLocal.presets) {
            await api.savePersona(presetToSaveInput(preset, undefined));
          }
          localStorage.setItem(MIGRATION_FLAG, "1");
          remote = await api.listPersonas(undefined);
        }
        if (cancelled) return;
        const mapped = remote.filter((p) => p.entityKind === "character").map(unifiedPersonaToPreset);
        const nextSigs = new Map<string, string>();
        for (const m of mapped) nextSigs.set(m.id, presetSignature(m));
        if (mapped.length === 0) {
          for (const d of DEFAULT_TAVERN_PRESETS) nextSigs.set(d.id, presetSignature(d));
        }
        syncedSigsRef.current = nextSigs;
        loadedScopeRef.current = scopeKey;
        const nextPresets = mapped.length > 0 ? mapped : DEFAULT_TAVERN_PRESETS;
        setTavernState((prev) => {
          const nextState: TavernStudioState = {
            ...prev,
            activePresetId: nextPresets.some((m) => m.id === prev.activePresetId)
              ? prev.activePresetId
              : nextPresets[0]!.id,
            presets: nextPresets,
          };
          tavernRef.current = nextState;
          return nextState;
        });
      } catch {
        if (!cancelled) loadedScopeRef.current = scopeKey;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeSessionId, conn]);

  const updateTavern = useCallback(
    (next: TavernStudioState | ((prev: TavernStudioState) => TavernStudioState)) => {
      const resolved = typeof next === "function" ? next(tavernRef.current) : next;
      tavernRef.current = resolved;
      setTavernState(resolved);
      const scopeKey = `${conn.mode}:${activeSessionId ?? ""}`;
      if (conn.mode === "mock" || loadedScopeRef.current !== scopeKey) return;
      const api = studioClient(conn);
      const changedPayloads: SavePersonaInput[] = [];
      for (const card of resolved.presets) {
        const sig = presetSignature(card);
        if (syncedSigsRef.current.get(card.id) !== sig) {
          syncedSigsRef.current.set(card.id, sig);
          changedPayloads.push(presetToSaveInput(card, activeSessionId || undefined));
        }
      }
      if (changedPayloads.length === 0) return;
      saveQueueRef.current = saveQueueRef.current
        .then(async () => {
          for (const p of changedPayloads) {
            await api.savePersona(p);
          }
        })
        .catch(() => {});
    },
    [activeSessionId, conn],
  );

  return [tavern, updateTavern];
}
