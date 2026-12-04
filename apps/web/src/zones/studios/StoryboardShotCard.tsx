import type { StoryboardShot } from '@hlhaya-porta/contracts';
import { Button, Tag } from '../../ui';

interface Props {
  shot: StoryboardShot;
  idx: number;
  isActive: boolean;
  busy: boolean;
  onSelect(): void;
  onChange(patch: Partial<StoryboardShot>): void;
  onGenerateFrame(): void;
  onHandoffVideo(): void;
}

export function StoryboardShotCard({
  shot,
  idx,
  isActive,
  busy,
  onSelect,
  onChange,
  onGenerateFrame,
  onHandoffVideo,
}: Props) {
  return (
    <article
      className={isActive ? 'storyboard-shot-card is-playing' : 'storyboard-shot-card'}
      data-storyboard-shot={idx + 1}
    >
      <div className="studio-card-head">
        <strong>{shot.title}</strong>
        <div className="studio-row">
          {shot.firstFrameAssetId && <Tag tone="ok">首帧就绪</Tag>}
          {shot.videoAssetId && <Tag tone="info">视频就绪</Tag>}
          <Button size="sm" variant="quiet" onClick={onSelect}>
            预览此镜
          </Button>
        </div>
      </div>

      {shot.drift && (
        <div className="ui-notice ui-notice--warn" role="status" data-shot-drift={idx + 1}>
          <strong>分镜源文稿已变化</strong>
          <div className="mono">
            <code>{shot.drift.oldSha256.slice(0, 16)}</code> →{' '}
            <code>{shot.drift.currentSha256.slice(0, 16)}</code>
          </div>
        </div>
      )}

      <textarea
        className="ui-textarea"
        rows={2}
        aria-label={`分镜 ${idx + 1} 提示词`}
        placeholder="描述本镜画面与镜头推进…"
        value={shot.prompt}
        onChange={(e) => onChange({ prompt: e.target.value })}
      />

      <div className="storyboard-doc-row">
        <input
          className="ui-input"
          aria-label={`分镜 ${idx + 1} 文稿路径`}
          placeholder="文稿相对路径"
          value={shot.document?.relativePath ?? ''}
          onChange={(e) =>
            onChange({
              document: e.target.value
                ? {
                    relativePath: e.target.value,
                    startLine: shot.document?.startLine,
                    endLine: shot.document?.endLine,
                  }
                : undefined,
            })
          }
        />
        <input
          type="number"
          className="ui-input"
          aria-label={`分镜 ${idx + 1} 起始行`}
          placeholder="起行"
          value={shot.document?.startLine ?? ''}
          onChange={(e) =>
            onChange({
              document: {
                relativePath: shot.document?.relativePath ?? '',
                startLine: e.target.value ? Number(e.target.value) : undefined,
                endLine: shot.document?.endLine,
              },
            })
          }
        />
        <input
          type="number"
          className="ui-input"
          aria-label={`分镜 ${idx + 1} 结束行`}
          placeholder="止行"
          value={shot.document?.endLine ?? ''}
          onChange={(e) =>
            onChange({
              document: {
                relativePath: shot.document?.relativePath ?? '',
                startLine: shot.document?.startLine,
                endLine: e.target.value ? Number(e.target.value) : undefined,
              },
            })
          }
        />
      </div>

      <div className="studio-row">
        <Button size="sm" variant="primary" disabled={busy} onClick={onGenerateFrame}>
          生成分镜首帧
        </Button>
        <Button size="sm" disabled={busy || !shot.firstFrameAssetId} onClick={onHandoffVideo}>
          流转生成分镜视频
        </Button>
      </div>
    </article>
  );
}
