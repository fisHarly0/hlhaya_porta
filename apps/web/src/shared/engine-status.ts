import type { PortaDesktopBridge } from '@hlhaya-porta/contracts';
import { requireBridge, requestEnvelope, type DaemonConnectionConfig } from './daemon-client';

export type EngineStatus = Awaited<ReturnType<PortaDesktopBridge['engineStatus']>>;
export type EngineInfo = EngineStatus['engines'][number];
export function engineStatus(conn: DaemonConnectionConfig, id: string): Promise<EngineStatus> {
  if (conn.mode === 'desktop') return requireBridge().engineStatus(id);
  if (conn.mode === 'live')
    return requestEnvelope(conn, '/api/sessions/' + encodeURIComponent(id) + '/engines');
  return Promise.reject(Error('请连接本机 Core'));
}
