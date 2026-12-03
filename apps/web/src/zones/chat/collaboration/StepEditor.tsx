import { useState } from 'react';
import type { NativeCatalog, NativeMaterial, NativeStep } from '@hlhaya-porta/contracts';
import { Button } from '../../../ui';
import { actorName, capabilityName, materialName } from './task-form';

interface Props {
  step: NativeStep;
  index: number;
  catalog: NativeCatalog;
  prior: NativeStep[];
  change(step: NativeStep): void;
}
export function StepEditor({ step, index, catalog, prior, change }: Props) {
  const [next, setNext] = useState('');
  const [path, setPath] = useState(''),
    [hash, setHash] = useState(''),
    [start, setStart] = useState(''),
    [end, setEnd] = useState('');
  const targets = catalog.targets.filter((t) => t.capability === step.capability && t.channelId !== 'codex-app-server');
  const numbered = (t: { channelId: string; model: string }) => t.channelId + ' · ' + t.model;
  const set = (value: Partial<NativeStep>) => change({ ...step, ...value });
  const add = (m: NativeMaterial) => set({ materials: [...step.materials, m] });
  const has = (m: NativeMaterial) => step.materials.some((v) => JSON.stringify(m) === JSON.stringify(v));
  function toggle(m: NativeMaterial) {
    if (has(m)) set({ materials: step.materials.filter((v) => JSON.stringify(m) !== JSON.stringify(v)) });
    else add(m);
  }
  function pick(i: number, n: number) {
    const t = targets[n];
    if (!t) return;
    const selected = [...step.targets];
    selected[i] = { channelId: t.channelId, model: t.model };
    set({ targets: selected });
  }
  const isMedia = step.capability === 'image' || step.capability === 'video';
  const source = prior.find((s) => s.capability === 'image');
  const code = prior.find((s) => s.capability === 'code');
  return (
    <fieldset className="native-step" data-step-editor={step.id}>
      <legend>
        第 {index + 1} 步 · {capabilityName[step.capability]} · {actorName(step)}
      </legend>
      {step.targets.map((t, i) => (
        <div key={i} className="native-inline">
          <label>
            {i === 0 ? '目的渠道与模型' : '候选 ' + (i + 1)}
            <select
              aria-label={step.id + ' 目标 ' + (i + 1)}
              value={targets.findIndex((k) => k.channelId === t.channelId && k.model === t.model)}
              onChange={(e) => pick(i, Number(e.target.value))}
            >
              {targets.map((opt, j) => (
                <option
                  key={j}
                  value={j}
                  disabled={step.targets.some(
                    (v, k) => k !== i && v.model === opt.model && v.channelId === opt.channelId,
                  )}
                >
                  {numbered(opt)}
                </option>
              ))}
            </select>
          </label>
          {step.targets.length > 1 && (
            <Button size="sm" onClick={() => set({ targets: step.targets.filter((_, k) => k !== i) })}>
              移除此目标
            </Button>
          )}
        </div>
      ))}
      {!step.targets.length && <p role="alert">此能力没有已登记目标。</p>}
      {targets.length > step.targets.length && step.targets.length < 4 && (
        <div className="native-inline">
          <label>
            追加有序候选
            <select value={next} onChange={(e) => setNext(e.target.value)}>
              <option value="">请选择</option>
              {targets.map((t, n) =>
                step.targets.some((v) => v.model === t.model && v.channelId === t.channelId) ? null : (
                  <option key={n} value={n}>
                    {numbered(t)}
                  </option>
                ),
              )}
            </select>
          </label>
          <Button
            size="sm"
            disabled={!next}
            onClick={() => {
              pick(step.targets.length, Number(next));
              setNext('');
            }}
          >
            加入候选池
          </Button>
        </div>
      )}
      <label>
        本步调用上限
        <input
          type="number"
          min="1"
          max="64"
          value={step.maxCalls}
          onChange={(e) => set({ maxCalls: Number(e.target.value) })}
        />
      </label>
      {step.capability === 'image' && (
        <div className="native-inline">
          <label>
            单张宽度{' '}
            <input
              type="number"
              min="1"
              max="2048"
              value={step.width}
              onChange={(e) => set({ width: Number(e.target.value) })}
            />
          </label>
          <label>
            单张高度{' '}
            <input
              type="number"
              min="1"
              max="2048"
              value={step.height}
              onChange={(e) => set({ height: Number(e.target.value) })}
            />
          </label>
        </div>
      )}
      {step.capability === 'video' && (
        <label>
          视频秒数
          <input
            type="number"
            min="1"
            max="5"
            value={step.seconds}
            onChange={(e) => set({ seconds: Number(e.target.value) })}
          />
        </label>
      )}
      <div>素材外发授权 · 适用于上面列出的每个目的地</div>
      {source && step.capability === 'video' && (
        <label>
          <input
            type="checkbox"
            checked={has({ kind: 'output', sourceStepId: source.id, role: 'first_frame' })}
            onChange={() => toggle({ kind: 'output', sourceStepId: source.id, role: 'first_frame' })}
          />
          允许发送第 {prior.indexOf(source) + 1} 步当次成功产物作为首帧
        </label>
      )}
      {code &&
        step.capability === 'review' &&
        (['check', 'diff'] as const).map((kind) => (
          <label key={kind}>
            <input
              type="checkbox"
              checked={has({ kind, sourceStepId: code.id })}
              onChange={() => toggle({ kind, sourceStepId: code.id })}
            />
            {kind === 'check' ? '允许外发登记检查摘要' : '允许外发代码变更 Diff'}
          </label>
        ))}
      {(!isMedia || step.capability === 'video') && (
        <details>
          <summary>{isMedia ? '添加已有首帧' : '添加文件或行选区'}</summary>
          <label>
            {isMedia ? '资产 ID' : '工作区相对路径'}
            <input value={path} onChange={(e) => setPath(e.target.value)} />
          </label>
          <label>
            期望 SHA-256
            <input value={hash} onChange={(e) => setHash(e.target.value.trim())} />
          </label>
          {!isMedia && (
            <div className="native-inline">
              <label>
                起始行（可选）
                <input type="number" min="1" value={start} onChange={(e) => setStart(e.target.value)} />
              </label>
              <label>
                结束行
                <input type="number" min="1" value={end} onChange={(e) => setEnd(e.target.value)} />
              </label>
            </div>
          )}
          <Button
            size="sm"
            disabled={
              !path.trim() ||
              !/^([a-f0-9]{64})$/.test(hash) ||
              (!isMedia && (Boolean(start) !== Boolean(end) || (Boolean(start) && Number(end) < Number(start))))
            }
            onClick={() => {
              const m: NativeMaterial = isMedia
                ? { kind: 'asset', assetId: path.trim(), expectedSha256: hash, role: 'first_frame' }
                : start
                  ? {
                      kind: 'selection',
                      path: path.trim(),
                      expectedSha256: hash,
                      startLine: Number(start),
                      endLine: Number(end),
                    }
                  : { kind: 'file', path: path.trim(), expectedSha256: hash };
              if (!has(m)) add(m);
              setPath('');
              setHash('');
              setStart('');
              setEnd('');
            }}
          >
            授权此材料
          </Button>
        </details>
      )}
      {step.materials.map((m, n) => (
        <div className="native-inline" key={n}>
          <code>{materialName(m)}</code>
          <Button size="sm" onClick={() => set({ materials: step.materials.filter((_, i) => i !== n) })}>
            移除授权
          </Button>
        </div>
      ))}
    </fieldset>
  );
}
