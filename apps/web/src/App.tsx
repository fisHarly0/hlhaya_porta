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
import { AcknowledgmentsModal } from "./theme/AcknowledgmentsModal";
import { ThemeDrawer, ThemeModeSwitch } from "./theme/ThemeDrawer";
import { IconPickerModal } from "./theme/IconPickerModal";
import {
  applyThemeToDocument,
  loadThemeState,
  resolveEffectiveAppearance,
  saveThemeState,
  type TerminalThemeMode,
  type ThemeState,
} from "./theme/tokens";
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
import { LiveStudio } from "./zones/studios/LiveStudio";
import { LiveExtensions } from "./zones/extensions/LiveExtensions";
import { WorkspaceDock } from "./workspace-dock";
import { useWorkspaceDock } from "./workspace-dock/useWorkspaceDock";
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
  const [, setSystemSchemeTick] = useState(0);
  const [brandMark, setBrandMark] = useState<BrandMarkVariant>(() => loadBrandMarkVariant());
  const [hexPalette, setHexPalette] = useState<HexGatePalette>(() => loadHexGatePalette());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("porta:rail-collapsed-v2");
      return saved === null ? true : saved === "1";
    } catch {
      return true;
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

  // 监听操作系统日夜切换：仅在 mode === "system" 时自动刷新（绝不自动切入 terminal-night）
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      if (theme.mode === "system") {
        applyThemeToDocument(theme);
        setSystemSchemeTick((t) => t + 1);
      }
    };
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, [theme]);

  useEffect(() => {
    saveConnectionConfig(conn);
    if (conn.mode === "mock") {
      setDaemonStatus("本地预览态");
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
            : `Daemon v${res.health.version}`,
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
      localStorage.setItem("porta:rail-collapsed-v2", railCollapsed ? "1" : "0");
    } catch {
      // ignore storage errors
    }
  }, [railCollapsed]);

  useEffect(() => {
    const onOpenPicker = () => setIconPickerOpen(true);
    const onOpenCredits = () => setCreditsOpen(true);
    const onActivateSession = (ev: Event) => {
      const sid = (ev as CustomEvent<string>).detail;
      if (typeof sid === "string" && sid) {
        setActiveSessionId(sid);
        setActiveZone("chat");
      }
    };
    window.addEventListener("porta:open-icon-picker", onOpenPicker);
    window.addEventListener("porta:open-credits", onOpenCredits);
    window.addEventListener("porta:activate-session", onActivateSession);
    return () => {
      window.removeEventListener("porta:open-icon-picker", onOpenPicker);
      window.removeEventListener("porta:open-credits", onOpenCredits);
      window.removeEventListener("porta:activate-session", onActivateSession);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDrawerOpen(false);
        setCreditsOpen(false);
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

  if (
    typeof window !== "undefined" &&
    new URLSearchParams(window.location?.search ?? "").get("quick-ask") === "1"
  ) {
    return <QuickAskBar conn={conn} />;
  }

  const applySelectMode = (nextMode: TerminalThemeMode) => {
    setTheme((prev) => ({
      ...prev,
      mode: nextMode,
      styleFamily:
        nextMode === "day" ? "paper" : nextMode === "night" ? "modern" : prev.styleFamily,
    }));
  };

  // 左轨快捷切换仅在「跟随系统 -> 温润书页·日 -> 现代云白·夜」间轮转；终端黑夜仅限手动在面板开启
  const cycleDailyMode = () => {
    if (theme.mode === "system") applySelectMode("day");
    else if (theme.mode === "day") applySelectMode("night");
    else applySelectMode("system");
  };

  const bridgeAvailable = hasDesktopBridge();
  const effectiveScheme = resolveEffectiveAppearance(theme).scheme;
  const effectiveHexPalette =
    effectiveScheme === "light" && hexPalette.id === "P01"
      ? (HEX_GATE_PALETTES.find((p) => p.id === "P07") ?? hexPalette)
      : effectiveScheme === "dark" && hexPalette.id === "P07"
        ? (HEX_GATE_PALETTES.find((p) => p.id === "P01") ?? hexPalette)
        : hexPalette;

  const modeIcon =
    theme.mode === "system"
      ? "monitor"
      : theme.mode === "day"
        ? "sun"
        : theme.mode === "terminal-night"
          ? "terminal"
          : "moon";
  const modeLabel =
    theme.mode === "system"
      ? "跟随系统"
      : theme.mode === "day"
        ? "温润书页 · 日"
        : theme.mode === "terminal-night"
          ? "终端黑夜（手动）"
          : theme.mode === "custom"
            ? "自定义主题"
            : "现代云白 · 夜";

  return (
    <FilePanelContext.Provider value={panel}>
      <div className="porta-shell">
        <div
          className={
            "porta-body" +
            (railCollapsed ? " is-rail-collapsed" : "") +
            (panel.open && conn.mode !== "mock" ? " has-file-panel" : "")
          }
        >
          <nav className="porta-rail" aria-label="功能区导航">
            <div className="porta-rail-top">
              <button
                type="button"
                className="porta-rail-brand"
                onClick={() => setRailCollapsed((v) => !v)}
                aria-label={railCollapsed ? "展开功能导航" : "收起功能导航"}
                title={railCollapsed ? "Porta · 点击展开导航文字" : "收起为极简图标栏"}
              >
                <BrandMark variant={brandMark} hexPalette={effectiveHexPalette} size={18} />
                <span className="porta-rail-brand-text">Porta</span>
              </button>

              <div className="porta-rail-nav">
                {ZONE_MANIFESTS.map((z, idx) => (
                  <button
                    key={z.id}
                    type="button"
                    className={`rail-item ${activeZone === z.id ? "is-active" : ""}`}
                    onClick={() => setActiveZone(z.id)}
                    title={`${z.shortLabel} (Alt+${idx + 1})`}
                  >
                    <span className="rail-item-label">
                      <Icon name={z.icon} size={15} />
                      <span className="rail-item-text">{z.shortLabel}</span>
                    </span>
                    {z.id === "video-studio" && videoFirstFrame && <Tag tone="warn">首帧</Tag>}
                  </button>
                ))}
              </div>
            </div>

            <div className="porta-rail-foot">
              <button
                type="button"
                className="rail-util-btn"
                title="搜索与命令面板 (Ctrl+K)"
                aria-label="打开命令面板"
                onClick={() => window.dispatchEvent(new CustomEvent("porta:open-cmdk"))}
              >
                <Icon name="search" size={14} />
                <span className="rail-util-text">命令面板</span>
              </button>

              <button
                type="button"
                className="rail-util-btn"
                title={`当前：${modeLabel}（点击轮换 跟随系统 / 日 / 夜）`}
                aria-label={`主题模式：${modeLabel}`}
                onClick={cycleDailyMode}
              >
                <Icon name={modeIcon} size={14} />
                <span className="rail-util-text">{modeLabel}</span>
              </button>

              <button
                type="button"
                className="rail-util-btn"
                title="外观设置与手动终端黑夜模式"
                aria-label="外观与主题"
                onClick={() => setDrawerOpen(true)}
              >
                <Icon name="sliders" size={14} />
                <span className="rail-util-text">外观与主题</span>
              </button>

              <button
                type="button"
                className="rail-util-btn"
                title="查看开源项目与设计灵感致谢名录"
                aria-label="开源致谢"
                onClick={() => setCreditsOpen(true)}
              >
                <Icon name="heart" size={14} />
                <span className="rail-util-text">开源致谢</span>
              </button>

              <button
                type="button"
                className="rail-util-btn"
                title={`${daemonStatus} · 点击配置连接`}
                aria-label="切换连接通道"
                onClick={() => setConnBarOpen((v) => !v)}
              >
                <span className="porta-status-dot" aria-hidden="true" />
                <span className="rail-util-text">{daemonStatus}</span>
              </button>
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
                    本地预览态
                  </Button>
                  <Button
                    size="sm"
                    variant={conn.mode === "desktop" ? "primary" : "default"}
                    disabled={!bridgeAvailable}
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
                        placeholder="X-Porta-Token"
                      />
                    </>
                  )}
                </div>
                <Button size="sm" variant="quiet" onClick={() => setConnBarOpen(false)}>
                  收起
                </Button>
              </div>
            )}

            <div key={activeZone} className="porta-zone-stage">
              {activeZone === "chat" && (
                <ChatZone
                  key={conn.mode + conn.baseUrl}
                  roots={roots}
                  onRootsChange={setRoots}
                  conn={conn}
                  highlightMessage={highlightMessage}
                  initialSessionId={activeSessionId || undefined}
                  onActiveSessionChange={setActiveSessionId}
                  pendingCheckHandoff={pendingCheckHandoff}
                  onConsumeCheckHandoff={() => setPendingCheckHandoff(null)}
                />
              )}
              {activeZone === "git-vault" && (
                <GitVaultZone
                  key={conn.mode + activeSessionId + conn.baseUrl}
                  conn={conn}
                  activeSessionId={activeSessionId}
                  focusSha={gitFocusSha}
                />
              )}
              {activeZone === "relay-hub" && <RelayHubZone conn={conn} desktopRefs={desktopRefs} />}
              {(activeZone === "image-studio" || activeZone === "video-studio") &&
                (conn.mode !== "mock" ? (
                  <LiveStudio
                    key={conn.mode + conn.baseUrl + activeZone}
                    kind={activeZone === "image-studio" ? "image" : "video"}
                    conn={conn}
                    activeSessionId={activeSessionId}
                    selectSession={setActiveSessionId}
                    firstFrame={activeZone === "video-studio" ? videoFirstFrame?.assetId : undefined}
                    presetPrompt={activeZone === "video-studio" ? videoFirstFrame?.prompt : undefined}
                  />
                ) : activeZone === "image-studio" ? (
                  <ImageStudioPreviewZone />
                ) : (
                  <VideoStudioPreviewZone
                    firstFrameAssetId={videoFirstFrame?.assetId}
                    presetPrompt={videoFirstFrame?.prompt}
                  />
                ))}
              {activeZone === "extensions" &&
                (conn.mode === "mock" ? (
                  <ExtensionsPreviewZone />
                ) : (
                  <LiveExtensions
                    key={conn.mode + conn.baseUrl}
                    conn={conn}
                    activeSessionId={activeSessionId}
                    selectSession={setActiveSessionId}
                  />
                ))}
            </div>
          </main>
          {conn.mode !== "mock" && <WorkspaceDock />}
        </div>

        <ThemeModeSwitch
          mode={theme.mode}
          onSelectMode={applySelectMode}
          onOpenCustomizer={() => setDrawerOpen(true)}
        />

        <ThemeDrawer
          open={drawerOpen}
          theme={theme}
          brandMark={brandMark}
          onBrandMarkChange={setBrandMark}
          onOpenIconPicker={() => setIconPickerOpen(true)}
          onOpenCredits={() => setCreditsOpen(true)}
          onChange={setTheme}
          onClose={() => setDrawerOpen(false)}
        />
        <AcknowledgmentsModal open={creditsOpen} onClose={() => setCreditsOpen(false)} />
        <IconPickerModal
          open={iconPickerOpen}
          selected={brandMark}
          hexPalette={effectiveHexPalette}
          mode={theme.mode}
          onSelect={setBrandMark}
          onHexPaletteChange={setHexPalette}
          onSelectMode={applySelectMode}
          onClose={() => setIconPickerOpen(false)}
        />
      </div>
    </FilePanelContext.Provider>
  );
}
