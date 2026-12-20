import { Suspense, lazy, useEffect, useState } from "react";
import { flushSync } from "react-dom";
import type { CheckFailureHandoff, StudioSubView, ZoneId } from "@hlhaya-porta/contracts";
import { ShellRail } from "./ShellRail";
import { ZoneErrorBoundary } from "./shared/ZoneErrorBoundary";
import {
  hasDesktopBridge,
  loadConnectionConfig,
  portaClient,
  saveConnectionConfig,
  type DaemonConnectionConfig,
} from "./shared/daemon-client";
import { FilePanelContext } from "./shared/file-panel";
import { subscribeZoneActions } from "./shared/zone-bus";
import { ThemeDrawer, ThemeModeSwitch } from "./theme/ThemeDrawer";
import { runModeTransition } from "./theme/modeTransition";
import {
  applyThemeToDocument,
  loadThemeState,
  resolveEffectiveAppearance,
  saveThemeState,
  type TerminalThemeMode,
  type ThemeState,
} from "./theme/tokens";
import {
  Button,
  HEX_GATE_PALETTES,
  loadBrandMarkVariant,
  loadHexGatePalette,
  saveBrandMarkVariant,
  saveHexGatePalette,
  type BrandMarkVariant,
  type HexGatePalette,
} from "./ui";
import { useWorkspaceDock } from "./workspace-dock/useWorkspaceDock";
import { ChatZone } from "./zones/chat";
import { ZONE_MANIFESTS, normalizeZoneId } from "./zones/registry";

const GitVaultZone = lazy(() =>
  import("./zones/git-vault").then((m) => ({ default: m.GitVaultZone })),
);
const StudioZone = lazy(() =>
  import("./zones/studio").then((m) => ({ default: m.StudioZone })),
);
const RelayHubZone = lazy(() =>
  import("./zones/relay-hub").then((m) => ({ default: m.RelayHubZone })),
);
const LiveExtensions = lazy(() =>
  import("./zones/extensions/LiveExtensions").then((m) => ({ default: m.LiveExtensions })),
);
const ExtensionsPreviewZone = lazy(() =>
  import("./zones/studios/PlaceholderZones").then((m) => ({
    default: m.ExtensionsPreviewZone,
  })),
);
const WorkspaceDock = lazy(() =>
  import("./workspace-dock").then((m) => ({ default: m.WorkspaceDock })),
);
const AcknowledgmentsModal = lazy(() =>
  import("./theme/AcknowledgmentsModal").then((m) => ({
    default: m.AcknowledgmentsModal,
  })),
);
const IconPickerModal = lazy(() =>
  import("./theme/IconPickerModal").then((m) => ({ default: m.IconPickerModal })),
);
const QuickAskBar = lazy(() =>
  import("./quick-ask/QuickAskBar").then((m) => ({ default: m.QuickAskBar })),
);
const OnboardingModal = lazy(() =>
  import("./shared/OnboardingModal").then((m) => ({ default: m.OnboardingModal })),
);

const ZoneLoadingFallback = (
  <div className="porta-zone-loading" role="status" aria-live="polite">
    加载工作区…
  </div>
);

