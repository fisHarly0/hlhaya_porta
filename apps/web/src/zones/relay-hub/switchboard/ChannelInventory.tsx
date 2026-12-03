import { useEffect, useState } from 'react';
import { Button, SectionHeader } from '../../../ui';
import type { ImportPreview } from '../../../shared/switchboard-client';
import type { BoardOps } from './Switchboard';
import { GatewayTools } from './GatewayTools';

export function ChannelInventory({ state, api, busy, perform, desktop }: BoardOps & { desktop: boolean }) {
  const [family, setFamily] = useState('all'),
    [presetId, setPreset] = useState(''),
    [regionId, setRegion] = useState('');
  const [id, setId] = useState(''),
    [name, setName] = useState(''),
    [secret, setSecret] = useState(''),
    [custom, setCustom] = useState('');
  const [link, setLink] = useState(''),
    [preview, setPreview] = useState<ImportPreview>(),
    [confirm, setConfirm] = useState(false);
  useEffect(
    () => () => {
      if (preview) void api.discard(preview.previewId).catch(() => {});
    },
    [api, preview],
  );
  const [message, setMessage] = useState(''),
    [discovery, setDiscovery] = useState<Record<string, string[]>>({});
  const choices = state.presets.filter((p) => family === 'all' || p.kind === family);
  const preset = choices.find((p) => p.id === presetId) ?? choices[0];
  const region =
    preset?.regions.find((r) => r.id === regionId) ??
    preset?.regions.find((r) => r.id === preset.defaultRegionId) ??
    preset?.regions[0];
  const endpoints = region
    ? [region.chat, region.responses, region.anthropic, region.gemini, region.listUrl].filter(
        (s): s is string => !!s,
      )
    : [];
  const channelId = id.trim() || preset?.id || '',
    exists = state.channels.some((c) => c.id === channelId);
  const manual = custom.split(/[\s,]+/).filter(Boolean);
  function resetForm() {
    setRegion('');
    setSecret('');
    setId('');
    setName('');
    setCustom('');
    setConfirm(false);
    setMessage('');
  }
  function add() {
    if (!preset || !region || exists || (!preset.noKey && (!secret || !desktop))) return;
    const input = {
      presetId: preset.id,
      regionId: region.id,
      channelId,
      ...(name.trim() ? { name: name.trim() } : {}),
      ...(manual.length ? { models: manual } : {}),
    };
    const key = secret.trim();
    setConfirm(false);
    setSecret('');
    void perform(
      () => api.add(input, key || undefined),
      (r) => setMessage('已添加渠道 ' + r.channelId),
    );
  }
  return (
    <>
      <section className="ext-block" aria-label="供应商预设">
        <SectionHeader title="供应商预设" />
        <form
          className="sb-form"
          onSubmit={(e) => {
            e.preventDefault();
            setConfirm(true);
            setMessage('');
          }}
        >
          <fieldset disabled={busy}>
            <div className="sb-actions">
              <label>
                类型
                <select
                  className="ui-select"
                  aria-label="预设类型"
                  value={family}
                  onChange={(e) => {
                    setFamily(e.target.value);
                    setPreset('');
                    resetForm();
                  }}
                >
                  <option value="all">全部</option>
                  <option value="vendor">官方供应商</option>
                  <option value="relay">中转服务</option>
                  <option value="local">本机服务</option>
                </select>
              </label>
              <label>
                供应商
                <select
                  className="ui-select"
                  aria-label="供应商预设"
                  value={preset?.id ?? ''}
                  onChange={(e) => {
                    setPreset(e.target.value);
                    resetForm();
                  }}
                >
                  {choices.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} · {p.id}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {preset?.regionLabel === 'Plan' ? '套餐' : '分区'}
                <select
                  className="ui-select"
                  aria-label="供应商分区或套餐"
                  value={region?.id ?? ''}
                  onChange={(e) => {
                    setRegion(e.target.value);
                    setConfirm(false);
                  }}
                >
                  {preset?.regions.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="sb-actions">
              <label>
                渠道 ID
                <input
                  className="ui-input"
                  aria-label="新渠道 ID"
                  maxLength={64}
                  pattern="[a-z0-9][a-z0-9_\-]{0,63}"
                  placeholder={preset?.id}
                  value={id}
                  onChange={(e) => {
                    setId(e.target.value);
                    setConfirm(false);
                  }}
                />
              </label>
              <label>
                显示名称
                <input
                  className="ui-input"
                  aria-label="渠道显示名称"
                  maxLength={128}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    setConfirm(false);
                  }}
                />
              </label>
            </div>
            <label>
              指定模型（可留空）
              <input
                className="ui-input"
                aria-label="预设模型"
                value={custom}
                placeholder={region?.models.join(', ')}
                onChange={(e) => {
                  setCustom(e.target.value);
                  setConfirm(false);
                }}
              />
            </label>
            {preset &&
              !preset.noKey &&
              (desktop ? (
                <label>
                  新渠道密钥
                  <input
                    type="password"
                    autoComplete="new-password"
                    className="ui-input"
                    aria-label="新渠道密钥"
                    value={secret}
                    onChange={(e) => {
                      setSecret(e.target.value);
                      setConfirm(false);
                    }}
                  />
                </label>
              ) : (
                <p>此预设需要在桌面端录入密钥。</p>
              ))}
            {preset?.headerHints.length ? (
              <p className="sb-note">可选请求头：{preset.headerHints.join('、')}</p>
            ) : null}
            {exists && <p role="status">此渠道 ID 已登记；新渠道需使用另一个 ID。</p>}
            <Button
              type="submit"
              disabled={busy || !region || exists || (!preset?.noKey && (!secret.trim() || !desktop))}
            >
              预览渠道配置
            </Button>
          </fieldset>
        </form>
        {confirm && region && (
          <div className="sb-preview" aria-label="新渠道确认">
            <strong>
              {channelId} · {preset?.name} / {region.name}
            </strong>
            <ul>
              {endpoints.map((url, i) => (
                <li key={i}>
                  <code>{url}</code>
                </li>
              ))}
            </ul>
            <p>模型：{(manual.length ? manual : region.models).join('、') || '由渠道目录发现'}</p>
            <Button disabled={busy} onClick={add}>
              {preset?.noKey ? '确认添加本机渠道' : '确认添加并加密保存'}
            </Button>
            <Button disabled={busy} onClick={() => setConfirm(false)}>
              取消添加
            </Button>
          </div>
        )}
        {message && <p role="status">{message}</p>}
      </section>
      <section className="ext-block" aria-label="导入渠道链接">
        <SectionHeader title="导入渠道链接" />
        {desktop ? (
          <>
            <form
              className="sb-actions"
              onSubmit={(e) => {
                e.preventDefault();
                const raw = link.trim();
                if (!raw) return;
                setLink('');
                setPreview(undefined);
                void perform(() => api.previewImport(raw), setPreview, false);
              }}
            >
              <label>
                导入链接
                <input
                  type="password"
                  className="ui-input"
                  aria-label="渠道导入链接"
                  autoComplete="off"
                  value={link}
                  disabled={busy}
                  placeholder="porta://import 或 magpie://import"
                  onChange={(e) => {
                    setLink(e.target.value);
                    setPreview(undefined);
                  }}
                />
              </label>
              <Button type="submit" disabled={busy || !link.trim()}>
                预览导入链接
              </Button>
            </form>
            {preview && (
              <div className="sb-preview" data-import-preview={preview.previewId}>
                <h4>
                  {preview.channel.name} · {preview.channel.id}
                </h4>
                <p>目标：{preview.channel.targetOrigins.join('、')}</p>
                <dl>
                  {(['chat', 'responses', 'anthropic', 'gemini'] as const)
                    .filter((k) => preview.channel[k])
                    .map((k) => (
                      <div key={k}>
                        <dt>{k}</dt>
                        <dd>
                          <code>{preview.channel[k]}</code>
                        </dd>
                      </div>
                    ))}
                </dl>
                <p>模型：{preview.channel.models.join('、') || '由渠道目录发现'}</p>
                <Button
                  disabled={busy}
                  onClick={() => {
                    void perform(
                      () => api.confirm(preview.previewId),
                      (r) => setMessage('已添加渠道 ' + r.channelId),
                    );
                    setPreview(undefined);
                  }}
                >
                  确认添加并加密保存
                </Button>
                <Button disabled={busy} onClick={() => setPreview(undefined)}>
                  取消导入
                </Button>
              </div>
            )}
          </>
        ) : (
          <p>请在桌面端预览含凭据的导入链接。</p>
        )}
      </section>
      <section className="ext-block">
        <SectionHeader
          title="已登记渠道"
          actions={
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                void perform(
                  () => api.sync(),
                  (r) => setMessage('已同步模型元数据 ' + r.count + ' 项'),
                )
              }
            >
              同步 models.dev 元数据
            </Button>
          }
        />
        <table className="sb-table">
          <thead>
            <tr>
              <th>渠道</th>
              <th>模型目录</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {state.channels.map((c) => (
              <tr key={c.id} data-provider-channel={c.id}>
                <td>
                  {c.name ?? c.id}
                  <br />
                  <code>{c.id}</code>
                </td>
                <td>{(discovery[c.id] ?? c.models).join('、') || '尚无模型'}</td>
                <td>
                  <Button
                    size="sm"
                    disabled={busy || !c.presetId}
                    onClick={() =>
                      void perform(
                        () => api.discover(c.id),
                        (r) => setDiscovery((prev) => ({ ...prev, [c.id]: r.models.map((m) => m.id) })),
                      )
                    }
                  >
                    发现模型
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <GatewayTools {...{ state, api, busy, perform }} />
    </>
  );
}
