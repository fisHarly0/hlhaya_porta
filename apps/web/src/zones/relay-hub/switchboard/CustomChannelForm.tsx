import { useState } from 'react';
import type { SwitchboardChannel } from '@hlhaya-porta/contracts';
import type { CustomChannel } from '../../../shared/switchboard-client';
import { Button } from '../../../ui';
import { SettingsDialog } from '../../../ui/SettingsDialog';
import type { BoardOps } from './Switchboard';

const protocols: Record<CustomChannel['protocol'], string> = {
  'openai-chat': 'OpenAI Chat Completions',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic Messages',
  'gemini-native': 'Gemini Native',
};

export function parseMapping(text: string): Record<string, string> | undefined {
  const entries = new Map<string, string>();
  for (const line of text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)) {
    const parts = line.split('=').map((s) => s.trim());
    if (parts.length !== 2 || !parts[0] || !parts[1] || entries.has(parts[0])) {
      throw Error('每行填写一个「模型别名=上游模型」，别名须唯一。');
    }
    entries.set(parts[0], parts[1]);
  }
  return entries.size ? Object.fromEntries(entries) : undefined;
}

export function endpointOrigin(baseUrl: string) {
  try {
    const u = new URL(baseUrl);
    const allowedTransport =
      u.protocol === 'https:' || (u.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(u.hostname));
    if (allowedTransport && !u.username && !u.password && !u.search && !u.hash) return u.origin;
  } catch {
    /* 输入未完成时不显示为有效目标。 */
  }
  return '';
}

type Fields = Pick<BoardOps, 'busy' | 'api' | 'perform'> & {
  channel?: SwitchboardChannel;
  desktop: boolean;
  error?: string;
  onClose(): void;
};

export function CustomChannelForm({ channel, desktop, busy, api, perform, error, onClose }: Fields) {
  const [id, setId] = useState(channel?.id ?? '');
  const [name, setName] = useState(channel?.name ?? '');
  const [protocol, setProtocol] = useState<CustomChannel['protocol']>(
    (channel?.protocol as CustomChannel['protocol']) ?? 'openai-chat',
  );
  const [url, setUrl] = useState(channel?.baseUrl ?? '');
  const [models, setModels] = useState(channel?.models.join(', ') ?? '');
  const [mapping, setMapping] = useState(
    Object.entries(channel?.modelMapping ?? {})
      .map(([k, v]) => k + '=' + v)
      .join('\n'),
  );
  const [key, setKey] = useState('');
  const [localError, setLocalError] = useState('');
  const target = endpointOrigin(url.trim());
  const hostChanged = !!channel && !!target && target !== endpointOrigin(channel.baseUrl ?? '');
  const [approvedTarget, setApprovedTarget] = useState('');
  const allowed = !hostChanged || approvedTarget === target;

  function save() {
    if (busy || !allowed) return;
    const list = [...new Set(models.split(/[\s,，]+/).filter(Boolean))];
    if (!list.length || !target) {
      setLocalError('请填写模型和 HTTPS 端点，本机回环地址可使用 HTTP。请移除地址中的凭据、查询和片段。');
      return;
    }
    let map: ReturnType<typeof parseMapping>;
    try {
      map = parseMapping(mapping);
    } catch (e) {
      setLocalError(String(e));
      return;
    }
    setLocalError('');
    const input: CustomChannel = {
      id: id.trim(),
      name: name.trim(),
      protocol,
      baseUrl: url.trim(),
      models: list,
      ...(map ? { modelMapping: map } : {}),
      mode: channel ? 'edit' : 'create',
    };
    const secret = key.trim() || undefined;
    setKey('');
    void perform(() => api.saveCustom(input, secret), onClose);
  }

  return (
    <SettingsDialog title="私有渠道配置" busy={busy} onClose={onClose}>
      <form
        className="settings-fields"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
      >
        <div className="settings-grid">
          <label>
            渠道 ID
            <input
              className="ui-input mono"
              aria-label="私有渠道 ID"
              required
              maxLength={64}
              readOnly={!!channel}
              value={id}
              onChange={(e) => setId(e.target.value)}
            />
          </label>
          <label>
            显示名称
            <input
              className="ui-input"
              aria-label="私有渠道名称"
              required
              maxLength={128}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
        </div>
        <label>
          上游协议
          <select
            className="ui-select"
            aria-label="上游协议"
            value={protocol}
            onChange={(e) => setProtocol(e.target.value as CustomChannel['protocol'])}
          >
            {Object.entries(protocols).map(([p, label]) => (
              <option key={p} value={p}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Base URL
          <input
            className="ui-input mono"
            aria-label="Base URL"
            type="url"
            required
            value={url}
            onChange={(e) => {
              if (endpointOrigin(e.target.value) !== target) setKey('');
              setUrl(e.target.value);
              setApprovedTarget('');
            }}
          />
        </label>
        <label>
          模型列表（逗号分隔）
          <input
            className="ui-input mono"
            aria-label="模型列表"
            required
            value={models}
            onChange={(e) => setModels(e.target.value)}
          />
        </label>
        <label>
          模型映射（每行一个「别名=上游模型」）
          <textarea
            className="ui-textarea mono"
            aria-label="模型映射"
            rows={2}
            value={mapping}
            onChange={(e) => setMapping(e.target.value)}
          />
        </label>
        {desktop ? (
          <label>
            新密钥（可选）
            <input
              type="password"
              className="ui-input"
              autoComplete="new-password"
              aria-label="新渠道密钥"
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
        ) : (
          <p className="settings-note">浏览器只保存渠道定义。密钥请在桌面端写入。</p>
        )}
        {hostChanged && (
          <label className="settings-check">
            <input
              type="checkbox"
              checked={allowed}
              onChange={(e) => setApprovedTarget(e.target.checked ? target : '')}
            />
            授权新目的地 {target}，旧凭据不会转移。
          </label>
        )}
        {(localError || error) && <p role="alert">{localError || error}</p>}
        <div className="settings-actions">
          <Button type="submit" size="sm" variant="primary" disabled={busy || !allowed}>
            保存渠道
          </Button>
        </div>
      </form>
    </SettingsDialog>
  );
}
