import type { QueueEntryView, QueueOperation } from "../../../shared/daemon-client";
import { Button, Icon, Tag } from "../../../ui";

interface QueueBarProps {
  items: QueueEntryView[];
  codex?: boolean;
  onAction: (entryId: string, action: QueueOperation) => void;
}

export function QueueBar({ items, onAction, codex }: QueueBarProps) {
  const visible = items.filter((i) => i.state === "queued");
  if (visible.length === 0) return null;

  const heldCount = visible.filter((i) => i.held).length;

  return (
    <section className="chat-queue-bar" aria-label="持久化消息队列与挂起恢复栏">
      <div className="chat-queue-head">
        <span className="chat-queue-title">
          <Icon name="layers" size={13} />
          <span>会话待发队列 ({visible.length})</span>
        </span>
        {heldCount > 0 && (
          <span className="chat-queue-hint">
            含 {heldCount} 条中断挂起项（不会自动抢跑，不影响下方直接发送新消息）
          </span>
        )}
      </div>

      <div className="chat-queue-list">
        {visible.map((item) => (
          <div
            key={item.id}
            className={`chat-queue-row ${item.held ? "is-held" : ""}`}
          >
            <div className="chat-queue-main">
              {item.held ? (
                <Tag tone="warn">已挂起 (held)</Tag>
              ) : item.sendNow ? (
                <Tag tone="info">{codex ? "当前回合引导 (Codex Steer)" : "下步插话 (Send Now)"}</Tag>
              ) : (
                <Tag tone="neutral">顺序排队</Tag>
              )}
              <span className="chat-queue-text">{item.text}</span>
            </div>

            <div className="chat-queue-actions">
              {item.held && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => onAction(item.id, "resume")}
                >
                  <Icon name="play" size={12} />
                  恢复执行
                </Button>
              )}
              {!item.sendNow && (
                <Button
                  size="sm"
                  onClick={() => onAction(item.id, "send-now")}
                >
                  <Icon name="bolt" size={12} />
                  {codex ? "实时引导当前回合 (Codex Steer)" : "改为立即插话"}
                </Button>
              )}
              <Button
                size="sm"
                variant="quiet"
                aria-label="移除队列项"
                onClick={() => onAction(item.id, "remove")}
              >
                <Icon name="trash" size={12} />
                移除
              </Button>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
