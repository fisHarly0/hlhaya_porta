import type { SVGProps } from "react";

export type BrandMarkVariant = "01" | "02" | "03" | "04" | "05" | "06" | "07" | "08";

export interface BrandMarkMeta {
  code: BrandMarkVariant;
  name: string;
  subtitle: string;
}

export const BRAND_MARK_OPTIONS: readonly BrandMarkMeta[] = [
  { code: "01", name: "折光双柱门廊", subtitle: "Archway Monolith" },
  { code: "02", name: "雕版旋轮印", subtitle: "Intaglio Rosette" },
  { code: "03", name: "四路分光棱镜", subtitle: "Quad-Protocol Prism" },
  { code: "04", name: "瑞士负空间 P 门", subtitle: "Bauhaus P-Aperture" },
  { code: "05", name: "示波器相位结", subtitle: "Tektronix Lissajous" },
  { code: "06", name: "彭罗斯六角回环", subtitle: "Penrose Hex Gate" },
  { code: "07", name: "六叶光学光圈", subtitle: "Hex-Iris Shutter" },
  { code: "08", name: "双轨谱系方印", subtitle: "Dual-Tree Seal" },
] as const;

const BRAND_STORAGE_KEY = "porta:brand-mark-variant";
export const DEFAULT_BRAND_MARK: BrandMarkVariant = "04";

export function loadBrandMarkVariant(): BrandMarkVariant {
  if (typeof window === "undefined") return DEFAULT_BRAND_MARK;
  try {
    const raw = window.localStorage.getItem(BRAND_STORAGE_KEY);
    if (raw && BRAND_MARK_OPTIONS.some((o) => o.code === raw)) {
      return raw as BrandMarkVariant;
    }
  } catch {
    // 忽略受限环境下的 localStorage 读取异常
  }
  return DEFAULT_BRAND_MARK;
}

export function saveBrandMarkVariant(variant: BrandMarkVariant): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BRAND_STORAGE_KEY, variant);
  } catch {
    // 忽略受限环境下的 localStorage 写入异常
  }
}

interface BrandMarkProps extends SVGProps<SVGSVGElement> {
  variant?: BrandMarkVariant;
  size?: number;
}

export function BrandMark({ variant = DEFAULT_BRAND_MARK, size = 18, ...rest }: BrandMarkProps) {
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
      <rect
        x="1.5"
        y="1.5"
        width="21"
        height="21"
        rx="4.8"
        fill="var(--term-panel)"
        stroke="var(--term-fg)"
        strokeOpacity="0.82"
        strokeWidth="1.25"
      />
      {variant === "01" && (
        <>
          <path d="M5.4 18.4V6.4L9 5v12l-3.6 1.4ZM18.6 18.4L15 17V5l3.6 1.4v12Z" stroke="var(--term-fg)" strokeWidth="1.35" strokeLinejoin="round" />
          <path d="M5.4 6.4L12 3.8l6.6 2.6-3.6 1.4L12 6.7 9 7.8 5.4 6.4Z" fill="var(--term-bright)" />
          <path d="M10.7 7.6h2.6v10.8l-2.6 1.1V7.6Z" fill="var(--term-fg)" />
        </>
      )}
      {variant === "02" && (
        <>
          <circle cx="12" cy="12" r="7.4" stroke="var(--term-fg)" strokeOpacity="0.55" strokeWidth="1.1" strokeDasharray="2.1 1.3" />
          <path d="M12 5.4l1.6 5 5 1.6-5 1.6-1.6 5-1.6-5-5-1.6 5-1.6 1.6-5Z" fill="var(--term-fg)" />
          <circle cx="12" cy="12" r="1.5" fill="var(--term-bg)" />
        </>
      )}
      {variant === "03" && (
        <>
          <path d="M11.4 5L17.8 17.5H5L11.4 5Z" fill="var(--term-raised)" stroke="var(--term-fg)" strokeWidth="1.4" strokeLinejoin="round" />
          <path d="M3.6 13.4l5.2-1.6M14.6 9.2l5.6-2M15.2 11.4l5.2-.4M15.8 13.6l4.6 1.2" stroke="var(--term-bright)" strokeWidth="1.3" strokeLinecap="round" />
        </>
      )}
      {variant === "04" && (
        <>
          <path
            fillRule="evenodd"
            d="M6.2 4.8h7.2c3.1 0 5.2 2 5.2 4.9 0 2.9-2.1 4.9-5.2 4.9h-3v4.6H6.2V4.8Zm4.2 3.1v3.7h2.7c1.2 0 2-.8 2-1.85 0-1.05-.8-1.85-2-1.85h-2.7Z"
            fill="var(--term-fg)"
          />
          <rect x="10.8" y="8.2" width="1.3" height="11" fill="var(--term-bright)" />
        </>
      )}
      {variant === "05" && (
        <>
          <path
            d="M5.2 8.2c0-3.8 5.6-3.8 6.8 3.8 1.2 7.6 6.8 7.6 6.8 3.8 0-3.8-5.6-3.8-6.8-3.8-1.2 0-6.8 0-6.8-3.8Z"
            stroke="var(--term-bright)"
            strokeWidth="1.55"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12" r="1.9" fill="var(--term-fg)" />
        </>
      )}
      {variant === "06" && (
        <>
          <polygon points="12,4.4 18.6,8.2 18.6,15.8 12,19.6 5.4,15.8 5.4,8.2" stroke="var(--term-fg)" strokeWidth="1.45" strokeLinejoin="round" />
          <polygon points="12,8 15.4,10 15.4,14 12,16 8.6,14 8.6,10" fill="var(--term-fg)" />
          <circle cx="12" cy="12" r="1.5" fill="var(--term-bg)" />
        </>
      )}
      {variant === "07" && (
        <>
          <circle cx="12" cy="12" r="7.5" stroke="var(--term-fg)" strokeWidth="1.35" />
          <polygon points="12,7.4 16,9.7 16,14.3 12,16.6 8,14.3 8,9.7" stroke="var(--term-bright)" strokeWidth="1.35" strokeLinejoin="round" />
          <circle cx="12" cy="12" r="1.9" fill="var(--term-fg)" />
        </>
      )}
      {variant === "08" && (
        <>
          <path d="M7.6 5.6v4l4.4 2.4 4.4-2.4v-4M7.6 18.4v-4L12 12l4.4 2.4v4" stroke="var(--term-fg)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          <polygon points="12,9.2 14.6,12 12,14.8 9.4,12" fill="var(--term-bright)" />
        </>
      )}
    </svg>
  );
}
