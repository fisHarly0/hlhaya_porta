import type { SVGProps } from "react";

export type BrandMarkVariant =
  | "01" | "02" | "03" | "04" | "05" | "06" | "07" | "08"
  | "09" | "10" | "11" | "12" | "13" | "14" | "15" | "16";

export const DEFAULT_BRAND_MARK: BrandMarkVariant = "06";

export interface HexGatePalette {
  id: string;
  name: string;
  en: string;
  bezelTop: string;
  bezelBot: string;
  border: string;
  topFacet: string;
  rightFacet: string;
  bottomFacet: string;
  core: string;
  seam: string;
}

export const HEX_GATE_PALETTES: readonly HexGatePalette[] = [
  {
    id: "P01",
    name: "钛银黑曜",
    en: "Titanium & Obsidian",
    bezelTop: "#181C22",
    bezelBot: "#08090C",
    border: "#64748B",
    topFacet: "#F8FAFC",
    rightFacet: "#94A3B8",
    bottomFacet: "#334155",
    core: "#F1F5F9",
    seam: "#08090C",
  },
  {
    id: "P02",
    name: "黑金曜石",
    en: "Champagne Gold & Onyx",
    bezelTop: "#1B160E",
    bezelBot: "#090704",
    border: "#CA8A04",
    topFacet: "#FEF08A",
    rightFacet: "#D97706",
    bottomFacet: "#5C340E",
    core: "#FDE047",
    seam: "#090704",
  },
  {
    id: "P03",
    name: "博朗工业橙",
    en: "Braun Rams Orange",
    bezelTop: "#1E1B18",
    bezelBot: "#0C0A09",
    border: "#78716C",
    topFacet: "#F5F5F4",
    rightFacet: "#FF5500",
    bottomFacet: "#44403C",
    core: "#FF5500",
    seam: "#0C0A09",
  },
  {
    id: "P04",
    name: "深海冰蓝",
    en: "Arctic Sapphire",
    bezelTop: "#0D1A30",
    bezelBot: "#050914",
    border: "#38BDF8",
    topFacet: "#E0F2FE",
    rightFacet: "#0284C7",
    bottomFacet: "#1E3A8A",
    core: "#7DD3FC",
    seam: "#050914",
  },
  {
    id: "P05",
    name: "暗夜紫晶",
    en: "Obsidian Amethyst",
    bezelTop: "#1A0F2E",
    bezelBot: "#08040F",
    border: "#A855F7",
    topFacet: "#F3E8FF",
    rightFacet: "#9333EA",
    bottomFacet: "#3B0764",
    core: "#D8B4FE",
    seam: "#08040F",
  },
  {
    id: "P06",
    name: "徕卡朱砂",
    en: "Leica Vermilion",
    bezelTop: "#1A1A1E",
    bezelBot: "#09090B",
    border: "#EF4444",
    topFacet: "#F4F4F5",
    rightFacet: "#DC2626",
    bottomFacet: "#3F3F46",
    core: "#F87171",
    seam: "#09090B",
  },
  {
    id: "P07",
    name: "白瓷水墨",
    en: "Porcelain & Sumi Ink",
    bezelTop: "#FAF8F4",
    bezelBot: "#E4DFD3",
    border: "#27272A",
    topFacet: "#71717A",
    rightFacet: "#27272A",
    bottomFacet: "#09090B",
    core: "#18181B",
    seam: "#F4F1EA",
  },
  {
    id: "P08",
    name: "汝窑天青",
    en: "Ru-Kiln Celadon",
    bezelTop: "#121D1F",
    bezelBot: "#070C0D",
    border: "#5EEAD4",
    topFacet: "#E6F4F1",
    rightFacet: "#14B8A6",
    bottomFacet: "#134E4A",
    core: "#99F6E4",
    seam: "#070C0D",
  },
  {
    id: "P09",
    name: "真空管暖珀",
    en: "Nixie Tube Amber",
    bezelTop: "#1E1208",
    bezelBot: "#0A0602",
    border: "#F59E0B",
    topFacet: "#FEF3C7",
    rightFacet: "#F59E0B",
    bottomFacet: "#78350F",
    core: "#FBBF24",
    seam: "#0A0602",
  },
  {
    id: "P10",
    name: "三棱极光折光",
    en: "Dichroic Prism",
    bezelTop: "#121528",
    bezelBot: "#070811",
    border: "#818CF8",
    topFacet: "#67E8F9",
    rightFacet: "#818CF8",
    bottomFacet: "#EC4899",
    core: "#F8FAFC",
    seam: "#070811",
  },
  {
    id: "P11",
    name: "拉丝赤铜",
    en: "Brushed Rose-Copper",
    bezelTop: "#1D120E",
    bezelBot: "#0A0605",
    border: "#FB923C",
    topFacet: "#FFEDD5",
    rightFacet: "#EA580C",
    bottomFacet: "#572413",
    core: "#FDBA74",
    seam: "#0A0605",
  },
  {
    id: "P12",
    name: "极简纯白负片",
    en: "Architectural Mono",
    bezelTop: "#121212",
    bezelBot: "#000000",
    border: "#D4D4D4",
    topFacet: "#FFFFFF",
    rightFacet: "#A3A3A3",
    bottomFacet: "#262626",
    core: "#FFFFFF",
    seam: "#000000",
  },
] as const;

