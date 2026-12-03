import {
  CUSTOM_PRESETS,
  type TerminalPalette,
  type TerminalThemeMode,
  type ThemeState,
} from "./tokens";

interface ThemeDrawerProps {
  open: boolean;
  theme: ThemeState;
  onChange: (next: ThemeState) => void;
  onClose: () => void;
}

const COLOR_FIELDS: Array<{ key: keyof TerminalPalette; label: string }> = [
  { key: "bg", label: "底色 --term-bg" },
  { key: "panel", label: "面板 --term-panel" },
  { key: "raised", label: "浮层 --term-raised" },
  { key: "line", label: "主框线 --term-line" },
  { key: "fg", label: "主强调 --term-fg" },
  { key: "text", label: "正文色 --term-text" },
  { key: "dim", label: "次级字 --term-dim" },
  { key: "bright", label: "高亮字 --term-bright" },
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
  return (
    <div style={{ display: "inline-flex", gap: 4, alignItems: "center" }} role="group" aria-label="终端主题模式">
      <button
        type="button"
        className={`btn btn-compact ${mode === "night" ? "btn-primary" : ""}`}
        onClick={() => onSelectMode("night")}
      >
        夜间
      </button>
      <button
        type="button"
        className={`btn btn-compact ${mode === "day" ? "btn-primary" : ""}`}
        onClick={() => onSelectMode("day")}
      >
        白天
      </button>
      <button
        type="button"
        className={`btn btn-compact ${mode === "custom" ? "btn-primary" : ""}`}
        onClick={() => {
          onSelectMode("custom");
          onOpenCustomizer();
        }}
      >
        自定义
      </button>
      <button
        type="button"
        className="btn btn-compact"
        title="展开终端调色与扫描线设置"
        onClick={onOpenCustomizer}
      >
        调色台
      </button>
    </div>
  );
}

export function ThemeDrawer({ open, theme, onChange, onClose }: ThemeDrawerProps) {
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

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        background: "var(--term-scrim)",
        zIndex: 80,
        display: "flex",
        justifyContent: "flex-end",
      }}
      onClick={onClose}
    >
      <aside
        className="term-panel"
        aria-label="终端主题调色台"
        style={{
          width: 360,
          height: "100%",
          overflowY: "auto",
          borderLeft: "1px solid var(--term-fg)",
          display: "flex",
          flexDirection: "column",
          gap: 14,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <strong className="term-glow-text">TERMINAL THEME // 终端调色台</strong>
          <button type="button" className="btn btn-compact" onClick={onClose}>
            关闭 [ESC]
          </button>
        </div>

        <div>
          <div className="term-heading">01 基准模式选择</div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
            {(["night", "day", "custom"] as const).map((m) => (
              <button
                key={m}
                type="button"
                className={`btn ${theme.mode === m ? "btn-primary" : ""}`}
                onClick={() => onChange({ ...theme, mode: m })}
              >
                {m === "night" ? "夜间磷光" : m === "day" ? "白天纸墨" : "自定义"}
              </button>
            ))}
          </div>
          {theme.mode === "night" && (
            <label style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={theme.nightScanlines}
                onChange={(e) => onChange({ ...theme, nightScanlines: e.target.checked })}
              />
              <span>开启夜间 CRT 扫描线叠层</span>
            </label>
          )}
        </div>

        <div>
          <div className="term-heading">02 自定义预设模板</div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {CUSTOM_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`btn ${
                  theme.mode === "custom" && theme.custom.presetId === preset.id ? "btn-primary" : ""
                }`}
                style={{ justifyContent: "space-between" }}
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
                <span style={{ color: preset.palette.fg, background: preset.palette.bg, padding: "1px 6px", border: `1px solid ${preset.palette.line}` }}>
                  {preset.palette.fg}
                </span>
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="term-heading">03 自定义令牌精调（实时保存）</div>
          <div style={{ display: "flex", gap: 12, marginBottom: 10 }}>
            <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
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
            <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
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
            <button
              type="button"
              className="btn btn-compact"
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
              底色极性: {theme.custom.colorScheme === "dark" ? "深底" : "浅底"}
            </button>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            {COLOR_FIELDS.map(({ key, label }) => (
              <label key={key} style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 11 }}>
                <span style={{ color: "var(--term-dim)" }}>{label}</span>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input
                    type="color"
                    aria-label={label}
                    value={theme.custom.palette[key]}
                    onChange={(e) => updateCustomPalette(key, e.target.value)}
                    style={{ width: 28, height: 28, padding: 0, border: "1px solid var(--term-line)", background: "transparent", cursor: "pointer" }}
                  />
                  <input
                    className="input"
                    value={theme.custom.palette[key]}
                    onChange={(e) => updateCustomPalette(key, e.target.value)}
                    style={{ width: "100%", padding: "4px 6px", fontSize: 11 }}
                  />
                </div>
              </label>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}
