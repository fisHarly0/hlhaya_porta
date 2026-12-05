/**
 * 029 · @角色 / @场景 全能多图参考编译器（OmniReferenceCompiler）
 * 槽位映射与首尾帧/多参考自动分流思想参考自 LocalMiniDrama (MIT)
 */

import type { CompiledOmniBundle, StudioRef, UnifiedPersona } from '@hlhaya-porta/contracts';
import type { PersonaStore } from './persona-store.js';
import type { StudioStore } from './studio-store.js';

export interface CompileOmniOptions {
  rawPrompt: string;
  workspaceId: string;
  isolatedClientRepo: boolean;
  mediaKind: 'image' | 'video';
  explicitRefs?: StudioRef[];
  maxRefs?: number;
}

export function compileOmniPrompt(
  opts: CompileOmniOptions,
  deps: { personas: PersonaStore; studio: StudioStore },
): CompiledOmniBundle {
  const maxRefs = Math.max(1, Math.min(8, opts.maxRefs ?? 8));
  const visiblePersonas = deps.personas.list(opts.workspaceId, opts.isolatedClientRepo);

  // 构建最长别名优先索引：左起贪婪扫描，既保证出现顺序（首帧在前、尾帧在后），又避免 @苏晚 误吞 @苏晚晴 的前缀
  const aliasEntries: Array<{ alias: string; persona: UnifiedPersona }> = [];
  const seenAlias = new Set<string>();
  const prioritizedPersonas = [...visiblePersonas].sort((a, b) => {
    const aLocal = a.workspaceScope === opts.workspaceId ? 1 : 0;
    const bLocal = b.workspaceScope === opts.workspaceId ? 1 : 0;
    return bLocal - aLocal;
  });
  for (const p of prioritizedPersonas) {
    for (const rawAlias of [p.characterName.trim(), p.name.trim()]) {
      if (rawAlias && !seenAlias.has(rawAlias)) {
        seenAlias.add(rawAlias);
        aliasEntries.push({ alias: rawAlias, persona: p });
      }
    }
  }
  aliasEntries.sort((a, b) => b.alias.length - a.alias.length);

  const matched: UnifiedPersona[] = [];
  const matchedSet = new Set<string>();
  const segments: Array<{ kind: 'text'; value: string } | { kind: 'mention'; persona: UnifiedPersona }> = [];
  const src = opts.rawPrompt;
  let cursor = 0;
  let plainStart = 0;

  while (cursor < src.length) {
    if (src[cursor] === '@') {
      const hit = aliasEntries.find((entry) => src.startsWith(entry.alias, cursor + 1));
      if (hit) {
        if (cursor > plainStart) {
          segments.push({ kind: 'text', value: src.slice(plainStart, cursor) });
        }
        segments.push({ kind: 'mention', persona: hit.persona });
        if (!matchedSet.has(hit.persona.id)) {
          matchedSet.add(hit.persona.id);
          matched.push(hit.persona);
        }
        cursor += 1 + hit.alias.length;
        plainStart = cursor;
        continue;
      }
    }
    cursor += 1;
  }
  if (plainStart < src.length) {
    segments.push({ kind: 'text', value: src.slice(plainStart) });
  }

  const orderedRefs: StudioRef[] = [];
  const seenAssets = new Set<string>();

  const pushAsset = (
    assetId: string,
    role: 'first_frame' | 'last_frame' | 'subject_ref' | 'style_ref',
    knownSha?: string,
  ): number | null => {
    if (seenAssets.has(assetId)) {
      return orderedRefs.findIndex((r) => r.assetId === assetId) + 1;
    }
    if (orderedRefs.length >= maxRefs) return null;
    try {
      const asset = deps.studio.asset(assetId, opts.workspaceId);
      const sha = knownSha && knownSha === asset.sha256 ? knownSha : asset.sha256;
      seenAssets.add(assetId);
      orderedRefs.push({ assetId, expectedSha256: sha, role });
      return orderedRefs.length;
    } catch {
      return null;
    }
  };

  for (const exp of opts.explicitRefs ?? []) {
    if (
      exp.role === 'first_frame' ||
      exp.role === 'last_frame' ||
      exp.role === 'subject_ref' ||
      exp.role === 'style_ref'
    ) {
      pushAsset(exp.assetId, exp.role, exp.expectedSha256);
    }
  }

  const anchorNotes: string[] = [];
  const slotLabelByPersonaId = new Map<string, string>();
  for (const p of matched) {
    const roleHint: 'subject_ref' | 'style_ref' =
      p.entityKind === 'scene' ? 'style_ref' : 'subject_ref';
    let slotIdx: number | null = null;
    if (p.avatarAssetId) {
      slotIdx = pushAsset(p.avatarAssetId, roleHint, p.avatarSha256);
    }
    for (const sheetId of p.sheetAssetIds) {
      const sheetIdx = pushAsset(sheetId, roleHint);
      if (slotIdx === null && sheetIdx !== null) {
        slotIdx = sheetIdx;
      }
    }

    const displayName = p.characterName.trim() || p.name.trim();
    const slotTag = slotIdx !== null ? `[image ${slotIdx}]` : '';
    slotLabelByPersonaId.set(p.id, slotTag ? `${displayName} (${slotTag})` : displayName);

    if (p.visualAnchorPrompt.trim()) {
      anchorNotes.push(
        `${displayName}${slotTag ? ` ${slotTag}` : ''} 外观锚点：${p.visualAnchorPrompt.trim()}`,
      );
    }
  }

  const workingPrompt = segments
    .map((seg) =>
      seg.kind === 'text'
        ? seg.value
        : slotLabelByPersonaId.get(seg.persona.id) ??
          (seg.persona.characterName.trim() || seg.persona.name.trim()),
    )
    .join('');

  const rewrittenPrompt =
    anchorNotes.length > 0
      ? `${workingPrompt.trim()}\n\n${anchorNotes.join('\n')}`
      : workingPrompt.trim();

  let mode: CompiledOmniBundle['mode'] = 'none';
  if (orderedRefs.length > 0) {
    if (opts.mediaKind === 'video' && orderedRefs.length <= 2) {
      mode = 'first_last_frame';
      orderedRefs[0] = { ...orderedRefs[0]!, role: 'first_frame' };
      if (orderedRefs[1]) {
        orderedRefs[1] = { ...orderedRefs[1]!, role: 'last_frame' };
      }
    } else {
      mode = 'omni_multi_ref';
    }
  }

  return {
    rewrittenPrompt,
    matchedPersonas: matched.map((p) => ({
      id: p.id,
      name: p.characterName || p.name,
      entityKind: p.entityKind,
    })),
    mode,
    references: orderedRefs,
  };
}
