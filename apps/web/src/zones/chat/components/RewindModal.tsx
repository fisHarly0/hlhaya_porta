import type { ChatMessage, RewindPreviewResponse } from "@hlhaya-porta/contracts";
import { Button, Icon, SettingsDialog, Tag } from "../../../ui";

export function RewindModal({
  targetMessage,
  preview,
  busy,
  onClose,
  onExecute,
}: {
  targetMessage: ChatMessage;
  preview: RewindPreviewResponse | null;
  busy: boolean;
  onClose: () => void;
  onExecute: (revertFiles: boolean) => void;
}) {
  const hasFiles = (preview?.items.length ?? 0) > 0;
  const hasConflicts = preview ? !preview.canRevertFiles : false;

  return (
    <SettingsDialog title={`回溯至节点 #${targetMessage.ordinal} (Rewind)`} busy={busy} onClose={onClose}>
      <div className="chat-modal-body">
        <p className="chat-modal-note">
          回溯将从消息 <code>#{targetMessage.ordinal}</code> 派生出干净的新分支会话（原会话历史完整保留）。若选择同步撤回文件，系统将逐一核验此后受控修改的后像哈希并原子还原至该时间点状态。
        </p>

        {!preview ? (
          <div className="chat-modal-empty">正在扫描该节点之后的受控文件变更账本…</div>
        ) : !hasFiles ? (
          <div className="chat-modal-empty">
            该消息节点之后未记录受控文件修改，可直接分叉回溯对话。
          </div>
        ) : (
          <div className="chat-trash-list" aria-label="待撤回受控文件清单">
            {preview.items.map((item) => (
              <div
                key={item.changeId}
                className="chat-trash-row"
                data-rewind-file={item.relativePath}
                data-rewind-conflict={item.conflict || undefined}
              >
                <div className="chat-trash-info">
                  <div className="chat-trash-title mono">{item.relativePath}</div>
                  <div className="chat-trash-meta mono">
                    还原目标:{" "}
                    {item.beforeSha256 ? item.beforeSha256.slice(0, 12) : "(删除新建文件)"} ← 预期当前:{" "}
                    {item.afterSha256 ? item.afterSha256.slice(0, 12) : "(已删除)"}
                  </div>
                </div>
                <Tag tone={item.conflict ? "danger" : "ok"}>
                  {item.conflict ? "外部已手改 · 冲突保护" : "前像匹配可撤回"}
                </Tag>
              </div>
            ))}
          </div>
        )}

        {hasConflicts && (
          <div role="alert" className="chat-rewind-alert">
            检测到部分文件在该节点之后存在外部手改（当前磁盘 SHA-256 与账本后像不一致），为防止覆盖你的手动代码，已锁定文件撤回按钮；你仍可选择「仅分叉对话」。
          </div>
        )}

        <div className="chat-modal-actions">
          <Button variant="quiet" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button disabled={busy || !preview} onClick={() => onExecute(false)}>
            <Icon name="fork" size={12} />
            仅分叉对话（保留当前文件）
          </Button>
          {hasFiles && (
            <Button
              variant="primary"
              disabled={busy || !preview || hasConflicts}
              onClick={() => onExecute(true)}
            >
              <Icon name="history" size={12} />
              分叉并撤回受控文件修改
            </Button>
          )}
        </div>
      </div>
    </SettingsDialog>
  );
}
