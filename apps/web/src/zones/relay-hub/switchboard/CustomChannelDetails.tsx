import { useState } from 'react';
import type { ChannelProbe, SwitchboardChannel } from '@hlhaya-porta/contracts';
import { Button } from '../../../ui';
import { SettingsDialog } from '../../../ui/SettingsDialog';
import type { BoardOps } from './Switchboard';

const labels = { ok: '通过', failed: '失败', unsupported: '不支持', unknown: '未知' };
export function probeSummary(p: ChannelProbe) {
  return (
    (p.connectivity === 'failed'
      ? '连接失败'
      : p.ttftMs == null
        ? '未测得首字'
        : 'TTFT ' + p.ttftMs + ' ms') +
    ' · 工具' +
    labels[p.tools]
  );
}
function ProbeReport({ probe: p }: { probe: ChannelProbe }) {
  return (
    <dl aria-label="四项自检结果">
      <dt>连接与鉴权</dt>
      <dd data-probe-dimension="connectivity" data-probe-value={p.connectivity}>
        {labels[p.connectivity]}
      </dd>
      <dt>首字耗时</dt>
      <dd data-probe-dimension="ttft" data-probe-value={p.ttftMs ?? 'unknown'}>
        {p.ttftMs == null ? '未测得' : p.ttftMs + ' ms'}
      </dd>
      <dt>工具回传</dt>
      <dd data-probe-dimension="tools" data-probe-value={p.tools}>
        {labels[p.tools]}
      </dd>
      <dt>思考块</dt>
      <dd data-probe-dimension="reasoning" data-probe-value={p.reasoning}>
        {labels[p.reasoning]}
      </dd>
      <dt>采样时间</dt>
      <dd>
        <time dateTime={p.checkedAt}>{new Date(p.checkedAt).toLocaleString()}</time>
      </dd>
      {p.diagnostic && (
        <>
          <dt>诊断</dt>
          <dd>{p.diagnostic}</dd>
        </>
      )}
    </dl>
  );
}

type Props = Pick<BoardOps, 'busy' | 'api' | 'perform'> & {
  channel: SwitchboardChannel;
  error?: string;
  onClose(): void;
  onEdit(): void;
};
export function CustomChannelDetails({ channel, error, busy, api, perform, onClose, onEdit }: Props) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [groups, setGroups] = useState<string[]>();
  const [latestProbe, setLatestProbe] = useState<ChannelProbe>();
  const probe = latestProbe ?? channel.probe;
  function remove(detach?: string[]) {
    void perform(
      () => api.deleteCustom(channel.id, detach),
      (result) => {
        if (result.deleted) onClose();
        else setGroups(result.groups);
      },
    );
  }
  return (
    <SettingsDialog title="渠道管理" busy={busy} onClose={onClose}>
      <div className="settings-fields">
        <dl>
          <dt>渠道</dt>
          <dd>
            {channel.name} · {channel.id}
          </dd>
          <dt>目标</dt>
          <dd>{channel.baseUrl}</dd>
          <dt>状态</dt>
          <dd data-channel-enabled={channel.enabled}>{channel.enabled ? '已启用' : '已停用'}</dd>
        </dl>
        {channel.managed ? (
          <div className="settings-actions">
            <Button size="sm" disabled={busy} onClick={onEdit}>
              编辑渠道
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => void perform(() => api.enableCustom(channel.id, !channel.enabled))}
            >
              {channel.enabled ? '停用渠道' : '启用渠道'}
            </Button>
          </div>
        ) : (
          <p className="settings-note">此渠道由宿主配置管理。</p>
        )}
        {probe ? <ProbeReport probe={probe} /> : <p className="settings-note">尚未运行连通自检。</p>}
        <p className="settings-note">自检会向此端点发送少量模型请求，可能产生上游费用。</p>
        <div className="settings-actions">
          <Button
            size="sm"
            disabled={busy || !channel.enabled}
            onClick={() => void perform(() => api.probeCustom(channel.id), setLatestProbe)}
          >
            运行四项自检
          </Button>
          {channel.managed && !confirmDelete && (
            <Button size="sm" variant="quiet" disabled={busy} onClick={() => setConfirmDelete(true)}>
              删除渠道
            </Button>
          )}
        </div>
        {channel.managed && confirmDelete && (
          <section className="settings-fields" aria-label="确认删除渠道">
            <p>删除 {channel.id} 及其保存的密钥？</p>
            {groups && groups.length > 0 && (
              <>
                <p>这些路由组仍在使用该渠道。确认后将移除对应组成员。</p>
                <ul>
                  {groups.map((g) => (
                    <li key={g} data-delete-group={g}>
                      {g}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <div className="settings-actions">
              <Button
                size="sm"
                variant="danger"
                disabled={busy}
                onClick={() => remove(groups?.length ? groups : undefined)}
              >
                {groups?.length ? '解绑并删除' : '确认删除'}
              </Button>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => {
                  setConfirmDelete(false);
                  setGroups(undefined);
                }}
              >
                取消删除
              </Button>
            </div>
          </section>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </SettingsDialog>
  );
}
