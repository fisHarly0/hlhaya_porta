import { useEffect, useRef, useState } from 'react';
import type { EngineSettingsView } from '@hlhaya-porta/contracts';
import { requireBridge } from '../../../shared/daemon-client';
import { Button } from '../../../ui';
import { SettingsDialog } from '../../../ui/SettingsDialog';

const sourceLabels: Record<EngineSettingsView['source'], string> = {
  config: '宿主配置（只读）',
  manual: '已保存设置',
  discovered: '自动发现',
  none: '未找到可用程序',
};

export function EngineSettings({ onClose, onChanged }: { onClose(): void; onChanged(): void }) {
  const [settings, setSettings] = useState<EngineSettingsView>();
  const [model, setModel] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const lock = useRef(false);

  function load(data: EngineSettingsView) {
    setSettings(data);
    setModel(data.model);
  }

  useEffect(() => {
    let active = true;
    requireBridge()
      .engineSettings()
      .then((data) => {
        if (active) load(data);
      })
      .catch((e) => {
        if (active) setError(String(e));
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function update(action: 'rescan' | 'pick' | 'save') {
    if (lock.current || busy) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const bridge = requireBridge();
      const data =
        action === 'rescan'
          ? await bridge.engineRescan()
          : await bridge.engineSave(model.trim(), action === 'pick');
      if (data) {
        load(data);
        onChanged();
        setNotice(action === 'rescan' ? '已重新扫描。' : '设置已保存。');
      } else setNotice('已取消选择，现有设置已保留。');
    } catch (e) {
      setError(String(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const immutable = settings?.source === 'config';
  return (
    <SettingsDialog title="Codex 引擎设置" busy={busy && !!settings} onClose={onClose}>
      <div className="settings-fields">
        {settings && (
          <dl>
            <dt>来源</dt>
            <dd data-engine-source={settings.source}>{sourceLabels[settings.source]}</dd>
            <dt>程序</dt>
            <dd data-engine-path>{settings.executable ?? '未设置'}</dd>
            <dt>状态</dt>
            <dd>{settings.available ? '可用' : '不可用'}</dd>
          </dl>
        )}
        <label>
          默认模型
          <input
            aria-label="默认模型"
            className="ui-input"
            value={model}
            disabled={busy || immutable || !settings}
            onChange={(e) => setModel(e.target.value)}
          />
        </label>
        {immutable && <p className="settings-note">当前程序和模型由宿主配置指定。</p>}
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        <div className="settings-actions">
          <Button size="sm" disabled={busy} onClick={() => void update('rescan')}>
            重新扫描
          </Button>
          <Button size="sm" disabled={busy || immutable || !model.trim()} onClick={() => void update('pick')}>
            选择可执行文件
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={busy || immutable || !model.trim() || model.trim() === settings?.model}
            onClick={() => void update('save')}
          >
            保存模型
          </Button>
        </div>
      </div>
    </SettingsDialog>
  );
}
