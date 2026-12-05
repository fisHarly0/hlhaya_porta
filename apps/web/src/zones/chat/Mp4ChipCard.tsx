import { writePortaDragData } from "../../shared/drag-bus";

interface Mp4ChipCardProps {
  assetId: string;
  sha256: string;
  title: string;
  fps: number;
  durationSec: number;
  coverDataUrl?: string;
  videoDataUrl?: string;
  onOpenInStudio?: (assetId: string) => void;
  onNativeDragOut?: (assetId: string) => void;
}

export function Mp4ChipCard({
  assetId,
  sha256,
  title,
  fps,
  durationSec,
  coverDataUrl,
  videoDataUrl,
  onOpenInStudio,
  onNativeDragOut,
}: Mp4ChipCardProps) {
  return (
    <div
      className="mp4-chip-card"
      data-mp4-chip={assetId}
      draggable
      onDragStart={(e) => {
        writePortaDragData(e.dataTransfer, {
          kind: "studio-asset",
          assetId,
          sha256,
          mediaKind: "video",
          mimeType: "video/mp4",
          label: title,
        });
      }}
    >
      <div className="mp4-chip-preview">
        {videoDataUrl ? (
          <video
            src={videoDataUrl}
            poster={coverDataUrl}
            muted
            loop
            playsInline
            onMouseEnter={(e) => void e.currentTarget.play().catch(() => {})}
            onMouseLeave={(e) => {
              e.currentTarget.pause();
              e.currentTarget.currentTime = 0;
            }}
          />
        ) : coverDataUrl ? (
          <img src={coverDataUrl} alt={title} />
        ) : (
          <span className="mp4-chip-badge">MP4</span>
        )}
      </div>

      <div className="mp4-chip-info">
        <strong className="mp4-chip-title">{title}</strong>
        <span className="mp4-chip-meta">
          {fps}fps · {durationSec.toFixed(1)}s · CAS {assetId.slice(0, 8)}
        </span>
      </div>

      {onOpenInStudio && (
        <button
          type="button"
          className="canvas-mini-btn"
          onClick={() => onOpenInStudio(assetId)}
        >
          送入创作工坊
        </button>
      )}
      {onNativeDragOut && (
        <button
          type="button"
          className="canvas-mini-btn"
          draggable
          onDragStart={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onNativeDragOut(assetId);
          }}
          onClick={() => onNativeDragOut(assetId)}
        >
          拖出到系统
        </button>
      )}
    </div>
  );
}
