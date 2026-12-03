/**
 * hlhaya 终端三模主题引擎（Night 夜间磷光 / Day 白天纸底墨绿 / Custom 自定义调色台）
 * 严格对齐 D:\AAA PROJECT\hlhaya-user-ui\src\theme\{terminal-tokens.json,palette-variables.json,terminal.css}：
 * 夜间拒绝大面积刺眼荧光洗底，主按钮采用 emerald-950/0.55 近黑深墨绿底配 1px 磷光描边。
 */

export type TerminalThemeMode = "night" | "day" | "custom";

export interface TerminalPalette {
  bg: string;
  panel: string;
  raised: string;
  line: string;
  lineSoft: string;
  fg: string;
  text: string;
  dim: string;
  faint: string;
  bright: string;
  ok: string;
  warn: string;
  danger: string;
  info: string;
}

export interface CustomThemeSettings {
  presetId: string;
  palette: TerminalPalette;
  scanlines: boolean;
  glow: boolean;
  colorScheme: "dark" | "light";
}

export interface ThemeState {
  mode: TerminalThemeMode;
  nightScanlines: boolean;
  custom: CustomThemeSettings;
}

export const HLHAYA_NIGHT_PALETTE: TerminalPalette = {
  bg: "#000000",
  panel: "#020b07",
  raised: "#051710",
  line: "#004d2f",
  lineSoft: "#00331f",
  fg: "#00ff9c",
  text: "#00e08a",
  dim: "#00a869",
  faint: "#00915a",
  bright: "#e6fff2",
  ok: "#4dffb5",
  warn: "#ffcc1a",
  danger: "#ff5252",
  info: "#5c9dff",
};

export const HLHAYA_DAY_PALETTE: TerminalPalette = {
  bg: "#f5f2e9",
  panel: "#ece8dc",
  raised: "#e3decf",
  line: "#b7c4b4",
  lineSoft: "#d6d9cc",
  fg: "#00703f",
  text: "#1c3a2b",
  dim: "#3d5e4d",
  faint: "#4d6b5b",
  bright: "#0b1f15",
  ok: "#036b4d",
  warn: "#8a5300",
  danger: "#b3261e",
  info: "#1f4fb8",
};

export interface CustomPreset {
  id: string;
  label: string;
  colorScheme: "dark" | "light";
  scanlines: boolean;
  glow: boolean;
  palette: TerminalPalette;
}

export const CUSTOM_PRESETS: CustomPreset[] = [
  {
    id: "amber-p3",
    label: "P3 琥珀显像管",
    colorScheme: "dark",
    scanlines: true,
    glow: true,
    palette: {
      bg: "#080500",
      panel: "#100a02",
      raised: "#1a1104",
      line: "#593a0a",
      lineSoft: "#382406",
      fg: "#ffb000",
      text: "#e69d00",
      dim: "#b37700",
      faint: "#8c5d00",
      bright: "#fff2cc",
      ok: "#7be068",
      warn: "#ffd166",
      danger: "#ff5c4d",
      info: "#6ec1ff",
    },
  },
  {
    id: "ice-telex",
    label: "深海冰蓝电传",
    colorScheme: "dark",
    scanlines: false,
    glow: true,
    palette: {
      bg: "#02080f",
      panel: "#05101b",
      raised: "#0a1b2d",
      line: "#16436b",
      lineSoft: "#0d2b45",
      fg: "#38bdf8",
      text: "#93dcff",
      dim: "#4d8fb3",
      faint: "#366985",
      bright: "#eef9ff",
      ok: "#34d399",
      warn: "#fbbf24",
      danger: "#f87171",
      info: "#60a5fa",
    },
  },
  {
    id: "warm-blueprint",
    label: "档案墨蓝纸本",
    colorScheme: "light",
    scanlines: false,
    glow: false,
    palette: {
      bg: "#f2efe9",
      panel: "#e8e3d9",
      raised: "#dcd5c7",
      line: "#a8b4c0",
      lineSoft: "#cbd2d9",
      fg: "#184a78",
      text: "#1d2d3d",
      dim: "#4c6275",
      faint: "#687d8f",
      bright: "#0c1926",
      ok: "#136f50",
      warn: "#8f5400",
      danger: "#ad2323",
      info: "#184a78",
    },
  },
];

const STORAGE_KEY = "hlhaya_porta.theme.v1";

