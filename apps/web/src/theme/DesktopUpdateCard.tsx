import { useCallback, useEffect, useRef, useState } from "react";
import type { DesktopUpdateInfo } from "@hlhaya-porta/contracts";
import { Button, Icon, SectionHeader, Tag } from "../ui";

const CURRENT_VERSION =
  typeof __PORTA_VERSION__ === "string" && __PORTA_VERSION__ ? __PORTA_VERSION__ : "3.2.0-rc1";

type DownloadReceipt = {
  filePath: string;
  sha256: string;
  verified: boolean;
};

function formatSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes)) return "";
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function DesktopUpdateCard({ autoCheckTick = 0 }: { autoCheckTick?: number }) {
  const rpc = window.porta?.desktopUpdate;
  const sectionRef = useRef<HTMLElement | null>(null);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [info, setInfo] = useState<DesktopUpdateInfo | null>(null);
  const [receipt, setReceipt] = useState<DownloadReceipt | null>(null);
  const [error, setError] = useState("");

  const handleCheck = useCallback(async () => {
    if (!rpc || checking) return;
    setChecking(true);
    setError("");
    setReceipt(null);
    try {
      const res = await rpc({ action: "check" });
      if (res.kind === "checked") {
        setInfo(res.info);
      } else if (res.kind === "error") {
        setError(res.message);
      }
    } catch {
      setError("检查更新失败，请确认桌面宿主连接正常。");
    } finally {
      setChecking(false);
    }
  }, [rpc, checking]);

  useEffect(() => {
    if (autoCheckTick > 0) {
      requestAnimationFrame(() => {
        sectionRef.current?.scrollIntoView?.({ behavior: "smooth", block: "end" });
      });
      if (rpc) void handleCheck();
    }
    // Only trigger when tick increments
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCheckTick]);

  const handleDownload = async () => {
    if (!rpc || !info?.downloadUrl || downloading) return;
    setDownloading(true);
    setError("");
    setReceipt(null);
    try {
      const res = await rpc({
        action: "download",
        url: info.downloadUrl,
        expectedSha256: info.sha256,
      });
      if (res.kind === "downloaded") {
        setReceipt({ filePath: res.filePath, sha256: res.sha256, verified: res.verified });
      } else if (res.kind === "error") {
        setError(res.message);
      }
    } catch {
      setError("安装包下载未完成，请重试。");
    } finally {
      setDownloading(false);
    }
  };

  const handleOpen = async (url: string) => {
    if (!rpc) return;
    setError("");
    try {
      const res = await rpc({ action: "open", url });
      if (res.kind === "error") setError(res.message);
    } catch {
      setError("无法通过系统浏览器打开发布页。");
    }
  };

  return (
    <section ref={sectionRef} aria-label="桌面端版本与更新">
      <SectionHeader
        title="版本与安全更新"
        actions={<Tag tone="neutral">v{info?.currentVersion ?? CURRENT_VERSION}</Tag>}
      />
      <div className="theme-update-card">
        <div className="theme-update-meta">
          <span>当前运行版本：v{info?.currentVersion ?? CURRENT_VERSION}</span>
          <span className="theme-swatch-tag">主源 api.hlhaya.cn · 备源 GitHub Releases</span>
        </div>

        {!rpc ? (
          <p className="theme-update-note">
            当前处于浏览器预览态；安装包双源校验与下载仅在 Porta 桌面端主窗口中启用。
          </p>
        ) : (
          <>
            <div className="theme-update-actions">
              <Button size="sm" variant="default" disabled={checking || downloading} onClick={() => void handleCheck()}>
                <Icon name="refresh" size={12} />
                {checking ? "正在检查双源清单…" : "检查更新"}
              </Button>
              {info?.releaseUrl && (
                <Button size="sm" variant="quiet" disabled={downloading} onClick={() => void handleOpen(info.releaseUrl)}>
                  查看发布页
                </Button>
              )}
            </div>

            {info && (
              <div className="theme-update-result" role="status">
                <div className="theme-update-row">
                  <strong>
                    {info.hasUpdate ? `发现新版本 v${info.latestVersion}` : `已是最新版本 v${info.latestVersion}`}
                  </strong>
                  <Tag tone={info.hasUpdate ? "ok" : "info"}>
                    {info.source === "official" ? "官方主源" : "GitHub 备源"}
                  </Tag>
                </div>
                {(info.sizeBytes || info.sha256) && (
                  <div className="theme-update-digest">
                    {info.sizeBytes ? <span>{formatSize(info.sizeBytes)}</span> : null}
                    {info.sha256 ? <code>SHA-256: {info.sha256.slice(0, 16)}…</code> : <span>未附带校验摘要</span>}
                  </div>
                )}
                {info.hasUpdate && info.downloadUrl && (
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={downloading}
                    onClick={() => void handleDownload()}
                  >
                    {downloading ? "正在下载并校验 SHA-256…" : "下载并校验安装包"}
                  </Button>
                )}
              </div>
            )}

            {receipt && (
              <div className="theme-update-receipt" role="status">
                <strong>{receipt.verified ? "已下载并通过 SHA-256 校验" : "安装包已下载完成"}</strong>
                <code>{receipt.filePath}</code>
                <span className="theme-swatch-tag">摘要：{receipt.sha256.slice(0, 20)}…</span>
              </div>
            )}

            {error && (
              <p className="theme-update-error" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </div>
    </section>
  );
}
