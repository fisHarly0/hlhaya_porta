import { useEffect, useState } from "react";
import type { DaemonConnectionConfig } from "../../../shared/daemon-client";
import { switchboardClient } from "../../../shared/switchboard-client";

export interface ModelChoiceGroup {
  groups: string[];
  models: Array<{ id: string; label: string }>;
}

export const FALLBACK_CHAT_MODELS: Array<{ id: string; label: string }> = [
  { id: "gpt-6-astra", label: "gpt-6-astra" },
  { id: "claude-opus-4-6", label: "claude-opus-4-6" },
  { id: "gemini-3.1-pro", label: "gemini-3.1-pro" },
  { id: "deepseek-r1", label: "deepseek-r1" },
];

export function useAvailableModels(
  conn: DaemonConnectionConfig,
  selectedModel: string,
  setSelectedModel: (model: string) => void,
): ModelChoiceGroup {
  const [choiceGroup, setChoiceGroup] = useState<ModelChoiceGroup>({
    groups: [],
    models: FALLBACK_CHAT_MODELS,
  });

  useEffect(() => {
    if (conn.mode === "mock") {
      setChoiceGroup({ groups: [], models: FALLBACK_CHAT_MODELS });
      return;
    }
    let active = true;
    switchboardClient(conn)
      .state()
      .then((board) => {
        if (!active) return;
        const groups = board.groups.map((g) => `group/${g.id}`);
        const seen = new Set<string>(groups);
        const configured: Array<{ id: string; label: string }> = [];
        for (const ch of board.channels) {
          if (!ch.enabled) continue;
          for (const m of ch.models) {
            if (!m || seen.has(m)) continue;
            seen.add(m);
            configured.push({ id: m, label: `${m} · ${ch.name ?? ch.id}` });
          }
        }
        for (const m of board.models) {
          if (!m.id || seen.has(m.id)) continue;
          seen.add(m.id);
          configured.push({ id: m.id, label: m.id });
        }
        for (const fb of FALLBACK_CHAT_MODELS) {
          if (!seen.has(fb.id)) {
            seen.add(fb.id);
            configured.push(fb);
          }
        }
        setChoiceGroup({ groups, models: configured });
        const allIds = [...groups, ...configured.map((x) => x.id)];
        if (allIds.length > 0 && !allIds.includes(selectedModel)) {
          setSelectedModel(allIds[0]!);
        }
      })
      .catch(() => {
        // 保持内置回退模型列表可用
      });
    return () => {
      active = false;
    };
  }, [conn]);

  return choiceGroup;
}
