import { useEffect, useRef, useState } from 'react';
import type { StudioAsset } from '@hlhaya-porta/contracts';
import type { StudioClient } from '../../shared/studio-client';
import { Button, SettingsDialog } from '../../ui';

interface Props {
  api: StudioClient;
  sessionId: string;
  baseAsset: StudioAsset;
  onClose(): void;
  onSaved(maskAsset: StudioAsset, baseAsset: StudioAsset): void;
}

export function MaskPainterModal({ api, sessionId, baseAsset, onClose, onSaved }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const [bgUrl, setBgUrl] = useState('');
  const [dims, setDims] = useState<{ w: number; h: number }>({ w: 256, h: 256 });
  const [brushSize, setBrushSize] = useState(18);
  const [tool, setTool] = useState<'brush' | 'erase'>('brush');
  const [history, setHistory] = useState<ImageData[]>([]);
  const [histIdx, setHistIdx] = useState(-1);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const ctl = new AbortController();
    let revocable = '';
    setError('');
    api
      .bytes(sessionId, baseAsset, ctl.signal)
      .then((blob) => {
        if (ctl.signal.aborted) return;
        revocable = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
          if (ctl.signal.aborted) return;
          const nw = Math.max(1, Math.min(1024, img.naturalWidth || 256));
          const nh = Math.max(1, Math.min(1024, img.naturalHeight || 256));
          setDims({ w: nw, h: nh });
          setBgUrl(revocable);
        };
        img.onerror = () => {
          if (!ctl.signal.aborted) setError('无法解码底图资产');
        };
        img.src = revocable;
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setError(String(e));
      });
    return () => {
      ctl.abort();
      if (revocable) URL.revokeObjectURL(revocable);
    };
  }, [api, sessionId, baseAsset]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (!canvas || !ctx || !bgUrl) return;
    ctx.clearRect(0, 0, dims.w, dims.h);
    const snap = ctx.getImageData(0, 0, dims.w, dims.h);
    setHistory([snap]);
    setHistIdx(0);
  }, [bgUrl, dims.w, dims.h]);

  function pushSnapshot() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (!canvas || !ctx) return;
    const snap = ctx.getImageData(0, 0, canvas.width, canvas.height);
    setHistory((prev) => {
      const next = prev.slice(0, histIdx + 1).concat(snap).slice(-24);
      setHistIdx(next.length - 1);
      return next;
    });
  }

  function restoreAt(index: number) {
    const snap = history[index];
    const ctx = canvasRef.current?.getContext('2d');
    if (!snap || !ctx) return;
    ctx.putImageData(snap, 0, 0);
    setHistIdx(index);
  }

  function canvasCoords(e: React.PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  }

  function stampSegment(from: { x: number; y: number }, to: { x: number; y: number }) {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.globalCompositeOperation = tool === 'erase' ? 'destination-out' : 'source-over';
    ctx.strokeStyle = 'rgba(220, 50, 47, 1)';
    ctx.fillStyle = 'rgba(220, 50, 47, 1)';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brushSize;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.restore();
  }

  async function saveMask() {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d', { willReadFrequently: true });
    if (!canvas || !ctx || saving) return;
    setError('');
    const src = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const outCanvas = document.createElement('canvas');
    outCanvas.width = canvas.width;
    outCanvas.height = canvas.height;
    const outCtx = outCanvas.getContext('2d');
    if (!outCtx) return;
    const outData = outCtx.createImageData(canvas.width, canvas.height);
    let painted = 0;
    for (let i = 0; i < src.data.length; i += 4) {
      const alpha = src.data[i + 3] ?? 0;
      if (alpha > 0) {
        painted++;
        outData.data[i] = 255;
        outData.data[i + 1] = 255;
        outData.data[i + 2] = 255;
        outData.data[i + 3] = 255;
      } else {
        outData.data[i + 3] = 0;
      }
    }
    if (painted === 0) {
      setError('请先在画布上涂抹至少一处局部重绘区域');
      return;
    }
    outCtx.putImageData(outData, 0, 0);
    const dataUrl = outCanvas.toDataURL('image/png');
    setSaving(true);
    try {
      const created = await api.uploadMask({
        sessionId,
        parentAssetId: baseAsset.id,
        bytesBase64: dataUrl,
      });
      onSaved(created, baseAsset);
    } catch (e) {
      setError(String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsDialog title="绘制局部重绘蒙版" busy={saving} onClose={onClose}>
      <div className="studio-mask-modal">
        <div className="studio-mask-controls">
          <div className="studio-row">
            <Button
              size="sm"
              variant={tool === 'brush' ? 'primary' : 'default'}
              onClick={() => setTool('brush')}
            >
              涂抹画笔
            </Button>
            <Button
              size="sm"
              variant={tool === 'erase' ? 'primary' : 'default'}
              onClick={() => setTool('erase')}
            >
              橡皮擦
            </Button>
            <label className="ext-field-inline">
              <span>笔刷 {brushSize}px</span>
              <input
                type="range"
                aria-label="画笔粗细"
                min={2}
                max={64}
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
              />
            </label>
          </div>
          <div className="studio-row">
            <Button size="sm" disabled={histIdx <= 0} onClick={() => restoreAt(histIdx - 1)}>
              撤销
            </Button>
            <Button
              size="sm"
              disabled={histIdx < 0 || histIdx >= history.length - 1}
              onClick={() => restoreAt(histIdx + 1)}
            >
              重做
            </Button>
            <Button
              size="sm"
              onClick={() => {
                const ctx = canvasRef.current?.getContext('2d');
                if (!ctx || !canvasRef.current) return;
                ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
                pushSnapshot();
              }}
            >
              清空画布
            </Button>
          </div>
        </div>
        {error && (
          <p role="alert" className="ui-notice">
            {error}
          </p>
        )}
        {!bgUrl ? (
          <p role="status">正在载入底图资产…</p>
        ) : (
          <div className="studio-mask-stage">
            <img className="studio-mask-bg" src={bgUrl} alt="局部重绘底图" />
            <canvas
              ref={canvasRef}
              width={dims.w}
              height={dims.h}
              className="studio-mask-canvas"
              aria-label="局部重绘蒙版画布"
              data-mask-canvas="true"
              onPointerDown={(e) => {
                drawingRef.current = true;
                const pt = canvasCoords(e);
                lastPointRef.current = pt;
                stampSegment(pt, pt);
              }}
              onPointerMove={(e) => {
                if (!drawingRef.current || !lastPointRef.current) return;
                const pt = canvasCoords(e);
                stampSegment(lastPointRef.current, pt);
                lastPointRef.current = pt;
              }}
              onPointerUp={() => {
                if (!drawingRef.current) return;
                drawingRef.current = false;
                lastPointRef.current = null;
                pushSnapshot();
              }}
              onPointerLeave={() => {
                if (!drawingRef.current) return;
                drawingRef.current = false;
                lastPointRef.current = null;
                pushSnapshot();
              }}
            />
          </div>
        )}
        <div className="studio-mask-controls">
          <span className="studio-muted mono">
            底图 {baseAsset.id.slice(0, 8)} · 画布 {dims.w}×{dims.h}
          </span>
          <div className="studio-row">
            <Button disabled={saving} onClick={onClose}>
              取消
            </Button>
            <Button variant="primary" disabled={saving || !bgUrl} onClick={() => void saveMask()}>
              保存蒙版并填入配方
            </Button>
          </div>
        </div>
      </div>
    </SettingsDialog>
  );
}
