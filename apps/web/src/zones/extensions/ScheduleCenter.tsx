import { useEffect, useMemo, useRef, useState } from 'react';
import type { DaemonConnectionConfig } from '../../shared/daemon-client';
import { scheduleClient, type ScheduleList, type ScheduleInput } from '../../shared/schedule-client';
import { Button } from '../../ui';

const kinds: Record<ScheduleInput['kind'], string> = {
  git: 'Git 状态',
  aoci: 'AOCI 漂移',
  health: '中转渠道健康',
  quota: '渠道配额与冷却',
  daily: '本地日报',
  proposal: '待人工处理提案',
};
const states = { pending: '待处理', acknowledged: '已确认收到', dismissed: '已忽略' };
const time = (s?: string) => (s ? new Date(s).toLocaleString() : '尚无');
export function ScheduleCenter({ conn, sid }: { conn: DaemonConnectionConfig; sid: string }) {
  const api = useMemo(() => scheduleClient(conn), [conn]);
  const [data, setData] = useState<ScheduleList>();
  const [title, setTitle] = useState(''),
    [kind, setKind] = useState<ScheduleInput['kind']>('git'),
    [minutes, setMinutes] = useState('60');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [revision, reload] = useState(0);
  const alive = useRef(true),
    locked = useRef(false),
    version = useRef(0);
  useEffect(() => {
    let active = true;
    alive.current = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const n = version.current;
      if (!locked.current)
        try {
          const r = await api.list(sid);
          if (active && n === version.current) {
            setData(r);
            setError('');
          }
        } catch (e) {
          if (active && n === version.current) setError(String(e));
        }
      if (active) timer = setTimeout(poll, 10000);
    }
    void poll();
    return () => {
      active = false;
      alive.current = false;
      clearTimeout(timer);
    };
  }, [api, sid, revision]);
  async function act(operation: () => Promise<unknown>, ack?: () => void) {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    ++version.current;
    try {
      await operation();
      if (!alive.current) return;
      ack?.();
      try {
        const r = await api.list(sid);
        if (alive.current) setData(r);
      } catch (e) {
        if (alive.current) setError('操作已受理，重新读取规则失败。' + String(e));
      }
    } catch (e) {
      if (alive.current) setError(String(e));
    } finally {
      locked.current = false;
      if (alive.current) setBusy(false);
    }
  }
  return (
    <section className="ext-block" aria-label="定时巡检规则">
      <div className="ext-item-row">
        <div>
          <h3 style={{ margin: 0 }}>定时只读巡检</h3>
          <p className="ext-muted">仅执行只读检查与 HTTP HEAD 探测；发现异常时生成待人工处理提案。</p>
        </div>
        <Button size="sm" variant="quiet" disabled={busy} onClick={() => reload((n) => n + 1)}>
          刷新巡检
        </Button>
      </div>
      {error && <p role="alert" className="ui-notice">{error}</p>}

      <div className="ext-master-detail">
        <aside className="ext-side-card">
          <h4 style={{ marginTop: 0 }}>新建巡检规则</h4>
          <form
            className="ext-fields"
            onSubmit={(e) => {
              e.preventDefault();
              const n = Number(minutes);
              if (!title.trim() || !Number.isInteger(n) || n < 15 || n > 525600) return;
              void act(
                () => api.create({ sessionId: sid, title: title.trim(), kind, intervalMinutes: n }),
                () => setTitle(''),
              );
            }}
          >
            <label>
              巡检名称
              <input
                className="ui-input"
                aria-label="巡检名称"
                placeholder="例如：每日 Git 与配额检查"
                required
                maxLength={240}
                value={title}
                disabled={busy}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              巡检项目
              <select
                className="ui-select"
                aria-label="巡检项目"
                value={kind}
                disabled={busy}
                onChange={(e) => setKind(e.target.value as ScheduleInput['kind'])}
              >
                {Object.entries(kinds).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              间隔分钟（≥15）
              <input
                className="ui-input"
                aria-label="间隔分钟"
                type="number"
                min={15}
                max={525600}
                required
                step={1}
                value={minutes}
                disabled={busy}
                onChange={(e) => setMinutes(e.target.value)}
              />
            </label>
            <Button type="submit" variant="primary" size="sm" disabled={busy || !title.trim()}>
              创建巡检
            </Button>
          </form>
        </aside>

        <div className="ext-main-col">
          {!data && !error && <p role="status">正在读取巡检记录…</p>}
          {data && (
            <>
              <h4 style={{ marginTop: 0 }}>人工处理提案（{data.proposals.length}）</h4>
              {!data.proposals.length && <p className="ext-muted">尚无待处理事项。</p>}
              {data.proposals.map((p) => (
                <article className="ext-item" data-schedule-proposal={p.id} key={p.id}>
                  <div className="ext-item-row">
                    <strong>{p.title}</strong>
                    <span className="ext-muted mono">
                      {states[p.status]} · {time(p.createdAt)}
                    </span>
                  </div>
                  {p.summary && <p className="ext-muted">{p.summary}</p>}
                  {p.status === 'pending' && (
                    <div className="studio-row">
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy}
                        onClick={() => void act(() => api.decide(sid, p.id, 'acknowledge'))}
                      >
                        确认收到提案
                      </Button>
                      <Button size="sm" disabled={busy} onClick={() => void act(() => api.decide(sid, p.id, 'dismiss'))}>
                        忽略提案
                      </Button>
                    </div>
                  )}
                </article>
              ))}

              <h4>此会话的巡检规则（{data.rules.length}）</h4>
              {!data.rules.length && <p className="ext-muted">尚无巡检规则。</p>}
              {data.rules.map((r) => (
                <article key={r.id} className="ext-item" data-schedule-id={r.id}>
                  <div className="ext-item-row">
                    <strong>{r.title}</strong>
                    <div className="studio-row">
                      <Button
                        size="sm"
                        disabled={busy}
                        onClick={() => void act(() => api.action(sid, r.id, r.paused ? 'resume' : 'pause'))}
                      >
                        {r.paused ? '恢复巡检' : '暂停巡检'}
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy}
                        onClick={() => void act(() => api.action(sid, r.id, 'run'))}
                      >
                        立即试跑
                      </Button>
                    </div>
                  </div>
                  <p className="ext-muted">
                    {kinds[r.kind]} · 每 {r.intervalMinutes} 分钟 · {r.paused ? '已暂停' : '生效中'} · 连续失败{' '}
                    {r.failures} 次 · 最近运行 {time(r.lastAt)}
                    {!r.paused && ' · 下次 ' + time(r.nextAt)}
                  </p>
                  {r.lastResult !== undefined && (
                    <pre className="ui-code-block">
                      {typeof r.lastResult === 'string' ? r.lastResult : JSON.stringify(r.lastResult, null, 2)}
                    </pre>
                  )}
                </article>
              ))}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
