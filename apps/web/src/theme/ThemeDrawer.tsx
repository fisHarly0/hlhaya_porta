import { useEffect, useState } from "react";
import { DEFAULT_BRAND_MARK } from "../ui/BrandMark";
import {
  BRAND_MARK_OPTIONS,
  BrandMark,
  Button,
  Icon,
  SectionHeader,
  Tag,
  type BrandMarkVariant,
} from "../ui";
import { CommandPalette } from "./CommandPalette";
import { DesktopUpdateCard } from "./DesktopUpdateCard";
import { eventButtonCenter } from "./modeTransition";
import {
  CUSTOM_PRESETS,
  MODERN_NIGHT_PALETTE,
  resolveEffectiveAppearance,
  STYLE_FAMILY_OPTIONS,
  type MinimalStyleFamily,
  type TerminalPalette,
  type TerminalThemeMode,
  type ThemeState,
} from "./tokens";
import "./theme-drawer.css";

interface ThemeDrawerProps {
  open: boolean;
  theme: ThemeState;
  brandMark?: BrandMarkVariant;
  updateCheckTick?: number;
  onBrandMarkChange?: (next: BrandMarkVariant) => void;
  onOpenIconPicker?: () => void;
  onOpenCredits?: () => void;
  onOpenOnboarding?: () => void;
  onChange: (next: ThemeState, originX?: number, originY?: number) => void;
  onClose: () => void;
}

const COLOR_FIELDS: Array<{ key: keyof TerminalPalette; label: string }> = [
  { key: "bg", label: "画布底色 (--term-bg)" },
  { key: "panel", label: "侧栏底色 (--term-panel)" },
  { key: "raised", label: "悬浮表面 (--term-raised)" },
  { key: "line", label: "结构细线 (--term-line)" },
  { key: "fg", label: "主强调色 (--term-fg)" },
  { key: "text", label: "常规正文 (--term-text)" },
  { key: "dim", label: "次级说明 (--term-dim)" },
  { key: "bright", label: "重点标题 (--term-bright)" },
];

export function ThemeModeSwitch({
  mode,
  onSelectMode,
  onOpenCustomizer,
}: {
  mode: TerminalThemeMode;
  onSelectMode: (m: TerminalThemeMode) => void;
  onOpenCustomizer: () => void;
}) {
  const [paletteOpen, setPaletteOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    const onOpenCmdk = () => setPaletteOpen(true);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("porta:open-cmdk", onOpenCmdk);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("porta:open-cmdk", onOpenCmdk);
    };
  }, []);

  return (
    <CommandPalette
      open={paletteOpen}
      mode={mode}
      onClose={() => setPaletteOpen(false)}
      onSelectMode={onSelectMode}
      onOpenCustomizer={onOpenCustomizer}
    />
  );
}

