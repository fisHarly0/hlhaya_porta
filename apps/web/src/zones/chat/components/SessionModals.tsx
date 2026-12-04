import { useState } from "react";
import type {
  CompactSessionRequest,
  SessionDetail,
  SessionSummary,
} from "@hlhaya-porta/contracts";
import { Button, Icon, SettingsDialog, Tag } from "../../../ui";

export function RenameSessionModal({
  initialTitle,
  busy,
  onClose,
  onSubmit,
}: {
  initialTitle: string;
  busy: boolean;
  onClose: () => void;
  onSubmit: (title: string) => void;
}) {
  const [title, setTitle] = useState(initialTitle);
  return (
    <SettingsDialog title="重命名会话" busy={busy} onClose={onClose}>
      <form
        className="chat-modal-body"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim()) onSubmit(title);
        }}
      >
        <label className="chat-modal-field">
          <span>会话标题</span>
          <input
            type="text"
            aria-label="新会话标题"
            className="ui-input"
            autoFocus
            maxLength={300}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>
        <div className="chat-modal-actions">
          <Button variant="quiet" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !title.trim()}>
            保存标题
          </Button>
        </div>
      </form>
    </SettingsDialog>
  );
}

export function SessionTrashModal({
  items,
  busy,
  onClose,
  onRestore,
  onPurge,
}: {
  items: SessionSummary[];
  busy: boolean;
  onClose: () => void;
  onRestore: (sessionId: string) => void;
  onPurge: (sessionId: string) => void;
}) {
  return (
    <SettingsDialog title="会话回收站" busy={busy} onClose={onClose}>
      <div className="chat-modal-body">
        <p className="chat-modal-note">
          已移入回收站的会话默认从主列表与全文检索中隐藏。彻底删除仅移除会话消息与运行体，保留已结算的渠道费用与文件变更审计记录。
        </p>
        {items.length === 0 ? (
          <div className="chat-modal-empty">回收站为空</div>
        ) : (
          <div className="chat-trash-list">
            {items.map((item) => (
              <div key={item.id} className="chat-trash-row" data-trash-session={item.id}>
                <div className="chat-trash-info">
                  <div className="chat-trash-title">{item.title}</div>
                  <div className="chat-trash-meta mono">
                    <span>{item.model}</span>
                    {item.workspacePath && <span> · {item.workspacePath}</span>}
                  </div>
                </div>
                <div className="chat-trash-actions">
                  <Button size="sm" disabled={busy} onClick={() => onRestore(item.id)}>
                    <Icon name="refresh" size={12} />
                    恢复会话
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    disabled={busy}
                    onClick={() => onPurge(item.id)}
                  >
                    <Icon name="trash" size={12} />
                    彻底删除
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </SettingsDialog>
  );
}

export function CompactSessionModal({
  session,
  busy,
  onClose,
  onSubmit,
}: {
  session: SessionDetail;
  busy: boolean;
  onClose: () => void;
  onSubmit: (req: CompactSessionRequest) => void;
}) {
  const latest = session.compactions.at(-1);
  const committed = session.messages.filter(
    (m) => m.commitState === "committed" && m.ordinal >= (latest?.toOrdinal ?? 1),
  );
  const defaultIdx = committed.length > 2 ? committed.length - 3 : committed.length - 1;
  const [upToMessageId, setUpToMessageId] = useState(committed[defaultIdx]?.id ?? "");
  const [customSummary, setCustomSummary] = useState("");

  return (
    <SettingsDialog title="压缩历史上下文" busy={busy} onClose={onClose}>
      <form
        className="chat-modal-body"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit({
            ...(upToMessageId ? { upToMessageId } : {}),
            ...(customSummary.trim() ? { customSummary: customSummary.trim() } : {}),
            operationId: crypto.randomUUID(),
          });
        }}
      >
        <p className="chat-modal-note">
          生成可审计摘要检查点。后续模型调用仅携带该摘要与边界之后的新消息；若使用官方 Codex 引擎，下一轮将自动开启新线程并重建上下文。原始历史仍保留在画布中并支持任意节点分叉。
        </p>
        {latest && (
          <div className="chat-modal-prev">
            <Tag tone="info">当前已压缩至 #{latest.toOrdinal ?? "?"}</Tag>
            <span className="mono">sha256:{(latest.summarySha256 ?? "").slice(0, 12)}</span>
          </div>
        )}
        <label className="chat-modal-field">
          <span>压缩截止消息边界</span>
          <select
            aria-label="选择压缩截止消息"
            className="ui-select mono"
            value={upToMessageId}
            onChange={(e) => setUpToMessageId(e.target.value)}
          >
            {committed.map((m) => {
              const snippet = m.parts
                .map((p) => (p.type === "text" ? p.text : ""))
                .join(" ")
                .replace(/\s+/g, " ")
                .slice(0, 48);
              return (
                <option key={m.id} value={m.id}>
                  #{m.ordinal} [{m.role}] {snippet || "(工具或状态记录)"}
                </option>
              );
            })}
          </select>
        </label>
        <label className="chat-modal-field">
          <span>自定义摘要覆盖（留空则自动提取脱敏结构化要点）</span>
          <textarea
            aria-label="自定义压缩摘要"
            className="ui-textarea"
            rows={4}
            placeholder="可选：手动指定希望保留给后续回合的核心约束、结论与文件路径…"
            value={customSummary}
            onChange={(e) => setCustomSummary(e.target.value)}
          />
        </label>
        <div className="chat-modal-actions">
          <Button variant="quiet" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" variant="primary" disabled={busy || !committed.length}>
            执行上下文压缩
          </Button>
        </div>
      </form>
    </SettingsDialog>
  );
}