export interface BrandMarkMeta {
  code: BrandMarkVariant;
  name: string;
  subtitle: string;
  series: "vector" | "tactile";
  vectorBase: "01" | "02" | "03" | "04" | "05" | "06" | "07" | "08";
  svgPath?: string;
  sheetPath?: string;
  cropPos?: string;
  description: string;
}

const brandBase = import.meta.env.BASE_URL + "brand/";

export const BRAND_MARK_OPTIONS: readonly BrandMarkMeta[] = [
  { code: "01", name: "折光双柱门廊", subtitle: "Archway Monolith", series: "vector", vectorBase: "01", svgPath: brandBase + "candidates/01-archway-monolith.svg", description: "双切角立柱夹持 30° 折光门阈。" },
  { code: "02", name: "雕版旋轮印", subtitle: "Intaglio Rosette", series: "vector", vectorBase: "02", svgPath: brandBase + "candidates/02-intaglio-rosette.svg", description: "精密数学内摆线花盘配游标圈与四芒星。" },
  { code: "03", name: "四路分光棱镜", subtitle: "Quad-Protocol Prism", series: "vector", vectorBase: "03", svgPath: brandBase + "candidates/03-quad-protocol-prism.svg", description: "60° 双倒角晶体棱镜一分四平行协议光束。" },
  { code: "04", name: "瑞士负空间 P 门", subtitle: "Bauhaus P-Aperture", series: "vector", vectorBase: "04", svgPath: brandBase + "candidates/04-bauhaus-p-aperture.svg", description: "现代主义字母 P，负空间化作发光门洞。" },
  { code: "05", name: "示波器相位结", subtitle: "Tektronix Lissajous", series: "vector", vectorBase: "05", svgPath: brandBase + "candidates/05-tektronix-lissajous.svg", description: "十字准星配 3:2 锁相李萨如谐波结。" },
  { code: "06", name: "彭罗斯六角回环", subtitle: "Penrose Hex Gate", series: "vector", vectorBase: "06", svgPath: brandBase + "candidates/06-penrose-hex-gate.svg", description: "三阶明暗折面交织成不可能立体六角星门。" },
  { code: "07", name: "六叶光学光圈", subtitle: "Hex-Iris Shutter", series: "vector", vectorBase: "07", svgPath: brandBase + "candidates/07-hex-iris-shutter.svg", description: "六片相切快门围合正六边形发光瞳孔。" },
  { code: "08", name: "双轨谱系方印", subtitle: "Dual-Tree Seal", series: "vector", vectorBase: "08", svgPath: brandBase + "candidates/08-dual-tree-seal.svg", description: "八角篆刻方印内嵌工程位与界面位双轨。" },
  { code: "09", name: "翡翠光学柱镜门", subtitle: "Optical Glass Arch", series: "tactile", vectorBase: "01", sheetPath: brandBase + "tactile/sheet-09-12.jpg", cropPos: "14% 11%", description: "阳极氧化黑曜石底座嵌光学柱镜。" },
  { code: "10", name: "暗铬雕版四芒星章", subtitle: "Dark-Chrome Guilloche", series: "tactile", vectorBase: "02", sheetPath: brandBase + "tactile/sheet-09-12.jpg", cropPos: "86% 11%", description: "车削暗铬金属圆章嵌四芒星磷光核。" },
  { code: "11", name: "暗晶四路分光棱镜", subtitle: "Crystal Laser Prism", series: "tactile", vectorBase: "03", sheetPath: brandBase + "tactile/sheet-09-12.jpg", cropPos: "14% 83%", description: "烟熏黑晶体棱镜折射四道激光束。" },
  { code: "12", name: "钛黑六叶机械快门", subtitle: "Titanium Iris Blades", series: "tactile", vectorBase: "07", sheetPath: brandBase + "tactile/sheet-09-12.jpg", cropPos: "86% 83%", description: "拉丝黑钛六叶光圈围合发光核。" },
  { code: "13", name: "安藤阶梯建筑光缝", subtitle: "Stepped Brutalist Torii", series: "tactile", vectorBase: "01", sheetPath: brandBase + "tactile/sheet-13-16.jpg", cropPos: "14% 11%", description: "内退黑钢门框引向中央垂直光缝。" },
  { code: "14", name: "博朗钛金游标 P 门", subtitle: "Braun Titanium P-Lens", series: "tactile", vectorBase: "04", sheetPath: brandBase + "tactile/sheet-13-16.jpg", cropPos: "86% 11%", description: "深钛字母 P 镶嵌游标刻度视窗。" },
  { code: "15", name: "滚花表圈 CRT 示波镜", subtitle: "Knurled CRT Lissajous", series: "tactile", vectorBase: "05", sheetPath: brandBase + "tactile/sheet-13-16.jpg", cropPos: "14% 83%", description: "滚花表圈配烟色玻璃李萨如波形。" },
  { code: "16", name: "八角黑陶双轨契约印", subtitle: "Obsidian Ceramic Seal", series: "tactile", vectorBase: "08", sheetPath: brandBase + "tactile/sheet-13-16.jpg", cropPos: "86% 83%", description: "八角黑陶印镶嵌双轨与切面宝石。" },
] as const;

