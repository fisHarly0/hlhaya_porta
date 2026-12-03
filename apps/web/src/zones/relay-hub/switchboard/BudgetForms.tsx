import { useState } from 'react';
import type {
  BudgetLimit,
  BudgetMutation,
  BudgetScope,
  ModelRate,
  SwitchboardState,
} from '@hlhaya-porta/contracts';
import { Button } from '../../../ui';

export const scopeNames: Record<BudgetScope, string> = { global: '全局', channel: '渠道', group: '路由组' };
export function scopeLabel(rule: BudgetLimit) {
  return rule.scope === 'global' ? '全局' : scopeNames[rule.scope] + ' · ' + rule.id;
}
type Common = { state: SwitchboardState; busy: boolean; change(input: BudgetMutation): void };

export function LimitForm({ state, busy, change, initial }: Common & { initial?: BudgetLimit }) {
  const [scope, setScope] = useState<BudgetScope>(initial?.scope ?? 'global');
  const [id, setId] = useState(initial?.id ?? '');
  const [amount, setAmount] = useState(initial ? String(initial.limitUsd) : '');
  const ids = (scope === 'group' ? state.groups : state.channels).map((item) => item.id);
  const key = scope === 'global' ? '*' : ids.includes(id) ? id : ids[0];
  return (
    <form
      className="settings-fields"
      aria-label="日预算设置"
      onSubmit={(e) => {
        e.preventDefault();
        if (key && Number(amount) > 0)
          change({ action: 'limit', rule: { scope, id: key, limitUsd: Number(amount) } });
      }}
    >
      <div className="settings-grid">
        <label>
          预算范围
          <select
            className="ui-select"
            aria-label="预算范围"
            value={scope}
            disabled={busy}
            onChange={(e) => {
              setScope(e.target.value as BudgetScope);
              setId('');
            }}
          >
            {Object.entries(scopeNames).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {scope !== 'global' && (
          <label>
            预算对象
            <select
              className="ui-select"
              aria-label="预算对象"
              value={key ?? ''}
              disabled={busy || !ids.length}
              onChange={(e) => setId(e.target.value)}
            >
              {ids.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          日限额 USD
          <input
            aria-label="日限额 USD"
            className="ui-input mono"
            type="number"
            required
            min="0.000001"
            max="1000000"
            step="0.000001"
            disabled={busy}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </label>
      </div>
      <div>
        <Button size="sm" variant="primary" type="submit" disabled={busy || !key || !(Number(amount) > 0)}>
          保存日预算
        </Button>
      </div>
    </form>
  );
}
const rates = [
  ['input', '输入单价'],
  ['output', '输出单价'],
  ['cacheRead', '缓存读取单价'],
  ['cacheWrite', '缓存写入单价'],
] as const;
export function RateForm({ state, busy, change, catalog }: Common & { catalog: ModelRate[] }) {
  const [channel, setChannel] = useState(state.channels[0]?.id ?? '');
  const [model, setModel] = useState('');
  const [amounts, setAmounts] = useState({ input: '', output: '', cacheRead: '', cacheWrite: '' });
  const current = state.channels.find((c) => c.id === channel);
  const suggestions = [
    ...new Set([
      ...(current?.models ?? []).map((m) => current?.modelMapping?.[m] ?? m),
      ...Object.values(current?.modelMapping ?? {}),
    ]),
  ];
  function populate(id: string, chosen: string) {
    const row =
      catalog.find((r) => r.channelId === id && r.model === chosen) ??
      catalog.find((r) => !r.channelId && r.model === chosen);
    setAmounts(
      row
        ? {
            input: String(row.input),
            output: String(row.output),
            cacheRead: String(row.cacheRead),
            cacheWrite: row.cacheWrite === undefined ? '' : String(row.cacheWrite),
          }
        : { input: '', output: '', cacheRead: '', cacheWrite: '' },
    );
  }
  return (
    <details className="budget-rates">
      <summary>模型费率（USD / 百万 token）</summary>
      <form
        aria-label="费率设置"
        className="settings-fields"
        onSubmit={(e) => {
          e.preventDefault();
          if (!channel || !model.trim()) return;
          change({
            action: 'rate',
            rate: {
              channelId: channel,
              model: model.trim(),
              input: Number(amounts.input),
              output: Number(amounts.output),
              cacheRead: Number(amounts.cacheRead),
              ...(amounts.cacheWrite !== '' ? { cacheWrite: Number(amounts.cacheWrite) } : {}),
            },
          });
        }}
      >
        <div className="settings-grid">
          <label>
            费率渠道
            <select
              className="ui-select"
              aria-label="费率渠道"
              value={channel}
              disabled={busy}
              onChange={(e) => {
                setChannel(e.target.value);
                populate(e.target.value, model);
              }}
            >
              {state.channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} · {c.id}
                </option>
              ))}
            </select>
          </label>
          <label>
            实际上游模型
            <input
              className="ui-input mono"
              aria-label="实际上游模型"
              list="budget-models"
              required
              value={model}
              disabled={busy}
              onChange={(e) => {
                setModel(e.target.value);
                populate(channel, e.target.value.trim());
              }}
            />
            <datalist id="budget-models">
              {suggestions.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
          {rates.map(([key, label]) => (
            <label key={key}>
              {label}
              {key === 'cacheWrite' && '（可选）'}
              <input
                aria-label={label}
                className="ui-input mono"
                type="number"
                min="0"
                step="0.000001"
                max="1000000"
                required={key !== 'cacheWrite'}
                value={amounts[key]}
                disabled={busy}
                onChange={(e) => setAmounts({ ...amounts, [key]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <div>
          <Button size="sm" type="submit" disabled={busy || !channel || !model.trim()}>
            保存费率
          </Button>
        </div>
      </form>
      <h3>当前费率</h3>
      <div className="budget-table-wrap">
        <table className="sb-table">
          <thead>
            <tr>
              <th>渠道 / 模型</th>
              {rates.map(([k, l]) => (
                <th key={k}>{l}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {catalog.map((r) => (
              <tr key={JSON.stringify([r.channelId, r.model])}>
                <th>
                  {r.channelId ?? '参考'} / {r.model}
                </th>
                {rates.map(([k]) => (
                  <td key={k}>{r[k] ?? '未定价'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
