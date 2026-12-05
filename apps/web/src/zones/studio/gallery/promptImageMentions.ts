/**
 * Adapted from CookSleep/gpt_image_playground (src/lib/promptImageMentions.ts)
 * Copyright (c) 2026 CookSleep (MIT License, see THIRD_PARTY_NOTICES.md).
 * Cleanly typed for Porta Studio V3 floating composer.
 */

export interface ImagePinComment {
  x: number;
  y: number;
  text: string;
}

export interface StudioRefImage {
  id: string;
  assetId?: string;
  sha256?: string;
  dataUrl: string;
  label?: string;
  role?: "first_frame" | "last_frame" | "style_ref" | "subject_ref" | "mask" | "controlnet";
  comments?: ImagePinComment[];
}

const MENTION_START = "\u2063";
const MENTION_END = "\u2064";
const MENTION_DATA_START = "\u2065";
const SELECTED_IMAGE_MENTION_RE = /\u2063@图(\d+)\u2064/g;
const IMAGE_COMMENT_MENTION_RE = /\u2063@图(\d+) 评论\u2065([^\u2064]*)\u2064/g;
const SELECTED_MENTION_RE = /\u2063(@图(\d+)(?: 评论)?)(?:\u2065[^\u2064]*)?\u2064/g;

export interface AtImageQuery {
  start: number;
  query: string;
}

export function getImageMentionLabel(index: number): string {
  return `@图${index + 1}`;
}

export function getSelectedImageMentionLabel(index: number): string {
  return `${MENTION_START}${getImageMentionLabel(index)}${MENTION_END}`;
}

export function stripImageMentionMarkers(prompt: string): string {
  return prompt.replace(/\u2065[^\u2064]*/g, "").replace(/[\u2063\u2064]/g, "");
}

export function getPromptIndexFromVisibleIndex(prompt: string, visibleIndex: number): number {
  let visible = 0;
  for (let i = 0; i < prompt.length; i++) {
    if (prompt[i] === MENTION_DATA_START) {
      while (i + 1 < prompt.length && prompt[i + 1] !== MENTION_END) i++;
      continue;
    }
    if (prompt[i] === MENTION_END) continue;
    if (visible >= visibleIndex) return i;
    if (prompt[i] === MENTION_START) continue;
    visible++;
  }
  return prompt.length;
}

export function getAtImageQuery(
  visiblePrompt: string,
  visibleCursor: number,
  images: Pick<StudioRefImage[], "length">,
): AtImageQuery | null {
  if (images.length === 0) return null;
  const before = visiblePrompt.slice(0, visibleCursor);
  const atIndex = before.lastIndexOf("@");
  if (atIndex < 0) return null;
  const query = before.slice(atIndex + 1);
  if (/\s/.test(query)) return null;
  return { start: atIndex, query };
}

export function imageMentionMatches(query: string, index: number): boolean {
  const norm = query.trim().toLowerCase();
  if (!norm) return true;
  const oneBased = String(index + 1);
  return oneBased.includes(norm) || `图${oneBased}`.toLowerCase().includes(norm);
}

export function insertImageMentionAtVisibleRange(
  rawPrompt: string,
  visibleStart: number,
  visibleCursor: number,
  imageIndex: number,
): { prompt: string; visibleCursor: number } {
  const rawStart = getPromptIndexFromVisibleIndex(rawPrompt, visibleStart);
  const rawEnd = getPromptIndexFromVisibleIndex(rawPrompt, visibleCursor);
  const mention = getSelectedImageMentionLabel(imageIndex);
  const visibleLabel = getImageMentionLabel(imageIndex);
  return {
    prompt: `${rawPrompt.slice(0, rawStart)}${mention}${rawPrompt.slice(rawEnd)}`,
    visibleCursor: visibleStart + visibleLabel.length,
  };
}

export function deleteWholeMentionOnBackspace(
  rawPrompt: string,
  visibleCursor: number,
): { prompt: string; visibleCursor: number } | null {
  if (visibleCursor <= 0) return null;
  for (const match of rawPrompt.matchAll(SELECTED_MENTION_RE)) {
    if (match.index === undefined) continue;
    const visStart = stripImageMentionMarkers(rawPrompt.slice(0, match.index)).length;
    const visEnd = visStart + match[1]!.length;
    if (visibleCursor > visStart && visibleCursor <= visEnd) {
      return {
        prompt: rawPrompt.slice(0, match.index) + rawPrompt.slice(match.index + match[0].length),
        visibleCursor: visStart,
      };
    }
  }
  return null;
}

