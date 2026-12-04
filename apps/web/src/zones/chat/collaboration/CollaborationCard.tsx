import { useEffect, useMemo, useRef, useState } from 'react';
import type { NativeCatalog, NativeTask, NativeTaskSpec } from '@hlhaya-porta/contracts';
import type { DaemonConnectionConfig } from '../../../shared/daemon-client';
import { collaborationClient } from '../../../shared/collaboration-client';
import { Button } from '../../../ui';
import { TaskEditor } from './TaskEditor';
import { TaskDetail } from './TaskDetail';
import './collaboration.css';

export function CollaborationCard({
  conn,
  sessionId,
  root,
  onClose,
  onTeam,
  onPipeline,
  initialId,
}: {
  conn: DaemonConnectionConfig;
  sessionId: string;
  root: string;
  onClose(): void;
  onTeam(): void;
  onPipeline?(): void;
  initialId?: string;
}) {
  const api = useMemo(() => collaborationClient(conn), [conn]);
  const [catalog, setCatalog] = useState<NativeCatalog>();
  const [tasks, setTasks] = useState<NativeTask[]>([]);
  const [selected, setSelected] = useState('');
  const [editor, setEditor] = useState<'new' | 'revise'>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const lock = useRef(false),
    ticket = useRef(0),
    alive = useRef(true);
  const current = tasks.find((t) => t.id === selected);
  useEffect(() => {
    alive.current = true;
    const version = ++ticket.current;
    Promise.all([api.catalog(sessionId), api.list(sessionId)])
      .then(([choices, history]) => {
        if (version !== ticket.current) return;
        setCatalog(choices);
        setTasks(history);
        if (initialId && !history.some((task) => task.id === initialId)) {
          setSelected('');
          setError('当前会话找不到指定的历史协作任务。');
          return;
        }
        setSelected(initialId ?? history[0]?.id ?? '');
      })
      .catch((e) => {
        if (version === ticket.current) setError(String(e));
      });
    return () => {
      alive.current = false;
      ++ticket.current;
    };
  }, [api, sessionId, initialId]);
  function install(task: NativeTask) {
    setTasks((list) => [task, ...list.filter((t) => t.id !== task.id)]);
  }
  useEffect(() => {
    if (!selected || editor) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function refresh() {
      try {
        const version = ticket.current,
          t = await api.get(selected);
        if (stopped) return;
        if (version === ticket.current) install(t);
        if (t.status === 'running') timer = setTimeout(refresh, 650);
      } catch (e) {
        if (!stopped) setError(String(e));
      }
    }
    void refresh();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, [api, selected, current?.status, editor]);
  async function mutate(fn: () => Promise<NativeTask>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    ++ticket.current;
    try {
      const task = await fn();
      if (!alive.current) return;
      install(task);
      setSelected(task.id);
      setEditor(undefined);
    } catch (e) {
      if (alive.current) setError(String(e));
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function save(spec: NativeTaskSpec) {
    if (editor === 'revise' && current)
      void mutate(() => api.act(current.id, { kind: 'revise', specRev: current.specRev, spec }));
    else void mutate(() => api.create(spec));
  }
  return (
    <section aria-label="原生协作任务" className="native-card">
      <header className="native-inline">
        <h3>原生协作任务</h3>
        <Button size="sm" disabled={busy} onClick={onTeam}>
          双工作树
        </Button>
        {onPipeline && (
          <Button size="sm" disabled={busy} onClick={onPipeline}>
            多阶段流水线
          </Button>
        )}
        <Button size="sm" onClick={onClose}>
          收起任务卡
        </Button>
      </header>
      <p>
        会话工作区 <code>{root}</code>
      </p>
      {error && <p role="alert">{error}</p>}
      {!catalog && !error && <p>正在读取宿主登记项…</p>}
      {catalog && !editor && (
        <div className="native-inline">
          <Button size="sm" disabled={busy} onClick={() => setEditor('new')}>
            新建协作任务
          </Button>
          {tasks.length > 0 && (
            <label>
              本会话任务
              <select
                aria-label="本会话协作任务"
                value={selected}
                disabled={busy}
                onChange={(e) => setSelected(e.target.value)}
              >
                {tasks.map((t) => {
                  const cleanTitle = t.spec.instruction.replace(/\s+/g, ' ').trim();
                  return (
                    <option key={t.id} value={t.id}>
                      {cleanTitle.length > 56 ? cleanTitle.slice(0, 56) + '…' : cleanTitle}
                    </option>
                  );
                })}
              </select>
            </label>
          )}
        </div>
      )}
      {catalog && editor && (
        <TaskEditor
          key={editor + (selected ?? '')}
          sessionId={sessionId}
          catalog={catalog}
          busy={busy}
          existing={editor === 'revise' ? current?.spec : undefined}
          onSubmit={save}
          cancel={() => setEditor(undefined)}
        />
      )}
      {!editor && current && (
        <TaskDetail
          key={current.id}
          conn={conn}
          task={current}
          busy={busy}
          revise={() => setEditor('revise')}
          refresh={() => void mutate(() => api.get(current.id))}
          act={(a) => void mutate(() => api.act(current.id, a))}
        />
      )}
    </section>
  );
}
