import type { HiveMessage } from "@hlhaya-porta/contracts";
import { Button, Tag } from "../../../ui";
import { HIVE_ROLE_META } from "./hivePresets";

interface HiveCouncilPaneProps {
  totalMessages: number;
  visibleMessages: HiveMessage[];
  feedFilter: "all" | "synthesis";
  selectedSeatId: string | null;
  running: boolean;
  busy: boolean;
  isMock: boolean;
  prompt: string;
  onChangeFilter: (next: "all" | "synthesis") => void;
  onClearSeatFilter: () => void;
  onHoverSeat: (seatId: string | null) => void;
  onChangePrompt: (value: string) => void;
  onRunRound: () => void;
  onCancelRound: () => void;
}

export function HiveCouncilPane({
  totalMessages,
  visibleMessages,
  feedFilter,
  selectedSeatId,
  running,
  busy,
  isMock,
  prompt,
  onChangeFilter,
  onClearSeatFilter,
  onHoverSeat,
  onChangePrompt,
  onRunRound,
  onCancelRound,
}: HiveCouncilPaneProps) {
  return (
    <>
      <div className="hex-feed-toolbar">
        <div className="hex-feed-filters">
          <button
            type="button"
            className={feedFilter === "all" ? "is-active" : ""}
            onClick={() => onChangeFilter("all")}
          >
            全部发言 ({totalMessages})
          </button>
          <button
            type="button"
            className={feedFilter === "synthesis" ? "is-active" : ""}
            onClick={() => onChangeFilter("synthesis")}
          >
            仅看议题与裁决
          </button>
          {selectedSeatId && (
            <button type="button" onClick={onClearSeatFilter}>
              清除席位筛选 ×
            </button>
          )}
        </div>
        <span className="hex-isolation-tag">独立思考 · 本轮互不可见</span>
      </div>

      <div className="hex-feed-stream" role="log" aria-label="蜂巢议事记录">
        {visibleMessages.map((msg) => (
          <article
            key={msg.id}
            className={`hex-msg-card is-${msg.kind}`}
            onMouseEnter={() => msg.seatId && onHoverSeat(msg.seatId)}
            onMouseLeave={() => msg.seatId && onHoverSeat(null)}
          >
            <header className="hex-msg-head">
              <div className="hex-msg-who">
                <strong>{msg.seatName}</strong>
                {msg.seatRole && (
                  <Tag tone={msg.kind === "synthesis" ? "ok" : "neutral"}>
                    {HIVE_ROLE_META[msg.seatRole].label}
                  </Tag>
                )}
                {msg.model && <code className="hex-msg-model">{msg.model}</code>}
              </div>
              <div className="hex-msg-meta">
                {msg.ttftMs ? <span>{msg.ttftMs} ms</span> : null}
                {msg.costUsd !== undefined ? <span>${msg.costUsd.toFixed(4)}</span> : null}
              </div>
            </header>
            <div className="hex-msg-body">{msg.content}</div>
          </article>
        ))}
      </div>

      <div className="hex-council-composer">
        <textarea
          rows={2}
          value={prompt}
          disabled={running}
          aria-label="输入蜂巢议题"
          placeholder="输入需要多席位并行独立思考的议题…（Ctrl+Enter 启动）"
          onChange={(e) => onChangePrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              onRunRound();
            }
          }}
        />
        <div className="hex-composer-actions">
          <span className="hex-composer-hint">
            {isMock
              ? "当前为本地预览态（模拟平行推演）；桌面/Daemon 态自动走 RelayGateway 真实并发"
              : "并发经 Porta RelayGateway 路由并计入本地预算台账"}
          </span>
          {running ? (
            <Button size="sm" variant="danger" onClick={onCancelRound}>
              停止本轮
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              disabled={!prompt.trim() || busy}
              onClick={onRunRound}
            >
              启动平行思考
            </Button>
          )}
        </div>
      </div>
    </>
  );
}
