import { useMemo, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import type {
  ComfyExposedField,
  ComfyWorkflowPreflight,
  StudioChannel,
} from "@hlhaya-porta/contracts";
import { Button, Icon, Tag } from "../../../ui";
import {
  deleteWholeMentionOnBackspace,
  getAtImageQuery,
  getImageMentionLabel,
  getPromptIndexFromVisibleIndex,
  getPromptMentionParts,
  imageMentionMatches,
  insertImageMentionAtVisibleRange,
  remapImageMentionsForOrder,
  stripImageMentionMarkers,
  type StudioRefImage,
} from "./promptImageMentions";

interface StudioFloatingComposerProps {
  mediaKind: "image" | "video";
  onMediaKindChange: (kind: "image" | "video") => void;
  channels: StudioChannel[];
  channelId: string;
  onChannelChange: (id: string) => void;
  model: string;
  onModelChange: (model: string) => void;
  batchCount: number;
  onBatchCountChange: (n: number) => void;
  aspectRatio: string;
  onAspectRatioChange: (ratio: string) => void;
  rawPrompt: string;
  onRawPromptChange: (next: string) => void;
  refImages: StudioRefImage[];
  onRefImagesChange: (next: StudioRefImage[]) => void;
  onOpenSketchForIndex: (idx: number) => void;
  onPickLocalRefFiles: (files: FileList) => void;
  comfyFields: ComfyExposedField[];
  comfyValues: Record<string, string | number | boolean>;
  onComfyValueChange: (key: string, val: string | number | boolean) => void;
  comfyPreflight?: ComfyWorkflowPreflight | null;
  submitting: boolean;
  onSubmit: () => void;
}

export function StudioFloatingComposer({
  mediaKind,
  onMediaKindChange,
  channels,
  channelId,
  onChannelChange,
  model,
  onModelChange,
  batchCount,
  onBatchCountChange,
  aspectRatio,
  onAspectRatioChange,
  rawPrompt,
  onRawPromptChange,
  refImages,
  onRefImagesChange,
  onOpenSketchForIndex,
  onPickLocalRefFiles,
  comfyFields,
  comfyValues,
  onComfyValueChange,
  comfyPreflight,
  submitting,
  onSubmit,
}: StudioFloatingComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [cursorPos, setCursorPos] = useState(0);
  const [comfyOpen, setComfyOpen] = useState(true);

  const visibleText = useMemo(() => stripImageMentionMarkers(rawPrompt), [rawPrompt]);
  const mentionQuery = useMemo(
    () => getAtImageQuery(visibleText, cursorPos, refImages),
    [cursorPos, refImages, visibleText],
  );
  const matchingRefIndices = useMemo(() => {
    if (!mentionQuery) return [];
    return refImages
      .map((_, idx) => idx)
      .filter((idx) => imageMentionMatches(mentionQuery.query, idx));
  }, [mentionQuery, refImages]);

  const mentionParts = useMemo(
    () => getPromptMentionParts(rawPrompt, refImages),
    [rawPrompt, refImages],
  );
  const hasInlineMentions = mentionParts.some((p) => p.type === "mention");

  const activeChannel = channels.find((c) => c.channelId === channelId) ?? channels[0];
  const models = activeChannel?.models ?? [];

  const handleVisibleInputChange = (nextVisible: string, nextCursor: number) => {
    if (nextVisible === visibleText) {
      setCursorPos(nextCursor);
      return;
    }
    // Preserve existing invisible mention markers when typing around them
    let prefix = 0;
    while (
      prefix < visibleText.length &&
      prefix < nextVisible.length &&
      visibleText[prefix] === nextVisible[prefix]
    ) {
      prefix++;
    }
    let visSuffix = visibleText.length;
    let nextSuffix = nextVisible.length;
    while (
      visSuffix > prefix &&
      nextSuffix > prefix &&
      visibleText[visSuffix - 1] === nextVisible[nextSuffix - 1]
    ) {
      visSuffix--;
      nextSuffix--;
    }
    const rawStart = getPromptIndexFromVisibleIndex(rawPrompt, prefix);
    const rawEnd = getPromptIndexFromVisibleIndex(rawPrompt, visSuffix);
    const inserted = nextVisible.slice(prefix, nextSuffix);
    onRawPromptChange(`${rawPrompt.slice(0, rawStart)}${inserted}${rawPrompt.slice(rawEnd)}`);
    setCursorPos(nextCursor);
  };

  const handlePickMention = (imageIndex: number) => {
    if (!mentionQuery) return;
    const res = insertImageMentionAtVisibleRange(
      rawPrompt,
      mentionQuery.start,
      cursorPos,
      imageIndex,
    );
    onRawPromptChange(res.prompt);
    setCursorPos(res.visibleCursor);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(res.visibleCursor, res.visibleCursor);
      }
    });
  };

  const handleRemoveRef = (idx: number) => {
    const next = refImages.filter((_, i) => i !== idx);
    const remapped = remapImageMentionsForOrder(rawPrompt, refImages, next);
    onRefImagesChange(next);
    onRawPromptChange(remapped);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Backspace" && textareaRef.current) {
      const selStart = textareaRef.current.selectionStart ?? 0;
      const selEnd = textareaRef.current.selectionEnd ?? 0;
      if (selStart === selEnd) {
        const deleted = deleteWholeMentionOnBackspace(rawPrompt, selStart);
        if (deleted) {
          e.preventDefault();
          onRawPromptChange(deleted.prompt);
          setCursorPos(deleted.visibleCursor);
          requestAnimationFrame(() => {
            textareaRef.current?.setSelectionRange(deleted.visibleCursor, deleted.visibleCursor);
          });
          return;
        }
      }
    }
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      onSubmit();
    }
  };

  return (
    <section
      className="studio-v3-dock"
      aria-label="创作工坊悬浮输入舱"
      data-studio-v3-composer="true"
    >
      {refImages.length > 0 && (
        <div className="studio-v3-refs-strip" aria-label="已挂载参考图槽位">
          {refImages.map((ref, idx) => (
            <div key={ref.id} className="studio-v3-ref-chip" data-studio-ref-slot={idx + 1}>
              <img src={ref.dataUrl} alt={getImageMentionLabel(idx)} />
              <span className="mono">{getImageMentionLabel(idx)}</span>
              {ref.comments && ref.comments.length > 0 && (
                <Tag tone="info">{ref.comments.length}钉</Tag>
              )}
              <Button size="sm" variant="quiet" onClick={() => onOpenSketchForIndex(idx)}>
                涂鸦批注
              </Button>
              <button
                type="button"
                aria-label={`移除 ${getImageMentionLabel(idx)}`}
                style={{ border: 0, background: "transparent", cursor: "pointer", color: "inherit" }}
                onClick={() => handleRemoveRef(idx)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {mentionQuery && matchingRefIndices.length > 0 && (
        <div className="studio-v3-mention-menu" role="listbox" data-mention-menu="true">
          <span className="studio-v3-muted">插入参考图提及：</span>
          {matchingRefIndices.map((idx) => (
            <Button
              key={refImages[idx]!.id}
              size="sm"
              variant="quiet"
              onClick={() => handlePickMention(idx)}
            >
              {getImageMentionLabel(idx)}
            </Button>
          ))}
        </div>
      )}

      {hasInlineMentions && (
        <div className="studio-v3-pills" data-mention-preview="true">
          {mentionParts.map((part, pIdx) =>
            part.type === "mention" ? (
              <Tag key={pIdx} tone="ok">
                {part.text}
              </Tag>
            ) : part.text.trim() ? (
              <span key={pIdx} className="studio-v3-muted">
                {part.text}
              </span>
            ) : null,
          )}
        </div>
      )}

      <textarea
        ref={textareaRef}
        aria-label="快创提示词输入"
        className="studio-v3-composer-input"
        placeholder={
          refImages.length > 0
            ? "描述画面细节，输入 @ 可插入 @图1 引用芯片（Ctrl+Enter 立即生成）…"
            : "输入画面或镜头构想，可直接拖入参考图或 ComfyUI 工作流 PNG（Ctrl+Enter 生成）…"
        }
        value={visibleText}
        onChange={(e) =>
          handleVisibleInputChange(e.target.value, e.target.selectionStart ?? e.target.value.length)
        }
        onSelect={(e) => setCursorPos((e.target as HTMLTextAreaElement).selectionStart ?? 0)}
        onKeyDown={handleKeyDown}
      />

      {comfyFields.length > 0 && comfyOpen && (
        <div className="studio-v3-comfy-drawer" data-comfy-exposed-drawer="true">
          {comfyFields.map((field) => {
            const fieldKey = `${field.nodeId}.${field.input}`;
            const val = comfyValues[fieldKey] ?? field.defaultValue ?? "";
            return (
              <label key={fieldKey} style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 11 }}>
                <span>{field.label}</span>
                {field.control === "combo" && field.options ? (
                  <select
                    aria-label={`工作流字段 ${field.label}`}
                    className="ui-select"
                    value={String(val)}
                    onChange={(e) => onComfyValueChange(fieldKey, e.target.value)}
                  >
                    {field.options.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    aria-label={`工作流字段 ${field.label}`}
                    className="ui-input"
                    type={field.control === "number" ? "number" : "text"}
                    value={String(val)}
                    onChange={(e) =>
                      onComfyValueChange(
                        fieldKey,
                        field.control === "number" ? Number(e.target.value) : e.target.value,
                      )
                    }
                  />
                )}
              </label>
            );
          })}
        </div>
      )}

      <div className="studio-v3-composer-foot">
        <div className="studio-v3-pills">
          <div className="studio-v3-seg" role="group" aria-label="生成媒体类型">
            <button
              type="button"
              className={`studio-v3-seg-btn ${mediaKind === "image" ? "is-active" : ""}`}
              onClick={() => onMediaKindChange("image")}
            >
              图像
            </button>
            <button
              type="button"
              className={`studio-v3-seg-btn ${mediaKind === "video" ? "is-active" : ""}`}
              onClick={() => onMediaKindChange("video")}
            >
              视频
            </button>
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) onPickLocalRefFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <Button
            size="sm"
            variant="quiet"
            disabled={refImages.length >= 16}
            onClick={() => fileInputRef.current?.click()}
          >
            <Icon name="paperclip" size={13} />
            参考图 ({refImages.length}/16)
          </Button>

          {channels.length > 0 && (
            <select
              aria-label="快创渠道选择"
              className="ui-select"
              value={activeChannel?.channelId ?? ""}
              onChange={(e) => onChannelChange(e.target.value)}
            >
              {channels.map((c) => (
                <option key={c.channelId} value={c.channelId}>
                  {c.name}
                </option>
              ))}
            </select>
          )}

          {models.length > 0 && (
            <select
              aria-label="快创模型选择"
              className="ui-select"
              value={model}
              onChange={(e) => onModelChange(e.target.value)}
            >
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="画幅比例"
            className="ui-select"
            value={aspectRatio}
            onChange={(e) => onAspectRatioChange(e.target.value)}
          >
            <option value="1:1">1:1</option>
            <option value="3:2">3:2</option>
            <option value="2:3">2:3</option>
            {mediaKind === "video" && <option value="16:9">16:9</option>}
            {mediaKind === "video" && <option value="9:16">9:16</option>}
          </select>

          <select
            aria-label="候选张数"
            className="ui-select"
            value={String(batchCount)}
            onChange={(e) => onBatchCountChange(Number(e.target.value))}
          >
            <option value="1">1 张</option>
            <option value="2">2 张</option>
            <option value="4">4 张</option>
          </select>

          {comfyFields.length > 0 && (
            <Button size="sm" variant="quiet" onClick={() => setComfyOpen((v) => !v)}>
              动态参数 ({comfyFields.length})
            </Button>
          )}

          {comfyPreflight && (
            <Tag tone={comfyPreflight.ready ? "ok" : "warn"}>
              {comfyPreflight.ready
                ? "工作流预检就绪"
                : `缺失 ${comfyPreflight.missingNodeTypes.length} 节点 / ${comfyPreflight.missingModels.length} 模型`}
            </Tag>
          )}
        </div>

        <Button
          variant="primary"
          disabled={submitting || !visibleText.trim()}
          onClick={onSubmit}
        >
          <Icon name="send" size={13} />
          {submitting ? "生成中…" : "开始生成"}
        </Button>
      </div>
    </section>
  );
}
