import { useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  bakeTweaksValuesIntoHtml,
  extractAndInstrumentTweaksHtml,
  parseTweaksFromHtml,
  type ChatArtifactItem,
  type HyperFramesRenderResult,
} from "@hlhaya-porta/contracts";
import {
  buildSandboxedHtmlSrcDoc,
  buildSandboxedMarkdownSrcDoc,
  buildSandboxedSvgSrcDoc,
  renderOfflineMermaidSvg,
} from "../../shared/artifacts";
import { FilePanelContext } from "../../shared/file-panel";
import { studioClient } from "../../shared/studio-client";
import { TweaksSidePanel } from "../../shared/TweaksSidePanel";
import { dispatchZoneAction } from "../../shared/zone-bus";
import { Button, Icon, Tag } from "../../ui";
import { Mp4ChipCard } from "../../zones/chat/Mp4ChipCard";
import { blobToDataUrl } from "../../zones/studio/tools/pixelCutTools";

const bakedHtmlCache = new Map<string, string>();

function extForKind(kind: ChatArtifactItem["kind"]): string {
  switch (kind) {
    case "html":
      return ".html";
    case "svg":
      return ".svg";
    case "mermaid":
      return ".mmd";
    case "markdown":
      return ".md";
  }
}

export function ArtifactViewerPane({
  artifact,
}: {
  artifact: ChatArtifactItem | null;
}) {
  const dock = useContext(FilePanelContext);
  const connRef = useRef(dock?.conn);
  connRef.current = dock?.conn;
  const activeSid = dock?.binding?.id ?? "";
  const connMode = dock?.conn.mode ?? "mock";
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const activeArtifactIdRef = useRef(artifact?.id ?? "");
  activeArtifactIdRef.current = artifact?.id ?? "";
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");
  const [copied, setCopied] = useState(false);
  const [bakedOverride, setBakedOverride] = useState<string | null>(null);
  const [tweakValues, setTweakValues] = useState<Record<string, number | string | boolean>>({});
  const [exportingMp4, setExportingMp4] = useState(false);
  const [chipResult, setChipResult] = useState<HyperFramesRenderResult | null>(null);
  const [chipPreview, setChipPreview] = useState<{ videoUrl?: string; coverUrl?: string }>({});

  useEffect(() => {
    setChipResult(null);
    if (!artifact) {
      setBakedOverride(null);
      setTweakValues({});
      return;
    }
    const cached = bakedHtmlCache.get(artifact.id) ?? null;
    setBakedOverride(cached);
    const sourceText = cached ?? artifact.content;
    if (artifact.kind === "html") {
      const { currentValues } = parseTweaksFromHtml(sourceText);
      setTweakValues(currentValues);
    } else {
      setTweakValues({});
    }
  }, [artifact?.id, artifact?.content, artifact?.kind]);

  useEffect(() => {
    if (!chipResult || !connRef.current || connMode === "mock" || !activeSid) {
      setChipPreview({});
      return;
    }
    const ctl = new AbortController();
    const api = studioClient(connRef.current);
    let createdVideoBlobUrl: string | undefined;
    void (async () => {
      try {
        const [vMeta, cMeta] = await Promise.all([
          api.asset(activeSid, chipResult.videoAssetId),
          api.asset(activeSid, chipResult.coverAssetId),
        ]);
        const [vBlob, cBlob] = await Promise.all([
          api.bytes(activeSid, vMeta, ctl.signal),
          api.bytes(activeSid, cMeta, ctl.signal),
        ]);
        if (ctl.signal.aborted) return;
        createdVideoBlobUrl = URL.createObjectURL(vBlob);
        const coverUrl = await blobToDataUrl(cBlob);
        if (ctl.signal.aborted) {
          URL.revokeObjectURL(createdVideoBlobUrl);
          return;
        }
        setChipPreview({ videoUrl: createdVideoBlobUrl, coverUrl });
      } catch {
        // ignore preview fetch failure
      }
    })();
    return () => {
      ctl.abort();
      if (createdVideoBlobUrl) URL.revokeObjectURL(createdVideoBlobUrl);
    };
  }, [activeSid, chipResult, connMode]);

  const effectiveContent = bakedOverride ?? artifact?.content ?? "";

  const tweaksBundle = useMemo(() => {
    if (!artifact || artifact.kind !== "html") {
      return { manifest: null, sandboxedHtml: "" };
    }
    const parsed = parseTweaksFromHtml(effectiveContent);
    if (!parsed.manifest) {
      return { manifest: null, sandboxedHtml: "" };
    }
    const instrumented = extractAndInstrumentTweaksHtml(effectiveContent);
    return { manifest: instrumented.manifest, sandboxedHtml: instrumented.sandboxedHtml };
  }, [artifact, effectiveContent]);

  const srcDoc = useMemo(() => {
    if (!artifact) return "";
    if (artifact.kind === "html") {
      if (tweaksBundle.manifest) return tweaksBundle.sandboxedHtml;
      return buildSandboxedHtmlSrcDoc(effectiveContent);
    }
    if (artifact.kind === "svg") return buildSandboxedSvgSrcDoc(effectiveContent);
    if (artifact.kind === "mermaid") return renderOfflineMermaidSvg(effectiveContent);
    return buildSandboxedMarkdownSrcDoc(effectiveContent);
  }, [artifact, effectiveContent, tweaksBundle]);

  if (!artifact) {
    return (
      <section className="wd-artifact-pane" aria-label="受控产物预览舱">
        <div className="wd-artifact-empty">
          在对话流中点击任意 HTML / SVG / Mermaid / Markdown 产物摘要卡的「预览产物」，即可在此处隔离沙盒内安全检视。
        </div>
      </section>
    );
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(effectiveContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleExport = () => {
    const safeBase = artifact.title.replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 40) || "artifact";
    const blob = new Blob([effectiveContent], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = safeBase + extForKind(artifact.kind);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleBakeIntoHtml = () => {
    const nextHtml = bakeTweaksValuesIntoHtml(effectiveContent, tweakValues);
    bakedHtmlCache.set(artifact.id, nextHtml);
    setBakedOverride(nextHtml);
    if (dock) {
      dock.openArtifact({
        ...artifact,
        content: nextHtml,
        lineCount: Math.max(1, nextHtml.split("\n").length),
        byteLength: new TextEncoder().encode(nextHtml).byteLength,
      });
      dock.setNotice("已将最新微调参数原地固化写回 HTML 工件");
    }
  };

  const handleExportMp4Chip = async () => {
    const sid = dock?.binding?.id;
    const reqArtifactId = artifact.id;
    if (!dock || dock.conn.mode === "mock" || !sid) {
      dock?.setNotice("请先在已绑定授权工作区的会话中生成动效芯片");
      return;
    }
    setExportingMp4(true);
    try {
      const api = studioClient(dock.conn);
      const htmlToRender = bakeTweaksValuesIntoHtml(effectiveContent, tweakValues);
      const rendered = await api.renderHyperFrames({
        sessionId: sid,
        html: htmlToRender,
        title: artifact.title,
        width: 640,
        height: 360,
        fps: 30,
        durationSec: 1,
      });
      if (activeArtifactIdRef.current !== reqArtifactId) return;
      setChipResult(rendered);
      dock.setNotice(
        `已合成 ${rendered.fps}fps 确定性动效 MP4 芯片（${rendered.frameCount} 帧 · 拦截外联 ${rendered.blockedRequests.length} 次）`,
      );
    } catch (err) {
      if (activeArtifactIdRef.current === reqArtifactId) {
        dock.setNotice(`合成 MP4 动效芯片失败：${String(err)}`);
      }
    } finally {
      if (activeArtifactIdRef.current === reqArtifactId) {
        setExportingMp4(false);
      }
    }
  };

  const hasTweaks = Boolean(tweaksBundle.manifest);
  const frameKey = artifact.id + ":" + effectiveContent.length;

  return (
    <section className="wd-artifact-pane" aria-label="受控产物预览舱" data-artifact-id={artifact.id}>
      <header className="wd-artifact-toolbar">
        <div className="wd-artifact-meta">
          <strong>{artifact.title}</strong>
          <Tag tone="info">{artifact.kind.toUpperCase()}</Tag>
          <Tag tone="ok">{hasTweaks ? "null 源微调沙盒" : "CSP 零外网沙盒"}</Tag>
          <span className="mono wd-check-metric">
            {Math.max(1, effectiveContent.split("\n").length)} 行 ·{" "}
            {new TextEncoder().encode(effectiveContent).byteLength} B
          </span>
        </div>

        <div className="wd-artifact-actions">
          <div className="wd-mode-tabs" role="tablist" aria-label="产物检视模式">
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "preview"}
              className={"wd-mode-tab" + (viewMode === "preview" ? " is-active" : "")}
              onClick={() => setViewMode("preview")}
            >
              实时预览
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "source"}
              className={"wd-mode-tab" + (viewMode === "source" ? " is-active" : "")}
              onClick={() => setViewMode("source")}
            >
              源码视图
            </button>
          </div>

          <Button size="sm" onClick={() => void handleCopy()}>
            {copied ? "已复制" : "复制源码"}
          </Button>
          <Button size="sm" onClick={handleExport}>
            <Icon name="file" size={12} />
            导出保存
          </Button>
        </div>
      </header>

      {chipResult && (
        <div
          className="wd-artifact-chip-bar"
          data-hyperframes-blocked={chipResult.blockedRequests.join(",")}
          style={{ padding: "8px 12px", borderBottom: "1px solid var(--border-subtle, rgba(128,128,128,0.14))" }}
        >
          <Mp4ChipCard
            assetId={chipResult.videoAssetId}
            sha256={chipResult.videoSha256}
            title={artifact.title}
            fps={chipResult.fps}
            durationSec={chipResult.durationSec}
            videoDataUrl={chipPreview.videoUrl}
            coverDataUrl={chipPreview.coverUrl}
            onOpenInStudio={() => {
              dock?.setOpen(false);
              dispatchZoneAction({ type: "switch_zone", target: "studio" });
            }}
            onNativeDragOut={(assetId) => {
              const sid = dock?.binding?.id;
              if (dock && sid) {
                void studioClient(dock.conn).startAssetDrag(sid, assetId).catch(() => {});
              }
            }}
          />
        </div>
      )}

      {viewMode === "source" ? (
        <pre className="wd-artifact-source mono" aria-label="产物源码">
          {effectiveContent}
        </pre>
      ) : hasTweaks && tweaksBundle.manifest ? (
        <div className="wd-artifact-split">
          <iframe
            key={frameKey}
            ref={iframeRef}
            title={artifact.title}
            className="wd-artifact-iframe"
            data-artifact-sandbox={artifact.kind}
            sandbox="allow-scripts"
            referrerPolicy="no-referrer"
            src={
              dock?.conn.mode === "desktop"
                ? "porta-sandbox://preview/?doc=" + encodeURIComponent(srcDoc)
                : "data:text/html;charset=utf-8," + encodeURIComponent(srcDoc)
            }
          />
          <TweaksSidePanel
            key={frameKey}
            manifest={tweaksBundle.manifest}
            values={tweakValues}
            iframeRef={iframeRef}
            onChange={setTweakValues}
            onBakeIntoHtml={handleBakeIntoHtml}
            onExportMp4Chip={dock && dock.conn.mode !== "mock" ? () => void handleExportMp4Chip() : undefined}
            exportingMp4={exportingMp4}
          />
        </div>
      ) : (
        <iframe
          key={artifact.id}
          title={artifact.title}
          className="wd-artifact-iframe"
          data-artifact-sandbox={artifact.kind}
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={srcDoc}
        />
      )}
    </section>
  );
}
