import type { SVGProps } from "react";

export type IconName =
  | "chat"
  | "git"
  | "relay"
  | "image"
  | "video"
  | "extensions"
  | "fork"
  | "branch"
  | "target"
  | "search"
  | "compare"
  | "plus"
  | "stop"
  | "send"
  | "check"
  | "alert"
  | "refresh"
  | "chevronRight"
  | "chevronDown"
  | "zoomIn"
  | "zoomOut"
  | "close"
  | "sliders"
  | "layers"
  | "history"
  | "file"
  | "folder"
  | "lock"
  | "play"
  | "bolt"
  | "trash"
  | "pin"
  | "edit"
  | "more";

interface IconProps extends SVGProps<SVGSVGElement> {
  name: IconName;
  size?: number;
}

/**
 * 统一 1.5px 描边矢量图标库（严禁在界面里拿 emoji 或零散特殊符号充当图标系统）
 */
export function Icon({ name, size = 15, ...rest }: IconProps) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.45,
    strokeLinecap: "square" as const,
    strokeLinejoin: "miter" as const,
    "aria-hidden": true,
    ...rest,
  };

  switch (name) {
    case "chat":
      return (
        <svg {...common}>
          <path d="M2.5 3h11v8H6l-3.5 2.5V3Z" />
        </svg>
      );
    case "git":
    case "branch":
      return (
        <svg {...common}>
          <circle cx="4.5" cy="4" r="1.6" />
          <circle cx="4.5" cy="12" r="1.6" />
          <circle cx="11.5" cy="6.5" r="1.6" />
          <path d="M4.5 5.6v4.8M9.9 6.5H7.2c-1.5 0-2.7 1.1-2.7 2.6" />
        </svg>
      );
    case "fork":
      return (
        <svg {...common}>
          <circle cx="4.5" cy="3.5" r="1.5" />
          <circle cx="11.5" cy="3.5" r="1.5" />
          <circle cx="8" cy="12.5" r="1.5" />
          <path d="M4.5 5v2.2L8 9.5l3.5-2.3V5M8 9.5V11" />
        </svg>
      );
    case "relay":
      return (
        <svg {...common}>
          <rect x="2" y="3" width="4" height="4" />
          <rect x="10" y="3" width="4" height="4" />
          <rect x="6" y="10" width="4" height="4" />
          <path d="M6 5h4M8 7v3" />
        </svg>
      );
    case "image":
      return (
        <svg {...common}>
          <rect x="2" y="2.5" width="12" height="11" />
          <circle cx="5.5" cy="6" r="1.2" />
          <path d="M2.5 12l3.8-3.5 2.7 2.3 2.2-1.8 2.3 3" />
        </svg>
      );
    case "video":
      return (
        <svg {...common}>
          <rect x="2" y="3.5" width="9" height="9" />
          <path d="M11 6.5l3-1.8v6.6l-3-1.8" />
        </svg>
      );
    case "extensions":
      return (
        <svg {...common}>
          <rect x="2.5" y="2.5" width="4.5" height="4.5" />
          <rect x="9" y="2.5" width="4.5" height="4.5" />
          <rect x="2.5" y="9" width="4.5" height="4.5" />
          <path d="M11.25 9v4.5M9 11.25h4.5" />
        </svg>
      );
    case "target":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="4.5" />
          <circle cx="8" cy="8" r="1.3" />
          <path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7" />
        </svg>
      );
    case "search":
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r="4.2" />
          <path d="M10.2 10.2L13.8 13.8" />
        </svg>
      );
    case "compare":
      return (
        <svg {...common}>
          <path d="M3 5h9M9.5 2.5L12 5 9.5 7.5M13 11H4M6.5 8.5L4 11l2.5 2.5" />
        </svg>
      );
    case "plus":
      return (
        <svg {...common}>
          <path d="M8 3v10M3 8h10" />
        </svg>
      );
    case "stop":
      return (
        <svg {...common}>
          <rect x="4" y="4" width="8" height="8" />
        </svg>
      );
    case "send":
      return (
        <svg {...common}>
          <path d="M2.5 8l11-4.5-2.8 9L7.2 9l-4.7-1ZM7.2 9l6.3-5.5" />
        </svg>
      );
    case "check":
      return (
        <svg {...common}>
          <path d="M3 8.5l3.2 3.2L13 4.8" />
        </svg>
      );
    case "alert":
      return (
        <svg {...common}>
          <path d="M8 2.5l6 11H2l6-11ZM8 6.5v3.2M8 11.6v.4" />
        </svg>
      );
    case "refresh":
      return (
        <svg {...common}>
          <path d="M13 8a5 5 0 1 1-1.4-3.5M13 2.8v2.6h-2.6" />
        </svg>
      );
    case "chevronRight":
      return (
        <svg {...common}>
          <path d="M6 3.5L10.5 8 6 12.5" />
        </svg>
      );
    case "chevronDown":
      return (
        <svg {...common}>
          <path d="M3.5 6L8 10.5 12.5 6" />
        </svg>
      );
    case "zoomIn":
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r="4.2" />
          <path d="M7 5v4M5 7h4M10.2 10.2l3.5 3.5" />
        </svg>
      );
    case "zoomOut":
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r="4.2" />
          <path d="M5 7h4M10.2 10.2l3.5 3.5" />
        </svg>
      );
    case "close":
      return (
        <svg {...common}>
          <path d="M4 4l8 8M12 4l-8 8" />
        </svg>
      );
    case "sliders":
      return (
        <svg {...common}>
          <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
          <rect x="5" y="3.2" width="2.4" height="2.6" fill="var(--term-bg)" />
          <rect x="9.5" y="6.7" width="2.4" height="2.6" fill="var(--term-bg)" />
          <rect x="4" y="10.2" width="2.4" height="2.6" fill="var(--term-bg)" />
        </svg>
      );
    case "layers":
      return (
        <svg {...common}>
          <path d="M8 2.5l5.5 3-5.5 3-5.5-3 5.5-3ZM2.5 8.5L8 11.5l5.5-3M2.5 11.2L8 14.2l5.5-3" />
        </svg>
      );
    case "history":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="5.2" />
          <path d="M8 5.2v3.1l2.2 1.3" />
        </svg>
      );
    case "file":
      return (
        <svg {...common}>
          <path d="M4 2.5h5.5L12.5 5.5v8H4v-11ZM9.5 2.5v3h3" />
        </svg>
      );
    case "folder":
      return (
        <svg {...common}>
          <path d="M2 3.5h4.2l1.6 1.8H14v7.7H2V3.5Z" />
        </svg>
      );
    case "lock":
      return (
        <svg {...common}>
          <rect x="3.5" y="7" width="9" height="6.5" />
          <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
        </svg>
      );
    case "play":
      return (
        <svg {...common}>
          <path d="M4.5 3.5l8 4.5-8 4.5v-9Z" />
        </svg>
      );
    case "bolt":
      return (
        <svg {...common}>
          <path d="M8.8 2L4 8.5h3.8L7.2 14L12 7.5H8.2L8.8 2Z" />
        </svg>
      );
    case "trash":
      return (
        <svg {...common}>
          <path d="M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 9h5.8l.6-9" />
        </svg>
      );
    case "pin":
      return (
        <svg {...common}>
          <path d="M5.5 2.5h5l-.8 4 2.3 2v1.2H4V8.5l2.3-2-.8-4ZM8 9.7v4" />
        </svg>
      );
    case "edit":
      return (
        <svg {...common}>
          <path d="M10.8 2.6l2.6 2.6-7.6 7.6H3.2v-2.6l7.6-7.6ZM2.5 14h11" />
        </svg>
      );
    case "more":
      return (
        <svg {...common}>
          <circle cx="4" cy="8" r="1" fill="currentColor" stroke="none" />
          <circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" />
          <circle cx="12" cy="8" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
  }
}
