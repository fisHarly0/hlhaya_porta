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
  | "more"
  | "sun"
  | "moon"
  | "book"
  | "sidebar"
  | "paperclip"
  | "sparkles"
  | "copy"
  | "monitor"
  | "terminal"
  | "heart";

interface IconProps extends SVGProps<SVGSVGElement> {
  name: IconName;
  size?: number;
}

/**
 * 轻盈圆润 1.35px 连续曲线图标系统（告别机械直角方框感）
 */
export function Icon({ name, size = 15, ...rest }: IconProps) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 16 16",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.35,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    ...rest,
  };

  switch (name) {
    case "chat":
      return (
        <svg {...common}>
          <path d="M3.2 3.2h9.6a1.2 1.2 0 0 1 1.2 1.2v5.8a1.2 1.2 0 0 1-1.2 1.2H6.4L3.3 13.5a.5.5 0 0 1-.8-.4V4.4a1.2 1.2 0 0 1 .7-1.2Z" />
        </svg>
      );
    case "git":
    case "branch":
      return (
        <svg {...common}>
          <circle cx="4.5" cy="4" r="1.5" />
          <circle cx="4.5" cy="12" r="1.5" />
          <circle cx="11.5" cy="6.2" r="1.5" />
          <path d="M4.5 5.5v5M10 6.2H7.4A2.9 2.9 0 0 0 4.5 9.1" />
        </svg>
      );
    case "fork":
      return (
        <svg {...common}>
          <circle cx="4.5" cy="3.6" r="1.4" />
          <circle cx="11.5" cy="3.6" r="1.4" />
          <circle cx="8" cy="12.4" r="1.4" />
          <path d="M4.5 5v1.6c0 1.2.9 2.1 2.1 2.1h2.8c1.2 0 2.1-.9 2.1-2.1V5M8 8.7V11" />
        </svg>
      );
    case "relay":
      return (
        <svg {...common}>
          <rect x="2.2" y="2.8" width="4" height="4" rx="1.2" />
          <rect x="9.8" y="2.8" width="4" height="4" rx="1.2" />
          <rect x="6" y="9.6" width="4" height="4" rx="1.2" />
          <path d="M6.2 4.8h3.6M8 6.8v2.8" />
        </svg>
      );
    case "image":
      return (
        <svg {...common}>
          <rect x="2.2" y="2.6" width="11.6" height="10.8" rx="2" />
          <circle cx="5.6" cy="5.9" r="1.1" />
          <path d="M2.6 11.8l3.5-3.2a.9.9 0 0 1 1.2 0l2.2 1.9 1.8-1.5a.9.9 0 0 1 1.2 0l1.1 1.1" />
        </svg>
      );
    case "video":
      return (
        <svg {...common}>
          <rect x="2" y="3.6" width="8.8" height="8.8" rx="1.8" />
          <path d="M10.8 6.8l2.6-1.6a.5.5 0 0 1 .8.4v4.8a.5.5 0 0 1-.8.4l-2.6-1.6" />
        </svg>
      );
    case "extensions":
      return (
        <svg {...common}>
          <rect x="2.4" y="2.4" width="4.6" height="4.6" rx="1.2" />
          <rect x="9" y="2.4" width="4.6" height="4.6" rx="1.2" />
          <rect x="2.4" y="9" width="4.6" height="4.6" rx="1.2" />
          <path d="M11.3 9.2v4.2M9.2 11.3h4.2" />
        </svg>
      );
    case "target":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="4.6" />
          <circle cx="8" cy="8" r="1.4" />
          <path d="M8 1.9v1.5M8 12.6v1.5M1.9 8h1.5M12.6 8h1.5" />
        </svg>
      );
    case "search":
      return (
        <svg {...common}>
          <circle cx="7.1" cy="7.1" r="4.3" />
          <path d="M10.3 10.3l3.3 3.3" />
        </svg>
      );
    case "compare":
      return (
        <svg {...common}>
          <path d="M3 5.2h8.8M9.5 2.9l2.4 2.3-2.4 2.3M13 10.8H4.2M6.5 8.5l-2.4 2.3 2.4 2.3" />
        </svg>
      );
    case "plus":
      return (
        <svg {...common}>
          <path d="M8 3.2v9.6M3.2 8h9.6" />
        </svg>
      );
    case "stop":
      return (
        <svg {...common}>
          <rect x="4.2" y="4.2" width="7.6" height="7.6" rx="1.6" />
        </svg>
      );
    case "send":
      return (
        <svg {...common}>
          <path d="M8 12.8V3.5M4.3 7.1L8 3.4l3.7 3.7" />
        </svg>
      );
    case "check":
      return (
        <svg {...common}>
          <path d="M3.2 8.4l3.1 3.1 6.5-6.6" />
        </svg>
      );
    case "alert":
      return (
        <svg {...common}>
          <path d="M7.2 3.1a.9.9 0 0 1 1.6 0l5 9.2a.9.9 0 0 1-.8 1.3H3a.9.9 0 0 1-.8-1.3l5-9.2ZM8 6.6v3M8 11.5h.01" />
        </svg>
      );
    case "refresh":
      return (
        <svg {...common}>
          <path d="M12.8 8a4.8 4.8 0 1 1-1.3-3.3M12.8 3v2.4h-2.4" />
        </svg>
      );
    case "chevronRight":
      return (
        <svg {...common}>
          <path d="M6.2 3.8L10.4 8l-4.2 4.2" />
        </svg>
      );
    case "chevronDown":
      return (
        <svg {...common}>
          <path d="M3.8 6.2L8 10.4l4.2-4.2" />
        </svg>
      );
    case "zoomIn":
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r="4.2" />
          <path d="M7 5.2v3.6M5.2 7h3.6M10.2 10.2l3.3 3.3" />
        </svg>
      );
    case "zoomOut":
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r="4.2" />
          <path d="M5.2 7h3.6M10.2 10.2l3.3 3.3" />
        </svg>
      );
    case "close":
      return (
        <svg {...common}>
          <path d="M4.3 4.3l7.4 7.4M11.7 4.3l-7.4 7.4" />
        </svg>
      );
    case "sliders":
      return (
        <svg {...common}>
          <path d="M2.5 4.8h11M2.5 8h11M2.5 11.2h11" />
          <circle cx="5.8" cy="4.8" r="1.3" fill="var(--term-bg)" />
          <circle cx="10.4" cy="8" r="1.3" fill="var(--term-bg)" />
          <circle cx="6.8" cy="11.2" r="1.3" fill="var(--term-bg)" />
        </svg>
      );
    case "layers":
      return (
        <svg {...common}>
          <path d="M8 2.6l5.4 2.8L8 8.2 2.6 5.4 8 2.6ZM2.6 8.3L8 11.1l5.4-2.8" />
          <path d="M2.6 11L8 13.8l5.4-2.8" />
        </svg>
      );
    case "history":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="5.1" />
          <path d="M8 5.2v3l2.1 1.3" />
        </svg>
      );
    case "file":
      return (
        <svg {...common}>
          <path d="M4.6 2.4h4.8l3 3v7.4a.8.8 0 0 1-.8.8H4.6a.8.8 0 0 1-.8-.8V3.2a.8.8 0 0 1 .8-.8Z" />
          <path d="M9.2 2.5v2.9h2.9" />
        </svg>
      );
    case "folder":
      return (
        <svg {...common}>
          <path d="M2.2 4.4c0-.6.5-1 1-1h3l1.5 1.6h5.1c.6 0 1 .4 1 1v6.2c0 .6-.4 1-1 1H3.2c-.5 0-1-.4-1-1V4.4Z" />
        </svg>
      );
    case "lock":
      return (
        <svg {...common}>
          <rect x="3.5" y="7" width="9" height="6.4" rx="1.6" />
          <path d="M5.5 7V5.1a2.5 2.5 0 0 1 5 0V7" />
        </svg>
      );
    case "play":
      return (
        <svg {...common}>
          <path d="M5 3.7l7.4 4.3L5 12.3V3.7Z" />
        </svg>
      );
    case "bolt":
      return (
        <svg {...common}>
          <path d="M8.8 2.2L4.2 8.4h3.6l-.6 5.4 4.6-6.2H8.2l.6-5.4Z" />
        </svg>
      );
    case "trash":
      return (
        <svg {...common}>
          <path d="M3.2 4.5h9.6M6.2 4.5V3.3c0-.4.3-.7.7-.7h2.2c.4 0 .7.3.7.7v1.2M4.6 4.5l.5 8.3c0 .5.5.9 1 .9h3.8c.5 0 1-.4 1-.9l.5-8.3" />
        </svg>
      );
    case "pin":
      return (
        <svg {...common}>
          <path d="M5.6 2.6h4.8l-.7 3.9 2.1 1.9v1.1H4.2V8.4l2.1-1.9-.7-3.9ZM8 9.5v3.9" />
        </svg>
      );
    case "edit":
      return (
        <svg {...common}>
          <path d="M10.8 2.8a1.2 1.2 0 0 1 1.7 1.7L5.6 11.4l-2.5.6.6-2.5 7.1-6.7ZM3 13.8h10" />
        </svg>
      );
    case "more":
      return (
        <svg {...common}>
          <circle cx="4.2" cy="8" r="1" fill="currentColor" stroke="none" />
          <circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" />
          <circle cx="11.8" cy="8" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case "sun":
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="2.9" />
          <path d="M8 2.2v1.4M8 12.4v1.4M2.2 8h1.4M12.4 8h1.4M3.9 3.9l1 1M11.1 11.1l1 1M12.1 3.9l-1 1M4.9 11.1l-1 1" />
        </svg>
      );
    case "moon":
      return (
        <svg {...common}>
          <path d="M12.4 9.7A4.7 4.7 0 0 1 6.3 3.6a4.9 4.9 0 1 0 6.1 6.1Z" />
        </svg>
      );
    case "book":
      return (
        <svg {...common}>
          <path d="M2.5 3.7h4.1c1 0 1.4.5 1.4 1.3v7.9c0-.7-.5-1.1-1.4-1.1H2.5V3.7ZM13.5 3.7H9.4c-1 0-1.4.5-1.4 1.3v7.9c0-.7.5-1.1 1.4-1.1h4.1V3.7Z" />
        </svg>
      );
    case "sidebar":
      return (
        <svg {...common}>
          <rect x="2.2" y="3" width="11.6" height="10" rx="2" />
          <path d="M6.1 3v10" />
        </svg>
      );
    case "paperclip":
      return (
        <svg {...common}>
          <path d="M10.8 5.2L6.2 9.8a1.5 1.5 0 0 0 2.1 2.1l4.6-4.6a2.9 2.9 0 0 0-4.1-4.1L4 8a4.3 4.3 0 0 0 6.1 6.1l3.3-3.3" />
        </svg>
      );
    case "sparkles":
      return (
        <svg {...common}>
          <path d="M8 2.3l1.2 3.4 3.4 1.2-3.4 1.2L8 11.5 6.8 8.1 3.4 6.9l3.4-1.2L8 2.3ZM12.5 10.6l.5 1.5 1.5.5-1.5.5-.5 1.5-.5-1.5-1.5-.5 1.5-.5.5-1.5Z" />
        </svg>
      );
    case "copy":
      return (
        <svg {...common}>
          <rect x="5.4" y="5.4" width="7.8" height="7.8" rx="1.6" />
          <path d="M10.4 5.4V3.9c0-.7-.5-1.2-1.2-1.2H3.9c-.7 0-1.2.5-1.2 1.2v5.3c0 .7.5 1.2 1.2 1.2h1.5" />
        </svg>
      );
    case "monitor":
      return (
        <svg {...common}>
          <rect x="2" y="2.8" width="12" height="8.4" rx="1.6" />
          <path d="M5.6 13.5h4.8M8 11.2v2.3" />
        </svg>
      );
    case "terminal":
      return (
        <svg {...common}>
          <rect x="2" y="2.8" width="12" height="10.4" rx="1.8" />
          <path d="M4.8 6.2L7.2 8l-2.4 1.8M8.4 9.8h2.8" />
        </svg>
      );
    case "heart":
      return (
        <svg {...common}>
          <path d="M8 13.2s-5-3-5-6.7A2.9 2.9 0 0 1 8 4.6a2.9 2.9 0 0 1 5 1.9c0 3.7-5 6.7-5 6.7Z" />
        </svg>
      );
  }
}
