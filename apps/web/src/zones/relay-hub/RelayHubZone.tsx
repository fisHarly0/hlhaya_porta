import { useState } from "react";
import type { RoutingMode } from "@hlhaya-porta/contracts";
import {
  INITIAL_RELAY_CHANNELS,
  INITIAL_RELAY_POLICY,
  INITIAL_TELEMETRY,
  type RelayChannelView,
} from "../../shared/mock-data";

export function RelayHubZone() {
  const [mode, setMode] = useState<RoutingMode>(INITIAL_RELAY_POLICY.mode);
  const [channels, setChannels] = useState<RelayChannelView[]>(INITIAL_RELAY_CHANNELS);
  const [selectedId, setSelectedId] = useState<string>(INITIAL_RELAY_CHANNELS[0].id);

  const selected = channels.find((c) => c.id === selectedId) ?? channels[0];

  const cycleBreakerState = (id: string) => {
    const order = ["healthy", "half_open", "open"] as const;
    setChannels((prev) =>
      prev.map((ch) => {
        if (ch.id !== id) return ch;
        const next = order[(order.indexOf(ch.health as (typeof order)[number]) + 1) % order.length];
        return { ...ch, health: next };
      }),
    );
  };

  const toggleEnabled = (id: string) => {
    setChannels((prev) =>
      prev.map((ch) => (ch.id === id ? { ...ch, enabled: !ch.enabled } : ch)),
    );
  };

  return (
    <div style={{ padding: 14, overflowY: "auto", height: "100%", display: "flex", flexDirection: "column", gap: 14 }}>
      {/* 路由策略总控栏（借鉴 cc-switch 双模式） */}
      <section className="term-panel">
        <div className="term-heading">RELAY ROUTER // 中转路由与熔断总控 (cc-switch 模型)</div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <button
              type="button"
              className={`btn ${mode === "failover" ? "btn-primary" : ""}`}
              onClick={() => setMode("failover")}
            >
              主备故障转移队列 [FAILOVER]
            </button>
            <button
              type="button"
              className={`btn ${mode === "aggregation" ? "btn-primary" : ""}`}
              onClick={() => setMode("aggregation")}
            >
              按模型聚合分流 [AGGREGATION]
            </button>
          </div>
          <div style={{ fontSize: 11.5, color: "var(--term-dim)" }}>
            最大上游尝试上限: <code>maxAttempts={INITIAL_RELAY_POLICY.maxAttempts}</code>（底层 SDK 重试已置 0） ·
            熔断阈值: 连续失败 <code>{INITIAL_RELAY_POLICY.circuitBreaker.failureThreshold}</code> 次冷却 <code>60s</code>
          </div>
        </div>
      </section>

      {/* 渠道矩阵 + 渠道契约检查器 */}
      <div style={{ display: "grid", gridTemplateColumns: "1.35fr 1fr", gap: 14 }}>
        <section className="term-panel">
          <div className="term-heading">CHANNELS // 多协议渠道池</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {channels.map((ch, index) => {
              const badgeClass =
                ch.health === "healthy"
                  ? "ok"
                  : ch.health === "half_open"
                    ? "warn"
                    : "danger";
              return (
                <div
                  key={ch.id}
                  onClick={() => setSelectedId(ch.id)}
                  style={{
                    padding: "10px 12px",
                    border:
                      ch.id === selected.id
                        ? "1px solid var(--term-fg)"
                        : "1px solid var(--term-line-soft)",
                    background: ch.id === selected.id ? "var(--term-raised)" : "var(--term-bg)",
                    cursor: "pointer",
                    opacity: ch.enabled ? 1 : 0.55,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                    <strong>
                      #{index + 1} {ch.name}
                    </strong>
                    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                      <span className="term-tag info">{ch.protocol}</span>
                      <span className={`term-tag ${badgeClass}`}>{ch.health.toUpperCase()}</span>
                    </div>
                  </div>
                  <div style={{ fontSize: 11, color: "var(--term-dim)", marginTop: 4, display: "flex", justifyContent: "space-between" }}>
                    <span>{ch.baseUrl}</span>
                    <span>
                      TTFT: {ch.avgTtftMs ? `${ch.avgTtftMs}ms` : "—"} · {ch.successRateText}
                    </span>
                  </div>
                  <div style={{ fontSize: 11, color: "var(--term-faint)", marginTop: 4 }}>
                    聚合声明模型: {(ch.supportedModels ?? []).join(", ") || "未声明"}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="term-panel">
          <div className="term-heading">CHANNEL GUARD // 渠道边界与清洗配置</div>
          <strong style={{ color: "var(--term-bright)", display: "block", marginBottom: 8 }}>
            {selected.name}
          </strong>
          <div style={{ display: "flex", flexDirection: "column", gap: 7, fontSize: 11.5 }}>
            <div>
              凭据引用 (DPAPI 隔离): <code>{selected.credentialRef}</code>
            </div>
            <div>
              首有效分片超时: <code>ttftTimeoutMs = {selected.timeouts?.ttftTimeoutMs}ms</code>（心跳不解除）
            </div>
            <div>
              流中途静默超时: <code>idleChunkTimeoutMs = {selected.timeouts?.idleChunkTimeoutMs}ms</code>
            </div>
            <div>
              内联 &lt;think&gt; 流式拆包:{" "}
              <span className={`term-tag ${selected.parseInlineThinkTag ? "ok" : ""}`}>
                {selected.parseInlineThinkTag ? "ENABLED" : "OFF"}
              </span>
            </div>
            <div>
              工具 Schema 出口适配: <span className="term-tag info">{selected.sanitizeToolSchema}</span>
            </div>
            <div>
              私有密文回放规则: 仅当 <code>channelId === "{selected.id}"</code> 且协议相同时重放{" "}
              <code>ProviderOpaqueMeta</code>，换站自动克隆剥离。
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, marginTop: 14 }}>
            <button type="button" className="btn btn-primary" onClick={() => cycleBreakerState(selected.id)}>
              切换熔断状态演练
            </button>
            <button type="button" className="btn" onClick={() => toggleEnabled(selected.id)}>
              {selected.enabled ? "停用该渠道" : "启用该渠道"}
            </button>
          </div>
        </section>
      </div>

      {/* 尝试级遥测流水表 */}
      <section className="term-panel">
        <div className="term-heading">ATTEMPT TELEMETRY // 逐尝试计费与切站流水 (usage_logs)</div>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 11.5 }}>
          <thead>
            <tr style={{ borderBottom: "1px solid var(--term-line)", textAlign: "left", color: "var(--term-dim)" }}>
              <th style={{ padding: "6px 8px" }}>请求 / 尝试</th>
              <th style={{ padding: "6px 8px" }}>命中渠道</th>
              <th style={{ padding: "6px 8px" }}>输出起点</th>
              <th style={{ padding: "6px 8px" }}>结果</th>
              <th style={{ padding: "6px 8px" }}>延迟 / TTFT</th>
              <th style={{ padding: "6px 8px" }}>Token 与缓存命中</th>
            </tr>
          </thead>
          <tbody>
            {INITIAL_TELEMETRY.map((row) => (
              <tr key={`${row.requestId}-${row.attempt}`} style={{ borderBottom: "1px solid var(--term-line-soft)" }}>
                <td style={{ padding: "6px 8px" }}>
                  <code>{row.requestId}</code> #{row.attempt}
                </td>
                <td style={{ padding: "6px 8px" }}>
                  {row.channelId} <span className="term-tag">{row.protocol}</span>
                </td>
                <td style={{ padding: "6px 8px" }}>
                  {row.outputStarted ? "已进入输出态" : "首字前 (允许切站)"}
                </td>
                <td style={{ padding: "6px 8px" }}>
                  <span className={`term-tag ${row.status === "succeeded" ? "ok" : "danger"}`}>
                    {row.status.toUpperCase()} {row.httpStatus ?? ""}
                  </span>
                </td>
                <td style={{ padding: "6px 8px" }}>
                  {row.latencyMs}ms / {row.ttftMs ? `${row.ttftMs}ms` : "—"}
                </td>
                <td style={{ padding: "6px 8px" }}>
                  {row.usage.usageKnown
                    ? `入 ${row.usage.inputTokens} (缓存 ${row.usage.cachedInputTokens}) / 出 ${row.usage.outputTokens}`
                    : "上游未返回用量 (usageKnown=false)"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
