import { useEffect, useMemo, useRef, useState } from 'react';
import type { RoutingMode, RoutingView, UsageReport, UsageRole } from '@hlhaya-porta/contracts';
import { insightsClient } from '../../shared/insights-client';
import type { DaemonConnectionConfig } from '../../shared/daemon-client';
import { Button } from '../../ui';
import { CredentialPanel } from './CredentialPanel';
import '../extensions/extensions.css';
type Filters = { hours: number; channelId: string; model: string; role: UsageRole | '' };
const initial: Filters = { hours: 24, channelId: '', model: '', role: '' };
const roles: UsageRole[] = ['planner', 'executor', 'reviewer'];
const roleLabel = { planner: '规划', executor: '执行', reviewer: '复核' };
const healthLabel = { healthy: '健康', half_open: '半开探测', open: '已熔断', degraded: '已退化' };
const metric = (n: number | null | undefined) => n ?? '未知';
export function LiveRelay({ conn, refs }: { conn: DaemonConnectionConfig; refs: string[] }) {
  const api = useMemo(() => insightsClient(conn), [conn]);
  const [routing, setRouting] = useState<RoutingView>(),
    [mode, setMode] = useState<RoutingMode>('failover');
  const [usage, setUsage] = useState<UsageReport>();
  const [draft, setDraft] = useState(initial),
    [filter, setFilter] = useState(initial);
  const [error, setError] = useState(''),
    [usageError, setUsageError] = useState(''),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  const [balances, setBalances] = useState<Record<string, string>>({});
  const alive = useRef(true),
    lock = useRef(false),
    seq = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      ++seq.current;
    };
  }, []);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let lastMode: RoutingMode | undefined;
    const poll = async () => {
      const n = seq.current;
      try {
        if (!lock.current) {
          const v = await api.routing();
          if (active && n === seq.current) {
            const previous = lastMode;
            lastMode = v.mode;
            setRouting(v);
            setMode((current) => (previous === undefined || current === previous ? v.mode : current));
          }
        }
      } catch (e) {
        if (active && n === seq.current) setError(String(e));
      }
      if (active) timer = setTimeout(poll, 10000);
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api]);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setUsageError('');
    setUsage(undefined);
    const options = {
      hours: filter.hours,
      channelId: filter.channelId || undefined,
      model: filter.model || undefined,
      role: filter.role || undefined,
    };
    const load = () =>
      api
        .usage(options)
        .then((v) => {
          if (active) {
            setUsageError('');
            setUsage(v);
          }
        })
        .catch((e) => {
          if (active) setUsageError(String(e));
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      await load();
      if (active) timer = setTimeout(poll, 10000);
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [api, filter]);
  async function action(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      if (alive.current) setError(String(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const refresh = () =>
    void action(async () => {
      const v = await api.routing();
      if (alive.current) {
        setRouting(v);
        setMode(v.mode);
      }
    });
  return (
    <div className="live-relay">
      <CredentialPanel conn={conn} refs={refs} />
      <section className="ext-block" aria-label="正式中转策略">
        <div className="studio-row">
          <h3>中转策略与渠道健康</h3>
          <Button size="sm" disabled={busy} onClick={refresh}>
            刷新渠道
          </Button>
        </div>
        {error && <p role="alert">{error}</p>}
        {routing && (
          <>
            <form
              className="studio-row"
              onSubmit={(e) => {
                e.preventDefault();
                void action(async () => {
                  ++seq.current;
                  const v = await api.mode(mode);
                  if (alive.current) {
                    setRouting(v);
                    setMode(v.mode);
                  }
                });
              }}
            >
              <label>
                路由模式
                <select
                  className="ui-select"
                  aria-label="路由模式"
                  value={mode}
                  onChange={(e) => setMode(e.target.value as RoutingMode)}
                >
                  <option value="failover">故障转移</option>
                  <option value="aggregation">聚合</option>
                </select>
              </label>
              <Button type="submit" disabled={busy || mode === routing.mode}>
                应用路由模式
              </Button>
            </form>
            <p data-routing-mode={routing.mode}>当前模式 {routing.mode}</p>
            {routing.channels.map((c) => (
              <article className="ext-item" key={c.id} data-relay-channel={c.id} data-health={c.health}>
                <strong>{c.name}</strong> · {c.id} · {c.protocol} · {c.enabled ? '已启用' : '已停用'} ·{' '}
                {healthLabel[c.health]}
                {c.canReadBalance && (
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void action(async () => {
                        const b = await api.balance(c.id);
                        if (alive.current)
                          setBalances((prev) => ({ ...prev, [c.id]: String(b.amount) + ' ' + b.currency }));
                      })
                    }
                  >
                    查询余额
                  </Button>
                )}
                {balances[c.id] && <span data-balance-channel={c.id}> {balances[c.id]}</span>}
              </article>
            ))}
          </>
        )}
      </section>
      <section className="ext-block" aria-label="中转分账遥测">
        <h3>请求与分角色用量</h3>
        <form
          className="studio-row"
          onSubmit={(e) => {
            e.preventDefault();
            setFilter({ ...draft });
          }}
        >
          <label>
            时间窗
            <select
              aria-label="遥测时间窗"
              className="ui-select"
              value={draft.hours}
              onChange={(e) => setDraft({ ...draft, hours: +e.target.value })}
            >
              {[1, 24, 168, 744].map((h) => (
                <option value={h} key={h}>
                  {h} 小时
                </option>
              ))}
            </select>
          </label>
          <label>
            渠道
            <select
              aria-label="遥测渠道"
              className="ui-select"
              value={draft.channelId}
              onChange={(e) => setDraft({ ...draft, channelId: e.target.value })}
            >
              <option value="">全部渠道</option>
              {routing?.channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            模型
            <input
              className="ui-input"
              aria-label="遥测模型"
              value={draft.model}
              onChange={(e) => setDraft({ ...draft, model: e.target.value })}
            />
          </label>
          <label>
            角色
            <select
              aria-label="遥测角色"
              className="ui-select"
              value={draft.role}
              onChange={(e) => setDraft({ ...draft, role: e.target.value as Filters['role'] })}
            >
              <option value="">全部角色</option>
              {roles.map((r) => (
                <option key={r} value={r}>
                  {roleLabel[r]}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit">刷新遥测</Button>
        </form>
        {loading && <p role="status">正在查询本地台账…</p>}
        {usageError && <p role="alert">{usageError}</p>}
        {usage && (
          <>
            <p data-total-attempts={usage.totalAttempts} data-total-unknown={usage.unknownUsage}>
              尝试 {usage.totalAttempts} 次 · 未知用量 {usage.unknownUsage} 笔
            </p>
            <div className="rh-table-wrap">
              <table className="rh-table">
                <thead>
                  <tr>
                    <th>角色 / 渠道 / 模型</th>
                    <th>协议与计数口径</th>
                    <th>尝试 / 未知用量</th>
                    <th>平均 TTFT</th>
                    <th>已知输入 / 输出 / 缓存</th>
                    <th>组内命中率</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.groups.map((g, i) => (
                    <tr key={i} data-meter-role={g.role} data-unknown-usage={g.unknownUsage}>
                      <td>
                        {roleLabel[g.role]} · {g.channelId} · {g.model}
                      </td>
                      <td>
                        {g.protocol} · {g.basis}
                      </td>
                      <td>
                        {g.attempts} / {g.unknownUsage}
                      </td>
                      <td>{g.avgTtftMs === null ? '未知' : g.avgTtftMs + ' ms'}</td>
                      <td>
                        {metric(g.inputTokens)} / {metric(g.outputTokens)} / {metric(g.cachedInputTokens)}
                      </td>
                      <td>
                        {g.cacheRatio === null ? '不可比' : (g.cacheRatio * 100).toFixed(1) + '%'} · 有效样本{' '}
                        {g.cacheSamples}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <h4>逐次尝试</h4>
            <div className="rh-table-wrap">
              <table className="rh-table">
                <thead>
                  <tr>
                    <th>请求</th>
                    <th>角色与目标</th>
                    <th>结果</th>
                    <th>耗时 / TTFT</th>
                    <th>用量</th>
                  </tr>
                </thead>
                <tbody>
                  {usage.attempts.map((a) => (
                    <tr
                      key={a.requestId + '-' + a.attempt}
                      data-attempt-id={a.requestId}
                      data-usage-known={a.usage.usageKnown}
                    >
                      <td>
                        {a.requestId} #{a.attempt}
                      </td>
                      <td>
                        {roleLabel[a.role]} · {a.channelId} / {a.upstreamModel}
                      </td>
                      <td>
                        {a.status} {a.httpStatus} {a.errorCode}
                      </td>
                      <td>
                        {a.latencyMs} ms / {a.ttftMs === undefined ? '未知' : a.ttftMs + ' ms'}
                      </td>
                      <td>
                        {a.usage.usageKnown
                          ? '入 ' +
                            metric(a.usage.inputTokens) +
                            ' / 出 ' +
                            metric(a.usage.outputTokens) +
                            ' / 缓存 ' +
                            metric(a.usage.cachedInputTokens)
                          : '未知用量'}{' '}
                        {a.usage.billingUncertain ? ' · 计费待核对' : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
