import { useRef, useState } from "react";
import type {
  StudioAsset,
  StudioChannel,
  StudioTimelineSpec,
  TimelineSubtitleMode,
  UnifiedPersona,
} from "@hlhaya-porta/contracts";
import { hasPortaDragPayload, readPortaDragData } from "../../../shared/drag-bus";
import type { StudioClient } from "../../../shared/studio-client";
import { Button, Tag } from "../../../ui";
import { blobToDataUrl } from "../tools/pixelCutTools";
import { TimelineTracksBar, findActiveCaption } from "./TimelineTracksBar";
import "../studio-timeline.css";

interface StoryShotDraft {
  id: string;
  title: string;
  prompt: string;
  firstFrameAssetId?: string;
  firstFrameSha256?: string;
  videoAssetId?: string;
}

interface TimelineWorkspaceProps {
  sid: string;
  api?: StudioClient;
  assets: StudioAsset[];
  channels: StudioChannel[];
  personas: UnifiedPersona[];
  mediaUrls: Record<string, string>;
  onRefreshAssets: () => Promise<void> | void;
  onStatusBanner: (msg: string) => void;
}

export function TimelineWorkspace({
  sid,
  api,
  assets,
  channels,
  personas,
  mediaUrls,
  onRefreshAssets,
  onStatusBanner,
}: TimelineWorkspaceProps) {
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const [shots, setShots] = useState<StoryShotDraft[]>(() => [
    { id: "shot-1", title: "分镜 1", prompt: "" },
    { id: "shot-2", title: "分镜 2", prompt: "" },
  ]);
  const [timeline, setTimeline] = useState<StudioTimelineSpec>(() => ({
    videoClips: [],
    audioClips: [],
    captions: [
      { id: "cap-1", startSec: 0, endSec: 2, speaker: "", text: "第一镜开场台词" },
      { id: "cap-2", startSec: 2, endSec: 4, speaker: "", text: "第二镜承接台词" },
    ],
  }));
  const [playheadSec, setPlayheadSec] = useState(0);
  const [subtitleMode, setSubtitleMode] = useState<TimelineSubtitleMode>("soft_mov_text");
  const [busyShotId, setBusyShotId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [lastExportResult, setLastExportResult] = useState<{
    videoAssetId: string;
    srtText: string;
    durationSec: number;
    encoderUsed: string;
  } | null>(null);

  const videoChannels = channels.filter((c) => c.kind === "video");
  const imageChannels = channels.filter((c) => c.kind === "image");

  const updateShot = (id: string, patch: Partial<StoryShotDraft>) => {
    setShots((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const addShot = () => {
    setShots((prev) => [
      ...prev,
      { id: `shot-${prev.length + 1}-${Date.now().toString(36)}`, title: `分镜 ${prev.length + 1}`, prompt: "" },
    ]);
  };

  const pushAssetToTimeline = (asset: StudioAsset, label?: string) => {
    if (asset.kind === "audio") {
      setTimeline((prev) => ({
        ...prev,
        audioClips: [
          ...prev.audioClips,
          {
            id: `ac-${Date.now().toString(36)}-${prev.audioClips.length + 1}`,
            assetId: asset.id,
            timelineStartSec: 0,
            trimStartSec: 0,
            durationSec: 3,
            gainDb: 0,
            label: label ?? "配音轨",
          },
        ],
      }));
      return;
    }
    const rawDur =
      typeof asset.recipe?.rawParams?.durationSec === "number"
        ? asset.recipe.rawParams.durationSec
        : asset.kind === "image"
          ? 3
          : 2;
    setTimeline((prev) => ({
      ...prev,
      videoClips: [
        ...prev.videoClips,
        {
          id: `vc-${Date.now().toString(36)}-${prev.videoClips.length + 1}`,
          assetId: asset.id,
          kind: asset.kind === "image" ? "image" : "video",
          trimStartSec: 0,
          trimEndSec: rawDur,
          durationSec: rawDur,
          label: label ?? (asset.kind === "image" ? "静态图" : "分镜视频"),
        },
      ],
    }));
  };

  const handleGenerateShot = async (shot: StoryShotDraft) => {
    if (!api || !sid) return;
    const vChan = videoChannels[0];
    if (!vChan) {
      onStatusBanner("当前尚未配置可用的视频生成渠道");
      return;
    }
    setBusyShotId(shot.id);
    try {
      const explicitRefs =
        shot.firstFrameAssetId && shot.firstFrameSha256
          ? [
              {
                assetId: shot.firstFrameAssetId,
                role: "first_frame" as const,
                expectedSha256: shot.firstFrameSha256,
              },
            ]
          : [];
      const compiled = await api.omniCompile({
        sessionId: sid,
        rawPrompt: shot.prompt || shot.title,
        mediaKind: "video",
        explicitRefs,
        maxRefs: vChan.driver === "comfyui-local" ? 8 : 2,
      });
      let refs = compiled.references;
      if (refs.length === 0) {
        // 视频驱动要求至少提供首帧：自动选用当前工作区首张图像或先生成首帧锚点图
        const fallbackImg = assets.find((a) => a.kind === "image");
        if (fallbackImg) {
          refs = [{ assetId: fallbackImg.id, role: "first_frame", expectedSha256: fallbackImg.sha256 }];
        } else if (imageChannels[0]) {
          const imgReq = {
            sessionId: sid,
            requestId: crypto.randomUUID(),
            kind: "image" as const,
            channelId: imageChannels[0].channelId,
            model: imageChannels[0].models[0] ?? "default",
            prompt: compiled.rewrittenPrompt,
            workflowTemplateId: imageChannels[0].workflowTemplateIds[0],
            references: [],
          };
          const preImg = await api.preview(imgReq);
          let imgJob = await api.submit(imgReq, preImg.confirmation);
          for (let i = 0; i < 30 && (imgJob.status === "queued" || imgJob.status === "submitting" || imgJob.status === "running"); i++) {
            await new Promise((r) => setTimeout(r, 120));
            imgJob = await api.action(sid, imgJob.id, { kind: "query" });
          }
          if (imgJob.assets[0]) {
            refs = [
              {
                assetId: imgJob.assets[0].id,
                role: "first_frame",
                expectedSha256: imgJob.assets[0].sha256,
              },
            ];
          }
        }
      }

      const req = {
        sessionId: sid,
        requestId: crypto.randomUUID(),
        kind: "video" as const,
        channelId: vChan.channelId,
        model: vChan.models[0] ?? "default",
        prompt: compiled.rewrittenPrompt,
        workflowTemplateId: vChan.workflowTemplateIds[0],
        references: refs,
      };
      const pre = await api.preview(req);
      let job = await api.submit(req, pre.confirmation);
      for (
        let i = 0;
        i < 50 && (job.status === "queued" || job.status === "submitting" || job.status === "running");
        i++
      ) {
        await new Promise((r) => setTimeout(r, 120));
        job = await api.action(sid, job.id, { kind: "query" });
      }
      await onRefreshAssets();
      const outVideo = job.assets[0];
      if (outVideo) {
        updateShot(shot.id, { videoAssetId: outVideo.id });
        pushAssetToTimeline(outVideo, shot.title);
        onStatusBanner(`${shot.title} 已生成并挂入画面轨`);
      } else {
        onStatusBanner(`${shot.title} 任务状态：${job.status}`);
      }
    } catch (e) {
      onStatusBanner(`${shot.title} 生成失败：${String(e)}`);
    } finally {
      setBusyShotId(null);
    }
  };

  const handleTailLinkToNext = async (shotIdx: number) => {
    const cur = shots[shotIdx];
    if (!api || !sid || !cur?.videoAssetId) return;
    setBusyShotId(cur.id);
    try {
      const linked = await api.extractTailFrame({ sessionId: sid, videoAssetId: cur.videoAssetId });
      await onRefreshAssets();
      setShots((prev) => {
        const copy = [...prev];
        if (!copy[shotIdx + 1]) {
          copy.push({
            id: `shot-${copy.length + 1}-${Date.now().toString(36)}`,
            title: `分镜 ${copy.length + 1}`,
            prompt: "",
          });
        }
        copy[shotIdx + 1] = {
          ...copy[shotIdx + 1]!,
          firstFrameAssetId: linked.frameAssetId,
          firstFrameSha256: linked.frameSha256,
        };
        return copy;
      });
      onStatusBanner(`已提取 ${cur.title} 高清尾帧并回填至下一镜首帧槽`);
    } catch (e) {
      onStatusBanner(`提取尾帧失败：${String(e)}`);
    } finally {
      setBusyShotId(null);
    }
  };

  const handleAudioFileUpload = async (file: File) => {
    if (!api || !sid) return;
    try {
      const dataUrl = await blobToDataUrl(file);
      const mime =
        file.type === "audio/mpeg" || file.name.toLowerCase().endsWith(".mp3")
          ? "audio/mpeg"
          : file.type === "audio/ogg" || file.name.toLowerCase().endsWith(".ogg")
            ? "audio/ogg"
            : "audio/wav";
      const saved = await api.ingestAudio({
        sessionId: sid,
        mimeType: mime,
        bytesBase64: dataUrl,
        label: file.name,
      });
      await onRefreshAssets();
      pushAssetToTimeline(saved, file.name);
      onStatusBanner(`已导入音频「${file.name}」并挂入配音轨`);
    } catch (e) {
      onStatusBanner(`音频导入失败：${String(e)}`);
    }
  };

  const handleRenderMp4 = async () => {
    if (!api || !sid) return;
    if (timeline.videoClips.length === 0) {
      onStatusBanner("请先将至少一段视频或分镜图加入画面轨");
      return;
    }
    setExporting(true);
    try {
      const res = await api.renderTimeline({
        sessionId: sid,
        width: 640,
        height: 360,
        fps: 24,
        subtitleMode,
        timeline,
      });
      await onRefreshAssets();
      setLastExportResult({
        videoAssetId: res.videoAssetId,
        srtText: res.srtText,
        durationSec: res.durationSec,
        encoderUsed: res.encoderUsed,
      });
      onStatusBanner(
        `合片导出成功（${res.durationSec.toFixed(2)}s · 编码器 ${res.encoderUsed}），已存入 CAS`,
      );
    } catch (e) {
      onStatusBanner(`合片导出失败：${String(e)}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      className="timeline-workspace"
      data-studio-timeline="true"
      onDragOver={(e) => { if (hasPortaDragPayload(e.dataTransfer)) { e.preventDefault(); e.stopPropagation(); } }}
      onDrop={(e) => {
        if (!hasPortaDragPayload(e.dataTransfer)) return;
        e.preventDefault(); e.stopPropagation();
        const f = e.dataTransfer.files?.[0];
        if (f && (f.type.startsWith("audio/") || /\.(wav|mp3|ogg)$/i.test(f.name))) { void handleAudioFileUpload(f); return; }
        const ent = readPortaDragData(e.dataTransfer);
        if (ent?.kind === "studio-asset") {
          const hit = assets.find((a) => a.id === ent.assetId);
          if (hit) pushAssetToTimeline(hit, ent.label);
          else if (api && sid) void api.asset(sid, ent.assetId).then((a) => { void onRefreshAssets(); pushAssetToTimeline(a, ent.label); }).catch(() => {});
        }
      }}
    >
      <header className="timeline-top-actions">
        <div className="studio-v3-pills">
          <Tag tone="neutral">漫剧分镜与三轨合片台</Tag>
          <Button size="sm" variant="quiet" onClick={addShot}>
            新增分镜卡
          </Button>
          <input
            ref={audioInputRef}
            type="file"
            accept=".wav,.mp3,.ogg,audio/wav,audio/mpeg,audio/ogg"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void handleAudioFileUpload(f);
            }}
          />
          <Button size="sm" variant="quiet" onClick={() => audioInputRef.current?.click()}>
            导入配音音频
          </Button>
        </div>

        <div className="studio-v3-pills">
          <select
            aria-label="字幕封装模式"
            className="ui-select"
            value={subtitleMode}
            onChange={(e) => setSubtitleMode(e.target.value as TimelineSubtitleMode)}
          >
            <option value="soft_mov_text">内封软字幕流 (mov_text)</option>
            <option value="hard_burn_in">烧录硬字幕进画面 (libass)</option>
            <option value="external_srt_only">仅输出外挂 .srt</option>
          </select>
          <Button
            size="sm"
            variant="primary"
            disabled={exporting || timeline.videoClips.length === 0}
            onClick={() => void handleRenderMp4()}
          >
            {exporting ? "正在合片..." : "合片导出 MP4"}
          </Button>
        </div>
      </header>

      {/* 上半区：左侧分镜序列 + 右侧 16:9 实时预监窗 */}
      <div className="timeline-upper-grid">
        <div className="timeline-shots-strip">
          {shots.map((shot, idx) => {
            const ffUrl = shot.firstFrameAssetId ? mediaUrls[shot.firstFrameAssetId] : undefined;
            return (
              <article key={shot.id} data-story-shot={shot.id} className="timeline-shot-card">
                <div className="timeline-shot-head">
                  <strong>{shot.title}</strong>
                  {shot.videoAssetId && <Tag tone="ok">已出片</Tag>}
                </div>

                <div
                  className="timeline-shot-ff"
                  data-shot-first-frame={shot.firstFrameAssetId ?? ""}
                  onDragOver={(e) => {
                    if (hasPortaDragPayload(e.dataTransfer)) {
                      e.preventDefault();
                      e.stopPropagation();
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const ent = readPortaDragData(e.dataTransfer);
                    if (ent?.kind === "studio-asset" && ent.mediaKind === "image") {
                      updateShot(shot.id, { firstFrameAssetId: ent.assetId, firstFrameSha256: ent.sha256 });
                    }
                  }}
                >
                  {ffUrl ? (
                    <img src={ffUrl} alt={`${shot.title} 首帧锚点`} />
                  ) : (
                    <span>
                      {shot.firstFrameAssetId
                        ? `首帧已绑定 (${shot.firstFrameAssetId.slice(0, 8)})`
                        : "首帧槽（可用 @角色 自动锚定或由上一镜尾帧续接）"}
                    </span>
                  )}
                </div>

                <textarea
                  aria-label={`${shot.title} 提示词`}
                  className="studio-cast-textarea"
                  rows={2}
                  placeholder={`输入镜头描述，支持点名如 ${personas[0] ? `@${personas[0].characterName || personas[0].name}` : "@角色名"}`}
                  value={shot.prompt}
                  onChange={(e) => updateShot(shot.id, { prompt: e.target.value })}
                />

                <div className="studio-v3-pills">
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={busyShotId === shot.id}
                    onClick={() => void handleGenerateShot(shot)}
                  >
                    {busyShotId === shot.id ? "执行中..." : "生成本镜视频"}
                  </Button>
                  {shot.videoAssetId && (
                    <Button
                      size="sm"
                      variant="quiet"
                      disabled={busyShotId === shot.id}
                      onClick={() => void handleTailLinkToNext(idx)}
                    >
                      取尾帧续接下一镜
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>

        {(() => {
          const activeCap = findActiveCaption(timeline.captions, playheadSec);
          let cursor = 0;
          let activeClip: typeof timeline.videoClips[number] | undefined = timeline.videoClips.at(-1);
          for (const c of timeline.videoClips) {
            const dur =
              c.kind === "image"
                ? Math.max(0.5, c.durationSec || 3)
                : Math.max(0.2, (c.trimEndSec > c.trimStartSec ? c.trimEndSec - c.trimStartSec : c.durationSec) || 2);
            if (playheadSec >= cursor && playheadSec <= cursor + dur) {
              activeClip = c;
              break;
            }
            cursor += dur;
          }
          const stageUrl = activeClip ? mediaUrls[activeClip.assetId] : undefined;
          return (
            <section className="timeline-preview-stage" data-timeline-preview-stage="true" aria-label="时间线实时预监窗">
              <div className="timeline-preview-frame">
                {stageUrl ? (
                  activeClip?.kind === "video" ? (
                    <video src={stageUrl} muted playsInline />
                  ) : (
                    <img src={stageUrl} alt={activeClip?.label ?? "当前分镜预监"} />
                  )
                ) : (
                  <span className="timeline-lane-placeholder">
                    {activeClip ? `分镜 ${activeClip.label || activeClip.assetId.slice(0, 8)} @ ${playheadSec.toFixed(1)}s` : "入轨分镜后支持标尺拖拽与实时字幕预监"}
                  </span>
                )}
                {activeCap && (
                  <div className="timeline-caption-overlay" data-timeline-caption-overlay="true">
                    {activeCap.speaker ? `${activeCap.speaker}：` : ""}
                    {activeCap.text}
                  </div>
                )}
              </div>
            </section>
          );
        })()}
      </div>

      {/* 工作区已有媒体快捷入轨栏 */}
      {assets.length > 0 && (
        <div className="timeline-asset-shelf" aria-label="工作区资产快捷入轨栏">
          <span className="timeline-shelf-label">快捷入轨：</span>
          {assets.slice(0, 12).map((a, i) => (
            <button
              key={a.id}
              type="button"
              data-shelf-asset={a.id}
              className="canvas-mini-btn"
              onClick={() => pushAssetToTimeline(a, `${a.kind} #${i + 1}`)}
            >
              + {a.kind === "video" ? "视频" : a.kind === "audio" ? "音频" : "图片"} #{i + 1} (
              {a.id.slice(0, 6)})
            </button>
          ))}
        </div>
      )}

      <TimelineTracksBar
        timeline={timeline}
        playheadSec={playheadSec}
        onPlayheadChange={setPlayheadSec}
        onChange={setTimeline}
      />

      {lastExportResult && (
        <footer className="timeline-export-receipt" data-timeline-export-receipt={lastExportResult.videoAssetId}>
          <div>
            <strong>最近成片：</strong>
            <span>
              CAS 资产 {lastExportResult.videoAssetId} · 时长 {lastExportResult.durationSec.toFixed(2)}s ·
              编码器 {lastExportResult.encoderUsed}
            </span>
          </div>
          {lastExportResult.srtText && (
            <pre className="timeline-srt-preview" data-timeline-srt-preview="true">
              {lastExportResult.srtText}
            </pre>
          )}
        </footer>
      )}
    </div>
  );
}
