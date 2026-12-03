import { useEffect, useRef, useState } from 'react';
import type { StudioAsset } from '@hlhaya-porta/contracts';
import { Button } from '../../ui';
import type { StudioClient } from '../../shared/studio-client';
import { readAvi } from './avi-preview';
type Avi = ReturnType<typeof readAvi>;
function AviPlayer({ avi, sha }: { avi: Avi; sha: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [frame, setFrame] = useState(0),
    [play, setPlay] = useState(false);
  useEffect(() => {
    const context = canvas.current?.getContext('2d');
    if (!context) return;
    context.putImageData(new ImageData(avi.frame(frame), avi.width, avi.height), 0, 0);
  }, [avi, frame]);
  useEffect(() => {
    if (!play) return;
    const timer = setTimeout(() => {
      if (frame + 1 >= avi.count) setPlay(false);
      else setFrame(frame + 1);
    }, 1000 / avi.fps);
    return () => clearTimeout(timer);
  }, [avi, frame, play]);
  return (
    <div data-preview-sha={sha}>
      <canvas
        aria-label="本地 AVI 视频帧"
        className="studio-media-preview"
        ref={canvas}
        width={avi.width}
        height={avi.height}
        data-avi-frame={frame}
      />
      <div className="studio-row">
        <Button
          onClick={() => {
            if (!play && frame === avi.count - 1) setFrame(0);
            setPlay(!play);
          }}
        >
          {play ? '暂停' : '播放'}
        </Button>
        <input
          type="range"
          aria-label="视频帧"
          min={0}
          max={avi.count - 1}
          value={frame}
          onChange={(e) => {
            setPlay(false);
            setFrame(+e.target.value);
          }}
        />
        <span>
          帧 {frame + 1} / {avi.count}
        </span>
      </div>
    </div>
  );
}
export function AssetPreview({
  api,
  sessionId,
  asset,
}: {
  api: StudioClient;
  sessionId: string;
  asset: StudioAsset;
}) {
  const [view, setView] = useState<{ url?: string; avi?: Avi; error?: string }>({});
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    setView({});
    api
      .bytes(sessionId, asset, controller.signal)
      .then(async (blob) => {
        if (controller.signal.aborted) return;
        if (blob.type === 'video/x-msvideo' && !document.createElement('video').canPlayType(blob.type)) {
          const buffer = await blob.arrayBuffer();
          if (!controller.signal.aborted) setView({ avi: readAvi(buffer) });
        } else {
          url = URL.createObjectURL(blob);
          setView({ url });
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setView({ error: String(e) });
      });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [api, sessionId, asset.id, asset.sha256]);
  if (view.error) return <p role="alert">{view.error}</p>;
  if (view.avi) return <AviPlayer avi={view.avi} sha={asset.sha256} />;
  if (!view.url) return <p role="status">正在校验本地资产字节…</p>;
  return asset.kind === 'image' ? (
    <img
      className="studio-media-preview"
      alt="本地生成或导入的参考图"
      data-preview-sha={asset.sha256}
      src={view.url}
      onError={() => setView({ error: '当前宿主无法解码此图片' })}
    />
  ) : (
    <video
      className="studio-media-preview"
      controls
      data-preview-sha={asset.sha256}
      src={view.url}
      onError={() => setView({ error: '当前宿主无法解码此视频' })}
    />
  );
}