export function loadThemeState(): ThemeState {
  const fallback: ThemeState = {
    mode: "night",
    nightScanlines: true,
    custom: {
      presetId: CUSTOM_PRESETS[0].id,
      palette: { ...CUSTOM_PRESETS[0].palette },
      scanlines: CUSTOM_PRESETS[0].scanlines,
      glow: CUSTOM_PRESETS[0].glow,
      colorScheme: CUSTOM_PRESETS[0].colorScheme,
    },
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ThemeState>;
    if (parsed.mode !== "night" && parsed.mode !== "day" && parsed.mode !== "custom") {
      return fallback;
    }
    return {
      mode: parsed.mode,
      nightScanlines: parsed.nightScanlines ?? true,
      custom: {
        presetId: parsed.custom?.presetId ?? fallback.custom.presetId,
        palette: { ...fallback.custom.palette, ...(parsed.custom?.palette ?? {}) },
        scanlines: parsed.custom?.scanlines ?? fallback.custom.scanlines,
        glow: parsed.custom?.glow ?? fallback.custom.glow,
        colorScheme: parsed.custom?.colorScheme === "light" ? "light" : "dark",
      },
    };
  } catch {
    return fallback;
  }
}

export function saveThemeState(state: ThemeState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 浏览器受限存储环境静默回退
  }
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return `rgba(0, 255, 156, ${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some(Number.isNaN)) return `rgba(0, 255, 156, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function applyThemeToDocument(state: ThemeState): void {
  const root = document.documentElement;
  const palette =
    state.mode === "night"
      ? HLHAYA_NIGHT_PALETTE
      : state.mode === "day"
        ? HLHAYA_DAY_PALETTE
        : state.custom.palette;

  const scheme =
    state.mode === "night" ? "dark" : state.mode === "day" ? "light" : state.custom.colorScheme;
  const useGlow =
    state.mode === "night" ? true : state.mode === "day" ? false : state.custom.glow;
  const useScanlines =
    state.mode === "night"
      ? state.nightScanlines
      : state.mode === "day"
        ? false
        : state.custom.scanlines;

  root.dataset.siteTheme = "terminal";
  root.dataset.termMode = state.mode;
  root.dataset.scanlines = useScanlines ? "on" : "off";
  root.style.colorScheme = scheme;

  // 原版 hlhaya-user-ui 关键克制色值：
  // Night 模式下按钮采用 emerald-950/0.55 (8,26,18) 与 emerald-900/0.65 (17,56,40)，不做高饱和荧光块
  const btnPrimaryBg =
    state.mode === "night"
      ? "rgba(8, 26, 18, 0.58)"
      : state.mode === "day"
        ? "rgba(0, 112, 63, 0.09)"
        : hexToRgba(palette.fg, scheme === "light" ? 0.1 : 0.08);
  const btnPrimaryHover =
    state.mode === "night"
      ? "rgba(17, 56, 40, 0.68)"
      : state.mode === "day"
        ? "rgba(0, 112, 63, 0.16)"
        : hexToRgba(palette.fg, scheme === "light" ? 0.16 : 0.14);
  const wash =
    state.mode === "night"
      ? "rgba(0, 255, 156, 0.045)"
      : hexToRgba(palette.fg, scheme === "light" ? 0.08 : 0.05);
  const washStrong =
    state.mode === "night"
      ? "rgba(0, 255, 156, 0.085)"
      : hexToRgba(palette.fg, scheme === "light" ? 0.14 : 0.09);
  const proseColor = state.mode === "night" ? "#9fe3c2" : palette.text;

  const entries: Array<[string, string]> = [
    ["--term-bg", palette.bg],
    ["--term-panel", palette.panel],
    ["--term-raised", palette.raised],
    ["--term-line", palette.line],
    ["--term-line-soft", palette.lineSoft],
    ["--term-fg", palette.fg],
    ["--term-text", palette.text],
    ["--term-prose", proseColor],
    ["--term-dim", palette.dim],
    ["--term-faint", palette.faint],
    ["--term-bright", palette.bright],
    ["--term-ok", palette.ok],
    ["--term-warn", palette.warn],
    ["--term-danger", palette.danger],
    ["--term-info", palette.info],
    ["--term-glow", useGlow ? hexToRgba(palette.fg, 0.28) : "transparent"],
    ["--term-wash", wash],
    ["--term-wash-strong", washStrong],
    ["--term-btn-primary-bg", btnPrimaryBg],
    ["--term-btn-primary-hover", btnPrimaryHover],
    ["--term-scrollbar", state.mode === "night" ? "rgba(0, 168, 105, 0.42)" : palette.line],
    [
      "--term-cmdk-shadow",
      scheme === "light"
        ? "0 0 0 1px var(--term-line)"
        : "0 0 0 1px var(--term-line-soft), 0 0 24px rgba(0, 255, 156, 0.1)",
    ],
    ["--term-scrim", scheme === "light" ? "rgba(20, 30, 24, 0.35)" : "rgba(0, 0, 0, 0.82)"],
  ];

  for (const [key, val] of entries) {
    root.style.setProperty(key, val);
  }
}
