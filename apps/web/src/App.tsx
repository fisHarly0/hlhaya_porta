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
import { Button, Icon, Tag } from "./ui";
import { ChatZone } from "./zones/chat";
import { GitVaultZone } from "./zones/git-vault";
import { findZoneManifest, ZONE_MANIFESTS } from "./zones/registry";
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
  const [connBarOpen, setConnBarOpen] = useState(false);
  const [daemonStatus, setDaemonStatus] = useState<string>("模拟联调态");

  const [chatTargetSessionId, setChatTargetSessionId] = useState<string | undefined>(undefined);
  const [gitFocusSha, setGitFocusSha] = useState<string | undefined>(undefined);
  const [videoFirstFrame, setVideoFirstFrame] = useState<{ assetId: string; prompt?: string }>();

  useEffect(() => {
    applyThemeToDocument(theme);
    saveThemeState(theme);
  }, [theme]);

  useEffect(() => {
    saveConnectionConfig(conn);
    if (conn.mode === "mock") {
      setDaemonStatus("模拟联调态");
      return;
    }
    liveDaemonApi
      .probeHealth(conn)
      .then((h) => setDaemonStatus(`已连接 Daemon v${h.version}`))
      .catch(() => setDaemonStatus("Daemon 未就绪"));
  }, [conn]);

  useEffect(() => {
    return subscribeZoneActions((action) => {
      if (action.type === "switch_zone") {
        setActiveZone(action.target);
      } else if (action.type === "open_session_in_chat") {
        setChatTargetSessionId(action.sessionId);
        setActiveZone("chat");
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
        setConnBarOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const currentZoneMeta = findZoneManifest(activeZone);

  return (
    <div className="porta-shell">
      <header className="porta-topbar">
        <div className="porta-brand">
          <span className="porta-brand-name">hlhaya_porta</span>
          <Tag tone="info">v0.1.0</Tag>
          <span className="porta-brand-sub">{currentZoneMeta.description}</span>
        </div>

        <div className="porta-topbar-actions">
          <Button
            size="sm"
            variant={conn.mode === "live" ? "primary" : "default"}
            onClick={() => setConnBarOpen((v) => !v)}
          >
            数据源：{daemonStatus}
          </Button>
          <ThemeModeSwitch
            mode={theme.mode}
            onSelectMode={(mode) => setTheme((prev) => ({ ...prev, mode }))}
            onOpenCustomizer={() => setDrawerOpen(true)}
          />
        </div>
      </header>

      <div className="porta-body">
        <nav className="porta-rail" aria-label="功能区导航">
          <div className="porta-rail-nav">
            {ZONE_MANIFESTS.map((z) => (
              <button
                key={z.id}
                type="button"
                className={`rail-item ${activeZone === z.id ? "is-active" : ""}`}
                onClick={() => setActiveZone(z.id)}
                title={z.description}
              >
                <span className="rail-item-label">
                  <Icon name={z.icon} size={14} />
                  <span>{z.shortLabel}</span>
                </span>
                {z.id === "video-studio" && videoFirstFrame && (
                  <Tag tone="warn">首帧</Tag>
                )}
              </button>
            ))}
          </div>

          <div className="porta-rail-meta">
            <div>主题: {theme.mode}</div>
            <div>主渠道: hlhaya-main</div>
            <div>总线: CrossZoneAction</div>
          </div>
        </nav>

        <main className="porta-main">
          {connBarOpen && (
            <div className="porta-conn-bar" role="region" aria-label="Core Daemon 连接配置">
              <div className="porta-conn-controls">
                <Button
                  size="sm"
                  variant={conn.mode === "mock" ? "primary" : "default"}
                  onClick={() => setConn((p) => ({ ...p, mode: "mock" }))}
                >
                  模拟联调态
                </Button>
                <Button
                  size="sm"
                  variant={conn.mode === "live" ? "primary" : "default"}
                  onClick={() => setConn((p) => ({ ...p, mode: "live" }))}
                >
                  直连 Core Daemon
                </Button>
                <input
                  aria-label="Core Daemon 地址"
                  className="ui-input ui-input--mono"
                  value={conn.baseUrl}
                  onChange={(e) => setConn((p) => ({ ...p, baseUrl: e.target.value }))}
                  placeholder="http://127.0.0.1:18790"
                />
                <input
                  aria-label="X-Porta-Token 启动令牌"
                  type="password"
                  className="ui-input ui-input--mono"
                  value={conn.bootToken}
                  onChange={(e) => setConn((p) => ({ ...p, bootToken: e.target.value }))}
                  placeholder="X-Porta-Token（不入 URL）"
                />
              </div>
              <Button size="sm" variant="quiet" onClick={() => setConnBarOpen(false)}>
                收起
              </Button>
            </div>
          )}

          {activeZone === "chat" && (
            <ChatZone conn={conn} initialSessionId={chatTargetSessionId} />
          )}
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

      <footer className="porta-statusbar">
        <span>127.0.0.1 · X-Porta-Token 请求头鉴权 · SQLite WAL 单写队列</span>
        <span>当前区域: {currentZoneMeta.shortLabel} · Ctrl+Enter 发送回合</span>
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
