import type {
  NativeTaskAction,
  NativeTaskSpec,
  PortaDesktopBridge,
  OverviewQuery,
  TeamAction,
  TeamSpec,
} from '@hlhaya-porta/contracts';
import { requestEnvelope, requireBridge, type DaemonConnectionConfig } from './daemon-client';

export function collaborationClient(cfg: DaemonConnectionConfig) {
  function request<T>(
    bridge: (b: PortaDesktopBridge) => Promise<T>,
    path: string,
    body?: unknown,
  ): Promise<T> {
    if (cfg.mode === 'desktop') return bridge(requireBridge());
    if (cfg.mode !== 'live') throw new Error('请连接本机 Core 后再打开协作任务。');
    return requestEnvelope(
      cfg,
      '/api/collaboration/' + path,
      body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) },
    );
  }
  const bySession = (id: string) => '?sessionId=' + encodeURIComponent(id);
  const task = (id: string) => 'tasks/' + encodeURIComponent(id);
  return {
    overview: (query: OverviewQuery = {}) => {
      const params = new URLSearchParams();
      if (query.query) params.set('query', query.query);
      if (query.workspaceId) params.set('workspaceId', query.workspaceId);
      if (query.status) params.set('status', query.status);
      return request((b) => b.collaborationOverview(query), 'overview?' + params);
    },
    teamCreate: (spec: TeamSpec) => request((b) => b.teamCreate(spec), 'teams', spec),
    team: (id: string) => request((b) => b.teamDetail(id), 'teams/' + encodeURIComponent(id)),
    teamAct: (id: string, action: TeamAction) =>
      request((b) => b.teamAction(id, action), 'teams/' + encodeURIComponent(id) + '/actions', action),
    teamDelivery: (id: string, runId: string, sha?: string) =>
      request(
        (b) => b.teamDelivery(id, runId, sha),
        'teams/' +
          encodeURIComponent(id) +
          '/delivery/' +
          encodeURIComponent(runId) +
          (sha ? '?' + new URLSearchParams({ sha }) : ''),
      ),
    catalog: (id: string) => request((b) => b.collaborationCatalog(id), 'catalog' + bySession(id)),
    list: (id: string) => request((b) => b.collaborationList(id), 'tasks' + bySession(id)),
    create: (spec: NativeTaskSpec) => request((b) => b.collaborationCreate(spec), 'tasks', spec),
    get: (id: string) => request((b) => b.collaborationTask(id), task(id)),
    act: (id: string, action: NativeTaskAction) =>
      request((b) => b.collaborationAction(id, action), task(id) + '/actions', action),
  };
}
