import { useEffect, useState } from "react";
import type { CheckFailureHandoff, ZoneId } from "@hlhaya-porta/contracts";
import {
  hasDesktopBridge,
  loadConnectionConfig,
  portaClient,
  saveConnectionConfig,
  type DaemonConnectionConfig,
} from "./shared/daemon-client";
import { subscribeZoneActions } from "./shared/zone-bus";
import { ThemeDrawer, ThemeModeSwitch } from "./theme/ThemeDrawer";
import { IconPickerModal } from "./theme/IconPickerModal";
import { applyThemeToDocument, loadThemeState, saveThemeState, type ThemeState } from "./theme/tokens";
import {
  BrandMark,
  Button,
  HEX_GATE_PALETTES,
  Icon,
  loadBrandMarkVariant,
  loadHexGatePalette,
  saveBrandMarkVariant,
  saveHexGatePalette,
  Tag,
  type BrandMarkVariant,
  type HexGatePalette,
} from "./ui";
import { FilePanelContext } from "./shared/file-panel";
import { QuickAskBar } from "./quick-ask/QuickAskBar";
import {LiveStudio} from "./zones/studios/LiveStudio";
import {LiveExtensions} from "./zones/extensions/LiveExtensions";
import { WorkspaceDock } from "./workspace-dock";
import { useWorkspaceDock } from "./workspace-dock/useWorkspaceDock";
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
  const [brandMark, setBrandMark] = useState<BrandMarkVariant>(() => loadBrandMarkVariant());
  const [hexPalette, setHexPalette] = useState<HexGatePalette>(() => loadHexGatePalette());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("porta:rail-collapsed") === "1";
    } catch {
      return false;
    }
  });
  const [iconPickerOpen, setIconPickerOpen] = useState<boolean>(() => {
    if (typeof window === "undefined" || !window.location?.search) return false;
    return new URLSearchParams(window.location.search).get("icon-picker") === "1";
  });
  const [activeZone, setActiveZone] = useState<ZoneId>("chat");
  const [conn, setConn] = useState<DaemonConnectionConfig>(() => loadConnectionConfig());
  const [connBarOpen, setConnBarOpen] = useState(false);
  const [daemonStatus, setDaemonStatus] = useState<string>("连接中");
  const [desktopRefs, setDesktopRefs] = useState<string[]>([]);

  const [roots, setRoots] = useState<string[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>("");

  const panel = useWorkspaceDock(conn, roots);
  const [highlightMessage, setHighlightMessage] = useState("");
  const [gitFocusSha, setGitFocusSha] = useState<string | undefined>(undefined);
  const [videoFirstFrame, setVideoFirstFrame] = useState<{ assetId: string; prompt?: string }>();
  const [pendingCheckHandoff, setPendingCheckHandoff] = useState<CheckFailureHandoff | null>(null);

  useEffect(() => {
    applyThemeToDocument(theme);
    saveThemeState(theme);
  }, [theme]);

  useEffect(() => {
    saveConnectionConfig(conn);
    if (conn.mode === "mock") {
      setDaemonStatus("模拟联调态");
      setDesktopRefs([]);
      return;
    }
    portaClient
      .probeStatus(conn)
      .then((res) => {
        setDesktopRefs(res.refs);
        setRoots(res.trustedRoots);
        setDaemonStatus(
          conn.mode === "desktop"
            ? `桌面窄桥 v${res.health.version}`
            : `已连接 Daemon v${res.health.version}`,
        );
      })
      .catch(() =>
        setDaemonStatus(conn.mode === "desktop" ? "桌面窄桥未就绪" : "Daemon 未就绪"),
      );
  }, [conn]);

  useEffect(() => {
    return subscribeZoneActions((action) => {
      if (action.type === "switch_zone") {
        setActiveZone(action.target);
      } else if (action.type === "open_session_in_chat") {
        setActiveSessionId(action.sessionId);
        setHighlightMessage(action.highlightMessageId ?? "");
        setActiveZone("chat");
      } else if (action.type === "open_repo_in_git_vault") {
        setGitFocusSha(action.focusSha);
        setActiveZone("git-vault");
      } else if (action.type === "send_image_to_video_first_frame") {
        setVideoFirstFrame({ assetId: action.assetId, prompt: action.prompt });
        setActiveZone("video-studio");
      } else if (action.type === "send_check_failure_to_chat") {
        setPendingCheckHandoff(action.handoff);
        setActiveZone("chat");
      }
    });
  }, []);

  useEffect(() => {
    saveBrandMarkVariant(brandMark);
  }, [brandMark]);

  useEffect(() => {
    saveHexGatePalette(hexPalette);
  }, [hexPalette]);

  useEffect(() => {
    try {
      localStorage.setItem("porta:rail-collapsed", railCollapsed ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, [railCollapsed]);

  useEffect(() => {
    const onOpenPicker = () => setIconPickerOpen(true);
    const onActivateSession = (ev: Event) => {
      const sid = (ev as CustomEvent<string>).detail;
      if (typeof sid === "string" && sid) {
        setActiveSessionId(sid);
        setActiveZone("chat");
      }
    };
    window.addEventListener("porta:open-icon-picker", onOpenPicker);
    window.addEventListener("porta:activate-session", onActivateSession);
    return () => {
      window.removeEventListener("porta:open-icon-picker", onOpenPicker);
      window.removeEventListener("porta:activate-session", onActivateSession);
    };
  }, []);

  if (typeof window !== "undefined" && new URLSearchParams(window.location?.search ?? "").get("quick-ask") === "1") {
    return <QuickAskBar conn={conn} />;
  }

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDrawerOpen(false);
        setIconPickerOpen(false);
        setConnBarOpen(false);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && /^[1-6]$/.test(e.key)) {
        const targetZone = ZONE_MANIFESTS[Number(e.key) - 1];
        if (targetZone) {
          e.preventDefault();
          setActiveZone(targetZone.id);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const currentZoneMeta = findZoneManifest(activeZone);
  const bridgeAvailable = hasDesktopBridge();
  const effectiveHexPalette =
    theme.mode === "day" && hexPalette.id === "P01"
      ? (HEX_GATE_PALETTES.find((p) => p.id === "P07") ?? hexPalette)
      : theme.mode === "night" && hexPalette.id === "P07"
        ? (HEX_GATE_PALETTES.find((p) => p.id === "P01") ?? hexPalette)
        : hexPalette;

  return (
    <FilePanelContext.Provider value={panel}><div className="porta-shell">
      <header className="porta-topbar">
        <div className="porta-brand">
          <BrandMark variant={brandMark} hexPalette={effectiveHexPalette} size={18} />
          <span className="porta-brand-name">Porta</span>
          <span className="porta-brand-sub">{currentZoneMeta.shortLabel}</span>
        </div>

        <div className="porta-topbar-actions">
          {conn.mode !== "mock" && (
            <Button size="sm" variant="quiet" onClick={() => panel.show(panel.binding?.path)}>
              <Icon name="folder" size={12} />
              工作区文件
            </Button>
          )}
          <ThemeModeSwitch
            mode={theme.mode}
            onSelectMode={(mode) => setTheme((prev) => ({ ...prev, mode }))}
            onOpenCustomizer={() => setDrawerOpen(true)}
          />
        </div>
      </header>

      <div
        className={
          "porta-body" +
          (railCollapsed ? " is-rail-collapsed" : "") +
          (panel.open && conn.mode !== "mock" ? " has-file-panel" : "")
        }
      >
        <nav className="porta-rail" aria-label="功能区导航">
          <div className="porta-rail-nav">
            {ZONE_MANIFESTS.map((z, idx) => (
              <button
                key={z.id}
                type="button"
                className={`rail-item ${activeZone === z.id ? "is-active" : ""}`}
                onClick={() => setActiveZone(z.id)}
                title={`${z.shortLabel} (Alt+${idx + 1}) · ${z.description}`}
              >
                <span className="rail-item-label">
                  <Icon name={z.icon} size={14} />
                  <span className="rail-item-text">{z.shortLabel}</span>
                </span>
                {z.id === "video-studio" && videoFirstFrame && (
                  <Tag tone="warn">首帧</Tag>
                )}
              </button>
            ))}
          </div>

          <div className="porta-rail-foot">
            <Button
              size="sm"
              variant="quiet"
              className="porta-rail-toggle"
              aria-label={railCollapsed ? "展开功能导航" : "收起功能导航"}
              title={railCollapsed ? "展开导航栏" : "收起为紧凑图标栏"}
              onClick={() => setRailCollapsed((v) => !v)}
            >
              <Icon name="layers" size={12} />
              {!railCollapsed && <span>收起导航</span>}
            </Button>
          </div>
        </nav>

        <main className="porta-main">
          {connBarOpen && (
            <div className="porta-conn-bar" role="region" aria-label="Core Daemon 连接配置">
              <div className="porta-conn-controls">
                <Button
                  size="sm"
                  disabled={bridgeAvailable}
                  variant={conn.mode === "mock" ? "primary" : "default"}
                  onClick={() => setConn((p) => ({ ...p, mode: "mock" }))}
                >
                  模拟联调态
                </Button>
                <Button
                  size="sm"
                  variant={conn.mode === "desktop" ? "primary" : "default"}
                  disabled={!bridgeAvailable}
                  title={
                    bridgeAvailable
                      ? "通过 Electron preload window.porta 窄桥通信"
                      : "仅在 Electron 桌面宿主内可用"
                  }
                  onClick={() => setConn((p) => ({ ...p, mode: "desktop" }))}
                >
                  桌面宿主窄桥
                </Button>
                <Button
                  size="sm"
                  disabled={bridgeAvailable}
                  variant={conn.mode === "live" ? "primary" : "default"}
                  onClick={() => setConn((p) => ({ ...p, mode: "live" }))}
                >
                  直连 Core Daemon
                </Button>
                {conn.mode === "live" && (
                  <>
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
                  </>
                )}
              </div>
              <Button size="sm" variant="quiet" onClick={() => setConnBarOpen(false)}>
                收起
              </Button>
            </div>
          )}

          {activeZone === "chat" && (
            <ChatZone key={conn.mode + conn.baseUrl} roots={roots} onRootsChange={setRoots}
              conn={conn}
              highlightMessage={highlightMessage} initialSessionId={activeSessionId || undefined}
              onActiveSessionChange={setActiveSessionId}
              pendingCheckHandoff={pendingCheckHandoff}
              onConsumeCheckHandoff={() => setPendingCheckHandoff(null)}
            />
          )}
          {activeZone === "git-vault" && (
            <GitVaultZone key={conn.mode+activeSessionId+conn.baseUrl}
              conn={conn}
              activeSessionId={activeSessionId}
              focusSha={gitFocusSha}
            />
          )}
          {activeZone === "relay-hub" && (
            <RelayHubZone conn={conn} desktopRefs={desktopRefs} />
          )}
          {(activeZone === "image-studio" || activeZone === "video-studio") && (
            conn.mode !== "mock" ? (
              <LiveStudio key={conn.mode + conn.baseUrl + activeZone}
                kind={activeZone === "image-studio" ? "image" : "video"}
                conn={conn} activeSessionId={activeSessionId} selectSession={setActiveSessionId}
                firstFrame={activeZone === "video-studio" ? videoFirstFrame?.assetId : undefined}
                presetPrompt={activeZone === "video-studio" ? videoFirstFrame?.prompt : undefined}
              />
            ) : activeZone === "image-studio" ? <ImageStudioPreviewZone /> : (
              <VideoStudioPreviewZone firstFrameAssetId={videoFirstFrame?.assetId} presetPrompt={videoFirstFrame?.prompt} />
            )
          )}
          {activeZone === "extensions" && (
            conn.mode === "mock" ? <ExtensionsPreviewZone /> : (
              <LiveExtensions key={conn.mode + conn.baseUrl} conn={conn}
                activeSessionId={activeSessionId} selectSession={setActiveSessionId} />
            )
          )}
        </main>
        {conn.mode !== "mock" && <WorkspaceDock/>}
      </div>

      <footer className="porta-statusbar">
        <button
          type="button"
          className="porta-status-conn"
          title="点击切换连接通道配置"
          onClick={() => setConnBarOpen((v) => !v)}
        >
          <span className="porta-status-dot" aria-hidden="true" />
          <span>{daemonStatus}</span>
        </button>
        <span>当前区域: {currentZoneMeta.shortLabel} · Ctrl+K 命令 · Alt+1..6 切区 · Enter 发送</span>
      </footer>

      <ThemeDrawer
        open={drawerOpen}
        theme={theme}
        brandMark={brandMark}
        onBrandMarkChange={setBrandMark}
        onOpenIconPicker={() => setIconPickerOpen(true)}
        onChange={setTheme}
        onClose={() => setDrawerOpen(false)}
      />
      <IconPickerModal
        open={iconPickerOpen}
        selected={brandMark}
        hexPalette={effectiveHexPalette}
        mode={theme.mode}
        onSelect={setBrandMark}
        onHexPaletteChange={setHexPalette}
        onSelectMode={(mode) => setTheme((prev) => ({ ...prev, mode }))}
        onClose={() => setIconPickerOpen(false)}
      />
    </div></FilePanelContext.Provider>
  );
}
