import type {
  StudioTimelineSpec,
  TimelineAudioClip,
  TimelineCaptionItem,
  TimelineVideoClip,
} from "@hlhaya-porta/contracts";
import { Button } from "../../../ui";

interface TimelineTracksBarProps {
  timeline: StudioTimelineSpec;
  playheadSec: number;
  onPlayheadChange: (sec: number) => void;
  onChange: (next: StudioTimelineSpec) => void;
}

const PX_PER_SEC = 72;

export function findActiveCaption(
  captions: TimelineCaptionItem[],
  playheadSec: number,
): TimelineCaptionItem | undefined {
  return captions.find((c) => playheadSec >= c.startSec && playheadSec <= c.endSec);
}

export function pointerXToPlayheadSec(
  offsetX: number,
  totalSec: number,
  pxPerSec = PX_PER_SEC,
): number {
  const safeTotal = Math.max(0.1, totalSec);
  const raw = offsetX / Math.max(1, pxPerSec);
  return Number(Math.max(0, Math.min(safeTotal, raw)).toFixed(2));
}

export function computeTimelineTotalSec(spec: StudioTimelineSpec): number {
  const videoSum = spec.videoClips.reduce((acc, c) => {
    const dur =
      c.kind === "image"
        ? Math.max(0.5, c.durationSec || 3)
        : Math.max(0.2, (c.trimEndSec > c.trimStartSec ? c.trimEndSec - c.trimStartSec : c.durationSec) || 2);
    return acc + dur;
  }, 0);
  const audioEnd = spec.audioClips.reduce(
    (m, a) => Math.max(m, (a.timelineStartSec || 0) + (a.durationSec || 1)),
    0,
  );
  const capEnd = spec.captions.reduce((m, c) => Math.max(m, c.endSec || 0), 0);
  return Math.max(videoSum, audioEnd, capEnd, 1);
}

