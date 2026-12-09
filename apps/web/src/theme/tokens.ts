/**
 * Porta 主题引擎（v3）
 * - 默认跟随系统（system）：白天自动采用「温润书页 · 日」，夜晚自动采用「现代云白 · 夜」
 * - 独立「终端黑夜」模式（terminal-night）：仅限用户手动开启，跟随系统时绝不自动切入
 */

export type TerminalThemeMode = "system" | "day" | "night" | "terminal-night" | "custom";
export type MinimalStyleFamily = "modern" | "paper" | "swiss";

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
  styleFamily: MinimalStyleFamily;
  nightScanlines: boolean;
  custom: CustomThemeSettings;
}

export const STYLE_FAMILY_OPTIONS: Array<{
  id: MinimalStyleFamily;
  label: string;
  subtitle: string;
}> = [
  { id: "paper", label: "温润书页", subtitle: "日间默认 · 暖棉纸底 · 静谧松墨" },
  { id: "modern", label: "现代云白", subtitle: "夜间默认 · 柔雾深灰 · 呼吸感无框层次" },
  { id: "swiss", label: "瑞士精密", subtitle: "微倒角几何 · 极淡发丝线 · 秩序留白" },
];

export const MODERN_DAY_PALETTE: TerminalPalette = {
  bg: "#fbfbfa",
  panel: "#f4f4f2",
  raised: "#ffffff",
  line: "#e4e4e0",
  lineSoft: "#eeeeeb",
  fg: "#2f323a",
  text: "#26282e",
  dim: "#686c77",
  faint: "#8b909c",
  bright: "#14161a",
  ok: "#1d7a52",
  warn: "#9c6208",
  danger: "#c83737",
  info: "#2f65d9",
};

export const MODERN_NIGHT_PALETTE: TerminalPalette = {
  bg: "#131417",
  panel: "#181a1f",
  raised: "#1f2229",
  line: "#2b2f3a",
  lineSoft: "#22252e",
  fg: "#e6e8ef",
  text: "#dadde6",
  dim: "#9298a8",
  faint: "#6e7485",
  bright: "#f7f8fb",
  ok: "#46d18f",
  warn: "#f0b24c",
  danger: "#f27474",
  info: "#6ca6f9",
};

export const PAPER_DAY_PALETTE: TerminalPalette = {
  bg: "#f8f6f0",
  panel: "#f1ede4",
  raised: "#fdfcf9",
  line: "#e1dacd",
  lineSoft: "#ebe5da",
  fg: "#2d6048",
  text: "#2a2722",
  dim: "#6c655a",
  faint: "#8f877b",
  bright: "#191714",
  ok: "#266e4e",
  warn: "#915b0c",
  danger: "#b8392e",
  info: "#315b96",
};

export const PAPER_NIGHT_PALETTE: TerminalPalette = {
  bg: "#161513",
  panel: "#1c1a17",
  raised: "#23211d",
  line: "#33302a",
  lineSoft: "#27241f",
  fg: "#88cba8",
  text: "#e5dfd4",
  dim: "#9f978a",
  faint: "#7a7368",
  bright: "#f5f1e8",
  ok: "#67c798",
  warn: "#e3ae54",
  danger: "#ea766b",
  info: "#80ace8",
};

export const SWISS_DAY_PALETTE: TerminalPalette = {
  bg: "#f8f9f8",
  panel: "#f0f2f1",
  raised: "#ffffff",
  line: "#d7deda",
  lineSoft: "#e5eae7",
  fg: "#146346",
  text: "#1b2420",
  dim: "#596861",
  faint: "#7c8b84",
  bright: "#0d1612",
  ok: "#146346",
  warn: "#8c5706",
  danger: "#b83028",
  info: "#2454cf",
};

export const SWISS_NIGHT_PALETTE: TerminalPalette = {
  bg: "#0e1110",
  panel: "#141816",
  raised: "#1a201d",
  line: "#27332e",
  lineSoft: "#1e2723",
  fg: "#42dfa0",
  text: "#dbe5e0",
  dim: "#879c92",
  faint: "#667a71",
  bright: "#f1f8f5",
  ok: "#42dfa0",
  warn: "#efb643",
  danger: "#f07171",
  info: "#68a6fa",
};

