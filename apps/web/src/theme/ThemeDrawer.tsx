import { useEffect, useState } from "react";
import { DEFAULT_BRAND_MARK } from "../ui/BrandMark";
import {
  BRAND_MARK_OPTIONS,
  BrandMark,
  Button,
  Icon,
  SectionHeader,
  type BrandMarkVariant,
} from "../ui";
import { CommandPalette } from "./CommandPalette";
import {
  CUSTOM_PRESETS,
  HLHAYA_NIGHT_PALETTE,
  type TerminalPalette,
  type TerminalThemeMode,
  type ThemeState,
} from "./tokens";
import "./theme-drawer.css";

interface ThemeDrawerProps {
  open: boolean;
  theme: ThemeState;
  brandMark?: BrandMarkVariant;
  onBrandMarkChange?: (next: BrandMarkVariant) => void;
  onOpenIconPicker?: () => void;
  onChange: (next: ThemeState) => void;
  onClose: () => void;
}

const COLOR_FIELDS: Array<{ key: keyof TerminalPalette; label: string }> = [
  { key: "bg", label: "背景底色 (--term-bg)" },
  { key: "panel", label: "侧栏面板 (--term-panel)" },
  { key: "raised", label: "浮起容器 (--term-raised)" },
  { key: "line", label: "结构框线 (--term-line)" },
  { key: "fg", label: "终端主色 (--term-fg)" },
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
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <>
      <div className="theme-switch-bar" role="group" aria-label="终端命令与主题切换">
        <Button
          size="sm"
          variant="quiet"
          title="打开全局命令面板 (Ctrl+K)"
          onClick={() => setPaletteOpen(true)}
        >
          <Icon name="search" size={12} />
          <span className="mono">Ctrl+K</span>
        </Button>
        <Button
          size="sm"
          variant={mode === "day" ? "primary" : "default"}
          onClick={() => onSelectMode("day")}
        >
          白天
        </Button>
        <Button
          size="sm"
          variant={mode === "night" ? "primary" : "default"}
          onClick={() => onSelectMode("night")}
        >
          夜间
        </Button>
        <Button
          size="sm"
          variant={mode === "custom" ? "primary" : "quiet"}
          title="打开主题调色与品牌徽标面板"
          onClick={onOpenCustomizer}
        >
          <Icon name="sliders" size={13} />
          调色台
        </Button>
      </div>

      <CommandPalette
        open={paletteOpen}
        mode={mode}
        onClose={() => setPaletteOpen(false)}
        onSelectMode={onSelectMode}
        onOpenCustomizer={onOpenCustomizer}
      />
    </>
  );
}

export function ThemeDrawer({
  open,
  theme,
  brandMark = DEFAULT_BRAND_MARK,
  onBrandMarkChange,
  onOpenIconPicker,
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

  const resetCustomToNight = () => {
    onChange({
      ...theme,
      mode: "custom",
      custom: {
        presetId: "hlhaya-night-clone",
        palette: { ...HLHAYA_NIGHT_PALETTE },
        scanlines: true,
        glow: true,
        colorScheme: "dark",
      },
    });
  };

  return (
    <div className="theme-backdrop" onClick={onClose}>
      <aside
        className="theme-sheet"
        aria-label="终端主题调色台"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="theme-sheet-head">
          <h2 className="theme-sheet-title">// 终端主题与调色台</h2>
          <Button size="sm" onClick={onClose}>
            <Icon name="close" size={13} />
            关闭
          </Button>
        </div>

        <section>
          <SectionHeader title="主题模式" />
          <div className="theme-mode-grid">
            <Button
              variant={theme.mode === "night" ? "primary" : "default"}
              onClick={() => onChange({ ...theme, mode: "night" })}
            >
              夜间磷光
            </Button>
            <Button
              variant={theme.mode === "day" ? "primary" : "default"}
              onClick={() => onChange({ ...theme, mode: "day" })}
            >
              白天纸墨
            </Button>
            <Button
              variant={theme.mode === "custom" ? "primary" : "default"}
              onClick={() => onChange({ ...theme, mode: "custom" })}
            >
              自定义
            </Button>
          </div>
          {theme.mode === "night" && (
            <div className="theme-toggle-row">
              <label className="theme-checkbox-label">
                <input
                  type="checkbox"
                  checked={theme.nightScanlines}
                  onChange={(e) => onChange({ ...theme, nightScanlines: e.target.checked })}
                />
                <span>启用夜间扫描线质感</span>
              </label>
            </div>
          )}
        </section>

        <section>
          <SectionHeader title="自定义预设模板" />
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
                      scanlines: preset.scanlines,
                      glow: preset.glow,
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
        </section>

        <section>
          <SectionHeader
            title="色值令牌精调"
            actions={
              <Button size="sm" variant="quiet" onClick={resetCustomToNight}>
                从主站夜间色克隆
              </Button>
            }
          />
          <div className="theme-toggle-row">
            <label className="theme-checkbox-label">
              <input
                type="checkbox"
                checked={theme.custom.scanlines}
                onChange={(e) =>
                  onChange({
                    ...theme,
                    mode: "custom",
                    custom: { ...theme.custom, scanlines: e.target.checked },
                  })
                }
              />
              <span>扫描线</span>
            </label>
            <label className="theme-checkbox-label">
              <input
                type="checkbox"
                checked={theme.custom.glow}
                onChange={(e) =>
                  onChange({
                    ...theme,
                    mode: "custom",
                    custom: { ...theme.custom, glow: e.target.checked },
                  })
                }
              />
              <span>字符微光</span>
            </label>
            <Button
              size="sm"
              onClick={() =>
                onChange({
                  ...theme,
                  mode: "custom",
                  custom: {
                    ...theme.custom,
                    colorScheme: theme.custom.colorScheme === "dark" ? "light" : "dark",
                  },
                })
              }
            >
              极性：{theme.custom.colorScheme === "dark" ? "深底" : "浅底"}
            </Button>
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
              title="品牌徽标与配色"
              actions={
                onOpenIconPicker ? (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      onClose();
                      onOpenIconPicker();
                    }}
                  >
                    打开图标配色台
                  </Button>
                ) : undefined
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
                    <span>
                      #{opt.code} {opt.name}
                    </span>
                  </span>
                  <span className="theme-swatch-tag">{opt.subtitle}</span>
                </Button>
              ))}
            </div>
          </section>
        )}
      </aside>
    </div>
  );
}