export function remapImageMentionsForOrder(
  rawPrompt: string,
  prevImages: StudioRefImage[],
  nextImages: StudioRefImage[],
): string {
  const resolveNext = (n: string): number | null => {
    const prev = prevImages[Number(n) - 1];
    if (!prev) return null;
    return nextImages.findIndex((img) => img.id === prev.id);
  };
  return rawPrompt
    .replace(IMAGE_COMMENT_MENTION_RE, (text, n: string, data: string) => {
      const nextIdx = resolveNext(n);
      if (nextIdx === null) return text;
      return nextIdx >= 0
        ? `${MENTION_START}@图${nextIdx + 1} 评论${MENTION_DATA_START}${data}${MENTION_END}`
        : "";
    })
    .replace(SELECTED_IMAGE_MENTION_RE, (text, n: string) => {
      const nextIdx = resolveNext(n);
      if (nextIdx === null) return text;
      return nextIdx >= 0 ? getSelectedImageMentionLabel(nextIdx) : "";
    });
}

function parsePinComments(encoded: string): ImagePinComment[] {
  try {
    const raw: unknown = JSON.parse(decodeURIComponent(encoded));
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const rec = item as Record<string, unknown>;
      if (typeof rec.x !== "number" || typeof rec.y !== "number" || typeof rec.text !== "string") {
        return [];
      }
      return [
        {
          x: Math.min(1, Math.max(0, rec.x)),
          y: Math.min(1, Math.max(0, rec.y)),
          text: rec.text,
        },
      ];
    });
  } catch {
    return [];
  }
}

export function getImageCommentMention(index: number, comments: ImagePinComment[]): string {
  const clean = comments.map((c) => ({
    x: Math.round(c.x * 10000) / 10000,
    y: Math.round(c.y * 10000) / 10000,
    text: c.text.replace(/[\u2063-\u2065]/g, ""),
  }));
  return `${MENTION_START}@图${index + 1} 评论${MENTION_DATA_START}${encodeURIComponent(JSON.stringify(clean))}${MENTION_END}`;
}

export function upsertImageCommentMention(
  rawPrompt: string,
  index: number,
  comments: ImagePinComment[],
  visiblePos: number,
): string {
  let replaced = false;
  const updated = rawPrompt.replace(IMAGE_COMMENT_MENTION_RE, (text, n: string) => {
    if (Number(n) - 1 !== index || replaced) return text;
    replaced = true;
    return comments.length > 0 ? getImageCommentMention(index, comments) : "";
  });
  if (replaced || comments.length === 0) return updated;
  const rawIdx = getPromptIndexFromVisibleIndex(rawPrompt, visiblePos);
  const suffix = getImageCommentMention(index, comments);
  const sep = rawPrompt.length > 0 && !rawPrompt.endsWith(" ") ? " " : "";
  return `${rawPrompt.slice(0, rawIdx)}${sep}${suffix}${rawPrompt.slice(rawIdx)}`;
}

export type PromptMentionPart =
  | { type: "text"; text: string }
  | { type: "mention"; text: string; imageIndex: number; hasComments?: boolean };

export function getPromptMentionParts(
  rawPrompt: string,
  images: StudioRefImage[],
): PromptMentionPart[] {
  const parts: PromptMentionPart[] = [];
  let lastIndex = 0;
  for (const match of rawPrompt.matchAll(SELECTED_MENTION_RE)) {
    const label = match[1]!;
    const idx = Number(match[2]) - 1;
    if (match.index === undefined || !images[idx]) continue;
    if (match.index > lastIndex) {
      parts.push({
        type: "text",
        text: stripImageMentionMarkers(rawPrompt.slice(lastIndex, match.index)),
      });
    }
    parts.push({
      type: "mention",
      text: label,
      imageIndex: idx,
      hasComments: match[0].includes(MENTION_DATA_START),
    });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < rawPrompt.length) {
    parts.push({ type: "text", text: stripImageMentionMarkers(rawPrompt.slice(lastIndex)) });
  }
  return parts.length > 0 ? parts : [{ type: "text", text: stripImageMentionMarkers(rawPrompt) }];
}

export function normalizePromptMentionsForSubmit(rawPrompt: string, imageCount: number): string {
  const withComments = rawPrompt.replace(
    IMAGE_COMMENT_MENTION_RE,
    (_full, n: string, encoded: string) => {
      const idx = Number(n) - 1;
      const pins = parsePinComments(encoded);
      if (!pins.length || idx < 0 || idx >= imageCount) return "";
      const notes = pins
        .map(
          (p, i) =>
            `${i + 1}. (X=${Math.round(p.x * 100)}%, Y=${Math.round(p.y * 100)}%) ${p.text}`,
        )
        .join("; ");
      return `[image ${n} notes: ${notes}]`;
    },
  );
  const replaced = withComments
    .replace(SELECTED_IMAGE_MENTION_RE, (text, n: string) => {
      const idx = Number(n) - 1;
      return idx >= 0 && idx < imageCount ? `[image ${n}]` : stripImageMentionMarkers(text);
    })
    .replace(/@图(\d+)/g, (text, n: string) => {
      const idx = Number(n) - 1;
      return idx >= 0 && idx < imageCount ? `[image ${n}]` : text;
    });
  return stripImageMentionMarkers(replaced).trim();
}