/** 仅限手动开启的「终端黑夜」专属色板（低眩光翡翠磷光 + 精密碳黑底） */
export const TERMINAL_NIGHT_PALETTE: TerminalPalette = {
  bg: "#0a0e0c",
  panel: "#0f1512",
  raised: "#151d19",
  line: "#223229",
  lineSoft: "#18241e",
  fg: "#4be39a",
  text: "#d5e6dc",
  dim: "#7f998b",
  faint: "#597064",
  bright: "#effaf3",
  ok: "#4be39a",
  warn: "#efb645",
  danger: "#f07171",
  info: "#66adf8",
};

export const HLHAYA_DAY_PALETTE = PAPER_DAY_PALETTE;
export const HLHAYA_NIGHT_PALETTE = MODERN_NIGHT_PALETTE;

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
    id: "obsidian-soft",
    label: "现代云白 · 夜（柔雾深灰）",
    colorScheme: "dark",
    scanlines: false,
    glow: false,
    palette: MODERN_NIGHT_PALETTE,
  },
  {
    id: "warm-linen",
    label: "温润书页 · 日（暖棉松墨）",
    colorScheme: "light",
    scanlines: false,
    glow: false,
    palette: PAPER_DAY_PALETTE,
  },
  {
    id: "amber-terminal",
    label: "琥珀复古终端（深色）",
    colorScheme: "dark",
    scanlines: false,
    glow: false,
    palette: {
      bg: "#0e0b08",
      panel: "#15110c",
      raised: "#1d1710",
      line: "#332819",
      lineSoft: "#241c12",
      fg: "#f2b24c",
      text: "#e9dcc9",
      dim: "#9f8e76",
      faint: "#756754",
      bright: "#fbf3e6",
      ok: "#6fd08c",
      warn: "#f2b24c",
      danger: "#ef7368",
      info: "#7ab0f5",
    },
  },
];

const STORAGE_KEY = "hlhaya_porta.theme.v3";

function parseStyleFamily(v: unknown): MinimalStyleFamily {
  if (v === "paper" || v === "swiss" || v === "modern") return v;
  return "paper";
}

function parseMode(v: unknown): TerminalThemeMode | undefined {
  if (
    v === "system" ||
    v === "day" ||
    v === "night" ||
    v === "terminal-night" ||
    v === "custom"
  ) {
    return v;
  }
  return undefined;
}

export function prefersSystemDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function resolveEffectiveAppearance(state: ThemeState): {
  scheme: "light" | "dark";
  family: MinimalStyleFamily | "terminal";
  palette: TerminalPalette;
} {
  if (state.mode === "terminal-night") {
    return { scheme: "dark", family: "terminal", palette: TERMINAL_NIGHT_PALETTE };
  }
  if (state.mode === "custom") {
    return {
      scheme: state.custom.colorScheme,
      family: state.styleFamily,
      palette: state.custom.palette,
    };
  }
  // 跟随系统时：白天 -> 温润书页（paper），黑夜 -> 现代云白（modern），绝不自动进 terminal-night
  if (state.mode === "system") {
    const isDark = prefersSystemDark();
    return isDark
      ? { scheme: "dark", family: "modern", palette: MODERN_NIGHT_PALETTE }
      : { scheme: "light", family: "paper", palette: PAPER_DAY_PALETTE };
  }
  if (state.mode === "day") {
    const fam = state.styleFamily || "paper";
    const pal =
      fam === "modern" ? MODERN_DAY_PALETTE : fam === "swiss" ? SWISS_DAY_PALETTE : PAPER_DAY_PALETTE;
    return { scheme: "light", family: fam, palette: pal };
  }
  // mode === "night"：默认采用现代云白夜间色板
  const fam = state.styleFamily || "modern";
  const pal =
    fam === "paper"
      ? PAPER_NIGHT_PALETTE
      : fam === "swiss"
        ? SWISS_NIGHT_PALETTE
        : MODERN_NIGHT_PALETTE;
  return { scheme: "dark", family: fam, palette: pal };
}

