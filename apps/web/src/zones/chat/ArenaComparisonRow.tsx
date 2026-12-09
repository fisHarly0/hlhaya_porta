import { useState } from "react";
import type { ArenaGroupSummary } from "@hlhaya-porta/contracts";
import { Button, Tag } from "../../ui";

interface ArenaComparisonRowProps {
  group: ArenaGroupSummary;
  selectingId?: string | null;
  toolBadgeByMsg?: Record<string, { toolName: string; status: string; summary: string }>;
  onSelectWinner: (arenaGroupId: string, assistantMessageId: string) => void;
  onForkCandidate?: (assistantMessageId: string) => void;
}

export function ArenaComparisonRow({
  group,
  selectingId = null,
  toolBadgeByMsg,
  onSelectWinner,
  onForkCandidate,
}: ArenaComparisonRowProps) {
  const [expandedArchived, setExpandedArchived] = useState<Record<string, boolean>>({});

  return (
    <section
      className="arena-comparison-row"
      data-arena-group={group.arenaGroupId}
      aria-label="一问多模同屏竞技场"
    >
      <header className="arena-row-head">
        <span className="arena-row-title">
          多模同屏竞速 · {group.candidates.length} 路候选
        </span>
        {group.winnerMessageId ? (
          <Tag tone="ok">已选定主线回复</Tag>
        ) : (
          <Tag tone="neutral">待择优采纳</Tag>
        )}
      </header>

      <div
        className="arena-columns"
        style={{
          gridTemplateColumns: `repeat(${Math.min(3, Math.max(2, group.candidates.length))}, minmax(0, 1fr))`,
        }}
      >
        {group.candidates.map((cand) => {
          const isWinner = group.winnerMessageId === cand.assistantMessageId || cand.selectedInArena;
          const archived = Boolean(group.winnerMessageId && !isWinner);
          const showArchivedBody = !archived || Boolean(expandedArchived[cand.assistantMessageId]);

          return (
            <article
              key={cand.assistantMessageId}
              data-arena-candidate={cand.assistantMessageId}
              data-arena-model={cand.model}
              className={`arena-col-card ${isWinner ? "is-winner" : ""} ${archived ? "is-archived" : ""}`}
            >
              <div className="arena-col-top">
                <strong className="mono">{cand.model}</strong>
                <span data-arena-winner-badge={isWinner ? "true" : undefined}>
                  <Tag tone={cand.status === "failed" ? "warn" : isWinner ? "ok" : "neutral"}>
                    {isWinner ? "正史主干" : archived ? "已归档候选" : cand.status}
                  </Tag>
                </span>
              </div>

              {showArchivedBody ? (
                <div className="arena-col-body">
                  {toolBadgeByMsg?.[cand.assistantMessageId] ? (
                    <div className="arena-col-tool" data-arena-tool={toolBadgeByMsg[cand.assistantMessageId].toolName}>
                      <Tag tone={toolBadgeByMsg[cand.assistantMessageId].status === "failed" ? "warn" : "info"}>
                        {toolBadgeByMsg[cand.assistantMessageId].toolName}
                      </Tag>
                    </div>
                  ) : (cand.toolSteps ?? 0) > 0 ? (
                    <div className="arena-col-tool" data-arena-tool-steps={cand.toolSteps}>
                      <Tag tone="info">只读工具 {cand.toolSteps} 步</Tag>
                    </div>
                  ) : null}
                  {cand.error ? (
                    <p className="arena-col-err">{cand.error}</p>
                  ) : (
                    <p className="arena-col-text">{cand.text || "生成中..."}</p>
                  )}
                </div>
              ) : (
                <p className="arena-col-folded">
                  已折叠为本楼层平行分支：{cand.text.slice(0, 48)}
                  {cand.text.length > 48 ? "…" : ""}
                </p>
              )}

              <footer className="arena-col-foot">
                <span className="arena-col-metrics mono">
                  {cand.ttftMs !== undefined ? `TTFT ${cand.ttftMs}ms` : "TTFT --"}
                  {cand.costUsd !== undefined ? ` · $${cand.costUsd.toFixed(5)}` : ""}
                </span>
                <div className="arena-col-actions">
                  {archived && (
                    <Button
                      size="sm"
                      variant="quiet"
                      onClick={() =>
                        setExpandedArchived((prev) => ({
                          ...prev,
                          [cand.assistantMessageId]: !prev[cand.assistantMessageId],
                        }))
                      }
                    >
                      {showArchivedBody ? "折叠" : "回看"}
                    </Button>
                  )}
                  {cand.status === "completed" && !isWinner && (
                    <Button
                      size="sm"
                      variant="quiet"
                      disabled={selectingId === cand.assistantMessageId}
                      onClick={() => onSelectWinner(group.arenaGroupId, cand.assistantMessageId)}
                    >
                      采纳为主线回复
                    </Button>
                  )}
                  {cand.status === "completed" && (isWinner || archived) && onForkCandidate && (
                    <Button
                      size="sm"
                      variant="quiet"
                      onClick={() => onForkCandidate(cand.assistantMessageId)}
                    >
                      分叉新会话
                    </Button>
                  )}
                </div>
              </footer>
            </article>
          );
        })}
      </div>
    </section>
  );
}
