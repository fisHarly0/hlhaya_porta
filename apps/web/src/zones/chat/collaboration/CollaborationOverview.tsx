import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CollaborationOverviewRow, OverviewQuery } from '@hlhaya-porta/contracts';
import { collaborationClient } from '../../../shared/collaboration-client';
import { portaClient, type DaemonConnectionConfig } from '../../../shared/daemon-client';
import { workspaceClient, type WorkspaceDescriptor } from '../../../shared/workspace-client';
import { Button } from '../../../ui';
import { DeliveryView } from './DeliveryView';
import { filters, roleLabel, taskState } from './team-labels';
import './team.css';
type Delivery = CollaborationOverviewRow['deliveries'][number];
interface Props {
  conn: DaemonConnectionConfig;
  open(row: CollaborationOverviewRow): void;
  close(): void;
}
export function CollaborationOverview({ conn, open, close }: Props) {
  const api = useMemo(() => collaborationClient(conn), [conn]);
  const [workspaces, setWorkspaces] = useState<WorkspaceDescriptor[]>([]);
  const [rootError, setRootError] = useState('');
  const [draft, setDraft] = useState<OverviewQuery>({});
  const [query, setQuery] = useState<OverviewQuery>({});
  const [rows, setRows] = useState<CollaborationOverviewRow[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const [picked, setPicked] = useState<{ row: CollaborationOverviewRow; delivery: Delivery }>();
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    box.current?.showModal();
    const dialog = box.current;
    return () => {
      dialog?.close();
    };
  }, []);
  useEffect(() => {
    let active = true;
    workspaceClient(conn)
      .listWorkspaces()
      .then((w) => {
        if (active) setWorkspaces(w);
      })
      .catch((e) => {
        if (active) setRootError(String(e));
      });
    return () => {
      active = false;
    };
  }, [conn]);
  useEffect(() => {
    let active = true;
    setError('');
    setBusy(true);
    setRows([]);
    setPicked(undefined);
    api
      .overview(query)
      .then((r) => {
        if (active) setRows(r);
      })
      .catch((e) => {
        if (active) setError(String(e));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, [api, query]);
  const loadCommit = useCallback(async () => {
    if (!picked) throw Error('未选择交付');
    const { row, delivery } = picked;
    if (row.kind === 'single') return portaClient.fetchGitCommit(conn, row.sessionId, delivery.sha);
    if (!delivery.runId) throw Error('该交付缺少可核查的 Run 身份');
    return api.teamDelivery(row.id, delivery.runId, delivery.sha);
  }, [picked, api, conn]);
  return (
    <dialog
      ref={box}
      className="native-card team-overview"
      aria-label="全局协作任务"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header className="native-inline">
        <h3>全局协作任务</h3>
        <Button size="sm" onClick={close}>
          关闭全局查找
        </Button>
      </header>
      <form
        className="team-filters"
        onSubmit={(e) => {
          e.preventDefault();
          setQuery({ ...draft, query: draft.query?.trim() });
        }}
      >
        <label>
          关键词
          <input
            autoFocus
            className="ui-input"
            aria-label="协作关键词"
            maxLength={256}
            value={draft.query ?? ''}
            onChange={(e) => setDraft({ ...draft, query: e.target.value })}
          />
        </label>
        <label>
          状态
          <select
            className="ui-select"
            aria-label="协作状态"
            value={draft.status ?? ''}
            onChange={(e) => setDraft({ ...draft, status: e.target.value || undefined })}
          >
            <option value="">全部状态</option>
            {filters.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          工作区
          <select
            className="ui-select"
            aria-label="协作工作区"
            value={draft.workspaceId ?? ''}
            onChange={(e) => setDraft({ ...draft, workspaceId: e.target.value || undefined })}
          >
            <option value="">全部工作区</option>
            {workspaces.map((w) => (
              <option key={w.workspaceId} value={w.workspaceId}>
                {w.label} · {w.rootPath}
              </option>
            ))}
          </select>
        </label>
        <Button type="submit">查找任务</Button>
      </form>
      {rootError && <p role="alert">读取工作区失败 · {rootError}</p>}
      {error && <p role="alert">{error}</p>}
      {busy ? <p role="status">正在查找…</p> : !error && rows.length === 0 ? <p>没有匹配的任务。</p> : null}
      {rows.map((row) => (
        <article key={row.kind + row.id} data-overview-id={row.id} className="native-step">
          <strong>{row.title}</strong> · {row.kind === 'team' ? '双工作树' : '单工作树'} ·{' '}
          {taskState[row.status]}
          <p>
            {row.workspaceIds
              .map((id) => workspaces.find((w) => w.workspaceId === id)?.rootPath ?? id)
              .join('、')}
          </p>
          <Button size="sm" onClick={() => open(row)}>
            打开任务
          </Button>
          {row.deliveries.map((v, i) => (
            <p key={i}>
              {v.role ? roleLabel[v.role] + ' · ' : ''}v{v.specRev} · <code>{v.sha}</code>{' '}
              <Button size="sm" onClick={() => setPicked({ row, delivery: v })}>
                查看交付 {v.sha.slice(0, 8)}
              </Button>
            </p>
          ))}
        </article>
      ))}
      {picked && (
        <DeliveryView sha={picked.delivery.sha} load={loadCommit} onClose={() => setPicked(undefined)} />
      )}
    </dialog>
  );
}
