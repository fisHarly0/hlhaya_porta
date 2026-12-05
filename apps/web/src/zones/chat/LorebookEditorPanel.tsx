import type { LorebookEntryRecord } from "@hlhaya-porta/contracts";
import { Button, Tag } from "../../ui";

interface LorebookEditorPanelProps {
  entries: Array<Omit<LorebookEntryRecord, "personaId">>;
  matchedEntryIds?: string[];
  onChange: (next: Array<Omit<LorebookEntryRecord, "personaId">>) => void;
}

export function LorebookEditorPanel({
  entries,
  matchedEntryIds = [],
  onChange,
}: LorebookEditorPanelProps) {
  const matchedSet = new Set(matchedEntryIds);

  const addEntry = () => {
    onChange([
      ...entries,
      {
        id: `lore-${Date.now().toString(36)}-${entries.length + 1}`,
        title: `高阶词条 #${entries.length + 1}`,
        keywords: "",
        content: "",
        constant: false,
        enabled: true,
        recursive: false,
        position: "before_char",
        depth: 4,
        priorityOrder: (entries.length + 1) * 10,
      },
    ]);
  };

  const patchEntry = (id: string, patch: Partial<Omit<LorebookEntryRecord, "personaId">>) => {
    onChange(entries.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  };

  const removeEntry = (id: string) => {
    onChange(entries.filter((e) => e.id !== id));
  };

  return (
    <section className="lorebook-pro-panel" data-lorebook-pro="true" aria-label="高阶世界书编辑面板">
      <header className="lorebook-pro-head">
        <div>
          <strong>高阶世界书 (Lorebook Pro)</strong>
          <span className="lorebook-pro-sub">
            支持常驻 / 关键词 / 安全正则 `/pat/i`、`maxDepth=3` 递归唤醒与 `@Depth N` 楼层注入
          </span>
        </div>
        <Button size="sm" variant="quiet" onClick={addEntry}>
          新增词条
        </Button>
      </header>

      {matchedEntryIds.length > 0 && (
        <div className="lorebook-hit-strip" data-lorebook-hits={matchedEntryIds.length}>
          <span>本轮激活词条 ({matchedEntryIds.length})：</span>
          {entries
            .filter((e) => matchedSet.has(e.id))
            .map((e) => (
              <Tag key={e.id} tone="ok">
                {e.title}
              </Tag>
            ))}
        </div>
      )}

      <div className="lorebook-pro-list">
        {entries.map((entry) => {
          const isHit = matchedSet.has(entry.id);
          return (
            <article
              key={entry.id}
              data-lore-entry={entry.id}
              className={`lorebook-pro-item ${isHit ? "is-hit" : ""}`}
            >
              <div className="lorebook-pro-row">
                <input
                  aria-label="词条标题"
                  className="ui-input"
                  placeholder="词条标题"
                  value={entry.title}
                  onChange={(e) => patchEntry(entry.id, { title: e.target.value })}
                />
                <input
                  aria-label="触发关键词或正则"
                  className="ui-input"
                  placeholder="逗号分隔词或 /正则/i"
                  value={entry.keywords}
                  onChange={(e) => patchEntry(entry.id, { keywords: e.target.value })}
                />
              </div>

              <div className="lorebook-pro-flags">
                <label>
                  <input
                    type="checkbox"
                    checked={entry.enabled}
                    onChange={(e) => patchEntry(entry.id, { enabled: e.target.checked })}
                  />
                  启用
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={entry.constant}
                    onChange={(e) => patchEntry(entry.id, { constant: e.target.checked })}
                  />
                  常驻
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={Boolean(entry.recursive)}
                    onChange={(e) => patchEntry(entry.id, { recursive: e.target.checked })}
                  />
                  可递归唤醒
                </label>
                <select
                  aria-label="注入落点"
                  className="ui-select"
                  value={entry.position ?? "before_char"}
                  onChange={(e) =>
                    patchEntry(entry.id, {
                      position: e.target.value as "before_char" | "after_char" | "at_depth",
                    })
                  }
                >
                  <option value="before_char">人设前 (before_char)</option>
                  <option value="after_char">人设后 (after_char)</option>
                  <option value="at_depth">楼层深度 (@Depth)</option>
                </select>
                {entry.position === "at_depth" && (
                  <input
                    aria-label="注入楼层深度"
                    type="number"
                    className="ui-input lorebook-num"
                    min={0}
                    max={64}
                    value={entry.depth ?? 4}
                    onChange={(e) => {
                      const raw = Number(e.target.value);
                      patchEntry(entry.id, {
                        depth: Number.isFinite(raw) ? Math.max(0, Math.min(64, Math.trunc(raw))) : 4,
                      });
                    }}
                  />
                )}
                <input
                  aria-label="优先级序号"
                  type="number"
                  className="ui-input lorebook-num"
                  min={0}
                  max={9999}
                  title="优先级（越小越优先保留）"
                  value={entry.priorityOrder ?? 100}
                  onChange={(e) => {
                    const raw = Number(e.target.value);
                    patchEntry(entry.id, {
                      priorityOrder: Number.isFinite(raw)
                        ? Math.max(0, Math.min(9999, Math.trunc(raw)))
                        : 100,
                    });
                  }}
                />
                <button
                  type="button"
                  className="canvas-mini-btn"
                  onClick={() => removeEntry(entry.id)}
                >
                  移除
                </button>
              </div>

              <textarea
                aria-label="词条设定正文"
                className="studio-cast-textarea"
                rows={2}
                placeholder="输入该世界书词条注入正文..."
                value={entry.content}
                onChange={(e) => patchEntry(entry.id, { content: e.target.value })}
              />
            </article>
          );
        })}
      </div>
    </section>
  );
}