const BRAND_STORAGE_KEY = "porta:brand-mark-variant";
const HEX_PALETTE_STORAGE_KEY = "porta:hex-gate-palette";

export function loadBrandMarkVariant(): BrandMarkVariant {
  if (typeof window === "undefined") return "06";
  try {
    const raw = window.localStorage.getItem(BRAND_STORAGE_KEY);
    if (raw && BRAND_MARK_OPTIONS.some((o) => o.code === raw)) return raw as BrandMarkVariant;
  } catch {
    // 忽略受限环境读取异常
  }
  return "06";
}

export function saveBrandMarkVariant(variant: BrandMarkVariant): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BRAND_STORAGE_KEY, variant);
  } catch {
    // 忽略受限环境写入异常
  }
}

export function loadHexGatePalette(): HexGatePalette {
  if (typeof window === "undefined") return HEX_GATE_PALETTES[0];
  try {
    const raw = window.localStorage.getItem(HEX_PALETTE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<HexGatePalette>;
      if (parsed.topFacet && parsed.rightFacet && parsed.bottomFacet && parsed.bezelBot) {
        return { ...HEX_GATE_PALETTES[0], ...parsed };
      }
    }
  } catch {
    // 忽略解析异常
  }
  return HEX_GATE_PALETTES[0];
}

export function saveHexGatePalette(p: HexGatePalette): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(HEX_PALETTE_STORAGE_KEY, JSON.stringify(p));
  } catch {
    // 忽略写入异常
  }
}

