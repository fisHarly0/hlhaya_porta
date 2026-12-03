import type { PortaDesktopBridge } from '@hlhaya-porta/contracts';
import { requestEnvelope, requireBridge, type DaemonConnectionConfig } from './daemon-client';
import { operationReceipts } from './operation-receipts';
const receipts = operationReceipts('porta.pending-schedule.');
type Bridge = PortaDesktopBridge;
export type ScheduleList = Awaited<ReturnType<Bridge['schedules']>>;
export type ScheduleInput = Parameters<Bridge['createSchedule']>[0];
export type ScheduleAction = Parameters<Bridge['scheduleAction']>[2];
export type ProposalDecision = Parameters<Bridge['scheduleProposal']>[2];

export function scheduleClient(conn: DaemonConnectionConfig) {
  const root = '/api/schedules';
  function rpc<T>(desktop: (b: Bridge) => Promise<T>, endpoint: string, body?: object): Promise<T> {
    if (conn.mode === 'desktop') return desktop(requireBridge());
    if (conn.mode !== 'live') return Promise.reject(Error('请连接本机 Core'));
    return requestEnvelope(conn, endpoint, body ? { method: 'POST', body: JSON.stringify(body) } : undefined);
  }
  return {
    list: (sid: string) => rpc((b) => b.schedules(sid), root + '?sessionId=' + encodeURIComponent(sid)),
    create: async (input: ScheduleInput) => {
      const key = JSON.stringify([conn.mode, conn.baseUrl, input.sessionId, 'create']);
      const requestId = await receipts.prepare(key, [input.kind, input.title, input.intervalMinutes]);
      const payload = { ...input, requestId };
      const result = await rpc((b) => b.createSchedule(payload), root, payload);
      receipts.finish(key, requestId);
      return result;
    },
    action: async (sid: string, id: string, action: ScheduleAction) => {
      const key = JSON.stringify([conn.mode, conn.baseUrl, sid, id, action]);
      const requestId = await receipts.prepare(key, [action]);
      const result = await rpc(
        (b) => b.scheduleAction(sid, id, action, requestId),
        root + '/' + encodeURIComponent(id) + '/actions',
        { sessionId: sid, action, requestId },
      );
      receipts.finish(key, requestId);
      return result;
    },
    decide: (sid: string, id: string, decision: ProposalDecision) =>
      rpc((b) => b.scheduleProposal(sid, id, decision), root + '/proposals/' + encodeURIComponent(id), {
        sessionId: sid,
        decision,
      }),
  };
}
