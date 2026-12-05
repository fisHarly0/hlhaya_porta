import type { ChatMessage, SessionDetail } from "@hlhaya-porta/contracts";
import { expandTavernMacros, type TavernCardPreset } from "./tavernTypes";

const GREETING_STORAGE_KEY = "hlhaya_porta.tavern.greetings.v1";

interface StoredGreetingItem {
  id: string;
  text: string;
  createdAt: string;
}

function readGreetingMap(): Record<string, StoredGreetingItem> {
  try {
    const raw = localStorage.getItem(GREETING_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, StoredGreetingItem>)
      : {};
  } catch {
    return {};
  }
}

export function saveSessionGreeting(sessionId: string, preset: TavernCardPreset): StoredGreetingItem | null {
  const clean = expandTavernMacros(preset.greeting.trim(), preset);
  if (!clean) return null;
  const item: StoredGreetingItem = {
    id: `msg-greet-${sessionId}`,
    text: clean,
    createdAt: new Date().toISOString(),
  };
  try {
    const map = readGreetingMap();
    map[sessionId] = item;
    localStorage.setItem(GREETING_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // 忽略本地存储配额限制
  }
  return item;
}

export function loadSessionGreetingText(sessionId: string): string {
  return readGreetingMap()[sessionId]?.text ?? "";
}

export function hydrateSessionMessagesWithGreeting(session?: SessionDetail): ChatMessage[] {
  if (!session) return [];
  const item = readGreetingMap()[session.id];
  if (!item || session.messages.some((m) => m.id === item.id)) return session.messages;
  const greetingMsg: ChatMessage = {
    id: item.id,
    ordinal: 0,
    role: "assistant",
    commitState: "committed",
    createdAt: item.createdAt,
    parts: [{ type: "text", text: item.text }],
  };
  return [greetingMsg, ...session.messages];
}

export function stripTavernEnvelope(text: string): string {
  if (!text.startsWith("[TAVERN_MODE]\n")) return text;
  const startMarker = "[本轮输入]\n";
  const endMarker = "\n[/本轮输入]";
  const startIdx = text.indexOf(startMarker);
  if (startIdx < 0) return text;
  const contentStart = startIdx + startMarker.length;
  const endIdx = text.indexOf(endMarker, contentStart);
  if (endIdx >= 0) return text.slice(contentStart, endIdx);
  const nextSection = text.indexOf("\n\n[", contentStart);
  return nextSection >= 0 ? text.slice(contentStart, nextSection) : text.slice(contentStart);
}

export function buildTavernCardV2Export(preset: TavernCardPreset): Record<string, unknown> {
  return {
    spec: "chara_card_v2",
    spec_version: "2.0",
    data: {
      name: preset.characterName || preset.name,
      description: preset.characterPersona,
      personality: "",
      scenario: "",
      first_mes: preset.greeting,
      alternate_greetings: preset.alternateGreetings ?? [],
      creator_notes: preset.tagline,
      system_prompt: preset.systemFraming,
      post_history_instructions: preset.authorsNote,
      character_book: {
        name: `${preset.name} 世界书`,
        entries: preset.lorebook.map((entry, index) => ({
          id: index,
          comment: entry.title,
          keys: entry.keywords
            .split(/[,，]+/)
            .map((k) => k.trim())
            .filter(Boolean),
          content: entry.content,
          constant: entry.constant,
          enabled: entry.enabled,
        })),
      },
      extensions: {
        porta_preset: preset,
      },
    },
  };
}
