import { useEffect, useState } from 'react';
import { Button, SectionHeader, Tag } from '../../../ui';
import type { BoardGroup } from '../../../shared/switchboard-client';
import type { BoardOps } from './Switchboard';

type Member = BoardGroup['members'][number];
const efforts = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
const routingNames = { smart: '智能分配', order: '成员顺序', rotate: '轮转', usage: '近期用量' };
const makeGroup = (): BoardGroup => ({ id: '', members: [], routing: 'smart', stays: 'auto' });

export function GroupEditor({ state, api, busy, perform }: BoardOps) {
  const [group, setGroup] = useState<BoardGroup>(makeGroup);
  const [msg, setMsg] = useState('');
  const [now, clock] = useState(Date.now);
  const [creating, setCreating] = useState(true);

  useEffect(() => {
    if (!state.cooldowns.length) return;
    const t = setInterval(() => clock(Date.now()), 1000);
    return () => clearInterval(t);
  }, [state.cooldowns.length]);

  const update = (i: number, values: Partial<Member>) =>
    setGroup({ ...group, members: group.members.map((m, j) => (j === i ? { ...m, ...values } : m)) });

  const move = (i: number, d: number) => {
    const list = group.members.slice();
    const j = i + d;
    [list[i], list[j]] = [list[j]!, list[i]!];
    setGroup({ ...group, members: list });
  };

  const enabled = state.channels.filter((c) => c.enabled);
  const levels = (m: Member) =>
    enabled.find((c) => c.id === m.channelId)?.modelDetails?.find((x) => x.id === m.model)
      ?.supportedReasoningLevels ?? [];
  const common = efforts.filter(
    (l) => group.members.length > 0 && group.members.every((m) => levels(m).includes(l)),
  );

  function choose(id: string) {
    const found = state.groups.find((g) => g.id === id);
    setGroup(
      found
        ? {
            id: found.id,
            routing: found.routing,
            stays: found.stays,
            members: found.members.map((m) => ({ ...m })),
          }
        : makeGroup(),
    );
    setCreating(!found);
    setMsg('');
  }

  return (
    <>
      <section className="sb-card">
        <SectionHeader
          title="模型池与路由组 (group/<id>)"
          actions={
            <label className="ext-field-inline">
              <span>切换</span>
              <select
                aria-label="选择路由组"
                className="ui-select mono"
                value={creating ? '' : group.id}
                onChange={(e) => choose(e.target.value)}
                disabled={busy}
              >
                <option value="">+ 新建组</option>
                {state.groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    group/{g.id}
                  </option>
                ))}
              </select>
            </label>
          }
        />

        {state.groups.length > 0 && (
          <div className="sb-group-cards">
            {state.groups.map((g) => (
              <button
                key={g.id}
                type="button"
                disabled={busy}
                className={`sb-vendor-tile ${!creating && group.id === g.id ? 'is-active' : ''}`}
                onClick={() => choose(g.id)}
              >
                <span className="sb-vendor-name mono">group/{g.id}</span>
                <span className="sb-vendor-kind">
                  {g.members.length} 成员 · {routingNames[g.routing]}
                </span>
              </button>
            ))}
          </div>
        )}

        <form
          className="sb-form"
          onSubmit={(e) => {
            e.preventDefault();
            void perform(
              () => api.saveGroup({ ...group, id: group.id.trim() }),
              () => {
                setCreating(false);
                setMsg('已保存 group/' + group.id);
              },
            );
          }}
        >
          <fieldset className="sb-fieldset" disabled={busy}>
            <div className="sb-quick-grid">
              <label>
                <span>路由组 ID</span>
                <input
                  className="ui-input ui-input--mono"
                  required
                  aria-label="路由组 ID"
                  placeholder="例如 coding 或 fast"
                  maxLength={100}
                  pattern="[a-zA-Z0-9_\-][a-zA-Z0-9_.\-]{0,99}"
                  value={group.id}
                  disabled={!creating}
                  onChange={(e) => setGroup({ ...group, id: e.target.value })}
                />
              </label>
              <label>
                <span>选路策略</span>
                <select
                  className="ui-select"
                  aria-label="选路策略"
                  value={group.routing}
                  onChange={(e) => setGroup({ ...group, routing: e.target.value as BoardGroup['routing'] })}
                >
                  <option value="smart">智能分配</option>
                  <option value="order">成员顺序</option>
                  <option value="rotate">轮转</option>
                  <option value="usage">近期用量</option>
                </select>
              </label>
              <label>
                <span>会话亲和</span>
                <select
                  className="ui-select"
                  aria-label="会话亲和"
                  value={group.stays}
                  onChange={(e) => setGroup({ ...group, stays: e.target.value as BoardGroup['stays'] })}
                >
                  <option value="auto">自动缓存 (Cache Sticky)</option>
                  <option value="session">整个会话</option>
                  <option value="turn">本回合</option>
                  <option value="off">关闭</option>
                </select>
              </label>
            </div>

            {group.members.length > 0 && (
              <ol className="sb-member-list">
                {group.members.map((m, i) => (
                  <li key={i} className="sb-member">
                    <span className="sb-member-idx mono">#{i + 1}</span>
                    <select
                      className="ui-select"
                      aria-label={'成员渠道 ' + (i + 1)}
                      value={m.channelId}
                      onChange={(e) => update(i, { channelId: e.target.value, model: '', effort: undefined })}
                    >
                      <option value="">请选择渠道</option>
                      {enabled.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name ?? c.id}
                        </option>
                      ))}
                    </select>
                    <select
                      className="ui-select mono"
                      aria-label={'成员模型 ' + (i + 1)}
                      value={m.model}
                      required
                      onChange={(e) => update(i, { model: e.target.value, effort: undefined })}
                    >
                      <option value="">请选择模型</option>
                      {enabled
                        .find((c) => c.id === m.channelId)
                        ?.models.map((id) => (
                          <option key={id} value={id}>
                            {id}
                          </option>
                        ))}
                    </select>
                    <select
                      className="ui-select"
                      aria-label={'成员推理档位 ' + (i + 1)}
                      value={m.effort ?? ''}
                      onChange={(e) => update(i, { effort: (e.target.value as Member['effort']) || undefined })}
                    >
                      <option value="">默认档位</option>
                      {levels(m).map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                    <div className="sb-member-btns">
                      <Button size="sm" variant="quiet" disabled={i === 0} onClick={() => move(i, -1)}>
                        上移
                      </Button>
                      <Button
                        size="sm"
                        variant="quiet"
                        disabled={i === group.members.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        下移
                      </Button>
                      <Button
                        size="sm"
                        variant="quiet"
                        onClick={() => setGroup({ ...group, members: group.members.filter((_, j) => i !== j) })}
                      >
                        移除成员
                      </Button>
                    </div>
                  </li>
                ))}
              </ol>
            )}

            <div className="sb-actions">
              <Button
                size="sm"
                disabled={!enabled.length || group.members.length >= 32}
                onClick={() =>
                  setGroup({
                    ...group,
                    members: [...group.members, { channelId: enabled[0]?.id ?? '', model: '' }],
                  })
                }
              >
                添加路由成员
              </Button>
              <Button
                type="submit"
                size="sm"
                variant="primary"
                disabled={
                  !group.id.trim() ||
                  !group.members.length ||
                  group.members.some((m) => !m.channelId || !m.model.trim())
                }
              >
                保存路由组
              </Button>
              <span className="sb-note">组内共同推理档位：{common.join('、') || '无'}</span>
            </div>
          </fieldset>
        </form>
        {msg && (
          <p role="status" className="ext-status-line">
            {msg}
          </p>
        )}
      </section>

      <section className="sb-utility-card">
        <div className="sb-utility-head">
          <strong>上游冷却状态</strong>
          <Tag tone={state.cooldowns.length ? 'warn' : 'ok'}>
            {state.cooldowns.length ? `${state.cooldowns.length} 项冷却中` : '全部就绪'}
          </Tag>
        </div>
        {state.cooldowns.length ? (
          <ul className="sb-cooldown-list">
            {state.cooldowns.map((c, i) => (
              <li key={i} className="sb-cooldown-row" data-cooldown-by={c.by}>
                <span className="mono">
                  {c.channelId}
                  {c.model && ' / ' + c.model} · {c.by === 'budget' ? '预算保护' : c.by} · 剩余{' '}
                  {Math.max(0, Math.ceil((c.until - now) / 1000))} 秒
                </span>
                {c.by === 'budget' ? <span className="sb-note">请在「费率与日预算」中调整</span> : <Button
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={() => void perform(() => api.unrest(c.channelId, c.model))}
                >
                  解除冷却（Unrest）
                </Button>}
              </li>
            ))}
          </ul>
        ) : (
          <p className="sb-note">当前没有上游处于冷却中。</p>
        )}
      </section>
    </>
  );
}
