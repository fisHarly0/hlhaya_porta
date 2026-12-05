import { Switchboard } from "./switchboard/Switchboard";
import { CacheSavingsHeatmap } from "./CacheSavingsHeatmap";
import { useState } from "react";
import type { CacheSavingsSummary, RoutingMode } from "@hlhaya-porta/contracts";
import { portaClient, type DaemonConnectionConfig } from "../../shared/daemon-client";
import {
  INITIAL_RELAY_CHANNELS,
  INITIAL_RELAY_POLICY,
  INITIAL_TELEMETRY,
  type RelayChannelView,
} from "../../shared/mock-data";
import { Button, Icon, InlineNotice, SectionHeader, Tag, type TagTone } from "../../ui";
import "./relay-hub.css";

function healthTone(health: RelayChannelView["health"]): TagTone {
  if (health === "healthy") return "ok";
  if (health === "half_open") return "warn";
  if (health === "open") return "danger";
  return "neutral";
}

interface RelayHubZoneProps {
  conn: DaemonConnectionConfig;
  desktopRefs?: string[];
}

export function RelayHubZone({ conn, desktopRefs = [] }: RelayHubZoneProps) {
  if(conn.mode!=="mock") return <Switchboard key={conn.mode+conn.baseUrl} conn={conn} refs={desktopRefs} />;
  return <RelayPreview conn={conn} desktopRefs={desktopRefs} />;
}
function RelayPreview({conn,desktopRefs=[]}:RelayHubZoneProps){
  const [mode, setMode] = useState<RoutingMode>(INITIAL_RELAY_POLICY.mode);
  const [channels, setChannels] = useState<RelayChannelView[]>(INITIAL_RELAY_CHANNELS);
  const [selectedId, setSelectedId] = useState<string>(INITIAL_RELAY_CHANNELS[0].id);
  const [secretInput, setSecretInput] = useState("");
  const [savingSecret, setSavingSecret] = useState(false);
  const [savedAtByRef, setSavedAtByRef] = useState<Record<string, string>>({});
  const [vaultNotice, setVaultNotice] = useState<{
    tone: "neutral" | "warn" | "danger";
    text: string;
  } | null>(null);

  const selected = channels.find((c) => c.id === selectedId) ?? channels[0];
  const refRegisteredInHost = desktopRefs.includes(selected.credentialRef);
  const lastSavedAt = savedAtByRef[selected.credentialRef];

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

  const handleSaveCredential = async () => {
    const trimmed = secretInput.trim();
    if (!trimmed || savingSecret) return;
    setSavingSecret(true);
    setSecretInput("");
    try {
      await portaClient.saveCredential(conn, selected.credentialRef, trimmed);
      const stamp = new Date().toTimeString().slice(0, 8);
      setSavedAtByRef((prev) => ({ ...prev, [selected.credentialRef]: stamp }));
      setVaultNotice({
        tone: "neutral",
        text:
          conn.mode === "desktop"
            ? `已通过 Electron 窄桥加密写入 Windows DPAPI (${selected.credentialRef})，渲染层已立即清空输入且不可回读明文。`
            : `已在模拟联调态演练写入引用 ${selected.credentialRef}（未存储任何明文，真实落盘走桌面宿主 DPAPI）。`,
      });
    } catch (err) {
      setVaultNotice({
        tone: "warn",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSavingSecret(false);
    }
  };

  return (
    <div className="zone-relay-hub">
      <CacheSavingsHeatmap
        summary={{
          days: 90,
          totalCalls: INITIAL_TELEMETRY.length,
          totalActualCostUsd: 0.42,
          totalSavedUsd: 1.18,
          overallCacheHitRatio: 0.64,
          points: Array.from({ length: 90 }, (_, idx) => ({
            date: new Date(Date.now() - (89 - idx) * 86_400_000).toISOString().slice(0, 10),
            calls: idx % 3 === 0 ? 4 : 1,
            totalInputTokens: 4000,
            cachedInputTokens: 2560,
            cacheHitRatio: 0.64,
            actualCostUsd: 0.005,
            savedUsd: 0.013,
          })),
        }}
      />
      <header className="rh-topbar">
        <div className="rh-mode-group" role="group" aria-label="路由模式切换">
          <Button
            variant={mode === "failover" ? "primary" : "default"}
            onClick={() => setMode("failover")}
          >
            主备故障转移队列
          </Button>
          <Button
            variant={mode === "aggregation" ? "primary" : "default"}
            onClick={() => setMode("aggregation")}
          >
            按模型聚合分流
          </Button>
        </div>

        <span className="rh-policy-note">
          最多尝试 {INITIAL_RELAY_POLICY.maxAttempts} 次 · 连续失败{" "}
          {INITIAL_RELAY_POLICY.circuitBreaker.failureThreshold} 次自动冷却 60 秒
        </span>
      </header>

      {vaultNotice && (
        <InlineNotice tone={vaultNotice.tone} onDismiss={() => setVaultNotice(null)}>
          {vaultNotice.text}
        </InlineNotice>
      )}

      <div className="rh-split">
        <div className="rh-channel-list" role="listbox" aria-label="中转渠道列表">
          {channels.map((ch) => (
            <button
              key={ch.id}
              type="button"
              className={[
                "rh-channel-row",
                ch.id === selected.id ? "is-selected" : "",
                !ch.enabled ? "is-disabled" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => {
                setSelectedId(ch.id);
                setSecretInput("");
              }}
            >
              <div className="rh-row-head">
                <span className="rh-row-name">{ch.name}</span>
                <div className="rh-mode-group">
                  <Tag tone="info">{ch.protocol}</Tag>
                  <Tag tone={healthTone(ch.health)}>{ch.health}</Tag>
                </div>
              </div>
              <div className="rh-row-sub mono">
                <span>{ch.baseUrl}</span>
                <span>
                  TTFT {ch.avgTtftMs ? `${ch.avgTtftMs}ms` : "—"} · {ch.successRateText}
                </span>
              </div>
              <div className="rh-row-sub">
                <span>模型：{(ch.supportedModels ?? []).join(", ") || "未声明"}</span>
              </div>
            </button>
          ))}
        </div>

        <aside className="rh-inspector" aria-label="所选渠道边界详情">
          <SectionHeader title={selected.name} />
          <dl className="rh-kv-list">
            <dt>凭据保险库引用</dt>
            <dd>
              <code>{selected.credentialRef}</code>
            </dd>
            <dt>首有效分片超时</dt>
            <dd className="mono">{selected.timeouts?.ttftTimeoutMs}ms（心跳注释不解除）</dd>
            <dt>流中途静默超时</dt>
            <dd className="mono">{selected.timeouts?.idleChunkTimeoutMs}ms</dd>
            <dt>内联思考标签拆包</dt>
            <dd>
              <Tag tone={selected.parseInlineThinkTag ? "ok" : "neutral"}>
                {selected.parseInlineThinkTag ? "已开启 <think>" : "未开启"}
              </Tag>
            </dd>
            <dt>工具 Schema 适配</dt>
            <dd>
              <Tag tone="info">{selected.sanitizeToolSchema}</Tag>
            </dd>
            <dt>私有状态回放边界</dt>
            <dd>
              仅当 <code>channelId === "{selected.id}"</code> 且协议一致时回传密文，换站克隆剥离。
            </dd>
          </dl>

          <div className="rh-vault-box" role="region" aria-label="Windows DPAPI 凭据只写录入">
            <div className="rh-vault-head">
              <span className="rh-vault-title">
                <Icon name="lock" size={13} />
                <span>Windows DPAPI 凭据写入（仅写不读）</span>
              </span>
              {lastSavedAt ? (
                <Tag tone="ok">本次已写入 {lastSavedAt}</Tag>
              ) : refRegisteredInHost ? (
                <Tag tone="info">宿主白名单已登记</Tag>
              ) : (
                <Tag tone="neutral">渲染层零明文留存</Tag>
              )}
            </div>
            <div className="rh-vault-form">
              <input
                aria-label={`${selected.name} API 密钥`}
                type="password"
                autoComplete="new-password"
                spellCheck={false}
                className="ui-input ui-input--mono rh-vault-input"
                placeholder={`输入 ${selected.credentialRef} 对应密钥…`}
                value={secretInput}
                onChange={(e) => setSecretInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void handleSaveCredential();
                  }
                }}
              />
              <Button
                size="sm"
                variant="primary"
                disabled={!secretInput.trim() || savingSecret}
                onClick={handleSaveCredential}
              >
                <Icon name="lock" size={12} />
                加密写入
              </Button>
            </div>
          </div>

          <div className="rh-mode-group">
            <Button variant="primary" size="sm" onClick={() => cycleBreakerState(selected.id)}>
              切换熔断状态演练
            </Button>
            <Button size="sm" onClick={() => toggleEnabled(selected.id)}>
              {selected.enabled ? "停用渠道" : "启用渠道"}
            </Button>
          </div>
        </aside>
      </div>

      <section className="rh-telemetry">
        <SectionHeader title="逐尝试请求与计费遥测流水" />
        <div className="rh-table-wrap">
          <table className="rh-table">
            <thead>
              <tr>
                <th>请求 / 尝试</th>
                <th>命中渠道</th>
                <th>输出起点状态</th>
                <th>结果</th>
                <th>总耗时 / TTFT</th>
                <th>Token 与前缀缓存</th>
              </tr>
            </thead>
            <tbody>
              {INITIAL_TELEMETRY.map((row) => (
                <tr key={`${row.requestId}-${row.attempt}`}>
                  <td className="mono">
                    {row.requestId} #{row.attempt}
                  </td>
                  <td>
                    {row.channelId} <Tag tone="neutral">{row.protocol}</Tag>
                  </td>
                  <td>{row.outputStarted ? "已进入输出态" : "首字前（允许切站）"}</td>
                  <td>
                    <Tag tone={row.status === "succeeded" ? "ok" : "danger"}>
                      {row.status} {row.httpStatus ?? ""}
                    </Tag>
                  </td>
                  <td className="mono">
                    {row.latencyMs}ms / {row.ttftMs ? `${row.ttftMs}ms` : "—"}
                  </td>
                  <td className="mono">
                    {row.usage.usageKnown
                      ? `入 ${row.usage.inputTokens} (缓存 ${row.usage.cachedInputTokens}) / 出 ${row.usage.outputTokens}`
                      : "上游未返回用量"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
