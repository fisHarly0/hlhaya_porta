import { useState } from 'react';
import { Button, SectionHeader } from '../../../ui';
import type { BoardOps } from './Switchboard';
import type { CliChoice, ConfigPreview } from '../../../shared/switchboard-client';
type Change = CliChoice['changes'][number];
const labels = { codex: 'Codex CLI', claude: 'Claude Code', gemini: 'Gemini CLI', opencode: 'OpenCode' };
function show(value: unknown) {
  return value === undefined ? '未设置' : typeof value === 'string' ? value : JSON.stringify(value);
}
export function CliSwitches({ state, api, busy, perform }: BoardOps) {
  const [changes, setChanges] = useState<Partial<Record<Change['client'], Change>>>({}),
    [preview, setPreview] = useState<ConfigPreview>();
  const [name, setName] = useState(''),
    [selected, setSelected] = useState(''),
    [notice, setNotice] = useState('');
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
      <section className="ext-block">
        <SectionHeader title="本机 CLI 总控台" />
        {state.clients.map((c) => {
          const choice = changes[c.client] ?? {
            client: c.client,
            mode: c.mode,
            model: c.model,
            effort: c.effort,
          };
          const model = state.models.find((m) => m.id === choice.model);
          return (
            <article key={c.client} className="ext-item" data-cli-client={c.client}>
              <h4>
                {labels[c.client]} · {c.mode === 'native' ? '原生配置' : 'Porta 网关'}
              </h4>
              <p>
                当前模型：{c.model || '客户端默认'}
                {c.effort && ' · ' + c.effort}
              </p>
              <div className="sb-actions">
                <label>
                  网关模型
                  <select
                    className="ui-select"
                    aria-label={labels[c.client] + ' 模型'}
                    value={choice.model ?? ''}
                    disabled={busy}
                    onChange={(e) =>
                      set({ client: c.client, mode: 'gateway', model: e.target.value, effort: undefined })
                    }
                  >
                    <option value="">选择模型</option>
                    {state.models.map((m) => (
                      <option value={m.id} key={m.id}>
                        {m.id}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  推理档位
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
                    <option value="">模型默认</option>
                    {model?.supportedReasoningLevels.map((l) => (
                      <option key={l}>{l}</option>
                    ))}
                  </select>
                </label>
                <Button
                  size="sm"
                  disabled={busy || !choice.model}
                  onClick={() => review([{ ...choice, mode: 'gateway' }])}
                >
                  预览接管配置
                </Button>
                <Button
                  size="sm"
                  disabled={busy || c.mode !== 'gateway'}
                  onClick={() => review([{ client: c.client, mode: 'native' }])}
                >
                  预览还原原生配置
                </Button>
              </div>
            </article>
          );
        })}
      </section>
      <section className="ext-block">
        <SectionHeader title="整机配置快照" />
        <form
          className="sb-actions"
          onSubmit={(e) => {
            e.preventDefault();
            if (!name.trim()) return;
            void perform(
              () => api.saveProfile(name.trim()),
              () => {
                setNotice('已保存当前四个客户端的配置选择。');
                setName('');
              },
            );
          }}
        >
          <label>
            快照名称
            <input
              aria-label="快照名称"
              maxLength={64}
              className="ui-input"
              required
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <Button type="submit" disabled={busy || !name.trim() || state.profiles.includes(name.trim())}>
            保存当前 Profile
          </Button>
        </form>
        <div className="sb-actions">
          <label>
            已保存快照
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
              <option value="">选择快照</option>
              {state.profiles.map((p) => (
                <option key={p}>{p}</option>
              ))}
            </select>
          </label>
          <Button
            disabled={busy || !selected}
            onClick={() => void perform(() => api.previewProfile(selected), setPreview, false)}
          >
            预览应用 Profile
          </Button>
        </div>
      </section>
      {preview && (
        <section className="sb-preview" data-config-preview={preview.previewId}>
          <h3>配置写入预览</h3>
          {preview.files.length === 0 ? (
            <p>配置已一致。</p>
          ) : (
            preview.files.map((f, i) => (
              <article key={i}>
                <h4>
                  {labels[f.client]} · <code>{f.path}</code>
                </h4>
                <p className="sb-note">
                  前像 {f.beforeSha256 ?? '文件不存在'} · 写入后 {f.afterSha256 ?? '文件将移除'}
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
                        <td>{v.key}</td>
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
          <div className="sb-actions">
            <Button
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
      )}
      {notice && <p role="status">{notice}</p>}
    </>
  );
}
