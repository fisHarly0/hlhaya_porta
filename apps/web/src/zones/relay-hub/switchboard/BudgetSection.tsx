import { useEffect, useRef, useState } from 'react';
import type { BudgetLimit, BudgetMutation, BudgetStatus, BudgetView } from '@hlhaya-porta/contracts';
import { Button, SectionHeader, Tag } from '../../../ui';
import { SettingsDialog } from '../../../ui/SettingsDialog';
import { LimitForm, RateForm, scopeLabel } from './BudgetForms';
import type { BoardOps } from './Switchboard';
import './budgets.css';

const labels = { ok: '正常', warn: '80% 预警', hard_stop: '100% 拦截' };
export function dollars(value: number | null) {
  if (value === null) return '暂无已定价用量';
  if (value > 0 && value < 0.000001) return '< $0.000001';
  return '$' + value.toLocaleString('en-US', { maximumFractionDigits: 6 });
}
type Props = BoardOps & { error: string };
export function BudgetSection({ api, state, busy, perform, error }: Props) {
  const [view, setView] = useState<BudgetView>();
  const [open, setOpen] = useState(false);
  const [issue, setIssue] = useState('');
  const [edit, setEdit] = useState<BudgetLimit>();
  const [pending, setPending] = useState<{
    action: { kind: 'allow-once'; operationId: string } | { kind: 'remove-limit' };
    rule: BudgetStatus;
    day: string;
  }>();
  const sequence = useRef(0);
  useEffect(() => {
    const current = ++sequence.current;
    api
      .budget()
      .then((v) => {
        if (current === sequence.current) setView(v);
      })
      .catch((e) => {
        if (current === sequence.current) setIssue(String(e));
      });
    return () => {
      ++sequence.current;
    };
  }, [api]);
  function refresh() {
    sequence.current++;
    setIssue('');
    setPending(undefined);
    void perform(() => api.budget(), setView, false);
  }
  function change(mutation: BudgetMutation) {
    if (mutation.action === 'allow-once' && view?.day !== new Date().toISOString().slice(0, 10)) {
      setPending(undefined);
      setIssue('已跨 UTC 日期，请刷新后确认今天的预算。');
      return;
    }
    sequence.current++;
    setIssue('');
    setPending(undefined);
    void perform(
      async () => {
        try {
          return await api.changeBudget(mutation);
        } catch (error) {
          // 回执断开时重新核对当前授权，避免按旧状态重复放行。
          try {
            setView(await api.budget());
          } catch {
            setView(undefined);
          }
          throw error;
        }
      },
      (v) => {
        setView(v);
        setEdit(undefined);
      },
    );
  }
  function close() {
    setOpen(false);
    setEdit(undefined);
    setPending(undefined);
  }
  const { totals, limits = [] } = view ?? {};
  return (
    <section className="sb-utility-card" aria-label="当日费用">
      <SectionHeader
        title={view ? '当日估算 · ' + dollars(view.totals.knownUsd) : '当日估算'}
        actions={
          <Button
            size="sm"
            disabled={busy}
            onClick={() => {
              setOpen(true);
              refresh();
            }}
          >
            费率与日预算
          </Button>
        }
      />
      {totals && (
        <span className="sb-note">
          {view?.day} UTC · 未知用量 {totals.unknownUsage} 笔 · 计数不全 {totals.partialUsage} 笔 · 缺少费率{' '}
          {totals.unpriced} 笔
        </span>
      )}
      {limits
        .filter((r) => r.state !== 'ok')
        .map((r) => (
          <div key={r.scope + r.id}>
            <Tag tone={r.state === 'hard_stop' ? 'danger' : 'warn'}>
              {scopeLabel(r)} · {labels[r.state]}
            </Tag>
          </div>
        ))}
      {issue && !open && <p role="alert">{issue}</p>}
      {open && (
        <SettingsDialog title="费率与日预算" busy={busy} onClose={close}>
          <div className="settings-fields">
            <div className="settings-actions">
              <Button size="sm" disabled={busy} onClick={refresh}>
                刷新费用
              </Button>
              {view && <span>{view.day} UTC</span>}
            </div>
            {(issue || error) && <p role="alert">{issue || error}</p>}
            {view && totals && (
              <>
                <dl aria-label="当日费用估算">
                  <dt>已知费用估算</dt>
                  <dd data-cost="knownUsd" data-value={totals.knownUsd ?? 'unknown'}>
                    {dollars(totals.knownUsd)}
                    {totals.knownUsd !== null && ' USD'}
                  </dd>
                  <dt>已定价</dt>
                  <dd data-cost="priced" data-value={totals.priced}>
                    {totals.priced} 笔
                  </dd>
                  <dt>未知用量</dt>
                  <dd data-cost="unknownUsage" data-value={totals.unknownUsage}>
                    {totals.unknownUsage} 笔
                  </dd>
                  <dt>计数不全</dt>
                  <dd data-cost="partialUsage" data-value={totals.partialUsage}>
                    {totals.partialUsage} 笔
                  </dd>
                  <dt>缺少费率</dt>
                  <dd data-cost="unpriced" data-value={totals.unpriced}>
                    {totals.unpriced} 笔
                  </dd>
                </dl>
                <p className="settings-note">
                  估算仅计入已报告并可定价的文本 token，按请求发生时的费率保存。参考来源：{view.rateSource}。
                </p>
                <h3>日预算</h3>
                <p className="settings-note">
                  UTC 零点重置。达到 80% 提醒，达到 100% 拦截下一次调用。单次调用结算后可能超过上限。
                </p>
                {limits.map((r) => (
                  <article
                    key={r.scope + r.id}
                    className="budget-rule"
                    data-budget-scope={r.scope}
                    data-budget-id={r.id}
                    data-budget-state={r.state}
                  >
                    <div className="settings-actions">
                      <strong>{scopeLabel(r)}</strong>
                      <Tag tone={r.state === 'hard_stop' ? 'danger' : r.state === 'warn' ? 'warn' : 'neutral'}>
                        {labels[r.state]}
                      </Tag>
                    </div>
                    <span>
                      {dollars(r.knownUsd)} / {dollars(r.limitUsd)} USD
                    </span>
                    <div className="settings-actions">
                      <Button
                        size="sm"
                        variant="quiet"
                        disabled={busy}
                        onClick={() => {
                          setPending(undefined);
                          setEdit(r);
                        }}
                      >
                        调额
                      </Button>
                      {r.state === 'hard_stop' && (
                        <Button
                          size="sm"
                          disabled={busy || r.passAvailable}
                          onClick={() =>
                            setPending({
                              action: { kind: 'allow-once', operationId: crypto.randomUUID() },
                              rule: r,
                              day: view.day,
                            })
                          }
                        >
                          {r.passAvailable ? '已授权一次' : '放行一次'}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="quiet"
                        disabled={busy}
                        onClick={() => setPending({ action: { kind: 'remove-limit' }, rule: r, day: view.day })}
                      >
                        移除限额
                      </Button>
                    </div>
                    {pending?.rule.scope === r.scope &&
                      pending.rule.id === r.id &&
                      pending.day === view.day && (
                        <div className="settings-fields">
                          <p>
                            {pending.action.kind === 'allow-once'
                              ? '授权该范围今天额外出站一次，按实际用量计费。'
                              : '移除该范围的每日费用上限？'}
                          </p>
                          <div className="settings-actions">
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={busy}
                              onClick={() =>
                                change(
                                  pending.action.kind === 'allow-once'
                                    ? {
                                        action: 'allow-once',
                                        scope: r.scope,
                                        id: r.id,
                                        day: pending.day,
                                        operationId: pending.action.operationId,
                                      }
                                    : { action: 'remove-limit', scope: r.scope, id: r.id },
                                )
                              }
                            >
                              {pending.action.kind === 'allow-once' ? '确认放行一次' : '确认移除限额'}
                            </Button>
                            <Button size="sm" disabled={busy} onClick={() => setPending(undefined)}>
                              取消
                            </Button>
                          </div>
                        </div>
                      )}
                  </article>
                ))}
                <LimitForm
                  key={edit ? JSON.stringify([edit.scope, edit.id, edit.limitUsd]) : 'new'}
                  {...{ state, busy, change }}
                  initial={edit}
                />
                <RateForm {...{ state, busy, change }} catalog={view.rates} />
              </>
            )}
          </div>
        </SettingsDialog>
      )}
    </section>
  );
}
