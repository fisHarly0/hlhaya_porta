import type {
  BranchCompareView,
  BranchSideMetrics,
  ConversationTreeNode,
} from "@hlhaya-porta/contracts";
import { Button, Icon, RichText, Tag } from "../../../ui";

function SideColumn({
  label,
  side,
  onActivate,
}: {
  label: string;
  side: BranchSideMetrics;
  onActivate?: () => void;
}) {
  return (
    <section className="chat-compare-col" data-compare-session={side.sessionId}>
      <header className="chat-compare-col-head">
        <div>
          <div className="chat-compare-badge">{label}</div>
          <h3 className="chat-compare-title">{side.title}</h3>
        </div>
        {onActivate && (
          <Button size="sm" variant="quiet" onClick={onActivate}>
            切到此分支
          </Button>
        )}
      </header>

      <div className="chat-compare-metrics mono">
        <Tag tone="neutral">{side.model}</Tag>
        <span>分叉后 {side.turns.length} 条消息</span>
        <span>{side.runCount} 轮运行 · {side.totalDurationMs} ms</span>
        <span>
          已知 In {side.knownInputTokens} / Out {side.knownOutputTokens}
        </span>
        {side.unknownUsageRuns > 0 && (
          <Tag tone="warn">未知计费 {side.unknownUsageRuns} 轮</Tag>
        )}
      </div>

      <div className="chat-compare-turns">
        {side.turns.length === 0 ? (
          <div className="chat-compare-empty">分叉点之后暂无新提交消息</div>
        ) : (
          side.turns.map((m) => (
            <article key={m.id} className="chat-compare-turn">
              <div className="chat-compare-turn-meta mono">
                #{m.ordinal} · {m.role === "user" ? "你" : m.role === "assistant" ? "Porta" : m.role}
              </div>
              {m.parts.map((p, idx) =>
                p.type === "text" ? <RichText key={idx} text={p.text} /> : null,
              )}
            </article>
          ))
        )}
      </div>
    </section>
  );
}

export function BranchComparePane({
  peers,
  selectedPeerId,
  view,
  onSelectPeer,
  onSwitchActive,
  onClose,
}: {
  peers: ConversationTreeNode[];
  selectedPeerId: string;
  view: BranchCompareView | null;
  onSelectPeer: (peerId: string) => void;
  onSwitchActive: (sessionId: string) => void;
  onClose: () => void;
}) {
  return (
    <div className="chat-compare-pane" aria-label="分叉双栏对比视图">
      <div className="chat-compare-bar">
        <div className="chat-compare-bar-left">
          <Icon name="compare" size={14} />
          <strong>分叉试验双栏对照</strong>
          {view && <Tag tone="info">共同分叉边界 #{view.forkOrdinal}</Tag>}
        </div>
        <div className="chat-compare-bar-right">
          <label className="chat-composer-pill">
            <span>对照分支</span>
            <select
              aria-label="选择对照分支"
              className="ui-select chat-inline-select"
              value={selectedPeerId}
              onChange={(e) => onSelectPeer(e.target.value)}
            >
              {peers.map((p) => (
                <option key={p.sessionId} value={p.sessionId}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          <Button size="sm" onClick={onClose}>
            返回单列对话
          </Button>
        </div>
      </div>

      {!view ? (
        <div className="chat-compare-empty">正在读取双栏谱系对比数据…</div>
      ) : (
        <div className="chat-compare-grid">
          <SideColumn label="当前会话" side={view.left} />
          <SideColumn
            label="对照分支"
            side={view.right}
            onActivate={() => {
              onSwitchActive(view.right.sessionId);
              onClose();
            }}
          />
        </div>
      )}
    </div>
  );
}