export function ThemeDrawer({
  open,
  theme,
  brandMark = DEFAULT_BRAND_MARK,
  updateCheckTick = 0,
  onBrandMarkChange,
  onOpenIconPicker,
  onOpenCredits,
  onOpenOnboarding,
  onChange,
  onClose,
}: ThemeDrawerProps) {
  if (!open) return null;

  const updateCustomPalette = (key: keyof TerminalPalette, value: string) => {
    onChange({
      ...theme,
      mode: "custom",
      custom: {
        ...theme.custom,
        presetId: "manual",
        palette: { ...theme.custom.palette, [key]: value },
      },
    });
  };

  const selectFamily = (family: MinimalStyleFamily) => {
    const scheme = resolveEffectiveAppearance(theme).scheme;
    onChange({
      ...theme,
      mode:
        theme.mode === "day" || theme.mode === "night"
          ? theme.mode
          : scheme === "dark"
            ? "night"
            : "day",
      styleFamily: family,
    });
  };

  return (
    <div className="theme-backdrop" onClick={onClose}>
      <aside
        className="theme-sheet"
        aria-label="外观与主题设置"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="theme-sheet-head">
          <h2 className="theme-sheet-title">外观与主题体系</h2>
          <Button size="sm" variant="quiet" onClick={onClose}>
            <Icon name="close" size={13} />
            关闭
          </Button>
        </div>

        <section>
          <SectionHeader title="日夜节律（默认跟随系统）" />
          <div className="theme-preset-list">
            <Button
              variant={theme.mode === "system" ? "primary" : "default"}
              className="theme-preset-btn"
              onClick={(e) => {
                const { x, y } = eventButtonCenter(e);
                onChange({ ...theme, mode: "system" }, x, y);
              }}
            >
              <span className="rail-item-label">
                <Icon name="monitor" size={14} />
                <span>跟随系统自动切换（默认）</span>
              </span>
              <span className="theme-swatch-tag">日：温润书页 · 夜：现代云白</span>
            </Button>
            <Button
              variant={theme.mode === "day" ? "primary" : "default"}
              className="theme-preset-btn"
              onClick={(e) => {
                const { x, y } = eventButtonCenter(e);
                onChange({ ...theme, mode: "day", styleFamily: "paper" }, x, y);
              }}
            >
              <span className="rail-item-label">
                <Icon name="sun" size={14} />
                <span>锁定日间：温润书页</span>
              </span>
              <span className="theme-swatch-tag">暖棉纸底 · 松墨正文</span>
            </Button>
            <Button
              variant={theme.mode === "night" ? "primary" : "default"}
              className="theme-preset-btn"
              onClick={(e) => {
                const { x, y } = eventButtonCenter(e);
                onChange({ ...theme, mode: "night", styleFamily: "modern" }, x, y);
              }}
            >
              <span className="rail-item-label">
                <Icon name="moon" size={14} />
                <span>锁定夜间：现代云白 · 夜</span>
              </span>
              <span className="theme-swatch-tag">柔雾深灰 · 呼吸感暗色</span>
            </Button>
          </div>
        </section>

        <section>
          <SectionHeader
            title="专属模式（仅限手动开启）"
            actions={<Tag tone="info">不随系统自动触发</Tag>}
          />
          <div className="theme-preset-list">
            <Button
              variant={theme.mode === "terminal-night" ? "primary" : "default"}
              className="theme-preset-btn"
              onClick={(e) => {
                const { x, y } = eventButtonCenter(e);
                onChange({ ...theme, mode: "terminal-night" }, x, y);
              }}
            >
              <span className="rail-item-label">
                <Icon name="terminal" size={14} />
                <span>终端黑夜模式</span>
              </span>
              <span className="theme-swatch-tag">碳黑底 · 柔和磷光翡翠</span>
            </Button>
          </div>
          {theme.mode === "terminal-night" && (
            <label className="ext-check-row studio-top-gap">
              <input
                type="checkbox"
                checked={theme.nightScanlines}
                onChange={(e) => onChange({ ...theme, nightScanlines: e.target.checked })}
              />
              <span>叠加极淡 CRT 光栅纹理（仅终端黑夜生效）</span>
            </label>
          )}
        </section>

        <section>
          <SectionHeader title="手动微调极简家族（可选）" />
          <div className="theme-preset-list">
            {STYLE_FAMILY_OPTIONS.map((opt) => (
              <Button
                key={opt.id}
                variant={
                  (theme.mode === "day" || theme.mode === "night") && theme.styleFamily === opt.id
                    ? "primary"
                    : "default"
                }
                className="theme-preset-btn"
                onClick={() => selectFamily(opt.id)}
              >
                <span>{opt.label}</span>
                <span className="theme-swatch-tag">{opt.subtitle}</span>
              </Button>
            ))}
          </div>
        </section>

        <section>
          <SectionHeader
            title="自定义色板预设"
            actions={
              <Button
                size="sm"
                variant="quiet"
                onClick={() =>
                  onChange({
                    ...theme,
                    mode: "custom",
                    custom: {
                      presetId: "obsidian-soft",
                      palette: { ...MODERN_NIGHT_PALETTE },
                      scanlines: false,
                      glow: false,
                      colorScheme: "dark",
                    },
                  })
                }
              >
                重置深色基线
              </Button>
            }
          />
          <div className="theme-preset-list">
            {CUSTOM_PRESETS.map((preset) => (
              <Button
                key={preset.id}
                variant={
                  theme.mode === "custom" && theme.custom.presetId === preset.id
                    ? "primary"
                    : "default"
                }
                className="theme-preset-btn"
                onClick={() =>
                  onChange({
                    ...theme,
                    mode: "custom",
                    custom: {
                      presetId: preset.id,
                      palette: { ...preset.palette },
                      scanlines: false,
                      glow: false,
                      colorScheme: preset.colorScheme,
                    },
                  })
                }
              >
                <span>{preset.label}</span>
                <span className="theme-swatch-tag">{preset.palette.fg}</span>
              </Button>
            ))}
          </div>

          <div className="theme-color-grid">
            {COLOR_FIELDS.map(({ key, label }) => (
              <label key={key} className="theme-color-field">
                <span>{label}</span>
                <div className="theme-color-inputs">
                  <input
                    type="color"
                    aria-label={label}
                    className="theme-color-picker"
                    value={theme.custom.palette[key]}
                    onChange={(e) => updateCustomPalette(key, e.target.value)}
                  />
                  <input
                    className="ui-input ui-input--mono theme-hex-input"
                    value={theme.custom.palette[key]}
                    onChange={(e) => updateCustomPalette(key, e.target.value)}
                  />
                </div>
              </label>
            ))}
          </div>
        </section>

        {onBrandMarkChange && (
          <section>
            <SectionHeader
              title="品牌与致谢"
              actions={
                <div className="studio-row">
                  {onOpenOnboarding && (
                    <Button
                      size="sm"
                      variant="quiet"
                      onClick={() => {
                        onClose();
                        onOpenOnboarding();
                      }}
                    >
                      <Icon name="sparkles" size={12} />
                      快速引导
                    </Button>
                  )}
                  {onOpenIconPicker && (
                    <Button
                      size="sm"
                      variant="quiet"
                      onClick={() => {
                        onClose();
                        onOpenIconPicker();
                      }}
                    >
                      图标挑选台
                    </Button>
                  )}
                  {onOpenCredits && (
                    <Button
                      size="sm"
                      variant="quiet"
                      onClick={() => {
                        onClose();
                        onOpenCredits();
                      }}
                    >
                      <Icon name="heart" size={12} />
                      致谢列表
                    </Button>
                  )}
                </div>
              }
            />
            <div className="theme-preset-list">
              {BRAND_MARK_OPTIONS.map((opt) => (
                <Button
                  key={opt.code}
                  size="sm"
                  variant={brandMark === opt.code ? "primary" : "default"}
                  className="theme-preset-btn"
                  onClick={() => onBrandMarkChange(opt.code)}
                >
                  <span className="rail-item-label">
                    <BrandMark variant={opt.code} size={16} />
                    <span>{opt.name}</span>
                  </span>
                  <span className="theme-swatch-tag">{opt.subtitle}</span>
                </Button>
              ))}
            </div>
          </section>
        )}

        <DesktopUpdateCard autoCheckTick={updateCheckTick} />
      </aside>
    </div>
  );
}
