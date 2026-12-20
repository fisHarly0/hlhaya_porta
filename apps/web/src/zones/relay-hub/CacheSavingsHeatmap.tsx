import { useState } from "react";
import type { CacheSavingsSummary } from "@hlhaya-porta/contracts";
import { Tag } from "../../ui";

interface CacheSavingsHeatmapProps {
  summary: CacheSavingsSummary | null;
}

function heatLevel(ratio: number, calls: number): 0 | 1 | 2 | 3 | 4 {
  if (calls <= 0) return 0;
  if (ratio >= 0.7) return 4;
  if (ratio >= 0.45) return 3;
  if (ratio >= 0.2) return 2;
  return 1;
}

export function CacheSavingsHeatmap({ summary }: CacheSavingsHeatmapProps) {
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  if (!summary) return null;

  const activePoint = hoveredDate ? summary.points.find((pt) => pt.date === hoveredDate) : undefined;

  return (
    <section
      className="cache-heatmap-card"
      data-cache-savings-heatmap="true"
      aria-label="90 天网关缓存省钱热力看板"
      onMouseLeave={() => setHoveredDate(null)}
    >
      <header className="cache-heatmap-head">
        <div>
          <strong>90 天 Prompt 缓存省钱热力看板</strong>
          <span className="cache-heatmap-sub mono">
            {activePoint
              ? `${activePoint.date} · 调用 ${activePoint.calls} 次 · 命中率 ${(activePoint.cacheHitRatio * 100).toFixed(1)}% · 省下 $${activePoint.savedUsd.toFixed(4)}`
              : `累计 ${summary.totalCalls} 次请求 · 综合缓存命中率 ${(summary.overallCacheHitRatio * 100).toFixed(1)}%（悬停格子看单日明细）`}
          </span>
        </div>
        <div className="cache-heatmap-kpis">
          <Tag tone="neutral">实际支出 ${summary.totalActualCostUsd.toFixed(4)}</Tag>
          <Tag tone="ok">缓存累计省下 ${summary.totalSavedUsd.toFixed(4)}</Tag>
        </div>
      </header>

      <div className="cache-heatmap-grid" role="list">
        {summary.points.map((pt) => {
          const lv = heatLevel(pt.cacheHitRatio, pt.calls);
          const isHovered = hoveredDate === pt.date;
          return (
            <span
              key={pt.date}
              role="listitem"
              data-heat-date={pt.date}
              data-heat-level={lv}
              onMouseEnter={() => setHoveredDate(pt.date)}
              className={`cache-heat-cell lv-${lv}${isHovered ? " is-hovered" : ""}`}
              title={`${pt.date} · 调用 ${pt.calls} 次 · 命中率 ${(pt.cacheHitRatio * 100).toFixed(1)}% · 省下 $${pt.savedUsd.toFixed(4)}`}
            />
          );
        })}
      </div>
    </section>
  );
}
