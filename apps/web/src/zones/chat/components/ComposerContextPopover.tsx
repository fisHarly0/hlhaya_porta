import { useState } from "react";
import type { PromptTemplateItem } from "@hlhaya-porta/contracts";
import { Button, Icon, SettingsDialog, Tag } from "../../../ui";
import type { ContextMenuOption } from "../hooks/useComposerContext";

export function ComposerContextPopover({
  options,
  activeIndex,
  onHover,
  onSelect,
}: {
  options: ContextMenuOption[];
  activeIndex: number;
  onHover: (idx: number) => void;
  onSelect: (opt: ContextMenuOption) => void;
}) {
  if (options.length === 0) return null;

  return (
    <div className="chat-ctx-popover" role="listbox" aria-label="上下文与指令速引面板">
      {options.map((opt, idx) => {
        const active = idx === activeIndex;
        const key =
          opt.kind === "git"
            ? `git-${opt.target}`
            : opt.kind === "symbol"
              ? `sym-${opt.item.relativePath}-${opt.item.startLine}`
              : opt.kind === "file"
                ? `file-${opt.item.relativePath}`
                : opt.kind === "template"
                  ? `tpl-${opt.item.id}`
                  : "manage";

        return (
          <button
            key={key}
            type="button"
            role="option"
            aria-selected={active}
            data-ctx-kind={opt.kind}
            className={`chat-ctx-item ${active ? "is-active" : ""}`}
            onMouseEnter={() => onHover(idx)}
            onMouseDown={(e) => {
              e.preventDefault();
              onSelect(opt);
            }}
          >
            {opt.kind === "git" && (
              <>
                <span className="chat-ctx-main mono">
                  <Icon name="git" size={12} />
                  {opt.label}
                </span>
                <span className="chat-ctx-sub">{opt.detail}</span>
              </>
            )}
            {opt.kind === "symbol" && (
              <>
                <span className="chat-ctx-main mono">
                  <Tag tone="info">{opt.item.kind}</Tag>
                  <strong>{opt.item.name}</strong>
                </span>
                <span className="chat-ctx-sub mono">
                  {opt.item.relativePath}:L{opt.item.startLine}–L{opt.item.endLine}
                </span>
              </>
            )}
            {opt.kind === "file" && (
              <>
                <span className="chat-ctx-main mono">
                  <Icon name="file" size={12} />
                  {opt.item.relativePath}
                </span>
                <span className="chat-ctx-sub mono">{opt.item.totalLines} 行</span>
              </>
            )}
            {opt.kind === "template" && (
              <>
                <span className="chat-ctx-main">
                  <code className="mono">/{opt.item.slug}</code>
                  <strong>{opt.item.title}</strong>
                </span>
                <span className="chat-ctx-sub">{opt.item.description}</span>
              </>
            )}
            {opt.kind === "manage-templates" && (
              <span className="chat-ctx-main">
                <Icon name="sliders" size={12} />
                管理快捷指令模板…
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function PromptTemplatesModal({
  initialItems,
  onClose,
  onSave,
}: {
  initialItems: PromptTemplateItem[];
  onClose: () => void;
  onSave: (items: PromptTemplateItem[]) => void;
}) {
  const [items, setItems] = useState<PromptTemplateItem[]>(initialItems);
  const [slug, setSlug] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");

  const addCustom = () => {
    const cleanSlug = slug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!cleanSlug || !title.trim() || !body.trim()) return;
    setItems((prev) => [
      ...prev.filter((x) => x.slug !== cleanSlug),
      {
        id: `tpl-${Date.now().toString(36)}`,
        slug: cleanSlug,
        title: title.trim(),
        description: body.trim().slice(0, 60),
        body: body.trim(),
      },
    ]);
    setSlug("");
    setTitle("");
    setBody("");
  };

  return (
    <SettingsDialog title="管理 / 快捷指令模板" onClose={onClose}>
      <div className="chat-modal-body">
        <div className="chat-trash-list">
          {items.map((item) => (
            <div key={item.id} className="chat-trash-row">
              <div className="chat-trash-info">
                <div className="chat-trash-title">
                  <code className="mono">/{item.slug}</code> · {item.title}
                </div>
                <div className="chat-trash-meta">{item.description}</div>
              </div>
              {items.length > 1 && (
                <Button
                  size="sm"
                  variant="quiet"
                  onClick={() => setItems((prev) => prev.filter((x) => x.id !== item.id))}
                >
                  移除
                </Button>
              )}
            </div>
          ))}
        </div>

        <div className="chat-tpl-add">
          <div className="chat-tpl-row">
            <input
              type="text"
              aria-label="新模板指令名"
              className="ui-input mono"
              placeholder="英文短名，如 testgen"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
            />
            <input
              type="text"
              aria-label="新模板标题"
              className="ui-input"
              placeholder="模板标题"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <textarea
            aria-label="新模板正文"
            className="ui-textarea"
            rows={3}
            placeholder="输入展开后的提示词正文…"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="chat-modal-actions">
            <Button size="sm" onClick={addCustom} disabled={!slug.trim() || !title.trim() || !body.trim()}>
              添加至列表
            </Button>
            <Button variant="primary" onClick={() => onSave(items)}>
              保存全部模板
            </Button>
          </div>
        </div>
      </div>
    </SettingsDialog>
  );
}
