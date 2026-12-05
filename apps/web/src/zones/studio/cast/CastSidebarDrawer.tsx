import { useRef, useState } from "react";
import type { SavePersonaInput, StudioAsset, UnifiedPersona } from "@hlhaya-porta/contracts";
import { hasPortaDragPayload, readPortaDragData } from "../../../shared/drag-bus";
import { Button, Icon, Tag } from "../../../ui";

interface CastSidebarDrawerProps {
  open: boolean;
  personas: UnifiedPersona[];
  assets: StudioAsset[];
  mediaUrls: Record<string, string>;
  onToggleOpen: () => void;
  onSavePersona: (input: SavePersonaInput) => Promise<void>;
  onDeletePersona: (id: string) => Promise<void>;
  onInsertMention: (token: string) => void;
}

export function CastSidebarDrawer({
  open,
  personas,
  assets,
  mediaUrls,
  onToggleOpen,
  onSavePersona,
  onDeletePersona,
  onInsertMention,
}: CastSidebarDrawerProps) {
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftKind, setDraftKind] = useState<"character" | "scene" | "prop">("character");
  const [draftAnchor, setDraftAnchor] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editAnchor, setEditAnchor] = useState("");
  const dragOverRef = useRef<string | null>(null);

  const imageAssets = assets.filter((a) => a.kind === "image");
  const audioAssets = assets.filter((a) => a.kind === "audio");

  const handleCreate = async () => {
    const clean = draftName.trim();
    if (!clean) return;
    await onSavePersona({
      name: clean,
      characterName: clean,
      entityKind: draftKind,
      visualAnchorPrompt: draftAnchor.trim(),
    });
    setDraftName("");
    setDraftAnchor("");
    setCreating(false);
  };

  if (!open) {
    return (
      <aside className="studio-cast-collapsed" aria-label="演员与场景抽屉折叠条">
        <Button size="sm" variant="quiet" onClick={onToggleOpen} title="展开角色与场景演员表">
          演员表 ({personas.length})
        </Button>
      </aside>
    );
  }

  return (
    <aside className="studio-cast-drawer" data-cast-drawer="true" aria-label="跨区角色与场景演员表">
      <header className="studio-cast-head">
        <div>
          <span className="studio-cast-title">角色与场次资产</span>
          <span className="studio-cast-sub">与故事模式实时同源 · 支持 @点名编译</span>
        </div>
        <div className="studio-v3-pills">
          <Button size="sm" variant="quiet" onClick={() => setCreating((v) => !v)}>
            <Icon name="plus" size={11} /> 新建
          </Button>
          <Button size="sm" variant="quiet" onClick={onToggleOpen} title="收起演员表">
            <Icon name="close" size={12} />
          </Button>
        </div>
      </header>

      {creating && (
        <div className="studio-cast-create" data-cast-create-form="true">
          <div className="studio-cast-row">
            <input
              aria-label="新建角色或场景名称"
              className="ui-input"
              placeholder="名称（如：苏晚 / 雨夜天台）"
              value={draftName}
              onChange={(e) => setDraftName(e.target.value)}
            />
            <select
              aria-label="实体类型"
              className="ui-select"
              value={draftKind}
              onChange={(e) => setDraftKind(e.target.value as "character" | "scene" | "prop")}
            >
              <option value="character">角色</option>
              <option value="scene">场景</option>
              <option value="prop">道具</option>
            </select>
          </div>
          <textarea
            aria-label="固定外观特征锚点词"
            className="studio-cast-textarea"
            rows={2}
            placeholder="固定外观特征（如：银灰短发、深蓝风衣、冷色调电影光）"
            value={draftAnchor}
            onChange={(e) => setDraftAnchor(e.target.value)}
          />
          <div className="studio-v3-pills">
            <Button size="sm" variant="primary" onClick={() => void handleCreate()}>
              保存入库
            </Button>
            <Button size="sm" variant="quiet" onClick={() => setCreating(false)}>
              取消
            </Button>
          </div>
        </div>
      )}

      <div className="studio-cast-list">
        {personas.length === 0 && (
          <p className="studio-cast-empty">暂无跨区角色或场景，可在故事模式或上方新建。</p>
        )}
        {personas.map((p) => {
          const display = p.characterName || p.name;
          const avatarUrl = p.avatarAssetId ? mediaUrls[p.avatarAssetId] : undefined;
          const isEditing = editingId === p.id;
          return (
            <div
              key={p.id}
              data-cast-item={p.id}
              className="studio-cast-card"
              onDragOver={(e) => {
                if (hasPortaDragPayload(e.dataTransfer)) {
                  e.preventDefault();
                  e.stopPropagation();
                  dragOverRef.current = p.id;
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const entity = readPortaDragData(e.dataTransfer);
                if (entity?.kind === "studio-asset") {
                  if (entity.mediaKind === "audio") {
                    void onSavePersona({ id: p.id, name: p.name, voiceAssetId: entity.assetId });
                  } else if (entity.mediaKind === "image") {
                    void onSavePersona({ id: p.id, name: p.name, avatarAssetId: entity.assetId });
                  }
                }
              }}
            >
              <div className="studio-cast-card-top">
                <div className="studio-cast-avatar">
                  {avatarUrl ? (
                    <img src={avatarUrl} alt={display} />
                  ) : (
                    <span>{display.slice(0, 1)}</span>
                  )}
                </div>
                <div className="studio-cast-meta">
                  <div className="studio-cast-name-row">
                    <strong>{display}</strong>
                    <Tag tone="neutral">
                      {p.entityKind === "scene" ? "场景" : p.entityKind === "prop" ? "道具" : "角色"}
                    </Tag>
                  </div>
                  <span className="studio-cast-tagline">
                    {p.visualAnchorPrompt || p.tagline || "未填写固定外观锚点词"}
                  </span>
                </div>
              </div>

              <div className="studio-cast-actions">
                <button
                  type="button"
                  className="canvas-mini-btn"
                  onClick={() => onInsertMention(`@${display}`)}
                >
                  插入 @{display}
                </button>
                <button
                  type="button"
                  className="canvas-mini-btn"
                  onClick={() => {
                    if (isEditing) {
                      setEditingId(null);
                    } else {
                      setEditingId(p.id);
                      setEditAnchor(p.visualAnchorPrompt);
                    }
                  }}
                >
                  {isEditing ? "收起绑定" : "立绘与外观"}
                </button>
                <button
                  type="button"
                  className="canvas-mini-btn"
                  onClick={() => void onDeletePersona(p.id)}
                >
                  移除
                </button>
              </div>

              {isEditing && (
                <div className="studio-cast-bind-box">
                  <label className="studio-cast-field">
                    <span>主立绘 / 场景锚点图</span>
                    <select
                      aria-label={`${display} 主立绘资产`}
                      className="ui-select"
                      value={p.avatarAssetId ?? ""}
                      onChange={(e) =>
                        void onSavePersona({
                          id: p.id,
                          name: p.name,
                          avatarAssetId: e.target.value || null,
                        })
                      }
                    >
                      <option value="">未绑定主立绘</option>
                      {imageAssets.map((img, i) => (
                        <option key={img.id} value={img.id}>
                          图像 #{i + 1} · {img.id.slice(0, 8)}
                        </option>
                      ))}
                    </select>
                  </label>

                  {audioAssets.length > 0 && (
                    <label className="studio-cast-field">
                      <span>参考配音样本</span>
                      <select
                        aria-label={`${display} 配音样本`}
                        className="ui-select"
                        value={p.voiceAssetId ?? ""}
                        onChange={(e) =>
                          void onSavePersona({
                            id: p.id,
                            name: p.name,
                            voiceAssetId: e.target.value || null,
                          })
                        }
                      >
                        <option value="">未绑定配音</option>
                        {audioAssets.map((aud, i) => (
                          <option key={aud.id} value={aud.id}>
                            音频 #{i + 1} · {aud.id.slice(0, 8)}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <label className="studio-cast-field">
                    <span>固定外观提示词（Visual Anchor）</span>
                    <textarea
                      aria-label={`${display} 外观特征词`}
                      className="studio-cast-textarea"
                      rows={2}
                      value={editAnchor}
                      onChange={(e) => setEditAnchor(e.target.value)}
                    />
                  </label>
                  <Button
                    size="sm"
                    variant="quiet"
                    onClick={() =>
                      void onSavePersona({
                        id: p.id,
                        name: p.name,
                        visualAnchorPrompt: editAnchor,
                      }).then(() => setEditingId(null))
                    }
                  >
                    保存外观设定
                  </Button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </aside>
  );
}
