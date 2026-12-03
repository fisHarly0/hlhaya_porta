import { useState } from 'react';
import { Button, SectionHeader } from '../../../ui';
import type { BoardOps } from './Switchboard';
import { CustomChannelForm } from './CustomChannelForm';
import { CustomChannelDetails, probeSummary } from './CustomChannelDetails';

type Dialog = { view: 'edit' | 'details'; id: string };
export function ChannelList({
  state,
  api,
  busy,
  perform,
  desktop,
  error,
  onMessage,
}: BoardOps & {
  desktop: boolean;
  error?: string;
  onMessage: (s: string) => void;
}) {
  const [dialog, setDialog] = useState<Dialog>();
  const [discovery, setDiscovery] = useState<Record<string, string[]>>({});
  const channel = dialog ? state.channels.find((c) => c.id === dialog.id) : undefined;
  const shared = { api, busy, perform, error, onClose: () => setDialog(undefined) };
  return (
    <section className="sb-card">
      <SectionHeader
        title={'已登记渠道 (' + state.channels.length + ')'}
        actions={
          <div className="sb-actions">
            <Button
              size="sm"
              variant="quiet"
              disabled={busy}
              onClick={() =>
                void perform(
                  () => api.sync(),
                  (r) => onMessage('已同步模型元数据 ' + r.count + ' 项'),
                )
              }
            >
              同步 models.dev 元数据
            </Button>
          </div>
        }
      />
      {state.channels.length === 0 ? (
        <p className="sb-note">尚未添加渠道。</p>
      ) : (
        <table className="sb-table">
          <thead>
            <tr>
              <th>渠道</th>
              <th>模型目录</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {state.channels.map((c) => {
              const models = discovery[c.id] ?? c.models;
              return (
                <tr key={c.id} data-provider-channel={c.id}>
                  <td>
                    <strong>{c.name ?? c.id}</strong> <code>{c.id}</code>
                    <div className="sb-note">
                      {c.enabled ? '已启用' : '已停用'}{' '}
                      {c.probe && (
                        <Button
                          size="sm"
                          variant="quiet"
                          aria-label="查看自检详情"
                          data-channel-probe={c.id}
                          disabled={busy}
                          onClick={() => setDialog({ view: 'details', id: c.id })}
                        >
                          {probeSummary(c.probe)}
                        </Button>
                      )}
                    </div>
                  </td>
                  <td className="sb-models-cell">
                    {models.length ? models.join('、') : <span className="sb-note">尚无模型</span>}
                  </td>
                  <td>
                    <Button
                      size="sm"
                      variant="quiet"
                      disabled={busy}
                      onClick={() => setDialog({ view: 'details', id: c.id })}
                    >
                      {c.managed ? '管理渠道' : '自检详情'}
                    </Button>
                    {(!c.managed || c.presetId) && (
                      <Button
                        size="sm"
                        variant="quiet"
                        disabled={busy || !c.presetId}
                        onClick={() =>
                          void perform(
                            () => api.discover(c.id),
                            (r) => setDiscovery((old) => ({ ...old, [c.id]: r.models.map((m) => m.id) })),
                          )
                        }
                      >
                        发现模型
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {dialog?.view === 'edit' && channel?.managed && (
        <CustomChannelForm key={channel.id} channel={channel} desktop={desktop} {...shared} />
      )}
      {dialog?.view === 'details' && channel && (
        <CustomChannelDetails
          key={channel.id}
          channel={channel}
          onEdit={() => setDialog({ view: 'edit', id: channel.id })}
          {...shared}
        />
      )}
    </section>
  );
}
