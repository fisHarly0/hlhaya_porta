import { useEffect, useState } from "react";
import type { ZoneId } from "@hlhaya-porta/contracts";
import {
  liveDaemonApi,
  loadConnectionConfig,
  saveConnectionConfig,
  type DaemonConnectionConfig,
} from "./shared/daemon-client";
import { subscribeZoneActions } from "./shared/zone-bus";
import { ThemeDrawer, ThemeModeSwitch } from "./theme/ThemeDrawer";
import { applyThemeToDocument, loadThemeState, saveThemeState, type ThemeState } from "./theme/tokens";
import { ChatZone } from "./zones/chat";
import { GitVaultZone } from "./zones/git-vault";
import { ZONE_MANIFESTS } from "./zones/registry";
import { RelayHubZone } from "./zones/relay-hub";
import {
  ExtensionsPreviewZone,
  ImageStudioPreviewZone,
  VideoStudioPreviewZone,
} from "./zones/studios/PlaceholderZones";

export function App() {
  const [theme, setTheme] = useState<ThemeState>(() => loadThemeState());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeZone, setActiveZone] = useState<ZoneId>("chat");
  const [conn, setConn] = useState<DaemonConnectionConfig>(() => loadConnectionConfig());
  const [connModalOpen, setConnModalOpen] = useState(false);
  const [daemonStatus, setDaemonStatus] = useState<string>("模拟联调态 (契约同构)");

  // 跨区联动传递参数状态（只经由 CrossZoneAction 驱动）
  const [gitFocusSha, setGitFocusSha] = useState<string | undefined>(undefined);
  const [videoFirstFrame, setVideoFirstFrame] = useState<{ assetId: string; prompt?: string }>();

  useEffect(() => {
    applyThemeToDocument(theme);
    saveThemeState(theme);
  }, [theme]);

  useEffect(() => {
    saveConnectionConfig(conn);
    if (conn.mode === "mock") {
      setDaemonStatus("模拟联调态 (契约同构)");
      return;
    }
    liveDaemonApi
      .probeHealth(conn)
      .then((h) => setDaemonStatus(`已连 Daemon v${h.version}`))
      .catch(() => setDaemonStatus("Daemon 未启动或拒绝访问"));
  }, [conn]);

  useEffect(() => {
    return subscribeZoneActions((action) => {
      if (action.type === "switch_zone") {
        setActiveZone(action.target);
      } else if (action.type === "open_repo_in_git_vault") {
        setGitFocusSha(action.focusSha);
        setActiveZone("git-vault");
      } else if (action.type === "send_image_to_video_first_frame") {
        setVideoFirstFrame({ assetId: action.assetId, prompt: action.prompt });
        setActiveZone("video-studio");
      }
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDrawerOpen(false);
        setConnModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="porta-shell">
      {/* 顶栏 */}
      <header className="porta-topbar">
        <div className="porta-brand">
          <span className="term-glow-text">HLHAYA_PORTA</span>
          <span className="term-tag info">v0.1.0</span>
          <span style={{ fontSize: 11, fontWeight: 400, color: "var(--term-dim)" }}>
            个人中转全能终端工作台
          </span>
        </div>

        <div className="porta-topbar-actions">
          <button
            type="button"
            className={`btn btn-compact ${conn.mode === "live" ? "btn-primary" : ""}`}
            onClick={() => setConnModalOpen((v) => !v)}
          >
            数据源: {daemonStatus}
          </button>
          <ThemeModeSwitch
            mode={theme.mode}
            onSelectMode={(mode) => setTheme((prev) => ({ ...prev, mode }))}
            onOpenCustomizer={() => setDrawerOpen(true)}
          />
        </div>
      </header>

      {/* 主体：左侧 6 大功能区导轨 + 当前功能区视口 */}
      <div className="porta-body">
        <nav className="porta-rail" aria-label="六大功能分区导航">
          <div>
            {ZONE_MANIFESTS.map((z) => (
              <button
                key={z.id}
                type="button"
                className={`rail-item ${activeZone === z.id ? "is-active" : ""}`}
                onClick={() => setActiveZone(z.id)}
                title={z.description}
              >
                <span>{z.shortLabel}</span>
                {z.id === "video-studio" && videoFirstFrame && (
                  <span className="term-tag warn">首帧就绪</span>
                )}
              </button>
            ))}
          </div>

          <div style={{ padding: "8px 6px", borderTop: "1px solid var(--term-line-soft)", fontSize: 10.5, color: "var(--term-dim)" }}>
            <div>主题: {theme.mode.toUpperCase()}</div>
            <div>主渠道: hlhaya-main</div>
            <div>分区隔离: CrossZoneAction</div>
          </div>
        </nav>

        <main className="porta-main">
          {connModalOpen && (
            <div
              className="term-panel"
              style={{
                borderLeft: "none",
                borderRight: "none",
                borderTop: "none",
                display: "flex",
                flexWrap: "wrap",
                gap: 8,
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                <button
                  type="button"
                  className={`btn btn-compact ${conn.mode === "mock" ? "btn-primary" : ""}`}
                  onClick={() => setConn((p) => ({ ...p, mode: "mock" }))}
                >
                  模拟联调态 (Mock)
                </button>
                <button
                  type="button"
                  className={`btn btn-compact ${conn.mode === "live" ? "btn-primary" : ""}`}
                  onClick={() => setConn((p) => ({ ...p, mode: "live" }))}
                >
                  直连 Core Daemon (001 完工即接通)
                </button>
                <input
                  aria-label="Core Daemon 地址"
                  className="input"
                  value={conn.baseUrl}
                  onChange={(e) => setConn((p) => ({ ...p, baseUrl: e.target.value }))}
                  placeholder="http://127.0.0.1:18790"
                  style={{ width: 190 }}
                />
                <input
                  aria-label="X-Porta-Token 启动令牌"
                  type="password"
                  className="input"
                  value={conn.bootToken}
                  onChange={(e) => setConn((p) => ({ ...p, bootToken: e.target.value }))}
                  placeholder="输入 bootToken (不进 URL)"
                  style={{ width: 190 }}
                />
              </div>
              <button type="button" className="btn btn-compact" onClick={() => setConnModalOpen(false)}>
                收起
              </button>
            </div>
          )}

          {activeZone === "chat" && <ChatZone conn={conn} />}
          {activeZone === "git-vault" && <GitVaultZone focusSha={gitFocusSha} />}
          {activeZone === "relay-hub" && <RelayHubZone />}
          {activeZone === "image-studio" && <ImageStudioPreviewZone />}
          {activeZone === "video-studio" && (
            <VideoStudioPreviewZone
              firstFrameAssetId={videoFirstFrame?.assetId}
              presetPrompt={videoFirstFrame?.prompt}
            />
          )}
          {activeZone === "extensions" && <ExtensionsPreviewZone />}
        </main>
      </div>

      {/* 底栏遥测摘要 */}
      <footer className="porta-statusbar">
        <span>
          LOOPBACK: 127.0.0.1 · AUTH: X-Porta-Token Header · SQLITE: WAL 单写队列
        </span>
        <span>
          ACTIVE ZONE: [{activeZone.toUpperCase()}] · CTRL+ENTER 发送回合 · ESC 关闭抽屉
        </span>
      </footer>

      <ThemeDrawer
        open={drawerOpen}
        theme={theme}
        onChange={setTheme}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  );
}