export function PenroseHexArtwork({
  palette,
  size = 64,
}: {
  palette: HexGatePalette;
  size?: number;
}) {
  const gid = `phg-${palette.id}-${size}`;
  return (
    <svg viewBox="0 0 256 256" width={size} height={size} aria-hidden="true">
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={palette.bezelTop} />
          <stop offset="100%" stopColor={palette.bezelBot} />
        </linearGradient>
      </defs>
      <rect
        x="12"
        y="12"
        width="232"
        height="232"
        rx="52"
        fill={`url(#${gid})`}
        stroke={palette.border}
        strokeWidth="4.5"
      />
      <rect
        x="22"
        y="22"
        width="212"
        height="212"
        rx="43"
        fill="none"
        stroke={palette.border}
        strokeOpacity="0.24"
        strokeWidth="1.4"
      />
      <polygon
        points="128,42 202.48,85 202.48,171 128,214 53.52,171 53.52,85"
        fill="none"
        stroke={palette.border}
        strokeOpacity="0.28"
        strokeWidth="2"
      />
      <path
        d="M128 42 L198 82 L174 96 L128 70 L82 96 L82 150 L58 164 V82 Z"
        fill={palette.topFacet}
        stroke={palette.seam}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path
        d="M198 82 V168 L128 208 L104 194 L174 154 V96 Z"
        fill={palette.rightFacet}
        stroke={palette.seam}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path
        d="M128 208 L58 168 L82 154 L128 180 L152 166 L152 110 L174 96 V154 L128 180 Z"
        fill={palette.bottomFacet}
        stroke={palette.seam}
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <polygon
        points="128,98 153.98,113 153.98,143 128,158 102.02,143 102.02,113"
        fill={palette.bezelBot}
        stroke={palette.topFacet}
        strokeWidth="3"
      />
      <circle cx="128" cy="128" r="7.5" fill={palette.core} />
    </svg>
  );
}

interface BrandMarkProps extends SVGProps<SVGSVGElement> {
  variant?: BrandMarkVariant;
  hexPalette?: HexGatePalette;
  size?: number;
}

export function BrandMark({ variant = "06", hexPalette, size = 18, ...rest }: BrandMarkProps) {
  const meta = BRAND_MARK_OPTIONS.find((m) => m.code === variant) ?? BRAND_MARK_OPTIONS[5];
  const v = meta.vectorBase;
  if (v === "06" && hexPalette) {
    return <PenroseHexArtwork palette={hexPalette} size={size} />;
  }
  const base = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    "aria-hidden": true,
    ...rest,
  };

  return (
    <svg {...base}>
      <rect x="1.5" y="1.5" width="21" height="21" rx="4.8" fill="var(--term-panel)" stroke="var(--term-fg)" strokeOpacity="0.82" strokeWidth="1.25" />
      {v === "01" && <path d="M5.4 18.4V6.4L9 5v12l-3.6 1.4ZM18.6 18.4L15 17V5l3.6 1.4v12ZM10.7 7.6h2.6v10.8l-2.6 1.1V7.6Z" stroke="var(--term-fg)" strokeWidth="1.2" />}
      {v === "02" && <path d="M12 5.4l1.6 5 5 1.6-5 1.6-1.6 5-1.6-5-5-1.6 5-1.6 1.6-5Z" fill="var(--term-fg)" />}
      {v === "03" && <path d="M11.4 5L17.8 17.5H5L11.4 5Z" stroke="var(--term-fg)" strokeWidth="1.4" />}
      {v === "04" && <path fillRule="evenodd" d="M6.2 4.8h7.2c3.1 0 5.2 2 5.2 4.9 0 2.9-2.1 4.9-5.2 4.9h-3v4.6H6.2V4.8Zm4.2 3.1v3.7h2.7c1.2 0 2-.8 2-1.85 0-1.05-.8-1.85-2-1.85h-2.7Z" fill="var(--term-fg)" />}
      {v === "05" && <circle cx="12" cy="12" r="5" stroke="var(--term-fg)" strokeWidth="1.5" />}
      {v === "06" && <polygon points="12,4.4 18.6,8.2 18.6,15.8 12,19.6 5.4,15.8 5.4,8.2" stroke="var(--term-fg)" strokeWidth="1.45" />}
      {v === "07" && <circle cx="12" cy="12" r="6.8" stroke="var(--term-fg)" strokeWidth="1.4" />}
      {v === "08" && <polygon points="12,8.5 15.5,12 12,15.5 8.5,12" fill="var(--term-fg)" />}
    </svg>
  );
}
