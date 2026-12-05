import { useRef, useState } from "react";
import { Button, Icon } from "../../../ui";
import { extractPngCharaJson, parseTavernJsonObject } from "./stAdapter";
import { buildTavernCardV2Export } from "./tavernSessionBridge";
import {
  DEFAULT_TAVERN_PRESETS,
  type LorebookEntry,
  type PromptBlockSlot,
  type TavernCardPreset,
  type TavernStudioState,
} from "./tavernTypes";
import "./tavern.css";

interface TavernSheetProps {
  open: boolean;
  state: TavernStudioState;
  onChange: (next: TavernStudioState) => void;
  onStartGreetingSession: (preset: TavernCardPreset) => void;
  onClose: () => void;
}

export function TavernSheet({
  open,
  state,
  onChange,
  onStartGreetingSession,
  onClose,
}: TavernSheetProps) {
  const [tab, setTab] = useState<"persona" | "lorebook" | "framing">("persona");
  const [importMsg, setImportMsg] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  if (!open) return null;

  const active =
    state.presets.find((p) => p.id === state.activePresetId) ?? state.presets[0];
  const promptBlocks = active.promptBlocks ?? [];

  const updateActive = (patch: Partial<TavernCardPreset>) => {
    onChange({
      ...state,
      presets: state.presets.map((p) => (p.id === active.id ? { ...p, ...patch } : p)),
    });
  };

  const handleImportFile = async (file: File) => {
    try {
      const baseName = file.name.replace(/\.(json|png)$/i, "");
      const raw = file.name.toLowerCase().endsWith(".png")
        ? await extractPngCharaJson(file)
        : JSON.parse(await file.text());
      const parsed = parseTavernJsonObject(raw, baseName);
      if (parsed.kind === "character") {
        onChange({
          ...state,
          activePresetId: parsed.preset.id,
          presets: [...state.presets, parsed.preset],
        });
        setImportMsg(`已导入角色卡「${parsed.preset.name}」（含 ${parsed.preset.lorebook.length} 条世界书）`);
        setTab("persona");
      } else if (parsed.kind === "lorebook") {
        updateActive({ lorebook: [...active.lorebook, ...parsed.entries] });
        setImportMsg(`已向当前卡片并入 ${parsed.entries.length} 条世界书词条`);
        setTab("lorebook");
      } else {
        updateActive({
          promptBlocks: parsed.blocks,
          ...(parsed.temperature !== undefined ? { temperature: parsed.temperature } : {}),
          ...(parsed.topP !== undefined ? { topP: parsed.topP } : {}),
        });
        setImportMsg(`已导入预设包「${parsed.name}」（共 ${parsed.blocks.length} 个提示词条目槽）`);
        setTab("framing");
      }
    } catch (err) {
      setImportMsg(`导入失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const exportCurrentCard = () => {
    const v2Card = buildTavernCardV2Export(active);
    const blob = new Blob([JSON.stringify(v2Card, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${active.name || "tavern-card"}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const addCustomPreset = () => {
    const id = `custom-${Date.now().toString(36)}`;
    const fresh: TavernCardPreset = {
      id,
      name: `自定义设定 #${state.presets.length + 1}`,
      characterName: "新角色",
      userName: "你",
      tagline: "自定义角色扮演或故事创作卡片",
      characterPersona: "",
      userPersona: "",
      greeting: "",
      authorsNote: "",
      systemFraming: "",
      assistantPrefill: "",
      proseSerif: true,
      lorebook: [],
      promptBlocks: [],
    };
    onChange({ ...state, activePresetId: id, presets: [...state.presets, fresh] });
  };

  const addLoreEntry = () => {
    const item: LorebookEntry = {
      id: `lore-${Date.now().toString(36)}`,
      title: "新设定词条",
      keywords: "",
      content: "",
      constant: false,
      enabled: true,
    };
    updateActive({ lorebook: [...active.lorebook, item] });
  };

  const updateLore = (id: string, patch: Partial<LorebookEntry>) => {
    updateActive({
      lorebook: active.lorebook.map((l) => (l.id === id ? { ...l, ...patch } : l)),
    });
  };

  const updateSlot = (id: string, patch: Partial<PromptBlockSlot>) => {
    updateActive({
      promptBlocks: promptBlocks.map((b) => (b.id === id ? { ...b, ...patch } : b)),
    });
  };

  return (
    <div className="tavern-backdrop" onClick={onClose}>
      <aside
        className="tavern-sheet"
        aria-label="酒馆与故事工坊设定台"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="tavern-sheet-head">
          <div>
            <h2 className="tavern-sheet-title">纯聊 · 酒馆与故事设定台</h2>
            <p className="tavern-sheet-sub">
              原生兼容导入 SillyTavern 角色卡（.png/.json）、世界书与预设条目包
            </p>
          </div>
          <div className="chat-view-toggle">
            <input
              ref={fileRef}
              type="file"
              accept=".json,.png,image/png,application/json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void handleImportFile(f);
              }}
            />
            <Button size="sm" onClick={() => fileRef.current?.click()}>
              <Icon name="folder" size={12} /> 导入酒馆文件
            </Button>
            <Button size="sm" variant="quiet" onClick={exportCurrentCard} title="导出当前设定 JSON">
              导出
            </Button>
            <Button size="sm" variant="quiet" onClick={onClose}>
              <Icon name="close" size={14} />
            </Button>
          </div>
        </header>

        {importMsg && <div className="tavern-import-banner">{importMsg}</div>}

        <div className="tavern-preset-strip">
          {state.presets.map((p) => (
            <button
              key={p.id}
              type="button"
              className={`tavern-preset-chip ${p.id === active.id ? "is-active" : ""}`}
              onClick={() => onChange({ ...state, activePresetId: p.id })}
            >
              {p.name}
            </button>
          ))}
          <button type="button" className="tavern-preset-chip" onClick={addCustomPreset}>
            <Icon name="plus" size={11} /> 新建卡片
          </button>
        </div>

        <div className="tavern-subtabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "persona"}
            className={`tavern-subtab ${tab === "persona" ? "is-active" : ""}`}
            onClick={() => setTab("persona")}
          >
            角色与开场
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "lorebook"}
            className={`tavern-subtab ${tab === "lorebook" ? "is-active" : ""}`}
            onClick={() => setTab("lorebook")}
          >
            世界书 ({active.lorebook.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "framing"}
            className={`tavern-subtab ${tab === "framing" ? "is-active" : ""}`}
            onClick={() => setTab("framing")}
          >
            预设条目链 ({promptBlocks.length})
          </button>
        </div>

        <div className="tavern-sheet-body">
          {tab === "persona" && (
            <div className="tavern-form-stack">
              <div className="tavern-row-2">
                <label className="tavern-field">
                  <span>卡片标题</span>
                  <input
                    className="ui-input"
                    value={active.name}
                    onChange={(e) => updateActive({ name: e.target.value })}
                  />
                </label>
                <label className="tavern-field">
                  <span>对方称呼 ({"{{char}}"})</span>
                  <input
                    className="ui-input"
                    value={active.characterName}
                    onChange={(e) => updateActive({ characterName: e.target.value })}
                  />
                </label>
              </div>

              <div className="tavern-row-2">
                <label className="tavern-field">
                  <span>你的称呼 ({"{{user}}"})</span>
                  <input
                    className="ui-input"
                    value={active.userName}
                    onChange={(e) => updateActive({ userName: e.target.value })}
                  />
                </label>
                <label className="tavern-check-inline">
                  <input
                    type="checkbox"
                    checked={active.proseSerif}
                    onChange={(e) => updateActive({ proseSerif: e.target.checked })}
                  />
                  <span>正文启用书卷衬线排版</span>
                </label>
              </div>

              <label className="tavern-field">
                <span>角色背景与性格设定（Character Persona）</span>
                <textarea
                  className="ui-textarea"
                  rows={4}
                  value={active.characterPersona}
                  onChange={(e) => updateActive({ characterPersona: e.target.value })}
                  placeholder="描述角色的身份、说话语气、性格细节或叙事笔触…"
                />
              </label>

              <label className="tavern-field">
                <span>你的身份设定（User Persona，可选）</span>
                <textarea
                  className="ui-textarea"
                  rows={2}
                  value={active.userPersona}
                  onChange={(e) => updateActive({ userPersona: e.target.value })}
                />
              </label>

              <label className="tavern-field">
                <span>
                  开场白（First Message）
                  {(active.alternateGreetings?.length ?? 0) > 0 && (
                    <Button
                      size="sm"
                      variant="quiet"
                      onClick={() => {
                        const alts = [active.greeting, ...(active.alternateGreetings ?? [])];
                        updateActive({
                          greeting: alts[1] ?? active.greeting,
                          alternateGreetings: [...alts.slice(2), alts[0]],
                        });
                      }}
                    >
                      切换备选开场 ({active.alternateGreetings!.length})
                    </Button>
                  )}
                </span>
                <textarea
                  className="ui-textarea"
                  rows={4}
                  value={active.greeting}
                  onChange={(e) => updateActive({ greeting: e.target.value })}
                />
              </label>
            </div>
          )}

          {tab === "lorebook" && (
            <div className="tavern-form-stack">
              <div className="tavern-lore-toolbar">
                <span className="tavern-hint">
                  支持直接点击顶部「导入酒馆文件」并入标准 World Info `.json` 词条库。
                </span>
                <Button size="sm" onClick={addLoreEntry}>
                  <Icon name="plus" size={12} /> 新增词条
                </Button>
              </div>

              {active.lorebook.length === 0 ? (
                <div className="tavern-empty">当前卡片暂无世界书词条，可手动添加或导入 JSON。</div>
              ) : (
                active.lorebook.map((entry) => (
                  <div key={entry.id} className="tavern-lore-card">
                    <div className="tavern-lore-head">
                      <input
                        className="ui-input tavern-lore-title"
                        value={entry.title}
                        onChange={(e) => updateLore(entry.id, { title: e.target.value })}
                      />
                      <label className="tavern-check-inline">
                        <input
                          type="checkbox"
                          checked={entry.constant}
                          onChange={(e) => updateLore(entry.id, { constant: e.target.checked })}
                        />
                        <span>常驻</span>
                      </label>
                      <Button
                        size="sm"
                        variant="quiet"
                        onClick={() =>
                          updateActive({
                            lorebook: active.lorebook.filter((l) => l.id !== entry.id),
                          })
                        }
                      >
                        <Icon name="trash" size={12} />
                      </Button>
                    </div>
                    {!entry.constant && (
                      <input
                        className="ui-input"
                        value={entry.keywords}
                        onChange={(e) => updateLore(entry.id, { keywords: e.target.value })}
                        placeholder="触发关键词（逗号分隔）"
                      />
                    )}
                    <textarea
                      className="ui-textarea"
                      rows={3}
                      value={entry.content}
                      onChange={(e) => updateLore(entry.id, { content: e.target.value })}
                    />
                  </div>
                ))
              )}
            </div>
          )}

          {tab === "framing" && (
            <div className="tavern-form-stack">
              {promptBlocks.length > 0 && (
                <div className="tavern-form-stack">
                  <div className="tavern-lore-toolbar">
                    <span className="tavern-hint">
                      已挂载外部预设条目链（自动解析 `{"{{char}}"}` / `{"{{user}}"}` 宏）：
                    </span>
                    <Button
                      size="sm"
                      variant="quiet"
                      onClick={() => updateActive({ promptBlocks: [] })}
                    >
                      清空条目链
                    </Button>
                  </div>
                  {promptBlocks.map((slot) => (
                    <div key={slot.id} className="tavern-lore-card">
                      <div className="tavern-lore-head">
                        <label className="tavern-check-inline">
                          <input
                            type="checkbox"
                            checked={slot.enabled}
                            onChange={(e) => updateSlot(slot.id, { enabled: e.target.checked })}
                          />
                          <strong>{slot.name}</strong>
                        </label>
                        <span className="tavern-hint mono">
                          {slot.role} · {slot.position === "after_input" ? "输入后" : "输入前"}
                        </span>
                      </div>
                      <textarea
                        className="ui-textarea"
                        rows={2}
                        value={slot.content}
                        onChange={(e) => updateSlot(slot.id, { content: e.target.value })}
                      />
                    </div>
                  ))}
                </div>
              )}

              <label className="tavern-field">
                <span>顶层自定义系统框架（System Prompt）</span>
                <textarea
                  className="ui-textarea"
                  rows={3}
                  value={active.systemFraming}
                  onChange={(e) => updateActive({ systemFraming: e.target.value })}
                  placeholder="可选：填写顶层世界规则或导入 SillyTavern 预设 JSON…"
                />
              </label>

              <label className="tavern-field">
                <span>深度插入 · 文风与视角锚点（Author's Note / Post-History）</span>
                <textarea
                  className="ui-textarea"
                  rows={3}
                  value={active.authorsNote}
                  onChange={(e) => updateActive({ authorsNote: e.target.value })}
                />
              </label>

              <label className="tavern-field">
                <span>回复起始引导槽位（Assistant Prefill）</span>
                <input
                  className="ui-input"
                  value={active.assistantPrefill}
                  onChange={(e) => updateActive({ assistantPrefill: e.target.value })}
                />
              </label>
            </div>
          )}
        </div>

        <footer className="tavern-sheet-foot">
          <Button
            size="sm"
            variant="quiet"
            onClick={() =>
              onChange({
                ...state,
                presets: DEFAULT_TAVERN_PRESETS,
                activePresetId: "tavern-rain",
              })
            }
          >
            恢复内置示例卡
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              onStartGreetingSession(active);
              onClose();
            }}
          >
            <Icon name="sparkles" size={13} />
            以此设定开启新章节
          </Button>
        </footer>
      </aside>
    </div>
  );
}