export function App() {
  const [theme, setTheme] = useState<ThemeState>(() => loadThemeState());
  const [, setSystemSchemeTick] = useState(0);
  const [brandMark, setBrandMark] = useState<BrandMarkVariant>(() => loadBrandMarkVariant());
  const [hexPalette, setHexPalette] = useState<HexGatePalette>(() => loadHexGatePalette());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [updateCheckTick, setUpdateCheckTick] = useState(0);
  const [creditsOpen, setCreditsOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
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
  const [studioSubView, setStudioSubView] = useState<StudioSubView>("gallery");
  const [studioKind, setStudioKind] = useState<"image" | "video">("image");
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

  const selectZone = (target: ZoneId, view?: StudioSubView, kind?: "image" | "video") => {
    if (target === "image-studio") {
      setStudioKind("image");
      setActiveZone("studio");
      if (view) setStudioSubView(view);
      return;
    }
    if (target === "video-studio") {
      setStudioKind("video");
      setActiveZone("studio");
      if (view) setStudioSubView(view);
      return;
    }
    if (kind) setStudioKind(kind);
    if (view) setStudioSubView(view);
    setActiveZone(normalizeZoneId(target));
  };

  useEffect(() => {
    applyThemeToDocument(theme);
    saveThemeState(theme);
  }, [theme]);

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
        selectZone(action.target, action.studioView, action.studioKind);
      } else if (action.type === "open_session_in_chat") {
        setActiveSessionId(action.sessionId);
        setHighlightMessage(action.highlightMessageId ?? "");
        setActiveZone("chat");
      } else if (action.type === "open_repo_in_git_vault") {
        setGitFocusSha(action.focusSha);
        setActiveZone("git-vault");
      } else if (action.type === "send_image_to_video_first_frame") {
        setVideoFirstFrame({ assetId: action.assetId, prompt: action.prompt });
        setStudioKind("video");
        setActiveZone("studio");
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
    const onOpenOnboarding = () => setOnboardingOpen(true);
    const onCheckUpdate = () => {
      setDrawerOpen(true);
      setUpdateCheckTick((t) => t + 1);
    };
    const onActivateSession = (ev: Event) => {
      const sid = (ev as CustomEvent<string>).detail;
      if (typeof sid === "string" && sid) {
        setActiveSessionId(sid);
        setActiveZone("chat");
      }
    };
    window.addEventListener("porta:open-icon-picker", onOpenPicker);
    window.addEventListener("porta:open-credits", onOpenCredits);
    window.addEventListener("porta:open-onboarding", onOpenOnboarding);
    window.addEventListener("porta:check-update", onCheckUpdate);
    window.addEventListener("porta:activate-session", onActivateSession);
    return () => {
      window.removeEventListener("porta:open-icon-picker", onOpenPicker);
      window.removeEventListener("porta:open-credits", onOpenCredits);
      window.removeEventListener("porta:open-onboarding", onOpenOnboarding);
      window.removeEventListener("porta:check-update", onCheckUpdate);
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
        setOnboardingOpen(false);
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && /^[1-5]$/.test(e.key)) {
        const targetZone = ZONE_MANIFESTS[Number(e.key) - 1];
        if (targetZone) {
          e.preventDefault();
          selectZone(targetZone.id);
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
    return (
      <ZoneErrorBoundary zoneName="速问小窗">
        <Suspense fallback={ZoneLoadingFallback}>
          <QuickAskBar conn={conn} />
        </Suspense>
      </ZoneErrorBoundary>
    );
  }

  const commitThemeTransition = (
    computeNext: (prev: ThemeState) => ThemeState,
    originX?: number,
    originY?: number,
  ) => {
    const next = computeNext(theme);
    runModeTransition(originX, originY, () => {
      applyThemeToDocument(next);
      saveThemeState(next);
      if (typeof document !== "undefined" && typeof (document as Document & { startViewTransition?: unknown }).startViewTransition === "function") {
        flushSync(() => setTheme(next));
      } else {
        setTheme(next);
      }
    });
  };

  const applySelectMode = (nextMode: TerminalThemeMode, originX?: number, originY?: number) => {
    commitThemeTransition(
      (prev) => ({
        ...prev,
        mode: nextMode,
        styleFamily:
          nextMode === "day" ? "paper" : nextMode === "night" ? "modern" : prev.styleFamily,
      }),
      originX,
      originY,
    );
  };

  const cycleDailyMode = (originX?: number, originY?: number) => {
    if (theme.mode === "system") applySelectMode("day", originX, originY);
    else if (theme.mode === "day") applySelectMode("night", originX, originY);
    else applySelectMode("system", originX, originY);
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

  const resolvedZone = normalizeZoneId(activeZone);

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
          <ShellRail
            conn={conn}
            activeZone={resolvedZone}
            railCollapsed={railCollapsed}
            brandMark={brandMark}
            hexPalette={effectiveHexPalette}
            hasPendingFirstFrame={Boolean(videoFirstFrame)}
            modeIcon={modeIcon}
            modeLabel={modeLabel}
            daemonStatus={daemonStatus}
            onToggleCollapse={() => setRailCollapsed((v) => !v)}
            onSelectZone={(z) => selectZone(z)}
            onCycleDailyMode={cycleDailyMode}
            onOpenThemeDrawer={() => setDrawerOpen(true)}
            onToggleConnBar={() => setConnBarOpen((v) => !v)}
          />

          <main className="porta-main">
            {connBarOpen && (
              <div className="porta-conn-bar" role="region" aria-label="Core Daemon 连接配置">
                <div className="porta-conn-controls">
                  <Button
                    size="sm"
                    disabled={bridgeAvailable}
                    variant={conn.mode === "mock" ? "primary" : "default"}
                    onClick={() => setConn((p) => ({ ...p, mode: "mock", bootToken: "" }))}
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
                        onChange={(e) => setConn((p) => ({ ...p, baseUrl: e.target.value, bootToken: "" }))}
                        placeholder="http://127.0.0.1:18790"
                      />
                      <input
                        aria-label="X-Porta-Token 启动令牌"
                        type="password"
                        className="ui-input ui-input--mono"
                        value={conn.bootToken}
                        onChange={(e) => setConn((p) => ({ ...p, bootToken: e.target.value }))}
                        autoComplete="off"
                        placeholder="启动令牌（刷新后需重填）"
                      />
                    </>
                  )}
                </div>
                <Button size="sm" variant="quiet" onClick={() => setConnBarOpen(false)}>
                  收起
                </Button>
              </div>
            )}

            <div key={resolvedZone} className="porta-zone-stage">
              <ZoneErrorBoundary key={resolvedZone} zoneName={resolvedZone}>
                <Suspense fallback={ZoneLoadingFallback}>
                  {resolvedZone === "chat" && (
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
                  {resolvedZone === "git-vault" && (
                    <GitVaultZone
                      key={conn.mode + activeSessionId + conn.baseUrl}
                      conn={conn}
                      activeSessionId={activeSessionId}
                      focusSha={gitFocusSha}
                    />
                  )}
                  {resolvedZone === "studio" && (
                    <StudioZone
                      key={conn.mode + conn.baseUrl}
                      conn={conn}
                      activeSessionId={activeSessionId}
                      selectSession={setActiveSessionId}
                      initialSubView={studioSubView}
                      initialMediaKind={studioKind}
                      firstFrameAssetId={videoFirstFrame?.assetId}
                      presetPrompt={videoFirstFrame?.prompt}
                    />
                  )}
                  {resolvedZone === "relay-hub" && (
                    <RelayHubZone conn={conn} desktopRefs={desktopRefs} />
                  )}
                  {resolvedZone === "extensions" &&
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
                </Suspense>
              </ZoneErrorBoundary>
            </div>
          </main>
          {conn.mode !== "mock" && panel.open && (
            <ZoneErrorBoundary zoneName="工作区文件">
              <Suspense fallback={null}>
                <WorkspaceDock />
              </Suspense>
            </ZoneErrorBoundary>
          )}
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
          updateCheckTick={updateCheckTick}
          onBrandMarkChange={setBrandMark}
          onOpenIconPicker={() => setIconPickerOpen(true)}
          onOpenCredits={() => setCreditsOpen(true)}
          onOpenOnboarding={() => setOnboardingOpen(true)}
          onChange={(next, x, y) => commitThemeTransition(() => next, x, y)}
          onClose={() => setDrawerOpen(false)}
        />
        {creditsOpen && (
          <ZoneErrorBoundary zoneName="开源致谢">
            <Suspense fallback={null}>
              <AcknowledgmentsModal open={creditsOpen} onClose={() => setCreditsOpen(false)} />
            </Suspense>
          </ZoneErrorBoundary>
        )}
        {iconPickerOpen && (
          <ZoneErrorBoundary zoneName="品牌徽标选择">
            <Suspense fallback={null}>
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
            </Suspense>
          </ZoneErrorBoundary>
        )}
        {onboardingOpen && (
          <ZoneErrorBoundary zoneName="快速引导">
            <Suspense fallback={null}>
              <OnboardingModal
                open={onboardingOpen}
                conn={conn}
                daemonStatus={daemonStatus}
                channelCount={desktopRefs.length}
                workspaceCount={roots.length}
                onRootsAdded={(nextRoot) =>
                  setRoots((prev) => (prev.includes(nextRoot) ? prev : [...prev, nextRoot]))
                }
                onOpenConnBar={() => setConnBarOpen(true)}
                onJumpZone={(z) => selectZone(z)}
                onClose={() => setOnboardingOpen(false)}
              />
            </Suspense>
          </ZoneErrorBoundary>
        )}
      </div>
    </FilePanelContext.Provider>
  );
}
