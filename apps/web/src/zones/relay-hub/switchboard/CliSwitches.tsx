import { useState } from 'react';
import { Button, SectionHeader, Tag } from '../../../ui';
import type { BoardOps } from './Switchboard';
import { ConfigBundleDialog } from './ConfigBundleDialog';
import type { CliChoice, ConfigPreview } from '../../../shared/switchboard-client';

type Change = CliChoice['changes'][number];

const labels = {
  codex: 'Codex CLI',
  claude: 'Claude Code',
  gemini: 'Gemini CLI',
  opencode: 'OpenCode',
  continue: 'Continue',
  aider: 'Aider',
};

const configHints: Record<Change['client'], string> = {
  codex: '~/.codex/config.toml',
  claude: '~/.claude/settings.json',
  gemini: '~/.gemini/.env + settings.json',
  opencode: '~/.config/opencode/opencode.jsonc',
  continue: '~/.continue/config.json',
  aider: '~/.aider.conf.yml',
};

function show(value: unknown) {
  return value === undefined ? '未设置' : typeof value === 'string' ? value : JSON.stringify(value);
}

const extraClient = (id: Change['client']) => id === 'continue' || id === 'aider';

export function CliSwitches({ state, api, busy, perform, error }: BoardOps & { error: string }) {
  const [more, setMore] = useState(false);
  const [bundleOpen, setBundleOpen] = useState(false);
  const [changes, setChanges] = useState<Partial<Record<Change['client'], Change>>>({});
  const [preview, setPreview] = useState<ConfigPreview>();
  const [name, setName] = useState('');
  const [selected, setSelected] = useState('');
  const [notice, setNotice] = useState('');

  function set(change: Change) {
    setChanges((prev) => ({ ...prev, [change.client]: change }));
    setPreview(undefined);
    setNotice('');
  }

  function review(list: Change[]) {
    setPreview(undefined);
    void perform(() => api.previewCli({ changes: list }), setPreview, false);
  }

  return (
    <>
      <section className="sb-utility-card" aria-label="整机配置快照">
        <div className="sb-profile-bar">
          <div className="sb-profile-left">
            <strong>配置快照 (Profiles)</strong>
            <Button size="sm" variant="quiet" disabled={busy} onClick={() => setBundleOpen(true)}>配置包迁移</Button>
            <select
              aria-label="已保存快照"
              className="ui-select"
              value={selected}
              disabled={busy}
              onChange={(e) => {
                setSelected(e.target.value);
                setPreview(undefined);
              }}
            >
              <option value="">选择已保存快照…</option>
              {state.profiles.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <Button
              size="sm"
              variant="primary"
              disabled={busy || !selected}
              onClick={() => void perform(() => api.previewProfile(selected), setPreview, false)}
            >
              预览应用 Profile
            </Button>
          </div>

          <form
            className="sb-profile-save"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return;
              void perform(
                () => api.saveProfile(name.trim()),
                () => {
                  setNotice('已保存当前客户端的配置选择。');
                  setName('');
                },
              );
            }}
          >
            <input
              aria-label="快照名称"
              maxLength={64}
              placeholder="新快照名称…"
              className="ui-input"
              required
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
            />
            <Button
              type="submit"
              size="sm"
              disabled={busy || !name.trim() || state.profiles.includes(name.trim())}
            >
              保存当前 Profile
            </Button>
          </form>
        </div>

        {state.profiles.length > 0 && (
          <div className="sb-profile-chips">
            {state.profiles.map((p) => (
              <button
                key={p}
                type="button"
                disabled={busy}
                className={`sb-chip ${selected === p ? 'is-active' : ''}`}
                onClick={() => {
                  setSelected(p);
                  void perform(() => api.previewProfile(p), setPreview, false);
                }}
              >
                {p}
              </button>
            ))}
          </div>
        )}
      </section>

      {bundleOpen && <ConfigBundleDialog {...{ api, perform, busy, error }} onClose={() => setBundleOpen(false)} />}
      {notice && (
        <p role="status" className="ext-status-line">
          {notice}
        </p>
      )}

      <section className="sb-card">
        <SectionHeader title="本机编程 Agent 一屏总控" actions={state.clients.some(c => extraClient(c.client)) &&
          <Button size="sm" variant="quiet" aria-expanded={more} onClick={() => setMore(!more)}>{more ? '收起更多客户端' : '展开更多客户端'}</Button>} />
        <div className="sb-cli-grid">
          {state.clients.filter((c) => more || !extraClient(c.client)).map((c) => {
            const choice = changes[c.client] ?? {
              client: c.client,
              mode: c.mode,
              model: c.model,
              effort: c.effort,
            };
            const model = state.models.find((m) => m.id === choice.model);
            const isGateway = c.mode === 'gateway';
            return (
              <article
                key={c.client}
                className={`sb-cli-card ${isGateway ? 'is-gateway' : ''}`}
                data-cli-client={c.client}
              >
                <div className="sb-cli-head">
                  <div>
                    <h4 className="sb-cli-title">{labels[c.client]}</h4>
                    <span className="sb-cli-path mono">{configHints[c.client]}</span>
                  </div>
                  <Tag tone={isGateway ? 'ok' : 'neutral'}>
                    {isGateway ? 'Porta 网关' : '原生配置'}
                  </Tag>
                </div>

                <div className="sb-cli-current">
                  <span className="sb-note">当前生效：</span>
                  <code className="mono">{c.model || '客户端原生默认'}</code>
                  {c.effort && <Tag tone="info">{c.effort}</Tag>}
                </div>

                <div className="sb-cli-controls">
                  <label>
                    <span>切换网关模型</span>
                    <select
                      className="ui-select mono"
                      aria-label={labels[c.client] + ' 模型'}
                      value={choice.model ?? ''}
                      disabled={busy}
                      onChange={(e) =>
                        set({
                          client: c.client,
                          mode: 'gateway',
                          model: e.target.value,
                          effort: undefined,
                        })
                      }
                    >
                      <option value="">选择模型或路由组…</option>
                      {state.models.map((m) => (
                        <option value={m.id} key={m.id}>
                          {m.id}
                        </option>
                      ))}
                    </select>
                  </label>

                  {!extraClient(c.client) && <label>
                    <span>推理档位</span>
                    <select
                      aria-label={labels[c.client] + ' 推理档位'}
                      className="ui-select"
                      value={choice.effort ?? ''}
                      disabled={busy || !model?.supportedReasoningLevels.length}
                      onChange={(e) =>
                        set({
                          ...choice,
                          mode: 'gateway',
                          effort: (e.target.value as Change['effort']) || undefined,
                        })
                      }
                    >
                      <option value="">默认</option>
                      {model?.supportedReasoningLevels.map((l) => (
                        <option key={l} value={l}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </label>}
                </div>

                <div className="sb-cli-foot">
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busy || !choice.model}
                    onClick={() => review([{ ...choice, mode: 'gateway' }])}
                  >
                    预览接管配置
                  </Button>
                  <Button
                    size="sm"
                    variant="quiet"
                    disabled={busy || c.mode !== 'gateway'}
                    onClick={() => review([{ client: c.client, mode: 'native' }])}
                  >
                    预览还原原生配置
                  </Button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {preview && (
        <div className="sb-modal-backdrop" onClick={() => !busy && setPreview(undefined)}>
          <section
            className="sb-modal"
            role="dialog"
            aria-modal="true"
            aria-label="配置写入预览"
            data-config-preview={preview.previewId}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sb-modal-head">
              <h3>确认写入本机 CLI 配置</h3>
              <Tag tone="info">无损保留其余注释与字段</Tag>
            </div>
            <div className="sb-modal-body">
              {preview.files.length === 0 ? (
                <p>目标配置与磁盘当前内容一致，无需变更。</p>
              ) : (
                preview.files.map((f, i) => (
                  <article key={i} className="sb-diff-file">
                    <h4>
                      {labels[f.client]} · <code>{f.path}</code>
                    </h4>
                    <p className="sb-note mono">
                      前像 {(f.beforeSha256 ?? '新建').slice(0, 12)} → 写入后{' '}
                      {(f.afterSha256 ?? '移除').slice(0, 12)}
                    </p>
                    <table className="sb-table">
                      <thead>
                        <tr>
                          <th>配置键</th>
                          <th>当前值</th>
                          <th>写入后</th>
                        </tr>
                      </thead>
                      <tbody>
                        {f.edits.map((v, j) => (
                          <tr key={j}>
                            <td className="mono">{v.key}</td>
                            <td>
                              <code>{show(v.before)}</code>
                            </td>
                            <td>
                              <code>{show(v.after)}</code>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </article>
                ))
              )}
            </div>
            <div className="sb-modal-foot">
              <Button
                variant="primary"
                disabled={busy || !preview.files.length}
                onClick={() => {
                  const id = preview.previewId;
                  setPreview(undefined);
                  void perform(
                    () => api.apply(id),
                    () => {
                      setChanges({});
                      setNotice('本机配置已应用。');
                    },
                  );
                }}
              >
                确认写入上述配置
              </Button>
              <Button disabled={busy} onClick={() => setPreview(undefined)}>
                取消配置变更
              </Button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
