import { useEffect, useState } from 'react';
import type { StudioAsset } from '@hlhaya-porta/contracts';
import type { StudioClient } from '../../shared/studio-client';
import { Button, SettingsDialog } from '../../ui';

interface Props {
  api: StudioClient;
  sessionId: string;
  assets: StudioAsset[];
  initialLeftId?: string;
  initialRightId?: string;
  onClose(): void;
}

function useAssetObjectUrl(api: StudioClient, sessionId: string, asset?: StudioAsset) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    if (!asset) {
      setUrl('');
      return;
    }
    const ctl = new AbortController();
    let revocable = '';
    api
      .bytes(sessionId, asset, ctl.signal)
      .then((blob) => {
        if (ctl.signal.aborted) return;
        revocable = URL.createObjectURL(blob);
        setUrl(revocable);
      })
      .catch(() => {
        if (!ctl.signal.aborted) setUrl('');
      });
    return () => {
      ctl.abort();
      if (revocable) URL.revokeObjectURL(revocable);
    };
  }, [api, sessionId, asset?.id, asset?.sha256]);
  return url;
}

export function AbCompareModal({
  api,
  sessionId,
  assets,
  initialLeftId,
  initialRightId,
  onClose,
}: Props) {
  const images = assets.filter((a) => a.kind === 'image');
  const [leftId, setLeftId] = useState(initialLeftId || images[0]?.id || '');
  const [rightId, setRightId] = useState(
    initialRightId || images.find((a) => a.id !== (initialLeftId || images[0]?.id))?.id || images[0]?.id || '',
  );
  const [mode, setMode] = useState<'overlay' | 'side'>('overlay');
  const [split, setSplit] = useState(50);

  const left = images.find((a) => a.id === leftId);
  const right = images.find((a) => a.id === rightId);
  const leftUrl = useAssetObjectUrl(api, sessionId, left);
  const rightUrl = useAssetObjectUrl(api, sessionId, right);

  return (
    <SettingsDialog title="资产 A/B 对比检视" onClose={onClose}>
      <div className="studio-ab-modal" data-ab-lightbox="true">
        <div className="studio-ab-controls">
          <div className="studio-row">
            <label className="ext-field-inline">
              <span>基准 A</span>
              <select
                className="ui-select"
                aria-label="基准资产 A"
                value={leftId}
                onChange={(e) => setLeftId(e.target.value)}
              >
                {images.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.id.slice(0, 8)} · Seed {a.actualSeed ?? a.recipe?.seed ?? '—'} · {a.sha256.slice(0, 10)}
                  </option>
                ))}
              </select>
            </label>
            <label className="ext-field-inline">
              <span>对照 B</span>
              <select
                className="ui-select"
                aria-label="对照资产 B"
                value={rightId}
                onChange={(e) => setRightId(e.target.value)}
              >
                {images.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.id.slice(0, 8)} · Seed {a.actualSeed ?? a.recipe?.seed ?? '—'} · {a.sha256.slice(0, 10)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="studio-row">
            <Button
              size="sm"
              variant={mode === 'overlay' ? 'primary' : 'default'}
              onClick={() => setMode('overlay')}
            >
              叠映滑杆
            </Button>
            <Button
              size="sm"
              variant={mode === 'side' ? 'primary' : 'default'}
              onClick={() => setMode('side')}
            >
              左右并排
            </Button>
          </div>
        </div>

        {mode === 'overlay' && (
          <label className="ext-field-inline">
            <span>叠映分割 {split}%</span>
            <input
              type="range"
              aria-label="叠映对比分割比例"
              min={0}
              max={100}
              value={split}
              onChange={(e) => setSplit(Number(e.target.value))}
            />
          </label>
        )}

        <div className="studio-ab-stage">
          {!leftUrl || !rightUrl ? (
            <p role="status">正在读取两份图像资产…</p>
          ) : mode === 'overlay' ? (
            <div className="studio-ab-overlay" data-ab-split={split}>
              <img className="studio-media-preview" src={leftUrl} alt="基准资产 A 预览" />
              <img
                className="studio-ab-overlay-top"
                src={rightUrl}
                alt="对照资产 B 预览"
                style={{ clipPath: `inset(0 0 0 ${split}%)` }}
              />
            </div>
          ) : (
            <div className="studio-ab-side">
              <img className="studio-media-preview" src={leftUrl} alt="基准资产 A 并排预览" />
              <img className="studio-media-preview" src={rightUrl} alt="对照资产 B 并排预览" />
            </div>
          )}
        </div>

        {left && right && (
          <div className="studio-ab-meta">
            <div>
              <strong>基准 A · {left.id.slice(0, 8)}</strong>
              <div>SHA: <code>{left.sha256.slice(0, 16)}</code></div>
              <div>Seed: {left.actualSeed ?? left.recipe?.seed ?? '未指定'}</div>
              <div>提示词: {left.recipe?.prompt ?? '本地导入资产'}</div>
            </div>
            <div>
              <strong>对照 B · {right.id.slice(0, 8)}</strong>
              <div>SHA: <code>{right.sha256.slice(0, 16)}</code></div>
              <div>Seed: {right.actualSeed ?? right.recipe?.seed ?? '未指定'}</div>
              <div>提示词: {right.recipe?.prompt ?? '本地导入资产'}</div>
            </div>
          </div>
        )}
      </div>
    </SettingsDialog>
  );
}
