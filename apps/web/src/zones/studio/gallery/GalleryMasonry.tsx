import { useEffect, useMemo, useRef, useState } from "react";
import type { StudioAsset } from "@hlhaya-porta/contracts";
import { writePortaDragData } from "../../../shared/drag-bus";
import type { StudioClient } from "../../../shared/studio-client";
import { Button, Icon, Tag } from "../../../ui";
import {
  blobToDataUrl,
  smartEdgeMatteToPng,
  splitGridImageToBlobs,
} from "../tools/pixelCutTools";

interface GalleryMasonryProps {
  sid: string;
  assets: StudioAsset[];
  api?: StudioClient;
  mockDataUrls?: Record<string, string>;
  onMountRef: (asset: StudioAsset, dataUrl: string) => void;
  onSendVideoFirstFrame: (asset: StudioAsset, dataUrl: string) => void;
  onSaveDerivedPng: (parentAsset: StudioAsset, pngDataUrl: string, note: string) => Promise<void>;
  onNativeDragOut: (asset: StudioAsset) => Promise<void>;
}

interface AssetGroup {
  rootId: string;
  versions: StudioAsset[];
}

function buildLineageGroups(assets: StudioAsset[]): AssetGroup[] {
  const byId = new Map(assets.map((a) => [a.id, a]));
  const rootOf = (a: StudioAsset): string => {
    const visited = new Set<string>();
    let curr: StudioAsset | undefined = a;
    while (curr && !visited.has(curr.id)) {
      visited.add(curr.id);
      const pId: string | undefined = curr.parentRefs[0]?.assetId;
      if (!pId || !byId.has(pId)) return curr.id;
      curr = byId.get(pId);
    }
    return a.id;
  };

  const map = new Map<string, StudioAsset[]>();
  for (const asset of assets) {
    const r = rootOf(asset);
    const list = map.get(r) ?? [];
    list.push(asset);
    map.set(r, list);
  }

  return [...map.entries()].map(([rootId, list]) => ({
    rootId,
    versions: [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
  }));
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("IMAGE_DECODE_FAILED"));
    img.src = src;
  });
}