export function TimelineTracksBar({
  timeline,
  playheadSec,
  onPlayheadChange,
  onChange,
}: TimelineTracksBarProps) {
  const totalSec = computeTimelineTotalSec(timeline);
  const rulerTicks = Array.from({ length: Math.ceil(totalSec) + 1 }, (_, i) => i);

  const updateVideoClip = (id: string, patch: Partial<TimelineVideoClip>) => {
    onChange({
      ...timeline,
      videoClips: timeline.videoClips.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  };

  const removeVideoClip = (id: string) => {
    onChange({
      ...timeline,
      videoClips: timeline.videoClips.filter((c) => c.id !== id),
    });
  };

  const updateAudioClip = (id: string, patch: Partial<TimelineAudioClip>) => {
    onChange({
      ...timeline,
      audioClips: timeline.audioClips.map((a) => (a.id === id ? { ...a, ...patch } : a)),
    });
  };

  const removeAudioClip = (id: string) => {
    onChange({
      ...timeline,
      audioClips: timeline.audioClips.filter((a) => a.id !== id),
    });
  };

  const updateCaption = (id: string, patch: Partial<TimelineCaptionItem>) => {
    onChange({
      ...timeline,
      captions: timeline.captions.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    });
  };

  const addCaption = () => {
    const lastEnd = timeline.captions.reduce((m, c) => Math.max(m, c.endSec), 0);
    const startSec = Number(lastEnd.toFixed(2));
    const endSec = Number(Math.min(Math.max(totalSec, startSec + 2), startSec + 2.5).toFixed(2));
    onChange({
      ...timeline,
      captions: [
        ...timeline.captions,
        {
          id: `cap-${Date.now().toString(36)}-${timeline.captions.length + 1}`,
          startSec,
          endSec: endSec > startSec ? endSec : startSec + 2,
          text: "新台词字幕",
        },
      ],
    });
  };

  const removeCaption = (id: string) => {
    onChange({
      ...timeline,
      captions: timeline.captions.filter((c) => c.id !== id),
    });
  };

  return (
    <section className="timeline-tracks-shell" data-timeline-tracks="true" aria-label="三轨分镜时间线">
      <header className="timeline-tracks-head">
        <div className="timeline-tracks-summary">
          <strong>底栏三轨时间线</strong>
          <span>
            总时长 {totalSec.toFixed(2)}s · 画面 {timeline.videoClips.length} 段 · 配音{" "}
            {timeline.audioClips.length} 段 · 字幕 {timeline.captions.length} 条
          </span>
        </div>
        <div className="studio-v3-pills">
          <label className="timeline-inline-num">
            <span>播放头(s)</span>
            <input
              aria-label="播放头秒数"
              type="number"
              step="0.1"
              min="0"
              max={totalSec}
              value={playheadSec}
              onChange={(e) => onPlayheadChange(Math.max(0, Number(e.target.value) || 0))}
            />
          </label>
          <Button size="sm" variant="quiet" onClick={addCaption}>
            添加台词字幕
          </Button>
        </div>
      </header>

      <div className="timeline-ruler-row">
        <div className="timeline-ruler-label">时间标尺</div>
        <div
          className="timeline-ruler"
          role="slider"
          tabIndex={0}
          aria-label="时间线播放头拖拽尺"
          aria-valuemin={0}
          aria-valuemax={Number(totalSec.toFixed(2))}
          aria-valuenow={Number(playheadSec.toFixed(2))}
          style={{ minWidth: Math.max(520, totalSec * PX_PER_SEC) }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            const rect = e.currentTarget.getBoundingClientRect();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            onPlayheadChange(pointerXToPlayheadSec(e.clientX - rect.left, totalSec));
          }}
          onPointerMove={(e) => {
            if (e.buttons !== 1) return;
            const rect = e.currentTarget.getBoundingClientRect();
            onPlayheadChange(pointerXToPlayheadSec(e.clientX - rect.left, totalSec));
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
              e.preventDefault();
              onPlayheadChange(Number(Math.max(0, playheadSec - 0.2).toFixed(2)));
            } else if (e.key === "ArrowRight" || e.key === "ArrowUp") {
              e.preventDefault();
              onPlayheadChange(Number(Math.min(totalSec, playheadSec + 0.2).toFixed(2)));
            }
          }}
        >
          {rulerTicks.map((sec) => (
            <span key={sec} className="timeline-tick" style={{ left: sec * PX_PER_SEC }}>
              {sec}s
            </span>
          ))}
          <div
            className="timeline-playhead"
            style={{ left: Math.min(totalSec, playheadSec) * PX_PER_SEC }}
          />
        </div>
      </div>

      {/* 轨道 1：画面轨 */}
      <div className="timeline-lane" data-track-kind="video">
        <div className="timeline-lane-label">1 · 画面轨</div>
        <div className="timeline-lane-items">
          {timeline.videoClips.length === 0 && (
            <span className="timeline-lane-placeholder">从上方分镜或资产池点击「入轨」添加视频或静态图</span>
          )}
          {timeline.videoClips.map((clip, idx) => {
            const effDur =
              clip.kind === "image"
                ? clip.durationSec
                : Math.max(0.2, clip.trimEndSec - clip.trimStartSec);
            return (
              <div
                key={clip.id}
                data-video-clip={clip.id}
                className="timeline-clip is-video"
                style={{ minWidth: Math.max(150, effDur * PX_PER_SEC) }}
              >
                <div className="timeline-clip-top">
                  <span>
                    #{idx + 1} {clip.label || (clip.kind === "image" ? "静态分镜" : "视频分镜")}
                  </span>
                  <button
                    type="button"
                    className="canvas-mini-btn"
                    onClick={() => removeVideoClip(clip.id)}
                  >
                    移除
                  </button>
                </div>
                {clip.kind === "image" ? (
                  <label className="timeline-inline-num">
                    <span>停留(s)</span>
                    <input
                      aria-label={`片段 ${idx + 1} 停留秒数`}
                      type="number"
                      step="0.5"
                      min="0.5"
                      max="30"
                      value={clip.durationSec}
                      onChange={(e) =>
                        updateVideoClip(clip.id, {
                          durationSec: Math.max(0.5, Number(e.target.value) || 3),
                        })
                      }
                    />
                  </label>
                ) : (
                  <div className="timeline-trim-row">
                    <label className="timeline-inline-num">
                      <span>入点</span>
                      <input
                        aria-label={`片段 ${idx + 1} 入点秒数`}
                        type="number"
                        step="0.1"
                        min="0"
                        value={clip.trimStartSec}
                        onChange={(e) => {
                          const start = Math.max(0, Number(e.target.value) || 0);
                          updateVideoClip(clip.id, {
                            trimStartSec: start,
                            trimEndSec: Math.max(start + 0.2, clip.trimEndSec),
                          });
                        }}
                      />
                    </label>
                    <label className="timeline-inline-num">
                      <span>出点</span>
                      <input
                        aria-label={`片段 ${idx + 1} 出点秒数`}
                        type="number"
                        step="0.1"
                        min="0.2"
                        value={clip.trimEndSec}
                        onChange={(e) => {
                          const end = Math.max(clip.trimStartSec + 0.2, Number(e.target.value) || 1);
                          updateVideoClip(clip.id, {
                            trimEndSec: end,
                            durationSec: Number((end - clip.trimStartSec).toFixed(2)),
                          });
                        }}
                      />
                    </label>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* 轨道 2：配音与音效轨 */}
      <div className="timeline-lane" data-track-kind="audio">
        <div className="timeline-lane-label">2 · 配音轨</div>
        <div className="timeline-lane-items">
          {timeline.audioClips.length === 0 && (
            <span className="timeline-lane-placeholder">无外部配音时合片自动生成静音立体声基准轨</span>
          )}
          {timeline.audioClips.map((ac, idx) => (
            <div key={ac.id} data-audio-clip={ac.id} className="timeline-clip is-audio">
              <div className="timeline-clip-top">
                <span>
                  配音 #{idx + 1} {ac.label || ac.assetId.slice(0, 8)}
                </span>
                <button
                  type="button"
                  className="canvas-mini-btn"
                  onClick={() => removeAudioClip(ac.id)}
                >
                  移除
                </button>
              </div>
              <div className="timeline-trim-row">
                <label className="timeline-inline-num">
                  <span>偏移(s)</span>
                  <input
                    aria-label={`配音 ${idx + 1} 起始偏移`}
                    type="number"
                    step="0.1"
                    min="0"
                    value={ac.timelineStartSec}
                    onChange={(e) =>
                      updateAudioClip(ac.id, {
                        timelineStartSec: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                  />
                </label>
                <label className="timeline-inline-num">
                  <span>增益(dB)</span>
                  <input
                    aria-label={`配音 ${idx + 1} 增益`}
                    type="number"
                    step="1"
                    min="-24"
                    max="12"
                    value={ac.gainDb}
                    onChange={(e) =>
                      updateAudioClip(ac.id, {
                        gainDb: Math.max(-24, Math.min(12, Number(e.target.value) || 0)),
                      })
                    }
                  />
                </label>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 轨道 3：SRT 台词字幕轨 */}
      <div className="timeline-lane" data-track-kind="caption">
        <div className="timeline-lane-label">3 · 字幕轨</div>
        <div className="timeline-lane-items">
          {timeline.captions.length === 0 && (
            <span className="timeline-lane-placeholder">点击右上角「添加台词字幕」同步输出 .srt 与软字幕流</span>
          )}
          {timeline.captions.map((cap, idx) => (
            <div key={cap.id} data-caption-item={cap.id} className="timeline-clip is-caption">
              <div className="timeline-trim-row">
                <input
                  aria-label={`字幕 ${idx + 1} 说话人`}
                  className="ui-input timeline-cap-speaker"
                  placeholder="角色"
                  value={cap.speaker ?? ""}
                  onChange={(e) => updateCaption(cap.id, { speaker: e.target.value })}
                />
                <input
                  aria-label={`字幕 ${idx + 1} 台词正文`}
                  className="ui-input timeline-cap-text"
                  value={cap.text}
                  onChange={(e) => updateCaption(cap.id, { text: e.target.value })}
                />
                <label className="timeline-inline-num">
                  <span>起</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="3599.8"
                    value={cap.startSec}
                    onChange={(e) =>
                      updateCaption(cap.id, {
                        startSec: Math.max(0, Math.min(3599.8, Number(e.target.value) || 0)),
                      })
                    }
                  />
                </label>
                <label className="timeline-inline-num">
                  <span>止</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0.2"
                    max="3600"
                    value={cap.endSec}
                    onChange={(e) =>
                      updateCaption(cap.id, {
                        endSec: Math.max(0.2, Math.min(3600, Number(e.target.value) || 1)),
                      })
                    }
                  />
                </label>
                <button
                  type="button"
                  className="canvas-mini-btn"
                  onClick={() => removeCaption(cap.id)}
                >
                  删
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
