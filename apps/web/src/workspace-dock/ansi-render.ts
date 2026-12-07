export interface AnsiSegment {
  text: string;
  fgClass?: string;
  bgClass?: string;
  bold?: boolean;
  dim?: boolean;
  underline?: boolean;
}

// eslint-disable-next-line no-control-regex
const ANSI_TOKEN_RE = /\x1b\[([0-9;]*)m|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]/g;

const FG_MAP: Record<number, string> = {
  30: "ansi-fg-black",
  31: "ansi-fg-red",
  32: "ansi-fg-green",
  33: "ansi-fg-yellow",
  34: "ansi-fg-blue",
  35: "ansi-fg-magenta",
  36: "ansi-fg-cyan",
  37: "ansi-fg-white",
  90: "ansi-fg-bright-black",
  91: "ansi-fg-bright-red",
  92: "ansi-fg-bright-green",
  93: "ansi-fg-bright-yellow",
  94: "ansi-fg-bright-blue",
  95: "ansi-fg-bright-magenta",
  96: "ansi-fg-bright-cyan",
  97: "ansi-fg-bright-white",
};

const BG_MAP: Record<number, string> = {
  40: "ansi-bg-black",
  41: "ansi-bg-red",
  42: "ansi-bg-green",
  43: "ansi-bg-yellow",
  44: "ansi-bg-blue",
  45: "ansi-bg-magenta",
  46: "ansi-bg-cyan",
  47: "ansi-bg-white",
  100: "ansi-bg-bright-black",
  101: "ansi-bg-bright-red",
  102: "ansi-bg-bright-green",
  103: "ansi-bg-bright-yellow",
  104: "ansi-bg-bright-blue",
  105: "ansi-bg-bright-magenta",
  106: "ansi-bg-bright-cyan",
  107: "ansi-bg-bright-white",
};

interface StyleState {
  fgClass?: string;
  bgClass?: string;
  bold: boolean;
  dim: boolean;
  underline: boolean;
}

function applySgrCodes(state: StyleState, rawCodes: string): void {
  const parts = rawCodes === "" ? [0] : rawCodes.split(";").map((s) => Number(s || "0"));
  for (const code of parts) {
    if (!Number.isInteger(code)) continue;
    if (code === 0) {
      state.fgClass = undefined;
      state.bgClass = undefined;
      state.bold = false;
      state.dim = false;
      state.underline = false;
    } else if (code === 1) {
      state.bold = true;
    } else if (code === 2) {
      state.dim = true;
    } else if (code === 4) {
      state.underline = true;
    } else if (code === 22) {
      state.bold = false;
      state.dim = false;
    } else if (code === 24) {
      state.underline = false;
    } else if (code === 39) {
      state.fgClass = undefined;
    } else if (code === 49) {
      state.bgClass = undefined;
    } else if (FG_MAP[code]) {
      state.fgClass = FG_MAP[code];
    } else if (BG_MAP[code]) {
      state.bgClass = BG_MAP[code];
    }
  }
}

export function segmentClassName(seg: AnsiSegment): string {
  const classes: string[] = [];
  if (seg.fgClass) classes.push(seg.fgClass);
  if (seg.bgClass) classes.push(seg.bgClass);
  if (seg.bold) classes.push("ansi-bold");
  if (seg.dim) classes.push("ansi-dim");
  if (seg.underline) classes.push("ansi-underline");
  return classes.join(" ");
}

export function parseAnsiSegments(raw: string): AnsiSegment[] {
  if (!raw) return [];
  const state: StyleState = { bold: false, dim: false, underline: false };
  const segments: AnsiSegment[] = [];
  let lastIndex = 0;

  ANSI_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ANSI_TOKEN_RE.exec(raw)) !== null) {
    if (m.index > lastIndex) {
      const text = raw.slice(lastIndex, m.index).replace(/\x1b/g, "");
      if (text) {
        segments.push({
          text,
          ...(state.fgClass ? { fgClass: state.fgClass } : {}),
          ...(state.bgClass ? { bgClass: state.bgClass } : {}),
          ...(state.bold ? { bold: true } : {}),
          ...(state.dim ? { dim: true } : {}),
          ...(state.underline ? { underline: true } : {}),
        });
      }
    }
    if (m[1] !== undefined) {
      applySgrCodes(state, m[1]);
    }
    lastIndex = ANSI_TOKEN_RE.lastIndex;
  }

  if (lastIndex < raw.length) {
    const tail = raw.slice(lastIndex).replace(/\x1b/g, "");
    if (tail) {
      segments.push({
        text: tail,
        ...(state.fgClass ? { fgClass: state.fgClass } : {}),
        ...(state.bgClass ? { bgClass: state.bgClass } : {}),
        ...(state.bold ? { bold: true } : {}),
        ...(state.dim ? { dim: true } : {}),
        ...(state.underline ? { underline: true } : {}),
      });
    }
  }
  return segments;
}
