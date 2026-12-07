import { Suspense, lazy, useEffect, useMemo, useRef, useState } from "react";
import type { StudioSubView } from "@hlhaya-porta/contracts";
import { ZoneErrorBoundary } from "../../shared/ZoneErrorBoundary";
import type { DaemonConnectionConfig } from "../../shared/daemon-client";
import { hasPortaDragPayload } from "../../shared/drag-bus";
import { studioClient } from "../../shared/studio-client";
import { Button, Icon, Tag } from "../../ui";
import { CastSidebarDrawer } from "./cast/CastSidebarDrawer";
import { useStudioCastAndMediaUrls } from "./cast/useStudioCastAndMediaUrls";
import { GalleryMasonry } from "./gallery/GalleryMasonry";
import { StudioFloatingComposer } from "./gallery/StudioFloatingComposer";
import {
  remapImageMentionsForOrder,
  stripImageMentionMarkers,
  upsertImageCommentMention,
} from "./gallery/promptImageMentions";
import { useStudioIngest } from "./useStudioIngest";
import "./studio-v3.css";
import "./studio-timeline.css";

const LiveStudio = lazy(() =>
  import("../studios/LiveStudio").then((m) => ({ default: m.LiveStudio })),
);
const InfiniteCanvasView = lazy(() =>
  import("./canvas/InfiniteCanvasView").then((m) => ({ default: m.InfiniteCanvasView })),
);
const TimelineWorkspace = lazy(() =>
  import("./timeline/TimelineWorkspace").then((m) => ({ default: m.TimelineWorkspace })),
);
const SketchAnnotateModal = lazy(() =>
  import("./tools/SketchAnnotateModal").then((m) => ({ default: m.SketchAnnotateModal })),
);

const SubViewFallback = (
  <div className="porta-zone-loading" role="status" aria-live="polite">
    加载创作子视图…
  </div>
);

interface StudioZoneProps {
  conn: DaemonConnectionConfig;
  activeSessionId: string;
  selectSession: (id: string) => void;
  initialSubView?: StudioSubView;
  initialMediaKind?: "image" | "video";
  firstFrameAssetId?: string;
  presetPrompt?: string;
}

