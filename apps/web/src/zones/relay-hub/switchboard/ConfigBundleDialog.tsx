import { useRef, useState } from 'react';
import type { BundlePreview, ConfigBundle } from '@hlhaya-porta/contracts';
import { Button } from '../../../ui';
import { SettingsDialog } from '../../../ui/SettingsDialog';
import type { BoardOps } from './Switchboard';

type Props = Pick<BoardOps, 'api' | 'busy' | 'perform'> & { error: string; onClose(): void };
const maxBytes = 1024 * 1024;
const sections = [
  ['channels', '渠道'],
  ['groups', '路由组'],
  ['profiles', '命名快照'],
  ['needsCredentials', '需核对本机凭据的渠道'],
  ['conflicts', '冲突'],
] as const;

function readBundle(text: string): ConfigBundle {
  if (new TextEncoder().encode(text).byteLength > maxBytes) throw Error('配置包超过 1 MiB。');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw Error('JSON 格式无效，请检查配置包。');
  }
  if (
    data?.version !== 1 ||
    !Array.isArray(data.channels) ||
    !Array.isArray(data.groups) ||
    !Array.isArray(data.profiles)
  ) {
    throw Error('请选择含渠道、路由组和命名快照的 v1 配置包。');
  }
  return data;
}

function download(text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'porta-switchboard-v1.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ConfigBundleDialog({ api, busy, perform, error, onClose }: Props) {
  const [result, setResult] = useState('');
  const [input, setInput] = useState('');
  const [preview, setPreview] = useState<BundlePreview>();
  const [issue, setIssue] = useState('');
  const [receipt, setReceipt] = useState('');
  const [reading, setReading] = useState(false);
  const draft = useRef(0);
  const locked = busy || reading;
  function replace(value: string) {
    draft.current++;
    setReading(false);
    setInput(value);
    setPreview(undefined);
    setReceipt('');
    setIssue('');
  }
  async function fileSelected(file?: File) {
    if (!file) return;
    replace('');
    if (file.size > maxBytes) {
      setIssue('配置包超过 1 MiB。');
      return;
    }
    const generation = draft.current;
    setReading(true);
    try {
      const text = await file.text();
      if (generation === draft.current) replace(text);
    } catch {
      if (generation === draft.current) setIssue('读取配置包失败。');
    } finally {
      if (generation === draft.current) setReading(false);
    }
  }
  function review() {
    setPreview(undefined);
    setReceipt('');
    setIssue('');
    let bundle: ConfigBundle;
    try {
      bundle = readBundle(input);
    } catch (e) {
      setIssue(String(e));
      return;
    }
    const generation = draft.current;
    void perform(
      () => api.previewBundle(bundle),
      (p) => {
        if (generation === draft.current) setPreview(p);
      },
      false,
    );
  }
  function apply() {
    if (!preview || preview.conflicts.length) return;
    const id = preview.previewId;
    setPreview(undefined);
    void perform(
      () => api.applyBundle(id),
      (r) => {
        if (r.imported) {
          replace('');
          setReceipt('配置包已导入。请在中转区为需要凭据的渠道写入新密钥。');
        } else setIssue('配置包未导入，请重新预览。');
      },
    );
  }
  return (
    <SettingsDialog title="配置包迁移" busy={locked} onClose={onClose}>
      <div className="settings-fields">
        <p className="settings-note">迁移渠道、路由组和命名快照。需要鉴权的渠道须在目标设备上重新填写密钥，免密回环渠道可留空。</p>
        <div className="settings-actions">
          <Button
            size="sm"
            disabled={locked}
            onClick={() => {
              setIssue('');
              setReceipt('');
              setResult('');
              void perform(
                () => api.exportBundle(),
                (data) => setResult(JSON.stringify(data, null, 2)),
                false,
              );
            }}
          >
            导出脱敏配置包
          </Button>
          {result && (
            <Button size="sm" disabled={locked} onClick={() => download(result)}>
              下载 JSON 文件
            </Button>
          )}
        </div>
        {result && (
          <label>
            已导出的配置包
            <textarea
              className="ui-textarea mono"
              aria-label="已导出的配置包"
              rows={4}
              readOnly
              value={result}
            />
          </label>
        )}
        <label>
          从文件导入
          <input
            type="file"
            aria-label="选择配置包文件"
            accept="application/json,.json"
            disabled={locked}
            onChange={(e) => {
              void fileSelected(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </label>
        <label>
          或粘贴配置包 JSON
          <textarea
            aria-label="待导入的配置包"
            className="ui-textarea mono"
            rows={4}
            disabled={locked}
            value={input}
            onChange={(e) => replace(e.target.value)}
          />
        </label>
        <div>
          <Button size="sm" disabled={locked || !input.trim()} onClick={review}>
            预览导入
          </Button>
        </div>
        {preview && (
          <section
            className="settings-fields"
            aria-label="配置包导入预览"
            data-bundle-preview={preview.previewId}
          >
            <dl>
              {sections.map(([key, label]) => (
                <div className="budget-pair" key={key}>
                  <dt>{label}</dt>
                  <dd data-bundle-items={key}>{preview[key].join('、') || '无'}</dd>
                </div>
              ))}
            </dl>
            {preview.conflicts.length > 0 ? (
              <p role="alert">请先解决以上冲突，再重新预览。</p>
            ) : (
              <p className="settings-note">确认后登记以上对象。客户端配置文件保持当前版本。</p>
            )}
            <div>
              <Button
                size="sm"
                variant="primary"
                disabled={locked || !!preview.conflicts.length}
                onClick={apply}
              >
                确认导入配置包
              </Button>
            </div>
          </section>
        )}
        {(issue || error) && <p role="alert">{issue || error}</p>}
        {receipt && <p role="status">{receipt}</p>}
      </div>
    </SettingsDialog>
  );
}
