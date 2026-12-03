import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TeamCard, TeamSpec, TeamRun } from '@hlhaya-porta/contracts';
import { collaborationClient } from '../../../shared/collaboration-client';
import type { DaemonConnectionConfig } from '../../../shared/daemon-client';
import { Button } from '../../../ui';
import { DeliveryView } from './DeliveryView';
import { TeamEditor } from './TeamEditor';
import { TeamDetail } from './TeamDetail';
import './team.css';
interface Props {
  conn: DaemonConnectionConfig;
  sessionId: string;
  initialId?: string;
  single(): void;
  close(): void;
}
export function TeamPanel({ conn, sessionId, initialId, single, close }: Props) {
  const api = useMemo(() => collaborationClient(conn), [conn]);
  const [id, setId] = useState(initialId ?? '');
  const [team, setTeam] = useState<TeamCard>();
  const [run, setRun] = useState<TeamRun>();
  const [editor, setEditor] = useState(!initialId);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false),
    alive = useRef(true),
    serial = useRef(0);
  const [error, setError] = useState('');
  const [readNeeded, setReadNeeded] = useState(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      serial.current++;
    };
  }, []);
  const refresh = useCallback(async () => {
    if (!id) return;
    const seq = ++serial.current;
    try {
      const latest = await api.team(id);
      if (alive.current && seq === serial.current) {
        setTeam(latest);
        setError('');
        setReadNeeded(false);
      }
    } catch (e) {
      if (alive.current && seq === serial.current) setError(String(e));
    }
  }, [api, id]);
  useEffect(() => {
    if (!editor && !lock.current) void refresh();
  }, [editor, refresh]);
  const running = team?.runs.some((r) => r.state === 'running') || team?.status === 'running';
  useEffect(() => {
    if (!running || editor || busy || readNeeded || !id) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      timer = setTimeout(async () => {
        if (stopped) return;
        await refresh();
        if (!stopped) next();
      }, 750);
    };
    next();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [running, editor, busy, refresh, readNeeded, id]);
  async function mutate(fn: () => Promise<TeamCard>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    ++serial.current;
    try {
      const card = await fn();
      if (alive.current) {
        setTeam(card);
        setId(card.id);
        setEditor(false);
        setReadNeeded(false);
      }
    } catch (e) {
      if (alive.current) {
        const message = String(e);
        setError(message);
        if (id) {
          setReadNeeded(true);
          try {
            const current = await api.team(id);
            if (alive.current) {
              setTeam(current);
              setReadNeeded(false);
            }
          } catch {
            /* 用户可以显式重读快照，操作本身不自动重放。 */
          }
        }
      }
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  function save(spec: TeamSpec, inFlight: 'finish' | 'cancel') {
    if (team)
      void mutate(() => api.teamAct(team.id, { kind: 'revise', specRev: team.specRev, spec, inFlight }));
    else void mutate(() => api.teamCreate(spec));
  }
  const loadCommit = useCallback(() => api.teamDelivery(id, run!.id, run!.deliveryCommit), [api, id, run]);
  return (
    <section className="native-card" aria-label="双工作树协作">
      <header className="native-inline">
        <h3>双工作树协作</h3>
        <div>
          <Button size="sm" disabled={busy} onClick={single}>
            单工作树
          </Button>
          <Button size="sm" onClick={close}>
            收起任务卡
          </Button>
        </div>
      </header>
      {error && <p role="alert">{error}</p>}
      {readNeeded && (
        <p>
          请先读取最新记录确认操作结果。{' '}
          <Button size="sm" disabled={busy} onClick={refresh}>
            读取最新记录
          </Button>
        </p>
      )}
      {editor ? (
        <TeamEditor
          key={(team?.id ?? 'new') + ':' + (team?.specRev ?? 0)}
          busy={busy || readNeeded}
          conn={conn}
          sessionId={sessionId}
          existing={team?.spec}
          conflicts={team?.conflicts}
          save={save}
          cancel={() => {
            if (team) setEditor(false);
            else single();
          }}
        />
      ) : team ? (
        <TeamDetail
          conn={conn}
          team={team}
          busy={busy || readNeeded}
          act={(a) => void mutate(() => api.teamAct(id, a))}
          open={setRun}
          revise={() => {
            ++serial.current;
            setRun(undefined);
            setEditor(true);
          }}
          refresh={refresh}
        />
      ) : (
        <p role="status">正在读取双树任务…</p>
      )}
      {run?.deliveryCommit && (
        <DeliveryView sha={run.deliveryCommit} load={loadCommit} onClose={() => setRun(undefined)} />
      )}
    </section>
  );
}
