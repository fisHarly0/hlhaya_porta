import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Button, Icon } from "../../../ui";
import type { ImagePinComment } from "../gallery/promptImageMentions";

type DrawTool = "arrow" | "rect" | "pen" | "pin";

interface StrokeShape {
  id: string;
  kind: "arrow" | "rect" | "pen";
  color: string;
  width: number;
  points: Array<{ x: number; y: number }>;
}

interface SketchAnnotateModalProps {
  open: boolean;
  imageSrc: string;
  initialPins?: ImagePinComment[];
  onClose: () => void;
  onSave: (result: { compositeDataUrl: string; pins: ImagePinComment[] }) => Promise<void> | void;
}

const COLORS = ["#e5484d", "#2f7cf6", "#12a594", "#f59e0b", "#ffffff"];
const EMPTY_PINS: ImagePinComment[] = [];

function drawArrow(
  ctx: CanvasRenderingContext2D,
  from: { x: number; y: number },
  to: { x: number; y: number },
  width: number,
) {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const len = Math.hypot(to.x - from.x, to.y - from.y);
  const head = Math.min(len * 0.4, Math.max(14, width * 3.6));
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  ctx.lineTo(to.x, to.y);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(to.x - head * Math.cos(angle - Math.PI / 6), to.y - head * Math.sin(angle - Math.PI / 6));
  ctx.lineTo(to.x, to.y);
  ctx.lineTo(to.x - head * Math.cos(angle + Math.PI / 6), to.y - head * Math.sin(angle + Math.PI / 6));
  ctx.stroke();
}