export function GalleryMasonry({
  sid,
  assets,
  api,
  mockDataUrls = {},
  onMountRef,
  onSendVideoFirstFrame,
  onSaveDerivedPng,
  onNativeDragOut,
}: GalleryMasonryProps) {
  const groups = useMemo(() => buildLineageGroups(assets), [assets]);
  const [selectedVerIdx, setSelectedVerIdx] = useState<Record<string, number>>({});
  const [resolvedUrls, setResolvedUrls] = useState<Record<string, string>>({});
  const urlCacheRef = useRef<Map<string, string>>(new Map());
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const [lightboxAsset, setLightboxAsset] = useState<StudioAsset | null>(null);
  const [busyAssetId, setBusyAssetId] = useState<string | null>(null);
  const [visibleLimit, setVisibleLimit] = useState(48);
  const visibleGroups = useMemo(() => groups.slice(0, visibleLimit), [groups, visibleLimit]);

  useEffect(() => {
    const cache = urlCacheRef.current;
    const objUrls = objectUrlsRef.current;
    setResolvedUrls({});
    return () => {
      for (const u of objUrls) URL.revokeObjectURL(u);
      objUrls.clear();
      cache.clear();
    };
  }, [sid]);

  useEffect(() => {
    if (!api || !sid) return;
    const ctl = new AbortController();
    const targetAssets = visibleGroups.flatMap((g) => g.versions);

    for (const a of targetAssets) {
      if (mockDataUrls[a.id] || urlCacheRef.current.has(a.id)) continue;
      void api
        .bytes(sid, a, ctl.signal)
        .then(async (blob) => {
          if (ctl.signal.aborted || urlCacheRef.current.has(a.id)) return;
          let url: string;
          if (a.kind === "video" || a.kind === "audio") {
            url = URL.createObjectURL(blob);
            objectUrlsRef.current.add(url);
          } else {
            url = await blobToDataUrl(blob);
          }
          if (ctl.signal.aborted || urlCacheRef.current.has(a.id)) {
            if (a.kind === "video" || a.kind === "audio") {
              URL.revokeObjectURL(url);
              objectUrlsRef.current.delete(url);
            }
            return;
          }
          urlCacheRef.current.set(a.id, url);
          setResolvedUrls((prev) => ({ ...prev, [a.id]: url }));
        })
        .catch(() => {});
    }

    return () => {
      ctl.abort();
    };
  }, [api, mockDataUrls, sid, visibleGroups]);

  const urlFor = (asset: StudioAsset) => mockDataUrls[asset.id] ?? resolvedUrls[asset.id] ?? "";

  const handleMatteCutout = async (asset: StudioAsset) => {
    const src = urlFor(asset);
    if (!src || busyAssetId) return;
    setBusyAssetId(asset.id);
    try {
      const img = await loadImageElement(src);
      const blob = await smartEdgeMatteToPng(img, { tolerance: 40, edgeSensitivity: 42, featherRadius: 2 });
      const dataUrl = await blobToDataUrl(blob);
      await onSaveDerivedPng(asset, dataUrl, "一键连通域透明去底完成 · 智能边缘去白边");
    } finally {
      setBusyAssetId(null);
    }
  };

  const handleSplitGrid = async (asset: StudioAsset, rows: number, cols: number) => {
    const src = urlFor(asset);
    if (!src || busyAssetId) return;
    setBusyAssetId(asset.id);
    try {
      const img = await loadImageElement(src);
      const blobs = await splitGridImageToBlobs(img, rows, cols, 0);
      for (let i = 0; i < blobs.length; i++) {
        const dataUrl = await blobToDataUrl(blobs[i]!);
        await onSaveDerivedPng(
          asset,
          dataUrl,
          i === blobs.length - 1 ? `已完成 ${rows}×${cols} 宫格切图（共 ${blobs.length} 张）` : "",
        );
      }
    } finally {
      setBusyAssetId(null);
    }
  };

  if (groups.length === 0) {
    return (
      <div className="studio-empty-guide" data-gallery-empty="true">
        <div className="studio-empty-card">
          <h3>作品画廊尚无资产</h3>
          <p>
            在下方无框悬浮舱直接输入画面构想，或将任意参考图、ComfyUI 生成的 PNG 原图拖入此区域开始创作。
          </p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="studio-v3-masonry" data-gallery-masonry="true">
        {visibleGroups.map((group) => {
          const defaultIdx = group.versions.length - 1;
          const activeIdx = Math.min(
            group.versions.length - 1,
            selectedVerIdx[group.rootId] ?? defaultIdx,
          );
          const current = group.versions[activeIdx]!;
          const mediaUrl = urlFor(current);
          const isBusy = busyAssetId === current.id;

          return (
            <article
              key={group.rootId}
              className="studio-v3-card"
              data-gallery-card={current.id}
              draggable
              onDragStart={(e) => {
                writePortaDragData(e.dataTransfer, {
                  kind: "studio-asset",
                  assetId: current.id,
                  sessionId: sid,
                  mediaKind: current.kind,
                  sha256: current.sha256,
                  label: current.recipe?.prompt?.slice(0, 36) ?? current.id.slice(0, 8),
                  dataUrl: mediaUrl || undefined,
                });
              }}
            >
              <div className="studio-v3-card-media">
                {mediaUrl ? (
                  current.kind === "video" ? (
                    <video src={mediaUrl} controls muted loop playsInline />
                  ) : current.kind === "audio" ? (
                    <audio src={mediaUrl} controls preload="metadata" style={{ width: "100%" }} />
                  ) : (
                    <img src={mediaUrl} alt={current.recipe?.prompt ?? "创作资产"} loading="lazy" />
                  )
                ) : (
                  <span className="studio-v3-muted mono">sha256:{current.sha256.slice(0, 10)}</span>
                )}

                <div className="studio-v3-card-overlay">
                  {current.kind === "image" && mediaUrl && (
                    <>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={isBusy}
                        onClick={() => onMountRef(current, mediaUrl)}
                      >
                        加入参考
                      </Button>
                      <Button
                        size="sm"
                        variant="quiet"
                        disabled={isBusy}
                        onClick={() => onSendVideoFirstFrame(current, mediaUrl)}
                      >
                        设为首帧
                      </Button>
                      <Button
                        size="sm"
                        variant="quiet"
                        disabled={isBusy}
                        onClick={() => void handleMatteCutout(current)}
                      >
                        一键抠图
                      </Button>
                      <Button
                        size="sm"
                        variant="quiet"
                        disabled={isBusy}
                        onClick={() => void handleSplitGrid(current, 2, 2)}
                      >
                        2×2切图
                      </Button>
                      <Button
                        size="sm"
                        variant="quiet"
                        disabled={isBusy}
                        onClick={() => void handleSplitGrid(current, 3, 3)}
                      >
                        3×3切图
                      </Button>
                    </>
                  )}
                  <Button
                    size="sm"
                    variant="quiet"
                    draggable
                    data-native-drag-handle={current.id}
                    onDragStart={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      void onNativeDragOut(current);
                    }}
                    onClick={() => void onNativeDragOut(current)}
                  >
                    拖出到系统
                  </Button>
                  <Button size="sm" variant="quiet" onClick={() => setLightboxAsset(current)}>
                    检视配方
                  </Button>
                </div>
              </div>

              {group.versions.length > 1 && (
                <div className="studio-v3-version-strip" data-version-strip={group.rootId}>
                  <span>版本胶片条</span>
                  {group.versions.map((ver, vIdx) => (
                    <button
                      key={ver.id}
                      type="button"
                      className={`studio-v3-ver-pill ${vIdx === activeIdx ? "is-active" : ""}`}
                      onClick={() =>
                        setSelectedVerIdx((prev) => ({ ...prev, [group.rootId]: vIdx }))
                      }
                    >
                      v{vIdx + 1}
                    </button>
                  ))}
                </div>
              )}

              <div className="studio-v3-card-meta">
                <div className="studio-v3-card-prompt">
                  {current.recipe?.prompt ?? "外部导入或像素工具衍生资产"}
                </div>
                <div className="studio-v3-pills">
                  <Tag tone="neutral">
                    {current.kind === "video" ? "视频" : current.kind === "audio" ? "音频" : "图像"}
                  </Tag>
                  {current.recipe?.model && <Tag tone="info">{current.recipe.model}</Tag>}
                  {current.recipe?.snappedParamsNote && (
                    <Tag tone="warn">已防呆吸附</Tag>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      {groups.length > visibleLimit && (
        <div style={{ textAlign: "center", padding: "12px 0" }}>
          <Button size="sm" onClick={() => setVisibleLimit((n) => n + 48)}>
            加载更多作品 ({groups.length - visibleLimit})
          </Button>
        </div>
      )}

      {lightboxAsset && (
        <div
          className="studio-v3-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="作品配方与血缘灯箱"
          onClick={() => setLightboxAsset(null)}
        >
          <div className="studio-v3-sketch-dialog" onClick={(e) => e.stopPropagation()}>
            <header className="studio-v3-sketch-head">
              <strong>作品配方与确定性血缘</strong>
              <Button size="sm" variant="quiet" onClick={() => setLightboxAsset(null)}>
                <Icon name="close" size={13} />
                关闭
              </Button>
            </header>
            <div className="studio-v3-sketch-stage">
              {urlFor(lightboxAsset) &&
                (lightboxAsset.kind === "video" ? (
                  <video
                    src={urlFor(lightboxAsset)}
                    controls
                    autoPlay
                    loop
                    style={{ maxHeight: "52vh", maxWidth: "100%" }}
                  />
                ) : lightboxAsset.kind === "audio" ? (
                  <audio src={urlFor(lightboxAsset)} controls style={{ width: "100%" }} />
                ) : (
                  <img
                    src={urlFor(lightboxAsset)}
                    alt="灯箱预览"
                    style={{ maxHeight: "52vh", maxWidth: "100%", borderRadius: 8 }}
                  />
                ))}
            </div>
            <div className="studio-v3-card-meta mono">
              <div>资产 ID：{lightboxAsset.id}</div>
              <div>SHA-256：{lightboxAsset.sha256}</div>
              {lightboxAsset.recipe && (
                <>
                  <div>
                    驱动 / 模型：{lightboxAsset.recipe.driver} · {lightboxAsset.recipe.model ?? "-"}
                  </div>
                  {lightboxAsset.actualSeed !== undefined && (
                    <div>实际 Seed：{lightboxAsset.actualSeed}</div>
                  )}
                  {lightboxAsset.recipe.snappedParamsNote && (
                    <div>参数吸附记录：{lightboxAsset.recipe.snappedParamsNote}</div>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
