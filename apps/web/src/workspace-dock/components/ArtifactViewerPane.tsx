import { useMemo, useState } from "react";
import type { ChatArtifactItem } from "@hlhaya-porta/contracts";
import {
  buildSandboxedHtmlSrcDoc,
  buildSandboxedMarkdownSrcDoc,
  buildSandboxedSvgSrcDoc,
  renderOfflineMermaidSvg,
} from "../../shared/artifacts";
import { Button, Icon, Tag } from "../../ui";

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
  const [viewMode, setViewMode] = useState<"preview" | "source">("preview");
  const [copied, setCopied] = useState(false);

  const srcDoc = useMemo(() => {
    if (!artifact) return "";
    if (artifact.kind === "html") return buildSandboxedHtmlSrcDoc(artifact.content);
    if (artifact.kind === "svg") return buildSandboxedSvgSrcDoc(artifact.content);
    if (artifact.kind === "mermaid") return renderOfflineMermaidSvg(artifact.content);
    return buildSandboxedMarkdownSrcDoc(artifact.content);
  }, [artifact]);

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
      await navigator.clipboard.writeText(artifact.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleExport = () => {
    const safeBase = artifact.title.replace(/[\\/:*?"<>|\s]+/g, "-").slice(0, 40) || "artifact";
    const blob = new Blob([artifact.content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = safeBase + extForKind(artifact.kind);
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section className="wd-artifact-pane" aria-label="受控产物预览舱" data-artifact-id={artifact.id}>
      <header className="wd-artifact-toolbar">
        <div className="wd-artifact-meta">
          <strong>{artifact.title}</strong>
          <Tag tone="info">{artifact.kind.toUpperCase()}</Tag>
          <Tag tone="ok">CSP 零外网沙盒</Tag>
          <span className="mono wd-check-metric">
            {artifact.lineCount} 行 · {artifact.byteLength} B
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

      {viewMode === "source" ? (
        <pre className="wd-artifact-source mono" aria-label="产物源码">
          {artifact.content}
        </pre>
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
