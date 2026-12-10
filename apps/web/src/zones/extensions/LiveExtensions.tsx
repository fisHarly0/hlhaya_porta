import { useEffect, useMemo, useState } from 'react';
import type { SessionSummary } from '@hlhaya-porta/contracts';
import { portaClient, type DaemonConnectionConfig } from '../../shared/daemon-client';
import { formatPortaErrorMessage } from '../../shared/error-presenter';
import { insightsClient } from '../../shared/insights-client';
import { useFilePanel } from '../../shared/file-panel';
import { dispatchZoneAction, subscribeZoneCommand } from '../../shared/zone-bus';
import { Button } from '../../ui';
import { CapabilityCenter } from './CapabilityCenter';
import { KnowledgeVaultCenter } from './KnowledgeVaultCenter';
import { McpMount } from './McpMount';
import { MemoryCenter } from './MemoryCenter';
import { ScheduleCenter } from './ScheduleCenter';
import { DiagnosticsPanel } from './DiagnosticsPanel';
import { RemoteBridgeModal } from './RemoteBridgeModal';
import { AociStatus } from '../../shared/WorkspaceAociStatus';
import './extensions.css';

type Tab = 'tools' | 'memory' | 'knowledge' | 'health' | 'schedules';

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
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [booting, setBooting] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [tab, setTab] = useState<Tab>('tools');
  const [remoteBridgeOpen, setRemoteBridgeOpen] = useState(false);

  useEffect(() => {
    const offBridge = subscribeZoneCommand('porta:open-remote-bridge', () => setRemoteBridgeOpen(true));
    const offKnowledge = subscribeZoneCommand('porta:open-knowledge-tab', () => setTab('knowledge'));
    const offHealth = subscribeZoneCommand('porta:open-health-tab', () => setTab('health'));
    return () => {
      offBridge();
      offKnowledge();
      offHealth();
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    portaClient
      .fetchSessions(conn)
      .then((v) => {
        if (active) setSessions(v.filter((s) => s.workspaceId || s.workspacePath));
      })
      .catch((e) => {
        if (active) setError(formatPortaErrorMessage(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [conn, reloadKey]);

  async function quickInitWorkspace() {
    if (booting) return;
    setBooting(true);
    setError('');
    try {
      const chosen = await portaClient.pickWorkspace(conn);
      if (!chosen) return;
      const created = await portaClient.createSession(conn, {
        title: '工作区扩展会话',
        model: 'gpt-6-astra',
        workspacePath: chosen.path,
      });
      selectSession(created.id);
      setReloadKey((n) => n + 1);
    } catch (e) {
      setError(formatPortaErrorMessage(e));
    } finally {
      setBooting(false);
    }
  }

  const session = sessions.find((s) => s.id === activeSessionId) ?? sessions[0];

  return (
    <div className="live-extensions" data-extension-workspace={session?.workspaceId}>
      <header className="ext-subnav">
        <div className="ext-subnav-tabs">
          {(
            [
              ['tools', '能力与 Skills'],
              ['memory', '记忆与检索'],
              ['knowledge', '项目知识库'],
              ['schedules', '定时巡检'],
              ['health', '工作区健康'],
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
        </div>

        <div className="ext-subnav-tabs">
          {tab === 'tools' && <McpMount conn={conn} workspaceId={session?.workspaceId} />}
          <Button size="sm" onClick={() => setRemoteBridgeOpen(true)}>
            远程通知审批桥
          </Button>
          <label className="ext-field-inline">
            <span>工作区</span>
            <select
              className="ui-select"
              aria-label="扩展工作区会话"
              value={session?.id ?? ''}
              onChange={(e) => selectSession(e.target.value)}
            >
              {!sessions.length && <option value="">尚未绑定工作区</option>}
              {sessions.map((s) => (
                <option value={s.id} key={s.id}>
                  {s.title} · {s.workspacePath}
                </option>
              ))}
            </select>
          </label>
          {session?.workspacePath && (
            <Button size="sm" variant="quiet" onClick={() => panel.show(session.workspacePath)}>
              打开共享文件面板
            </Button>
          )}
        </div>
      </header>

      {loading && <p role="status" className="ext-pad-note">正在读取工作区…</p>}
      {error && <p role="alert" className="ui-notice">{error}</p>}
      {!loading && !session && (
        <div className="ext-empty-guide">
          <div className="ext-empty-card">
            <h3>选择项目目录以启用能力、记忆与巡检</h3>
            <p>MCP 服务、项目级 Skills、受控记忆隔离与只读巡检均按授权工作区严格隔离。</p>
            <div className="ext-item-actions">
              {conn.mode === 'desktop' && (
                <Button variant="primary" disabled={booting} onClick={() => void quickInitWorkspace()}>
                  选择文件夹并立即开启
                </Button>
              )}
              <Button variant="quiet" onClick={() => dispatchZoneAction({ type: 'switch_zone', target: 'chat' })}>
                前往对话区管理会话
              </Button>
            </div>
            <DiagnosticsPanel conn={conn} sid="" />
          </div>
        </div>
      )}

      {session && (
        <div className="ext-scroll" key={session.id}>
          {tab === 'tools' ? (
            <CapabilityCenter api={api} sid={session.id} />
          ) : tab === 'memory' ? (
            <MemoryCenter api={api} sid={session.id} />
          ) : tab === 'knowledge' ? (
            <KnowledgeVaultCenter conn={conn} sessionId={session.id} workspacePath={session.workspacePath} />
          ) : tab === 'schedules' ? (
            <ScheduleCenter conn={conn} sid={session.id} />
          ) : (
            <div className="ext-health-grid">
              <AociStatus api={api} sessionId={session.id} />
              <DiagnosticsPanel conn={conn} sid={session.id} />
            </div>
          )}
        </div>
      )}
      {remoteBridgeOpen && (
        <RemoteBridgeModal conn={conn} onClose={() => setRemoteBridgeOpen(false)} />
      )}
    </div>
  );
}
