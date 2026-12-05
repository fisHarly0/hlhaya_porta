import { useEffect, useMemo, useRef, useState } from 'react';
import type { CacheSavingsSummary } from '@hlhaya-porta/contracts';
import { switchboardClient, type BoardState, type BoardClient } from '../../../shared/switchboard-client';
import type { DaemonConnectionConfig } from '../../../shared/daemon-client';
import { studioClient } from '../../../shared/studio-client';
import { Button } from '../../../ui';
import { CacheSavingsHeatmap } from '../CacheSavingsHeatmap';
import { CredentialPanel } from '../CredentialPanel';
import { LiveRelay } from '../LiveRelay';
import { ChannelInventory } from './ChannelInventory';
import { GroupEditor } from './GroupEditor';
import { CliSwitches } from './CliSwitches';
import { BudgetSection } from './BudgetSection';
import { EvalRunnerModal } from './EvalRunnerModal';
import './switchboard.css';
export type BoardOps = {
  api: BoardClient;
  state: BoardState;
  busy: boolean;
  perform<T>(work: () => Promise<T>, ack?: (value: T) => void, refresh?: boolean): Promise<void>;
};
const tabs = [
  ['channels', '渠道、预设与凭据'],
  ['groups', '路由组与分账遥测'],
  ['cli', '本机 CLI 总控台'],
] as const;
export function Switchboard({ conn, refs }: { conn: DaemonConnectionConfig; refs: string[] }) {
  const api = useMemo(() => switchboardClient(conn), [conn]);
  const studioApi = useMemo(() => studioClient(conn), [conn]);
  const [tab, setTab] = useState<(typeof tabs)[number][0]>('channels'),
    [state, setState] = useState<BoardState>(),
    [cacheSummary, setCacheSummary] = useState<CacheSavingsSummary | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [evalOpen, setEvalOpen] = useState(false),
    [load, reload] = useState(0);
  useEffect(() => {
    const openEval = () => setEvalOpen(true);
    const openCli = () => setTab('cli');
    window.addEventListener('porta:open-eval-runner', openEval);
    window.addEventListener('porta:open-cli-tab', openCli);
    return () => {
      window.removeEventListener('porta:open-eval-runner', openEval);
      window.removeEventListener('porta:open-cli-tab', openCli);
    };
  }, []);
  const live = useRef(true),
    lock = useRef(false),
    generation = useRef(0);
  useEffect(() => {
    let active = true;
    live.current = true;
    const gen = ++generation.current;
    api
      .state()
      .then((x) => {
        if (active && gen === generation.current) {
          setState(x);
          setError('');
        }
      })
      .catch((e) => {
        if (active && gen === generation.current) setError(String(e));
      });
    studioApi
      .relayCacheSavings(90)
      .then((s) => {
        if (active && gen === generation.current) setCacheSummary(s);
      })
      .catch(() => {});
    return () => {
      active = false;
      live.current = false;
    };
  }, [api, studioApi, load]);
  async function perform<T>(work: () => Promise<T>, ack?: (value: T) => void, refresh = true) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    ++generation.current;
    try {
      const receipt = await work();
      if (!live.current) return;
      ack?.(receipt);
      if (refresh)
        try {
          const next = await api.state();
          if (live.current) setState(next);
        } catch (e) {
          if (live.current) setError('操作已受理，刷新管理状态失败。' + String(e));
        }
    } catch (e) {
      if (live.current && String(e).includes('SWITCHBOARD_CREDENTIAL_NOT_SAVED')) {
        setError('渠道已登记，凭据写入失败。请刷新管理状态，选择对应渠道引用重新加密写入。');
        try {
          const next = await api.state();
          if (live.current) setState(next);
        } catch {}
      } else if (live.current) setError(String(e));
    } finally {
      lock.current = false;
      if (live.current) setBusy(false);
    }
  }
  const ops = state ? { state, api, busy, perform } : undefined;
  const availableRefs = [
    ...new Set([
      ...refs,
      ...(state?.channels.flatMap((c) => (c.credentialRef ? [c.credentialRef] : [])) ?? []),
    ]),
  ];
  return (
    <div className="switchboard">
      <nav className="switchboard-tabs" aria-label="中转管理分区">
        {tabs.map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            variant={tab === key ? 'primary' : 'default'}
            aria-pressed={tab === key}
            disabled={busy}
            onClick={() => setTab(key)}
          >
            {label}
          </Button>
        ))}
        <Button size="sm" disabled={busy} onClick={() => setEvalOpen(true)}>
          批量回归对比
        </Button>
        <Button size="sm" disabled={busy} onClick={() => reload((n) => n + 1)}>
          刷新管理状态
        </Button>
      </nav>
      {evalOpen && (
        <EvalRunnerModal conn={conn} board={state} onClose={() => setEvalOpen(false)} />
      )}
      {error && <p role="alert">{error}</p>}
      <div className="switchboard-scroll">
        <CacheSavingsHeatmap summary={cacheSummary} />
        {tab === 'channels' && (
          <>
            <CredentialPanel conn={conn} refs={availableRefs} />
            {ops && <ChannelInventory {...ops} desktop={conn.mode === 'desktop'} error={error} />}
          </>
        )}
        {tab === 'groups' && (
          <>
            {ops && <BudgetSection {...ops} error={error} />}
            {ops && <GroupEditor {...ops} />}
            <LiveRelay conn={conn} />
          </>
        )}
        {tab === 'cli' && ops && <CliSwitches {...ops} error={error} />}
        {!state && !error && <p role="status">正在读取本机配置…</p>}
      </div>
    </div>
  );
}
