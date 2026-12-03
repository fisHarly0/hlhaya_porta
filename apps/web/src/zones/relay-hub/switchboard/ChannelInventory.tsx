import { useEffect, useState } from 'react';
import { Button, SectionHeader, Tag } from '../../../ui';
import type { ImportPreview } from '../../../shared/switchboard-client';
import type { BoardOps } from './Switchboard';
import { GatewayTools } from './GatewayTools';

const FEATURED_VENDOR_IDS = [
  'deepseek',
  'zhipu',
  'kimi',
  'moonshot',
  'qwen',
  'dashscope',
  'volcengine',
  'openai',
  'anthropic',
  'gemini',
  'openrouter',
  'siliconflow',
  'ollama',
];

export function ChannelInventory({ state, api, busy, perform, desktop }: BoardOps & { desktop: boolean }) {
  const [family, setFamily] = useState('all');
  const [presetId, setPreset] = useState('');
  const [regionId, setRegion] = useState('');
  const [id, setId] = useState('');
  const [name, setName] = useState('');
  const [secret, setSecret] = useState('');
  const [custom, setCustom] = useState('');
  const [showMore, setShowMore] = useState(false);
  const [link, setLink] = useState('');
  const [preview, setPreview] = useState<ImportPreview>();
  const [confirm, setConfirm] = useState(false);
  const [message, setMessage] = useState('');
  const [discovery, setDiscovery] = useState<Record<string, string[]>>({});

  useEffect(
    () => () => {
      if (preview) void api.discard(preview.previewId).catch(() => {});
    },
    [api, preview],
  );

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
  const channelId = id.trim() || preset?.id || '';
  const exists = state.channels.some((c) => c.id === channelId);
  const manual = custom.split(/[\s,]+/).filter(Boolean);

  const featuredPresets = [
    ...state.presets.filter((p) => FEATURED_VENDOR_IDS.includes(p.id)),
    ...state.presets.filter((p) => !FEATURED_VENDOR_IDS.includes(p.id)),
  ].slice(0, 10);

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
      <section className="sb-card">
        <SectionHeader
          title={`已登记渠道 (${state.channels.length})`}
          actions={
            <Button
              size="sm"
              variant="quiet"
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
        {state.channels.length === 0 ? (
          <p className="sb-note">尚未添加渠道，点击下方常用供应商磁贴即可一键接入。</p>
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
                      <strong>{c.name ?? c.id}</strong>{' '}
                      <code>{c.id}</code>
                    </td>
                    <td className="sb-models-cell">
                      {models.length ? models.join('、') : <span className="sb-note">尚无模型</span>}
                    </td>
                    <td>
                      <Button
                        size="sm"
                        variant="quiet"
                        disabled={busy || !c.presetId}
                        onClick={() =>
                          void perform(
                            () => api.discover(c.id),
                            (r) =>
                              setDiscovery((prev) => ({
                                ...prev,
                                [c.id]: r.models.map((m) => m.id),
                              })),
                          )
                        }
                      >
                        发现模型
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section className="sb-card" aria-label="供应商预设">
        <SectionHeader
          title="快速接入新供应商"
          actions={
            <Button
              size="sm"
              variant="quiet"
              onClick={() => setShowMore((v) => !v)}
            >
              {showMore ? '收起高级选项' : '自定义 ID / 模型'}
            </Button>
          }
        />

        <div className="sb-vendor-tiles" role="group" aria-label="常用供应商快捷选择">
          {featuredPresets.map((p) => {
            const active = preset?.id === p.id;
            return (
              <button
                key={p.id}
                type="button"
                disabled={busy}
                className={`sb-vendor-tile ${active ? 'is-active' : ''}`}
                onClick={() => {
                  setFamily('all');
                  setPreset(p.id);
                  resetForm();
                }}
              >
                <span className="sb-vendor-name">{p.name}</span>
                <span className="sb-vendor-kind mono">{p.noKey ? '本机免钥' : p.id}</span>
              </button>
            );
          })}
        </div>

        <form
          className="sb-form"
          onSubmit={(e) => {
            e.preventDefault();
            setConfirm(true);
            setMessage('');
          }}
        >
          <fieldset className="sb-fieldset" disabled={busy}>
            <div className="sb-quick-grid">
              <label>
                <span>供应商（全部 {choices.length} 项）</span>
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
                <span>{preset?.regionLabel === 'Plan' ? '套餐线路' : '服务分区'}</span>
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

              {preset && !preset.noKey ? (
                desktop ? (
                  <label className="sb-key-field">
                    <span>API 密钥</span>
                    <input
                      type="password"
                      autoComplete="new-password"
                      className="ui-input ui-input--mono"
                      aria-label="新渠道密钥"
                      placeholder={`粘贴 ${preset.name} API Key…`}
                      value={secret}
                      onChange={(e) => {
                        setSecret(e.target.value);
                        setConfirm(false);
                      }}
                    />
                  </label>
                ) : (
                  <p className="sb-note">此预设需要在桌面端录入密钥。</p>
                )
              ) : (
                <div className="sb-nokey-badge">
                  <Tag tone="ok">本机服务免密钥直连</Tag>
                </div>
              )}
            </div>

            {(showMore || exists || Boolean(id || name || custom || family !== 'all')) && (
              <div className="sb-advanced-box">
                <div className="sb-actions">
                  <label>
                    <span>筛选分类</span>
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
                    <span>自定义渠道 ID</span>
                    <input
                      className="ui-input ui-input--mono"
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
                    <span>显示别名</span>
                    <input
                      className="ui-input"
                      aria-label="渠道显示名称"
                      maxLength={128}
                      placeholder={preset?.name}
                      value={name}
                      onChange={(e) => {
                        setName(e.target.value);
                        setConfirm(false);
                      }}
                    />
                  </label>
                </div>
                <label>
                  <span>覆盖默认模型列表（逗号分隔，可留空）</span>
                  <input
                    className="ui-input ui-input--mono"
                    aria-label="预设模型"
                    value={custom}
                    placeholder={region?.models.join(', ')}
                    onChange={(e) => {
                      setCustom(e.target.value);
                      setConfirm(false);
                    }}
                  />
                </label>
              </div>
            )}

            {exists && (
              <p role="status" className="sb-note">
                渠道 ID <code>{channelId}</code> 已存在；如需添加同供应商第二账号，请填写另一个自定义渠道 ID。
              </p>
            )}

            <div className="sb-actions">
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={busy || !region || exists || (!preset?.noKey && (!secret.trim() || !desktop))}
              >
                预览渠道配置
              </Button>
              {preset?.headerHints.length ? (
                <span className="sb-note">支持扩展头：{preset.headerHints.join('、')}</span>
              ) : null}
            </div>
          </fieldset>
        </form>

        {confirm && region && (
          <div className="sb-preview" aria-label="新渠道确认">
            <strong>
              {channelId} · {preset?.name} / {region.name}
            </strong>
            <ul className="sb-endpoint-list">
              {endpoints.map((url, i) => (
                <li key={i}>
                  <code>{url}</code>
                </li>
              ))}
            </ul>
            <p className="sb-note">
              默认模型：{(manual.length ? manual : region.models).join('、') || '添加后从上游自动发现'}
            </p>
            <div className="sb-actions">
              <Button size="sm" variant="primary" disabled={busy} onClick={add}>
                {preset?.noKey ? '确认添加本机渠道' : '确认添加并加密保存'}
              </Button>
              <Button size="sm" disabled={busy} onClick={() => setConfirm(false)}>
                取消添加
              </Button>
            </div>
          </div>
        )}
        {message && (
          <p role="status" className="ext-status-line">
            {message}
          </p>
        )}
      </section>

      <section className="sb-utility-card" aria-label="导入渠道链接">
        <div className="sb-utility-head">
          <strong>一键导入分享链接</strong>
          <span className="sb-note mono">porta://import · magpie://import</span>
        </div>
        {desktop ? (
          <>
            <form
              className="sb-inline-row"
              onSubmit={(e) => {
                e.preventDefault();
                const raw = link.trim();
                if (!raw) return;
                setLink('');
                setPreview(undefined);
                void perform(() => api.previewImport(raw), setPreview, false);
              }}
            >
              <input
                type="password"
                className="ui-input ui-input--mono sb-grow-input"
                aria-label="渠道导入链接"
                autoComplete="off"
                value={link}
                disabled={busy}
                placeholder="粘贴 porta://import 或 magpie://import 链接…"
                onChange={(e) => {
                  setLink(e.target.value);
                  setPreview(undefined);
                }}
              />
              <Button type="submit" size="sm" disabled={busy || !link.trim()}>
                预览导入链接
              </Button>
            </form>
            {preview && (
              <div className="sb-preview" data-import-preview={preview.previewId}>
                <h4>
                  {preview.channel.name} · <code>{preview.channel.id}</code>
                </h4>
                <p className="sb-note">目标源：{preview.channel.targetOrigins.join('、')}</p>
                <dl className="sb-kv-mini">
                  {(['chat', 'responses', 'anthropic', 'gemini'] as const)
                    .filter((k) => preview.channel[k])
                    .map((k) => (
                      <div key={k} className="sb-kv-row">
                        <dt className="mono">{k}</dt>
                        <dd>
                          <code>{preview.channel[k]}</code>
                        </dd>
                      </div>
                    ))}
                </dl>
                <p className="sb-note">
                  模型：{preview.channel.models.join('、') || '由渠道目录发现'}
                </p>
                <div className="sb-actions">
                  <Button
                    size="sm"
                    variant="primary"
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
                  <Button size="sm" disabled={busy} onClick={() => setPreview(undefined)}>
                    取消导入
                  </Button>
                </div>
              </div>
            )}
          </>
        ) : (
          <p className="sb-note">请在桌面端预览含凭据的导入链接。</p>
        )}
      </section>

      <GatewayTools {...{ state, api, busy, perform }} />
    </>
  );
}