export function StudioZone({
  conn,
  activeSessionId,
  selectSession,
  initialSubView = "gallery",
  initialMediaKind = "image",
  firstFrameAssetId,
  presetPrompt,
}: StudioZoneProps) {
  const api = useMemo(() => (conn.mode === "mock" ? undefined : studioClient(conn)), [conn]);
  const recipeInputRef = useRef<HTMLInputElement | null>(null);

  const [subView, setSubView] = useState<StudioSubView>(initialSubView);
  const [reconcileKind, setReconcileKind] = useState<"image" | "video">(initialMediaKind);
  const [mediaKind, setMediaKind] = useState<"image" | "video">(initialMediaKind);
  const [channelId, setChannelId] = useState("");
  const [model, setModel] = useState("");
  const [batchCount, setBatchCount] = useState(1);
  const [aspectRatio, setAspectRatio] = useState("1:1");
  const [rawPrompt, setRawPrompt] = useState(presetPrompt ?? "");
  const [sketchTargetIdx, setSketchTargetIdx] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    setSubView(initialSubView);
  }, [initialSubView]);

  useEffect(() => {
    setMediaKind(initialMediaKind);
    setReconcileKind(initialMediaKind);
  }, [initialMediaKind]);

  useEffect(() => {
    if (mediaKind === "image" && (aspectRatio === "16:9" || aspectRatio === "9:16")) {
      setAspectRatio("1:1");
    }
  }, [aspectRatio, mediaKind]);

  useEffect(() => {
    if (firstFrameAssetId) setReconcileKind("video");
  }, [firstFrameAssetId]);

  useEffect(() => {
    if (presetPrompt) setRawPrompt(presetPrompt);
  }, [presetPrompt]);

  const {
    sid,
    sessions,
    catalog,
    filteredChannels,
    assets,
    setAssets,
    refreshAssets,
    mockDataUrls,
    setMockDataUrls,
    refImages,
    setRefImages,
    appendRefAsset,
    comfyWorkflow,
    comfyFields,
    comfyValues,
    setComfyValues,
    comfyPreflight,
    banner,
    setBanner,
    submitting,
    handleIngestFiles,
    handleZoneDrop,
    handleSubmitQuickCreate,
  } = useStudioIngest({
    conn,
    api,
    activeSessionId,
    mediaKind,
    setMediaKind,
    firstFrameAssetId,
    rawPrompt,
    setRawPrompt,
    channelId,
    setChannelId,
    model,
    setModel,
    batchCount,
    aspectRatio,
    reloadTick,
  });

  const handleFreeComfyVram = async () => {
    if (!api || !sid) return;
    const comfyCh = catalog.find((c) => c.driver === "comfyui-local");
    if (!comfyCh) {
      setBanner("当前未配置本地 ComfyUI 通道");
      return;
    }
    try {
      await api.comfyFree({
        sessionId: sid,
        channelId: comfyCh.channelId,
        unloadModels: true,
        freeMemory: true,
      });
      setBanner("已通知 ComfyUI 卸载驻留模型并释放显存");
    } catch (e) {
      setBanner(`释放显存失败：${String(e)}`);
    }
  };

  const sketchTarget = sketchTargetIdx !== null ? refImages[sketchTargetIdx] : undefined;
  const cast = useStudioCastAndMediaUrls(api, sid, assets, setBanner);

  return (
    <section
      aria-label="创作工坊"
      className={`studio-v3 ${dragOver ? "is-drag-over" : ""}`}
      onDragEnter={(e) => {
        if (hasPortaDragPayload(e.dataTransfer)) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragOver={(e) => {
        if (hasPortaDragPayload(e.dataTransfer)) e.preventDefault();
      }}
      onDragLeave={(e) => {
        const next = e.relatedTarget as Node | null;
        if (!next || !e.currentTarget.contains(next)) setDragOver(false);
      }}
      onDrop={(e) => handleZoneDrop(e, () => setDragOver(false))}
    >
      <header className="studio-v3-topbar">
        <div className="studio-v3-topbar-left">
          {conn.mode !== "mock" && (
            <select
              aria-label="创作工坊会话"
              className="ui-select"
              value={sid}
              onChange={(e) => selectSession(e.target.value)}
            >
              {sessions.length === 0 && <option value="">尚未绑定工作区</option>}
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title} · {s.workspacePath}
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="studio-v3-seg" role="tablist" aria-label="创作工坊主视图">
          {(
            [
              ["gallery", "画廊"],
              ["canvas", "无限画布"],
              ["timeline", "分镜时间线"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={subView === id}
              className={`studio-v3-seg-btn ${subView === id ? "is-active" : ""}`}
              onClick={() => setSubView(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="studio-v3-topbar-right">
          <input
            ref={recipeInputRef}
            type="file"
            accept="image/png,.json"
            hidden
            onChange={(e) => {
              if (e.target.files?.length) void handleIngestFiles(e.target.files);
              e.target.value = "";
            }}
          />
          <Button size="sm" variant="quiet" onClick={() => recipeInputRef.current?.click()}>
            导入配方/PNG
          </Button>
          <Button size="sm" variant="quiet" onClick={() => void handleFreeComfyVram()}>
            释放显存
          </Button>
          <Button
            size="sm"
            variant={subView === "reconcile" ? "primary" : "quiet"}
            onClick={() => setSubView((v) => (v === "reconcile" ? "gallery" : "reconcile"))}
          >
            任务队列与对账
          </Button>
        </div>
      </header>

      {banner && (
        <div className="studio-v3-banner" role="status">
          <span>{banner}</span>
          <div className="studio-v3-pills">
            {comfyWorkflow && api && sid && (
              <Button
                size="sm"
                variant="quiet"
                onClick={() => {
                  void api
                    .comfySaveRecipe({
                      sessionId: sid,
                      name: `PNG 反解配方 ${new Date().toLocaleTimeString()}`,
                      workflow: comfyWorkflow,
                    })
                    .then(() => setBanner("已将该 ComfyUI 工作流保存至工作区配方库"));
                }}
              >
                存为配方
              </Button>
            )}
            <Button size="sm" variant="quiet" onClick={() => setBanner("")}>
              <Icon name="close" size={12} />
            </Button>
          </div>
        </div>
      )}

      {subView === "reconcile" ? (
        <div className="studio-v3-reconcile-wrap" data-studio-reconcile="true">
          <div className="studio-v3-pills" style={{ marginBottom: 8 }}>
            <Tag tone="neutral">确定性血缘对账与传统配方舱</Tag>
            <Button
              size="sm"
              variant={reconcileKind === "image" ? "primary" : "quiet"}
              onClick={() => setReconcileKind("image")}
            >
              图像工作台
            </Button>
            <Button
              size="sm"
              variant={reconcileKind === "video" ? "primary" : "quiet"}
              onClick={() => setReconcileKind("video")}
            >
              视频工作台
            </Button>
            <Button size="sm" variant="quiet" onClick={() => setReloadTick((n) => n + 1)}>
              刷新状态
            </Button>
          </div>
          {conn.mode !== "mock" && (
            <ZoneErrorBoundary zoneName="创作任务队列">
              <Suspense fallback={SubViewFallback}>
                <LiveStudio
                  key={`${conn.mode}-${conn.baseUrl}-${reconcileKind}`}
                  kind={reconcileKind}
                  conn={conn}
                  activeSessionId={activeSessionId}
                  selectSession={selectSession}
                  firstFrame={reconcileKind === "video" ? firstFrameAssetId : undefined}
                  presetPrompt={reconcileKind === "video" ? presetPrompt : undefined}
                />
              </Suspense>
            </ZoneErrorBoundary>
          )}
        </div>
      ) : (
        <div className="studio-v3-body-row">
          <CastSidebarDrawer
            open={cast.castOpen}
            personas={cast.personas}
            assets={assets}
            mediaUrls={cast.mediaUrls}
            onToggleOpen={() => cast.setCastOpen((v) => !v)}
            onSavePersona={cast.handleSavePersona}
            onDeletePersona={cast.handleDeletePersona}
            onInsertMention={(tok) => setRawPrompt((prev) => (prev ? `${prev} ${tok}` : tok))}
          />
          <div className="studio-v3-main-col">
            {subView === "canvas" ? (
              <ZoneErrorBoundary zoneName="无限画布">
                <Suspense fallback={SubViewFallback}>
                  <InfiniteCanvasView
                    key={sid || "local"}
                    conn={conn}
                    api={api}
                    sid={sid}
                    assets={assets}
                    channels={catalog}
                    onRefreshAssets={refreshAssets}
                    onStatusBanner={setBanner}
                  />
                </Suspense>
              </ZoneErrorBoundary>
            ) : subView === "timeline" ? (
              <ZoneErrorBoundary zoneName="分镜时间线">
                <Suspense fallback={SubViewFallback}>
                  <TimelineWorkspace
                    key={sid || "local"}
                    sid={sid}
                    api={api}
                    assets={assets}
                    channels={catalog}
                    personas={cast.personas}
                    mediaUrls={cast.mediaUrls}
                    onRefreshAssets={refreshAssets}
                    onStatusBanner={setBanner}
                  />
                </Suspense>
              </ZoneErrorBoundary>
            ) : (
              <>
                <div className="studio-v3-stage">
                  <GalleryMasonry
                    sid={sid}
                    assets={assets}
                    api={api}
                    mockDataUrls={mockDataUrls}
                    onMountRef={(asset, dataUrl) => {
                      appendRefAsset({
                        id: asset.id,
                        assetId: asset.id,
                        sha256: asset.sha256,
                        dataUrl,
                      });
                      setBanner(`已将作品挂载为 @图${Math.min(16, refImages.length + 1)}`);
                    }}
                    onSendVideoFirstFrame={(asset, dataUrl) => {
                      setMediaKind("video");
                      const nextRefs = [
                        {
                          id: asset.id,
                          assetId: asset.id,
                          sha256: asset.sha256,
                          dataUrl,
                          role: "first_frame" as const,
                        },
                        ...refImages.filter((p) => p.id !== asset.id),
                      ].slice(0, 16);
                      setRawPrompt((prev) => remapImageMentionsForOrder(prev, refImages, nextRefs));
                      setRefImages(nextRefs);
                      setBanner("已切换至视频模式并挂载为首帧参考 (@图1)");
                    }}
                    onSaveDerivedPng={async (parentAsset, pngDataUrl, note) => {
                      if (api && sid) {
                        const created = await api.uploadMask({
                          sessionId: sid,
                          parentAssetId: parentAsset.id,
                          bytesBase64: pngDataUrl,
                        });
                        setAssets((prev) => [created, ...prev.filter((a) => a.id !== created.id)]);
                      } else {
                        const derivedId = `${parentAsset.id}-derived-${Date.now()}`;
                        setMockDataUrls((prev) => ({ ...prev, [derivedId]: pngDataUrl }));
                        setAssets((prev) => [
                          {
                            ...parentAsset,
                            id: derivedId,
                            parentRefs: [
                              {
                                assetId: parentAsset.id,
                                role: "style_ref",
                                expectedSha256: parentAsset.sha256,
                              },
                            ],
                            createdAt: new Date().toISOString(),
                          },
                          ...prev,
                        ]);
                      }
                      if (note) setBanner(note);
                    }}
                    onNativeDragOut={async (asset) => {
                      if (!api || !sid) return;
                      const res = await api.startAssetDrag(sid, asset.id);
                      if (res.started) setBanner("已触发系统级原生文件拖出");
                    }}
                  />
                </div>

                <StudioFloatingComposer
                  mediaKind={mediaKind}
                  onMediaKindChange={setMediaKind}
                  channels={filteredChannels}
                  channelId={channelId}
                  onChannelChange={setChannelId}
                  model={model}
                  onModelChange={setModel}
                  batchCount={batchCount}
                  onBatchCountChange={setBatchCount}
                  aspectRatio={aspectRatio}
                  onAspectRatioChange={setAspectRatio}
                  rawPrompt={rawPrompt}
                  onRawPromptChange={setRawPrompt}
                  refImages={refImages}
                  onRefImagesChange={setRefImages}
                  onOpenSketchForIndex={(idx) => setSketchTargetIdx(idx)}
                  onPickLocalRefFiles={(files) => void handleIngestFiles(files)}
                  comfyFields={comfyFields}
                  comfyValues={comfyValues}
                  onComfyValueChange={(k, v) => setComfyValues((prev) => ({ ...prev, [k]: v }))}
                  comfyPreflight={comfyPreflight}
                  submitting={submitting}
                  onSubmit={() => void handleSubmitQuickCreate()}
                />
              </>
            )}
          </div>
        </div>
      )}

      {sketchTarget && sketchTargetIdx !== null && (
        <ZoneErrorBoundary zoneName="涂鸦批注画板">
          <Suspense fallback={null}>
            <SketchAnnotateModal
              open={true}
              imageSrc={sketchTarget.dataUrl}
              initialPins={sketchTarget.comments}
              onClose={() => setSketchTargetIdx(null)}
              onSave={async ({ compositeDataUrl, pins }) => {
                const idx = sketchTargetIdx;
                let updatedAssetId = sketchTarget.assetId;
                let updatedSha = sketchTarget.sha256;
                if (api && sid) {
                  const saved = await api.uploadMask({
                    sessionId: sid,
                    parentAssetId: sketchTarget.assetId,
                    bytesBase64: compositeDataUrl,
                  });
                  updatedAssetId = saved.id;
                  updatedSha = saved.sha256;
                  setAssets((prev) => [saved, ...prev.filter((a) => a.id !== saved.id)]);
                }
                setRefImages((prev) =>
                  prev.map((item, i) =>
                    i === idx
                      ? {
                          ...item,
                          assetId: updatedAssetId,
                          sha256: updatedSha,
                          dataUrl: compositeDataUrl,
                          comments: pins,
                        }
                      : item,
                  ),
                );
                setRawPrompt((prev) =>
                  upsertImageCommentMention(
                    prev,
                    idx,
                    pins,
                    stripImageMentionMarkers(prev).length,
                  ),
                );
                setBanner(
                  `已保存 @图${idx + 1} 涂鸦引导图${pins.length ? `与 ${pins.length} 处坐标批注` : ""}`,
                );
              }}
            />
          </Suspense>
        </ZoneErrorBoundary>
      )}
    </section>
  );
}
