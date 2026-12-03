import type { NativeTaskAction, NativeTaskSpec, PortaDesktopBridge } from '@hlhaya-porta/contracts';
import { requestEnvelope, requireBridge, type DaemonConnectionConfig } from './daemon-client';

export function collaborationClient(cfg: DaemonConnectionConfig) {
  function request<T>(bridge: (b: PortaDesktopBridge) => Promise<T>, path: string, body?: unknown): Promise<T> {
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
    catalog: (id: string) => request((b) => b.collaborationCatalog(id), 'catalog' + bySession(id)),
    list: (id: string) => request((b) => b.collaborationList(id), 'tasks' + bySession(id)),
    create: (spec: NativeTaskSpec) => request((b) => b.collaborationCreate(spec), 'tasks', spec),
    get: (id: string) => request((b) => b.collaborationTask(id), task(id)),
    act: (id: string, action: NativeTaskAction) =>
      request((b) => b.collaborationAction(id, action), task(id) + '/actions', action),
  };
}