export function SketchAnnotateModal({
  open,
  imageSrc,
  initialPins = EMPTY_PINS,
  onClose,
  onSave,
}: SketchAnnotateModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const initialPinsRef = useRef<ImagePinComment[]>(initialPins);
  initialPinsRef.current = initialPins;
  const [tool, setTool] = useState<DrawTool>("arrow");
  const [color, setColor] = useState(COLORS[0]!);
  const [shapes, setShapes] = useState<StrokeShape[]>([]);
  const [draftShape, setDraftShape] = useState<StrokeShape | null>(null);
  const [pins, setPins] = useState<ImagePinComment[]>(initialPins);
  const [pinDraftText, setPinDraftText] = useState("此处局部加强光影细节");
  const [saving, setSaving] = useState(false);
  const [canvasSize, setCanvasSize] = useState({ width: 512, height: 384 });

  useEffect(() => {
    if (!open) return;
    setShapes([]);
    setDraftShape(null);
    setPins(initialPinsRef.current);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      const w = Math.max(64, Math.min(1024, img.naturalWidth || 512));
      const h = Math.max(64, Math.min(1024, img.naturalHeight || 384));
      setCanvasSize({ width: w, height: h });
    };
    img.src = imageSrc;
  }, [imageSrc, open]);

  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (imgRef.current) {
      ctx.drawImage(imgRef.current, 0, 0, canvas.width, canvas.height);
    } else {
      ctx.fillStyle = "#1d1f24";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    const allShapes = draftShape ? [...shapes, draftShape] : shapes;
    for (const s of allShapes) {
      if (s.points.length < 2) continue;
      ctx.save();
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (s.kind === "arrow") {
        drawArrow(ctx, s.points[0]!, s.points[s.points.length - 1]!, s.width);
      } else if (s.kind === "rect") {
        const a = s.points[0]!;
        const b = s.points[s.points.length - 1]!;
        ctx.strokeRect(
          Math.min(a.x, b.x),
          Math.min(a.y, b.y),
          Math.abs(b.x - a.x),
          Math.abs(b.y - a.y),
        );
      } else {
        ctx.beginPath();
        ctx.moveTo(s.points[0]!.x, s.points[0]!.y);
        for (let i = 1; i < s.points.length; i++) {
          ctx.lineTo(s.points[i]!.x, s.points[i]!.y);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    pins.forEach((pin, idx) => {
      const px = pin.x * canvas.width;
      const py = pin.y * canvas.height;
      ctx.save();
      ctx.fillStyle = "#e5484d";
      ctx.beginPath();
      ctx.arc(px, py, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      ctx.font = "600 11px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(String(idx + 1), px, py);
      ctx.restore();
    });
  }, [canvasSize, draftShape, open, pins, shapes]);

  if (!open) return null;

  const toCanvasPt = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? canvas.height / rect.height : 1;
    return {
      x: Math.max(0, Math.min(canvas.width, (e.clientX - rect.left) * scaleX)),
      y: Math.max(0, Math.min(canvas.height, (e.clientY - rect.top) * scaleY)),
    };
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const pt = toCanvasPt(e);
    const canvas = canvasRef.current!;
    if (tool === "pin") {
      const text = pinDraftText.trim() || `批注点 ${pins.length + 1}`;
      setPins((prev) => [
        ...prev,
        { x: pt.x / canvas.width, y: pt.y / canvas.height, text },
      ]);
      return;
    }
    setDraftShape({
      id: `${Date.now()}-${shapes.length}`,
      kind: tool,
      color,
      width: 3,
      points: [pt, pt],
    });
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!draftShape) return;
    const pt = toCanvasPt(e);
    setDraftShape((prev) => {
      if (!prev) return null;
      return prev.kind === "pen"
        ? { ...prev, points: [...prev.points, pt] }
        : { ...prev, points: [prev.points[0]!, pt] };
    });
  };

  const handlePointerUp = () => {
    if (!draftShape) return;
    setShapes((prev) => [...prev, draftShape]);
    setDraftShape(null);
  };

  const handleSave = async () => {
    const canvas = canvasRef.current;
    if (!canvas || saving) return;
    setSaving(true);
    try {
      const compositeDataUrl = canvas.toDataURL("image/png");
      await onSave({ compositeDataUrl, pins });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="studio-v3-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="涂鸦与坐标批注钉画板"
      onClick={onClose}
    >
      <div className="studio-v3-sketch-dialog" onClick={(e) => e.stopPropagation()}>
        <header className="studio-v3-sketch-head">
          <div className="studio-v3-sketch-tools" role="toolbar" aria-label="涂鸦工具栏">
            {(
              [
                ["arrow", "引导箭头"],
                ["rect", "框选区域"],
                ["pen", "自由涂鸦"],
                ["pin", "坐标批注钉"],
              ] as const
            ).map(([id, label]) => (
              <Button
                key={id}
                size="sm"
                variant={tool === id ? "primary" : "quiet"}
                onClick={() => setTool(id)}
              >
                {label}
              </Button>
            ))}
            <div className="studio-v3-swatches" aria-label="画笔颜色">
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-label={`颜色 ${c}`}
                  className={`studio-v3-swatch ${color === c ? "is-active" : ""}`}
                  style={{ backgroundColor: c }}
                  onClick={() => setColor(c)}
                />
              ))}
            </div>
          </div>

          <div className="studio-v3-sketch-actions">
            <Button
              size="sm"
              variant="quiet"
              disabled={shapes.length === 0 && pins.length === 0}
              onClick={() => {
                if (shapes.length > 0) setShapes((s) => s.slice(0, -1));
                else setPins((p) => p.slice(0, -1));
              }}
            >
              撤销
            </Button>
            <Button
              size="sm"
              variant="quiet"
              onClick={() => {
                setShapes([]);
                setPins([]);
              }}
            >
              清空
            </Button>
            <Button size="sm" variant="quiet" onClick={onClose}>
              <Icon name="close" size={13} />
              关闭
            </Button>
          </div>
        </header>

        {tool === "pin" && (
          <div className="studio-v3-pin-bar">
            <span>点击画面落钉说明：</span>
            <input
              aria-label="批注钉说明文字"
              className="ui-input"
              value={pinDraftText}
              onChange={(e) => setPinDraftText(e.target.value)}
              placeholder="例如：把这盏灯改成暖黄色煤油灯"
            />
          </div>
        )}

        <div className="studio-v3-sketch-stage">
          <canvas
            ref={canvasRef}
            data-sketch-canvas="true"
            width={canvasSize.width}
            height={canvasSize.height}
            className="studio-v3-sketch-canvas"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
          />
        </div>

        {pins.length > 0 && (
          <ul className="studio-v3-pin-list" aria-label="已落钉批注列表">
            {pins.map((p, idx) => (
              <li key={idx} className="studio-v3-pin-chip">
                <strong>#{idx + 1}</strong>
                <span>
                  ({Math.round(p.x * 100)}%, {Math.round(p.y * 100)}%) {p.text}
                </span>
                <button
                  type="button"
                  aria-label={`移除批注 #${idx + 1}`}
                  onClick={() => setPins((prev) => prev.filter((_, i) => i !== idx))}
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}

        <footer className="studio-v3-sketch-foot">
          <span className="studio-v3-muted">
            保存后将合成视觉引导 PNG 入库 CAS，并同步写入精确百分比坐标说明
          </span>
          <Button variant="primary" disabled={saving} onClick={() => void handleSave()}>
            保存涂鸦与批注
          </Button>
        </footer>
      </div>
    </div>
  );
}
