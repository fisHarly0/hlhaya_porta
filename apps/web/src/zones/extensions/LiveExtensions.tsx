import { useEffect, useMemo, useState } from 'react';
import type { SessionSummary } from '@hlhaya-porta/contracts';
import { portaClient, type DaemonConnectionConfig } from '../../shared/daemon-client';
import { insightsClient } from '../../shared/insights-client';
import { useFilePanel } from '../../shared/file-panel';
import { Button } from '../../ui';
import { CapabilityCenter } from './CapabilityCenter';
import { MemoryCenter } from './MemoryCenter';
import { ScheduleCenter } from './ScheduleCenter';
import { DiagnosticsPanel } from './DiagnosticsPanel';
import { AociStatus } from '../../shared/WorkspaceAociStatus';
import './extensions.css';
type Tab = 'tools' | 'memory' | 'health' | 'schedules';
export function LiveExtensions({
  conn,
  activeSessionId,
  selectSession,
}: {
  conn: DaemonConnectionConfig;
  activeSessionId: string;
  selectSession(id: string): void;
}) {
  const api = useMemo(() => insightsClient(conn), [conn]);
  const panel = useFilePanel();
  const [sessions, setSessions] = useState<SessionSummary[]>([]),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>('tools');
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    portaClient
      .fetchSessions(conn)
      .then((v) => {
        if (active) setSessions(v.filter((s) => s.workspaceId));
      })
      .catch((e) => {
        if (active) setError(String(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [conn]);
  const session = sessions.find((s) => s.id === activeSessionId) ?? sessions[0];
  return (
    <div className="live-extensions" data-extension-workspace={session?.workspaceId}>
      <header className="ext-subnav">
        <label className="ext-field-inline">
          <span>工作区会话</span>
          <select
            className="ui-select"
            aria-label="扩展工作区会话"
            value={session?.id ?? ''}
            onChange={(e) => selectSession(e.target.value)}
          >
            {!sessions.length && <option value="">无已授权会话</option>}
            {sessions.map((s) => (
              <option value={s.id} key={s.id}>
                {s.title} · {s.workspacePath}
              </option>
            ))}
          </select>
        </label>
        <div className="ext-subnav-tabs">
          {(
            [
              ['tools', '能力与 Skills'],
              ['memory', '记忆与检索'],
              ['health', '工作区健康'],
              ['schedules','定时巡检'],
            ] as const
          ).map(([id, label]) => (
            <Button
              size="sm"
              key={id}
              variant={tab === id ? 'primary' : 'default'}
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
            >
              {label}
            </Button>
          ))}
          {session?.workspacePath && (
            <Button size="sm" onClick={() => panel.show(session.workspacePath)}>
              打开共享文件面板
            </Button>
          )}
        </div>
      </header>
      {loading && <p role="status">正在读取工作区…</p>}
      {error && <p role="alert">{error}</p>}
      {!loading && !session && <p>先在对话区建立绑定工作区的会话。</p>}
      {session && (
        <div className="ext-scroll" key={session.id}>
          {tab === 'tools' ? (
            <CapabilityCenter api={api} sid={session.id} />
          ) : tab === 'memory' ? (
            <MemoryCenter api={api} sid={session.id} />
          ) : tab === 'schedules' ? (
            <ScheduleCenter conn={conn} sid={session.id}/>
          ) : (
            <><AociStatus api={api} sessionId={session.id} /><DiagnosticsPanel conn={conn} sid={session.id} /></>
          )}
        </div>
      )}
    </div>
  );
}
