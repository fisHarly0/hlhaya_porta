import { useEffect, useState } from 'react';
import { Button, SectionHeader } from '../../../ui';
import type { BoardGroup } from '../../../shared/switchboard-client';
import type { BoardOps } from './Switchboard';
type Member = BoardGroup['members'][number];
const efforts = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
const makeGroup = (): BoardGroup => ({ id: '', members: [], routing: 'smart', stays: 'auto' });
export function GroupEditor({ state, api, busy, perform }: BoardOps) {
  const [group, setGroup] = useState<BoardGroup>(makeGroup),
    [msg, setMsg] = useState(''),
    [now, clock] = useState(Date.now);
  useEffect(() => {
    if (!state.cooldowns.length) return;
    const t = setInterval(() => clock(Date.now()), 1000);
    return () => clearInterval(t);
  }, [state.cooldowns.length]);
  const [creating, setCreating] = useState(true);
  const update = (i: number, values: Partial<Member>) =>
    setGroup({ ...group, members: group.members.map((m, j) => (j === i ? { ...m, ...values } : m)) });
  const move = (i: number, d: number) => {
    const list = group.members.slice(),
      j = i + d;
    [list[i], list[j]] = [list[j], list[i]];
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
      <section className="ext-block">
        <SectionHeader title="路由组" />
        <label>
          编辑路由组
          <select
            aria-label="选择路由组"
            className="ui-select"
            value={creating ? '' : group.id}
            onChange={(e) => choose(e.target.value)}
            disabled={busy}
          >
            <option value="">新建组</option>
            {state.groups.map((g) => (
              <option key={g.id} value={g.id}>
                group/{g.id}
              </option>
            ))}
          </select>
        </label>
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
          <fieldset disabled={busy}>
            <div className="sb-actions">
              <label>
                组 ID
                <input
                  className="ui-input"
                  required
                  aria-label="路由组 ID"
                  maxLength={100}
                  pattern="[a-zA-Z0-9_\-][a-zA-Z0-9_.\-]{0,99}"
                  value={group.id}
                  disabled={!creating}
                  onChange={(e) => setGroup({ ...group, id: e.target.value })}
                />
              </label>
              <label>
                选路策略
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
                会话亲和
                <select
                  className="ui-select"
                  aria-label="会话亲和"
                  value={group.stays}
                  onChange={(e) => setGroup({ ...group, stays: e.target.value as BoardGroup['stays'] })}
                >
                  <option value="auto">自动缓存</option>
                  <option value="session">整个会话</option>
                  <option value="turn">本回合</option>
                  <option value="off">关闭</option>
                </select>
              </label>
            </div>
            <ol>
              {group.members.map((m, i) => (
                <li key={i} className="sb-member">
                  <span>{i + 1}</span>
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
                    className="ui-select"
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
                    <option value="">模型默认档位</option>
                    {levels(m).map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </select>
                  <Button size="sm" disabled={i === 0} onClick={() => move(i, -1)}>
                    上移
                  </Button>
                  <Button size="sm" disabled={i === group.members.length - 1} onClick={() => move(i, 1)}>
                    下移
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setGroup({ ...group, members: group.members.filter((_, j) => i !== j) })}
                  >
                    移除成员
                  </Button>
                </li>
              ))}
            </ol>
            <p>组内共同推理档位：{common.join('、') || '无'}</p>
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
                disabled={
                  !group.id.trim() ||
                  !group.members.length ||
                  group.members.some((m) => !m.channelId || !m.model.trim())
                }
              >
                保存路由组
              </Button>
            </div>
          </fieldset>
        </form>
        {msg && <p role="status">{msg}</p>}
      </section>
      <section className="ext-block">
        <SectionHeader title="冷却中的上游" />
        {state.cooldowns.length ? (
          <ul>
            {state.cooldowns.map((c, i) => (
              <li key={i} data-cooldown-by={c.by}>
                {c.channelId}
                {c.model && ' / ' + c.model} · {c.by} · 剩余 {Math.max(0, Math.ceil((c.until - now) / 1000))}{' '}
                秒
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() => void perform(() => api.unrest(c.channelId, c.model))}
                >
                  解除冷却（Unrest）
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p>当前没有上游处于冷却中。</p>
        )}
      </section>
    </>
  );
}
