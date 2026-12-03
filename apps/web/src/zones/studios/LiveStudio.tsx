import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  SessionSummary,
  StudioAsset,
  StudioChannel,
  StudioJob,
  StudioJobAction,
} from '@hlhaya-porta/contracts';
import { portaClient, type DaemonConnectionConfig } from '../../shared/daemon-client';
import { studioClient, type StudioClient } from '../../shared/studio-client';
import { dispatchZoneAction } from '../../shared/zone-bus';
import { Button, SectionHeader, Tag, type TagTone } from '../../ui';
import { AssetInfo, JobInfo, SendPreview, stateNames, type ApprovalPlan } from './StudioRecords';
import { buildRequest, initialDraft, originalDraft, StudioForm, type RecipeDraft } from './StudioForm';
import './studios.css';
import './live-studio.css';
type Kind = 'image' | 'video';
const jobTone = (s: StudioJob['status']): TagTone =>
  s === 'completed'
    ? 'ok'
    : s === 'submit_uncertain'
      ? 'warn'
      : s === 'failed' || s === 'cancelled'
        ? 'danger'
        : 'info';
interface Props {
  conn: DaemonConnectionConfig;
  activeSessionId: string;
  selectSession(id: string): void;
  kind: Kind;
  firstFrame?: string;
  presetPrompt?: string;
}
export function LiveStudio({ conn, activeSessionId, selectSession, kind, firstFrame, presetPrompt }: Props) {
  const api = useMemo(() => studioClient(conn), [conn]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]),
    [catalog, setCatalog] = useState<StudioChannel[]>([]);
  const [error, setError] = useState(''),
    [loading, setLoading] = useState(true),
    [booting, setBooting] = useState(false),
    [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError('');
    Promise.all([portaClient.fetchSessions(conn), api.catalog()])
      .then(([items, ch]) => {
        if (active) {
          setSessions(items.filter((s) => s.workspaceId));
          setCatalog(ch);
        }
      })
      .catch((e) => {
        if (active) setError(String(e));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [api, conn, reloadKey]);
  const sid = sessions.find((s) => s.id === activeSessionId)?.id ?? sessions[0]?.id ?? '';
  const channels = useMemo(() => catalog.filter((c) => c.kind === kind), [catalog, kind]);
  async function quickInitWorkspace() {
    if (booting) return;
    setBooting(true);
    setError('');
    try {
      const chosen = await portaClient.pickWorkspace(conn);
      if (!chosen) return;
      const created = await portaClient.createSession(conn, {
        title: kind === 'image' ? '图像创作工作区' : '视频创作工作区',
        model: 'gpt-6-astra',
        workspacePath: chosen.path,
      });
      selectSession(created.id);
      setReloadKey((n) => n + 1);
    } catch (e) {
      setError(String(e));
    } finally {
      setBooting(false);
    }
  }
  return (
    <section
      aria-label={kind === 'image' ? '图像工作台' : '视频工作台'}
      data-studio-kind={kind}
      className="live-studio"
    >
      <div className="studio-row studio-toolbar">
        <label className="ext-field-inline">
          <span>工作区</span>
          <select
            className="ui-select"
            aria-label="工作台会话"
            value={sid}
            onChange={(e) => selectSession(e.target.value)}
          >
            {!sessions.length && <option value="">尚未绑定工作区</option>}
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} · {s.workspacePath}
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <p role="alert" className="ui-notice">{error}</p>}
      {loading ? (
        <p role="status" className="studio-empty-status">正在读取可用会话与渠道…</p>
      ) : !sid ? (
        <div className="studio-empty-guide">
          <div className="studio-empty-card">
            <h3>{kind === 'image' ? '选择项目目录以开启图像创作' : '选择项目目录以开启视频创作'}</h3>
            <p>生成资产与配方血缘会归档到所选工作区，便于与剧本、分镜或项目文稿联动。</p>
            <div className="studio-row">
              {conn.mode === 'desktop' && (
                <Button variant="primary" disabled={booting} onClick={() => void quickInitWorkspace()}>
                  选择文件夹并立即开启
                </Button>
              )}
              <Button variant="quiet" onClick={() => dispatchZoneAction({ type: 'switch_zone', target: 'chat' })}>
                前往对话区管理会话
              </Button>
            </div>
          </div>
        </div>
      ) : (
        <StudioBody
          key={sid + kind}
          api={api}
          sid={sid}
          kind={kind}
          channels={channels}
          firstFrame={firstFrame}
          presetPrompt={presetPrompt}
          send={(a) => {
            selectSession(sid);
            dispatchZoneAction({ type: 'send_image_to_video_first_frame', assetId: a.id });
          }}
        />
      )}
    </section>
  );
}
interface BodyProps {
  api: StudioClient;
  sid: string;
  kind: Kind;
  channels: StudioChannel[];
  firstFrame?: string;
  presetPrompt?: string;
  send(a: StudioAsset): void;
}
function StudioBody({ api, sid, kind, channels, firstFrame, presetPrompt, send }: BodyProps) {
  const [jobs, setJobs] = useState<StudioJob[]>([]),
    [assets, setAssets] = useState<StudioAsset[]>([]);
  const [draft, setDraft] = useState<RecipeDraft>(() =>
      initialDraft(channels, kind === 'video' ? firstFrame : undefined, presetPrompt),
    ),
    [plan, setPlan] = useState<ApprovalPlan>();
  const [assetId, setAssetId] = useState(''),
    [jobId, setJobId] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const alive = useRef(true),
    serial = useRef(0),
    pending = useRef(false);
  const [getAgain, setGetAgain] = useState(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      ++serial.current;
    };
  }, []);
  // Poll only the local journal. The host owns remote polling and recovery across restarts.
  const reload = useCallback(async () => {
    const version = ++serial.current;
    try {
      const [history, library] = await Promise.all([
        api.jobs({ sessionId: sid, kind }),
        api.assets({ sessionId: sid }),
      ]);
      if (alive.current && version === serial.current) {
        setJobs(history);
        setAssets(library);
        setLoading(false);
      }
      return history;
    } catch (e) {
      if (alive.current && version === serial.current) {
        setError(String(e));
        setLoading(false);
      }
      throw e;
    }
  }, [api, sid, kind]);
  useEffect(() => {
    void reload().catch(() => {});
  }, [reload, getAgain]);
  const active = jobs.some(
    (j) =>
      ['queued', 'running', 'submitting'].includes(j.status) && j.cancelState !== 'local_polling_stopped',
  );
  useEffect(() => {
    if (!active) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = () => {
      timer = setTimeout(async () => {
        if (stop) return;
        try {
          await reload();
        } catch {}
        if (!stop) loop();
      }, 900);
    };
    loop();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [reload, active]);
  const initializedFrame = useRef('');
  useEffect(() => {
    if (!firstFrame || kind !== 'video' || initializedFrame.current === firstFrame || loading) return;
    initializedFrame.current = firstFrame;
    const a = assets.find((v) => v.id === firstFrame && v.kind === 'image');
    if (!a) {
      setDraft((d) => ({ ...d, first: firstFrame }));
      setError('这张首帧不在当前工作区的资产库中');
      return;
    }
    setDraft((d) => ({
      ...d,
      first: a.id,
      doc: a.source?.relativePath ?? '',
      start: a.source?.startLine?.toString() ?? '',
      end: a.source?.endLine?.toString() ?? '',
      prompt: presetPrompt ?? d.prompt,
    }));
  }, [assets, kind, firstFrame, loading, presetPrompt]);
  async function action(fn: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      if (alive.current) setError(String(e));
      throw e;
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const run = (fn: () => Promise<void>) => {
    void action(fn).catch(() => {});
  };
  const showJob = (job: StudioJob) => {
    if (!alive.current) return;
    setJobId(job.id);
    setJobs((rows) => [job, ...rows.filter((r) => r.id !== job.id)]);
    if (job.assets.length) {
      setAssets((rows) => [...job.assets, ...rows.filter((a) => !job.assets.some((x) => x.id === a.id))]);
      setAssetId(job.assets[0]!.id);
    }
  };
  async function approve() {
    if (!plan) return;
    try {
      const job = await api.submit(plan.request, plan.preview.confirmation);
      if (alive.current) {
        setPlan(undefined);
        showJob(job);
        setNotice('已受理作业 ' + job.id);
      }
    } catch (e) {
      if (alive.current) {
        if (String(e).includes('RECIPE_CONFIRMATION_REQUIRED')) {
          setPlan(undefined);
          setNotice('文稿或配方已变化，请重新预览后确认。');
        } else setPlan({ ...plan, uncertain: true });
      }
      throw e;
    }
    await reload();
  }
  const chosenJob = jobs.find((j) => j.id === jobId),
    chosenAsset = assets.find((a) => a.id === assetId);
  const chooseAsset = (id: string) =>
    run(async () => {
      const detail = await api.asset(sid, id);
      if (!alive.current) return;
      setAssets((prev) => [detail, ...prev.filter((a) => a.id !== id)]);
      setAssetId(id);
    });
  const chooseJob = (id: string) =>
    run(async () => {
      const detail = await api.job(sid, id);
      if (!alive.current) return;
      setJobId(id);
      setJobs((prev) => [detail, ...prev.filter((j) => j.id !== id)]);
    });
  const jobAction = (op: StudioJobAction) =>
    chosenJob &&
    run(async () => {
      showJob(await api.action(sid, chosenJob.id, op));
      await reload();
    });
  const regenerate = (a: StudioAsset) =>
    run(async () => {
      if (a.kind !== kind || !a.sourceJobId) return;
      const job = await api.job(sid, a.sourceJobId);
      if (!alive.current) return;
      setPlan(undefined);
      setDraft(originalDraft(job.request, a.id, channels));
      setNotice('已载入原作业配方。预览时会与原资产比较文稿、参数及参考帧。');
    });
  return (
    <div className="zone-studio">
      <StudioForm
        draft={draft}
        channels={channels}
        assets={assets}
        kind={kind}
        disabled={busy || Boolean(plan) || Boolean(firstFrame && loading)}
        set={(d) => {
          setDraft(d);
          setPlan(undefined);
        }}
        preview={() =>
          run(async () => {
            if (firstFrame && initializedFrame.current !== firstFrame) throw Error('首帧仍在核对中');
            const request = buildRequest(draft, sid, kind, assets, channels);
            const preview = await api.preview(request);
            if (alive.current) setPlan({ request, preview });
          })
        }
        importFile={async (relativePath) => {
          await action(async () => {
            const a = await api.import({ sessionId: sid, relativePath });
            if (!alive.current) return;
            setAssets((list) => [a, ...list.filter((x) => x.id !== a.id)]);
            setAssetId(a.id);
            setNotice('参考图已导入 ' + a.sha256);
          });
        }}
      />
      <div className="studio-content-pane">
        {!loading && firstFrame && draft.first === firstFrame && !assets.some((a) => a.id === firstFrame) && (
          <Button
            size="sm"
            onClick={() => {
              setDraft((d) => ({ ...d, first: '' }));
              setError('');
            }}
          >
            放弃原首帧
          </Button>
        )}
        {error && (
          <p role="alert" className="ui-notice">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="ui-notice">
            {notice}
          </p>
        )}
        {!channels.length && <p>宿主尚未登记这类媒体渠道。</p>}
        {plan && (
          <SendPreview
            plan={plan}
            busy={busy}
            submit={() => run(approve)}
            edit={() => setPlan(undefined)}
            refresh={() =>
              run(async () => {
                const result = (await reload()).find((j) => j.request.requestId === plan.request.requestId);
                if (!alive.current) return;
                if (result) {
                  showJob(result);
                  setPlan(undefined);
                } else setNotice('本地尚未找到此提交键，一直保留原键供核对。');
              })
            }
          />
        )}
        <section className="studio-record">
          <SectionHeader
            title="作业记录"
            actions={
              <Button size="sm" disabled={busy} onClick={() => setGetAgain((n) => n + 1)}>
                刷新作业
              </Button>
            }
          />
          {loading ? <p role="status">读取作业中…</p> : !jobs.length && <p className="studio-muted">当前工作区尚无此类作业。</p>}
          <div className="studio-list">
            {jobs.map((j) => (
              <article
                key={j.id}
                className={j.id === jobId ? 'studio-card is-selected' : 'studio-card'}
                data-studio-job={j.id}
                data-job-status={j.status}
              >
                <div className="studio-card-head">
                  <div className="studio-card-meta">
                    <Tag tone={jobTone(j.status)}>{stateNames[j.status]}</Tag>
                    <span className="mono">{j.request.model}</span>
                    <code>{j.id}</code>
                  </div>
                  <Button size="sm" onClick={() => chooseJob(j.id)}>
                    查看任务
                  </Button>
                </div>
                <p className="studio-card-prompt">{j.request.prompt.slice(0, 120)}</p>
              </article>
            ))}
          </div>
        </section>
        {chosenJob && (
          <JobInfo
            key={chosenJob.id}
            job={chosenJob}
            channel={channels.find((c) => c.channelId === chosenJob.request.channelId)}
            busy={busy || Boolean(plan)}
            action={jobAction}
            showAsset={chooseAsset}
          />
        )}
        <section className="studio-record">
          <SectionHeader title="本地资产" />
          {!loading && !assets.some((a) => a.kind === kind) && <p className="studio-muted">暂无资产。</p>}
          <div className="studio-list">
            {assets
              .filter((a) => a.kind === kind)
              .map((a) => (
                <article
                  key={a.id}
                  className={a.id === assetId ? 'studio-card is-selected' : 'studio-card'}
                  data-studio-asset={a.id}
                  data-asset-sha={a.sha256}
                >
                  <div className="studio-card-head">
                    <div className="studio-card-meta mono">
                      <code>{a.sha256.slice(0, 16)}</code>
                      <span>{a.mimeType}</span>
                      <span>{a.byteLength} 字节</span>
                    </div>
                    <Button size="sm" onClick={() => chooseAsset(a.id)}>
                      查看资产
                    </Button>
                  </div>
                </article>
              ))}
          </div>
        </section>
        {chosenAsset && (
          <AssetInfo
            key={chosenAsset.id}
            asset={chosenAsset}
            api={api}
            sid={sid}
            regenerate={regenerate}
            canRegenerate={chosenAsset.kind === kind && !plan}
            select={chooseAsset}
            send={send}
          />
        )}
      </div>
    </div>
  );
}
