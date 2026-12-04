import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CheckProfileSummary,
  CreatePipelineInput,
  NativeTarget,
  PipelineModelPin,
  PipelineRunRecord,
} from '@hlhaya-porta/contracts';
import { checkClient } from '../../../shared/check-client';
import { collaborationClient } from '../../../shared/collaboration-client';
import type { DaemonConnectionConfig } from '../../../shared/daemon-client';
import { pipelineClient } from '../../../shared/pipeline-client';
import { Button, Tag } from '../../../ui';

function encodePin(pin: PipelineModelPin): string {
  return `${pin.channelId}::${pin.model}`;
}

function decodePin(raw: string, fallback: PipelineModelPin): PipelineModelPin {
  const idx = raw.indexOf('::');
  if (idx <= 0) return fallback;
  return { channelId: raw.slice(0, idx), model: raw.slice(idx + 2) };
}

function stageTone(status: PipelineRunRecord['stages'][number]['status']) {
  if (status === 'passed') return 'ok' as const;
  if (status === 'running' || status === 'rework') return 'warn' as const;
  if (status === 'failed') return 'danger' as const;
  return 'neutral' as const;
}

export function PipelinePanel({
  conn,
  sessionId,
  workspaceId,
  root,
  onSingle,
  onTeam,
  onClose,
}: {
  conn: DaemonConnectionConfig;
  sessionId: string;
  workspaceId?: string;
  root: string;
  onSingle(): void;
  onTeam(): void;
  onClose(): void;
}) {
  const api = useMemo(() => pipelineClient(conn), [conn]);
  const collabApi = useMemo(() => collaborationClient(conn), [conn]);
  const [runs, setRuns] = useState<PipelineRunRecord[]>([]);
  const [selectedId, setSelectedId] = useState('');
  const [creating, setCreating] = useState(false);
  const [targets, setTargets] = useState<NativeTarget[]>([]);
  const [profiles, setProfiles] = useState<CheckProfileSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const [title, setTitle] = useState('标准五阶段受控研发流水线');
  const [instruction, setInstruction] = useState('');
  const [targetFilesText, setTargetFilesText] = useState('src/index.ts');
  const [contractPathsText, setContractPathsText] = useState('');
  const [checkProfileId, setCheckProfileId] = useState('');
  const [plannerPin, setPlannerPin] = useState('');
  const [coderPin, setCoderPin] = useState('');
  const [reviewerPin, setReviewerPin] = useState('');
  const [maxReworks, setMaxReworks] = useState(2);
  const [maxCallsBudget, setMaxCallsBudget] = useState(10);
  const [maxCostText, setMaxCostText] = useState('');
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    Promise.all([
      api.list(sessionId),
      collabApi.catalog(sessionId),
      workspaceId ? checkClient.state(conn, workspaceId) : Promise.resolve({ profiles: [], runs: [] }),
    ])
      .then(([list, cat, chk]) => {
        if (!alive.current) return;
        setRuns(list);
        setSelectedId(list[0]?.id ?? '');
        if (list.length === 0) setCreating(true);
        const uniqueTargets: NativeTarget[] = [];
        const seen = new Set<string>();
        for (const t of cat.targets) {
          if (t.capability !== 'code' && t.capability !== 'review') continue;
          const k = encodePin(t);
          if (seen.has(k)) continue;
          seen.add(k);
          uniqueTargets.push({ channelId: t.channelId, model: t.model });
        }
        setTargets(uniqueTargets);
        const firstPin = uniqueTargets[0] ? encodePin(uniqueTargets[0]) : '';
        const revCandidate =
          cat.targets.find((t) => t.capability === 'review') ?? uniqueTargets[0];
        setPlannerPin((prev) => prev || firstPin);
        setCoderPin((prev) => prev || firstPin);
        setReviewerPin((prev) => prev || (revCandidate ? encodePin(revCandidate) : firstPin));
        setProfiles(chk.profiles);
        setCheckProfileId((prev) => prev || chk.profiles[0]?.id || '');
      })
      .catch((e) => {
        if (alive.current) setError(String(e));
      });
    return () => {
      alive.current = false;
    };
  }, [api, collabApi, conn, sessionId, workspaceId]);

  const current = runs.find((r) => r.id === selectedId) ?? runs[0];

  useEffect(() => {
    if (!current || current.status !== 'running') return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const fresh = await api.get(current.id);
        if (cancelled || !alive.current) return;
        setRuns((prev) => prev.map((r) => (r.id === fresh.id ? fresh : r)));
      } catch (e) {
        if (!cancelled && alive.current) setError(String(e));
      }
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, current]);

  async function handleStart() {
    const fallback: PipelineModelPin = targets[0] ?? { channelId: 'auto', model: 'default' };
    const targetFiles = targetFilesText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const contractPaths = contractPathsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const parsedCost = maxCostText.trim() ? Number(maxCostText.trim()) : undefined;
    const payload: CreatePipelineInput = {
      sessionId,
      title: title.trim() || '受控研发流水线',
      instruction: instruction.trim(),
      targetFiles,
      contractPaths,
      checkProfileId,
      planner: decodePin(plannerPin, fallback),
      coder: decodePin(coderPin, fallback),
      reviewer: decodePin(reviewerPin, fallback),
      maxReworks,
      maxCallsBudget,
      ...(parsedCost && Number.isFinite(parsedCost) && parsedCost > 0 ? { maxCostUsd: parsedCost } : {}),
    };
    setBusy(true);
    setError('');
    try {
      const created = await api.start(payload);
      if (!alive.current) return;
      setRuns((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
      setSelectedId(created.id);
      setCreating(false);
    } catch (e) {
      if (alive.current) setError(String(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  async function handleCancel(id: string) {
    setBusy(true);
    try {
      const updated = await api.cancel(id);
      if (alive.current) {
        setRuns((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
      }
    } catch (e) {
      if (alive.current) setError(String(e));
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  return (
    <section aria-label="多阶段受控研发流水线" className="native-card pipeline-panel">
      <header className="native-inline">
        <h3>多阶段受控研发流水线</h3>
        <div className="native-inline">
          <Button size="sm" disabled={busy} onClick={onSingle}>
            单卡协作
          </Button>
          <Button size="sm" disabled={busy} onClick={onTeam}>
            双工作树
          </Button>
          <Button size="sm" onClick={onClose}>
            收起任务卡
          </Button>
        </div>
      </header>
      <p className="pipeline-ws-meta">
        工作区 <code>{root}</code>
      </p>
      {error && <p role="alert">{error}</p>}

      <div className="native-inline">
        <Button size="sm" variant={creating ? 'primary' : 'default'} onClick={() => setCreating((v) => !v)}>
          {creating ? '收起新建表单' : '新建五阶段流水线'}
        </Button>
        {runs.length > 0 && (
          <label>
            历史流水线
            <select
              aria-label="本会话流水线"
              value={current?.id ?? ''}
              onChange={(e) => {
                setSelectedId(e.target.value);
                setCreating(false);
              }}
            >
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title} · {r.status}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {creating && (
        <fieldset className="pipeline-form">
          <legend>五阶段模板配置（规划 → 改码 → 018 检查 → 只读审查 → 汇总锁定）</legend>
          <div className="native-inline">
            <label>
              标题
              <input
                aria-label="流水线标题"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              检查门禁配置
              <select
                aria-label="检查门禁配置"
                value={checkProfileId}
                onChange={(e) => setCheckProfileId(e.target.value)}
              >
                {profiles.length === 0 && <option value="">请先在验证台登记检查配置</option>}
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label} ({p.id})
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="native-inline">
            <label>
              可写目标文件
              <input
                aria-label="流水线目标文件"
                placeholder="src/calc.ts, src/helper.ts"
                value={targetFilesText}
                onChange={(e) => setTargetFilesText(e.target.value)}
              />
            </label>
            <label>
              只读契约文件
              <input
                aria-label="流水线契约文件"
                placeholder="contracts/api.ts"
                value={contractPathsText}
                onChange={(e) => setContractPathsText(e.target.value)}
              />
            </label>
          </div>
          <div className="native-inline">
            {[
              ['规划模型', plannerPin, setPlannerPin],
              ['改码模型', coderPin, setCoderPin],
              ['审查模型', reviewerPin, setReviewerPin],
            ].map(([lbl, val, setter]) => (
              <label key={String(lbl)}>
                {String(lbl)}
                <select
                  aria-label={String(lbl)}
                  value={String(val)}
                  onChange={(e) => (setter as (v: string) => void)(e.target.value)}
                >
                  {targets.map((t) => (
                    <option key={encodePin(t)} value={encodePin(t)}>
                      {t.channelId} · {t.model}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <div className="native-inline">
            <label>
              最大自动返工
              <input
                aria-label="最大自动返工"
                type="number"
                min={0}
                max={3}
                value={maxReworks}
                onChange={(e) => setMaxReworks(Number(e.target.value))}
              />
            </label>
            <label>
              调用上限
              <input
                aria-label="流水线调用上限"
                type="number"
                min={2}
                max={40}
                value={maxCallsBudget}
                onChange={(e) => setMaxCallsBudget(Number(e.target.value))}
              />
            </label>
            <label>
              美元上限
              <input
                aria-label="流水线美元上限"
                placeholder="可选"
                value={maxCostText}
                onChange={(e) => setMaxCostText(e.target.value)}
              />
            </label>
          </div>
          <label className="pipeline-instruction-row">
            任务指令
            <textarea
              aria-label="流水线指令"
              rows={2}
              placeholder="描述受控研发需求与验收预期…"
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
            />
          </label>
          <div className="native-inline">
            <Button
              size="sm"
              variant="primary"
              disabled={busy || !instruction.trim() || !checkProfileId}
              onClick={() => void handleStart()}
            >
              启动五阶段流水线
            </Button>
          </div>
        </fieldset>
      )}

      {current && (
        <div className="pipeline-detail" data-pipeline-status={current.status}>
          <div className="pipeline-metrics">
            <Tag tone={current.status === 'completed' ? 'ok' : current.status === 'running' ? 'warn' : 'danger'}>
              {current.status}
              {current.reason ? ` · ${current.reason}` : ''}
            </Tag>
            <span>
              返工 <strong>{current.reworkCount}</strong>/{current.maxReworks}
            </span>
            <span>
              调用 <strong>{current.callsSpent}</strong>/{current.maxCallsBudget}
            </span>
            <span>
              花费 <strong>${current.knownCostUsd.toFixed(6)}</strong>
              {current.unknownUsageCount > 0 ? ` (+${current.unknownUsageCount} 未知用量)` : ''}
            </span>
            <span>
              契约 <code>{current.contractSha256.slice(0, 10)}</code>
            </span>
            {current.deliverySha256 && (
              <span>
                交付锁定 <code data-testid="pipeline-delivery-sha">{current.deliverySha256.slice(0, 12)}</code>
              </span>
            )}
            {current.status === 'running' && (
              <Button size="sm" disabled={busy} onClick={() => void handleCancel(current.id)}>
                中止流水线
              </Button>
            )}
          </div>

          <ol className="pipeline-stage-bar" aria-label="五阶段状态条">
            {current.stages.map((st) => (
              <li key={st.kind} className={`pipeline-stage-step is-${st.status}`}>
                <div className="pipeline-stage-head">
                  <strong>{st.label}</strong>
                  <Tag tone={stageTone(st.status)}>{st.status}</Tag>
                </div>
                <div className="pipeline-stage-meta">
                  尝试 {st.attempts} 次{st.summary ? ` · ${st.summary}` : ''}
                </div>
              </li>
            ))}
          </ol>

          <details className="pipeline-logs">
            <summary>查看阶段流转与审查详情（{current.logs.length} 条）</summary>
            <ul>
              {current.logs.map((l, idx) => (
                <li key={idx}>
                  <code>[{l.stage}#R{l.round}]</code> {l.detail}
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}
    </section>
  );
}