export function loadThemeState(): ThemeState {
  const params =
    typeof window !== "undefined" ? new URLSearchParams(window.location?.search ?? "") : null;
  const queryStyle = params?.get("style");
  const queryMode = parseMode(params?.get("mode"));

  const fallback: ThemeState = {
    mode: queryMode ?? "system",
    styleFamily: queryStyle ? parseStyleFamily(queryStyle) : "paper",
    nightScanlines: false,
    custom: {
      presetId: CUSTOM_PRESETS[0].id,
      palette: { ...CUSTOM_PRESETS[0].palette },
      scanlines: false,
      glow: false,
      colorScheme: CUSTOM_PRESETS[0].colorScheme,
    },
  };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ThemeState>;
    const savedMode = parseMode(parsed.mode) ?? fallback.mode;
    return {
      mode: queryMode ?? savedMode,
      styleFamily: queryStyle ? parseStyleFamily(queryStyle) : parseStyleFamily(parsed.styleFamily),
      nightScanlines: Boolean(parsed.nightScanlines),
      custom: {
        presetId: parsed.custom?.presetId ?? fallback.custom.presetId,
        palette: { ...fallback.custom.palette, ...(parsed.custom?.palette ?? {}) },
        scanlines: false,
        glow: false,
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
    // ignore storage quota errors
  }
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "").trim();
  if (clean.length !== 6) return `rgba(40, 44, 52, ${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some(Number.isNaN)) return `rgba(40, 44, 52, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function applyThemeToDocument(state: ThemeState): void {
  const root = document.documentElement;
  const { scheme, family, palette } = resolveEffectiveAppearance(state);

  root.dataset.siteTheme = family === "terminal" ? "terminal" : "minimal";
  root.dataset.styleFamily = family;
  root.dataset.termMode = state.mode;
  root.dataset.termScheme = scheme;
  root.dataset.scanlines =
    state.mode === "terminal-night" && state.nightScanlines ? "on" : "off";
  root.style.colorScheme = scheme;

  const radii =
    family === "modern"
      ? { sm: "8px", md: "13px", lg: "20px", pill: "999px" }
      : family === "paper"
        ? { sm: "6px", md: "10px", lg: "15px", pill: "999px" }
        : family === "terminal"
          ? { sm: "4px", md: "6px", lg: "10px", pill: "6px" }
          : { sm: "3px", md: "5px", lg: "8px", pill: "5px" };

  const isModernDark = family === "modern" && scheme === "dark" && state.mode !== "custom";
  const btnPrimaryBg = isModernDark
    ? "#e8eaf0"
    : hexToRgba(palette.fg, scheme === "light" ? 0.12 : 0.17);
  const btnPrimaryHover = isModernDark
    ? "#ffffff"
    : hexToRgba(palette.fg, scheme === "light" ? 0.18 : 0.25);
  const btnPrimaryText = isModernDark ? "#14161a" : palette.fg;

  const wash = hexToRgba(palette.text, scheme === "light" ? 0.044 : 0.068);
  const washStrong = hexToRgba(palette.text, scheme === "light" ? 0.082 : 0.12);
  const glass = hexToRgba(palette.raised, scheme === "light" ? 0.86 : 0.84);
  const floatShadow =
    scheme === "light"
      ? "0 10px 30px rgba(24, 22, 18, 0.06)"
      : "0 14px 38px rgba(0, 0, 0, 0.44)";

  const entries: Array<[string, string]> = [
    ["--term-bg", palette.bg],
    ["--term-panel", palette.panel],
    ["--term-raised", palette.raised],
    ["--term-glass", glass],
    ["--term-line", palette.line],
    ["--term-line-soft", palette.lineSoft],
    ["--term-fg", palette.fg],
    ["--term-text", palette.text],
    ["--term-prose", palette.text],
    ["--term-dim", palette.dim],
    ["--term-faint", palette.faint],
    ["--term-bright", palette.bright],
    ["--term-ok", palette.ok],
    ["--term-warn", palette.warn],
    ["--term-danger", palette.danger],
    ["--term-info", palette.info],
    ["--term-glow", family === "terminal" ? "rgba(75, 227, 154, 0.08)" : "transparent"],
    ["--term-wash", wash],
    ["--term-wash-strong", washStrong],
    ["--term-btn-primary-bg", btnPrimaryBg],
    ["--term-btn-primary-hover", btnPrimaryHover],
    ["--term-btn-primary-fg", btnPrimaryText],
    ["--term-float-shadow", floatShadow],
    ["--r-sm", radii.sm],
    ["--r-md", radii.md],
    ["--r-lg", radii.lg],
    ["--r-pill", radii.pill],
    ["--term-scrollbar", hexToRgba(palette.dim, 0.22)],
    [
      "--term-cmdk-shadow",
      scheme === "light"
        ? "0 20px 54px rgba(20, 18, 15, 0.13)"
        : "0 24px 64px rgba(0, 0, 0, 0.58)",
    ],
    ["--term-scrim", scheme === "light" ? "rgba(22, 20, 18, 0.2)" : "rgba(0, 0, 0, 0.56)"],
  ];

  for (const [key, val] of entries) {
    root.style.setProperty(key, val);
  }
}
