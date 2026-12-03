import { useMemo, useState } from 'react';
import type { DaemonConnectionConfig } from './daemon-client';
import { insightsClient } from './insights-client';
import { AociStatus } from './WorkspaceAociStatus';
export function DeliveryIndex({
  conn,
  sessionId,
  label,
}: {
  conn: DaemonConnectionConfig;
  sessionId: string;
  label: string;
}) {
  const api = useMemo(() => insightsClient(conn), [conn]);
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{label}索引巡检</summary>
      {open && <AociStatus key={sessionId} api={api} sessionId={sessionId} />}
    </details>
  );
}
