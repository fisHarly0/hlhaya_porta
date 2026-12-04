import { useEffect, useMemo, useState } from 'react';
import type { EvalCaseSpec, EvalRunReport } from '@hlhaya-porta/contracts';
import type { DaemonConnectionConfig } from '../../../shared/daemon-client';
import { pipelineClient } from '../../../shared/pipeline-client';
import type { BoardState } from '../../../shared/switchboard-client';
import { Button, SettingsDialog, Tag } from '../../../ui';

interface DraftCase {
  id: string;
  prompt: string;
  mustIncludeText: string;
  expectJsonKeysText: string;
}

const DEFAULT_CASES: DraftCase[] = [
  {
    id: 'case-1',
    prompt: '请仅返回 JSON：{"status":"ok","engine":"porta"}',
    mustIncludeText: 'porta',
    expectJsonKeysText: 'status, engine',
  },
  {
    id: 'case-2',
    prompt: '请简述本地回环网关故障转移的核心原则，需包含 TTFT 与只读安全。',
    mustIncludeText: 'TTFT',
    expectJsonKeysText: '',
  },
];

export function EvalRunnerModal({
  conn,
  board,
  onClose,
}: {
  conn: DaemonConnectionConfig;
  board?: BoardState;
  onClose(): void;
}) {
  const api = useMemo(() => pipelineClient(conn), [conn]);
  const [history, setHistory] = useState<EvalRunReport[]>([]);
  const [activeReport, setActiveReport] = useState<EvalRunReport | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');

  const defaultChA = board?.channels[0]?.id ?? '';
  const defaultChB = board?.channels[1]?.id ?? board?.channels[0]?.id ?? '';
  const defaultModelA = board?.channels[0]?.models?.[0] ?? 'gpt-5.4';
  const defaultModelB = board?.channels[1]?.models?.[0] ?? defaultModelA;

  const [title, setTitle] = useState('主力渠道与候选模型回归对比');
  const [labelA, setLabelA] = useState('候选 A');
  const [channelA, setChannelA] = useState(defaultChA);
  const [modelA, setModelA] = useState(defaultModelA);
  const [labelB, setLabelB] = useState('候选 B');
  const [channelB, setChannelB] = useState(defaultChB);
  const [modelB, setModelB] = useState(defaultModelB);
  const [cases, setCases] = useState<DraftCase[]>(DEFAULT_CASES);

  useEffect(() => {
    let alive = true;
    api
      .evalList()
      .then((list) => {
        if (!alive) return;
        setHistory(list);
        if (list[0]) setActiveReport(list[0]);
      })
      .catch((e) => {
        if (alive) setError(String(e));
      });
    return () => {
      alive = false;
    };
  }, [api]);

  const channelChoices = useMemo(() => {
    const opts: Array<{ value: string; label: string }> = [{ value: '', label: '自动按路由策略' }];
    for (const c of board?.channels ?? []) {
      opts.push({ value: c.id, label: `渠道 · ${c.name} (${c.id})` });
    }
    for (const g of board?.groups ?? []) {
      opts.push({ value: `group/${g.id}`, label: `路由组 · group/${g.id}` });
    }
    return opts;
  }, [board]);

  async function handleRun() {
    const parsedCases: EvalCaseSpec[] = cases.map((c, idx) => {
      const mustInclude = c.mustIncludeText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const expectJsonKeys = c.expectJsonKeysText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return {
        id: c.id.trim() || `case-${idx + 1}`,
        prompt: c.prompt.trim(),
        ...(mustInclude.length ? { mustInclude } : {}),
        ...(expectJsonKeys.length ? { expectJsonKeys } : {}),
      };
    });
    setRunning(true);
    setError('');
    try {
      const report = await api.evalRun({
        title: title.trim() || '候选模型回归对比',
        candidateA: {
          label: labelA.trim() || '候选 A',
          ...(channelA ? { channelId: channelA } : {}),
          model: channelA.startsWith('group/') ? channelA : modelA.trim(),
        },
        candidateB: {
          label: labelB.trim() || '候选 B',
          ...(channelB ? { channelId: channelB } : {}),
          model: channelB.startsWith('group/') ? channelB : modelB.trim(),
        },
        cases: parsedCases,
      });
      setHistory((prev) => [report, ...prev.filter((r) => r.id !== report.id)]);
      setActiveReport(report);
    } catch (e) {
      setError(String(e));
    } finally {
      setRunning(false);
    }
  }

  function updateCase(index: number, patch: Partial<DraftCase>) {
    setCases((prev) => prev.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  }

  return (
    <SettingsDialog title="渠道与模型批量回归对比" onClose={onClose} busy={running}>
      <div className="eval-modal-body">
        {error && <p role="alert">{error}</p>}
        <div className="eval-grid-row">
          <label>
            评测标题
            <input
              aria-label="评测标题"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          {history.length > 0 && (
            <label>
              历史评测报告
              <select
                aria-label="历史评测报告"
                value={activeReport?.id ?? ''}
                onChange={(e) => {
                  const hit = history.find((h) => h.id === e.target.value);
                  if (hit) setActiveReport(hit);
                }}
              >
                {history.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.title} ({h.candidateA.passRate * 100}% vs {h.candidateB.passRate * 100}%)
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <div className="eval-candidates-grid">
          {[
            ['A', labelA, setLabelA, channelA, setChannelA, modelA, setModelA],
            ['B', labelB, setLabelB, channelB, setChannelB, modelB, setModelB],
          ].map(([tag, lbl, setLbl, ch, setCh, mdl, setMdl]) => (
            <fieldset key={String(tag)} className="eval-cand-box">
              <legend>对比槽位 {String(tag)}</legend>
              <label>
                标识
                <input
                  aria-label={`候选 ${String(tag)} 标识`}
                  value={String(lbl)}
                  onChange={(e) => (setLbl as (v: string) => void)(e.target.value)}
                />
              </label>
              <label>
                指定渠道/组
                <select
                  aria-label={`候选 ${String(tag)} 渠道`}
                  value={String(ch)}
                  onChange={(e) => (setCh as (v: string) => void)(e.target.value)}
                >
                  {channelChoices.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                模型名
                <input
                  aria-label={`候选 ${String(tag)} 模型`}
                  value={String(mdl)}
                  disabled={String(ch).startsWith('group/')}
                  onChange={(e) => (setMdl as (v: string) => void)(e.target.value)}
                />
              </label>
            </fieldset>
          ))}
        </div>

        <div className="eval-cases-section">
          <div className="eval-cases-head">
            <strong>本地断言用例（{cases.length}/10，至少 2 条）</strong>
            <Button
              size="sm"
              disabled={running || cases.length >= 10}
              onClick={() =>
                setCases((prev) => [
                  ...prev,
                  {
                    id: `case-${prev.length + 1}`,
                    prompt: '',
                    mustIncludeText: '',
                    expectJsonKeysText: '',
                  },
                ])
              }
            >
              添加用例
            </Button>
          </div>
          {cases.map((c, idx) => (
            <div key={idx} className="eval-case-item">
              <input
                aria-label={`用例 ${idx + 1} 指令`}
                placeholder="测试指令 Prompt"
                value={c.prompt}
                onChange={(e) => updateCase(idx, { prompt: e.target.value })}
              />
              <input
                aria-label={`用例 ${idx + 1} 关键词`}
                placeholder="必含关键词（逗号分隔）"
                value={c.mustIncludeText}
                onChange={(e) => updateCase(idx, { mustIncludeText: e.target.value })}
              />
              <input
                aria-label={`用例 ${idx + 1} JSON键`}
                placeholder="期望 JSON 顶层键（逗号分隔）"
                value={c.expectJsonKeysText}
                onChange={(e) => updateCase(idx, { expectJsonKeysText: e.target.value })}
              />
              {cases.length > 2 && (
                <Button
                  size="sm"
                  variant="quiet"
                  disabled={running}
                  onClick={() => setCases((prev) => prev.filter((_, i) => i !== idx))}
                >
                  移除
                </Button>
              )}
            </div>
          ))}
        </div>

        <div className="eval-actions">
          <Button
            size="sm"
            variant="primary"
            disabled={running || cases.some((c) => !c.prompt.trim())}
            onClick={() => void handleRun()}
          >
            {running ? '正在执行回环对比…' : '运行批量回归对比'}
          </Button>
        </div>

        {activeReport && (
          <div className="eval-report" data-testid="eval-report-table">
            <h4>对照结果：{activeReport.title}</h4>
            <table className="eval-table">
              <thead>
                <tr>
                  <th>候选对象</th>
                  <th>目标路由</th>
                  <th>断言通过率</th>
                  <th>平均延迟</th>
                  <th>首字 TTFT</th>
                  <th>缓存命中率</th>
                  <th>已知花费 (USD)</th>
                </tr>
              </thead>
              <tbody>
                {[activeReport.candidateA, activeReport.candidateB].map((m, idx) => (
                  <tr key={idx}>
                    <td>
                      <strong>{m.label}</strong>
                    </td>
                    <td>
                      <code>{m.target}</code>
                    </td>
                    <td>
                      <Tag tone={m.passedCases === m.totalCases ? 'ok' : 'warn'}>
                        {m.passedCases}/{m.totalCases} ({Math.round(m.passRate * 100)}%)
                      </Tag>
                    </td>
                    <td>{m.avgLatencyMs} ms</td>
                    <td>{m.avgTtftMs !== null ? `${m.avgTtftMs} ms` : '—'}</td>
                    <td>
                      {m.cacheHitRatio !== null ? `${(m.cacheHitRatio * 100).toFixed(1)}%` : '—'}
                    </td>
                    <td>
                      {m.knownCostUsd !== null ? `$${m.knownCostUsd.toFixed(6)}` : '未定价'}
                      {m.unknownUsageCount > 0 ? ` (${m.unknownUsageCount} 未知用量)` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <details>
              <summary>查看逐条断言明细</summary>
              <ul className="eval-case-breakdown">
                {[activeReport.candidateA, activeReport.candidateB].map((cand, cIdx) =>
                  cand.caseDetails.map((d) => (
                    <li key={`${cIdx}-${d.caseId}`}>
                      <strong>{cand.label}</strong> · <code>{d.caseId}</code> ·{' '}
                      {d.passed ? '通过' : `未通过（${d.failureReason}）`} · {d.latencyMs}ms
                    </li>
                  )),
                )}
              </ul>
            </details>
          </div>
        )}
      </div>
    </SettingsDialog>
  );
}
