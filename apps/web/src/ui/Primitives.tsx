import type { ButtonHTMLAttributes, ReactNode } from "react";
import { dispatchZoneAction } from "../shared/zone-bus";
import { fileLocationRanges } from "../shared/file-locations";
import { Icon } from "./Icon";

export type ButtonVariant = "default" | "primary" | "danger" | "quiet";
export type TagTone = "neutral" | "ok" | "warn" | "danger" | "info";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "md" | "sm";
}

export function Button({
  variant = "default",
  size = "md",
  className = "",
  type = "button",
  children,
  ...rest
}: ButtonProps) {
  const classes = [
    "ui-btn",
    variant !== "default" ? `ui-btn--${variant}` : "",
    size === "sm" ? "ui-btn--sm" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button type={type} className={classes} {...rest}>
      {children}
    </button>
  );
}

export function Tag({ tone = "neutral", children }: { tone?: TagTone; children: ReactNode }) {
  return (
    <span className={`ui-tag ${tone !== "neutral" ? `ui-tag--${tone}` : ""}`}>{children}</span>
  );
}

export function SectionHeader({ title, actions }: { title: string; actions?: ReactNode }) {
  return (
    <div className="ui-section-head">
      <h3 className="ui-section-title">{title}</h3>
      {actions}
    </div>
  );
}

export function InlineNotice({
  tone = "neutral",
  children,
  onDismiss,
}: {
  tone?: "neutral" | "warn" | "danger";
  children: ReactNode;
  onDismiss?: () => void;
}) {
  return (
    <div
      className={`ui-notice ${tone !== "neutral" ? `ui-notice--${tone}` : ""}`}
      role={tone === "danger" ? "alert" : "status"}
    >
      <span>{children}</span>
      {onDismiss && (
        <Button size="sm" variant="quiet" aria-label="关闭提示" onClick={onDismiss}>
          <Icon name="close" size={13} />
        </Button>
      )}
    </div>
  );
}

/**
 * 轻量富文本渲染器：解析行内 `code`、代码块及 [label](git-vault://sha) 跨区直链，避免把原始 Markdown 符号直接裸露在界面上
 */
type OpenLocation = (path: string, line: number) => void;

function linkedLocations(text: string, open?: OpenLocation): ReactNode {
  if (!open) return text;
  const children: ReactNode[] = [];
  let offset = 0;
  for (const item of fileLocationRanges(text)) {
    children.push(text.slice(offset, item.start));
    children.push(<button key={item.start} className="ui-rich-link" type="button"
      data-file-location={item.path} data-line={item.line} onClick={() => open(item.path,item.line)}>
      {text.slice(item.start,item.end)}</button>);
    offset = item.end;
  }
  children.push(text.slice(offset));
  return children;
}

function renderInlineTokens(line: string, root?: string, open?: OpenLocation): ReactNode[] {
  const pattern = /(`[^`]+`|\[[^\]]+\]\(git-vault:\/\/[a-z0-9]+\))/gi;
  const segments = line.split(pattern);

  return segments.map((seg, i) => {
    if (seg.startsWith("`") && seg.endsWith("`") && seg.length > 2) {
      return <code key={i}>{linkedLocations(seg.slice(1,-1),open)}</code>;
    }
    const linkMatch = seg.match(/^\[([^\]]+)\]\(git-vault:\/\/([a-z0-9]+)\)$/i);
    if (linkMatch && root) {
      const [, label, sha] = linkMatch;
      return (
        <button
          key={i}
          type="button"
          className="ui-rich-link"
          onClick={() =>
            dispatchZoneAction({
              type: "open_repo_in_git_vault",
              repoPath: root,
              focusSha: sha,
            })
          }
          title={`在 Git 存档地图中定位提交 ${sha}`}
        >
          <Icon name="git" size={12} />
          {label}
        </button>
      );
    }
    return linkedLocations(seg,open);
  });
}

export function RichText({ text, streamingCursor, root, onLocation }: { text: string; streamingCursor?: boolean; root?: string; onLocation?: OpenLocation }) {
  if (!text && streamingCursor) {
    return (
      <div className="ui-rich-text">
        <span className="mono">▍</span>
      </div>
    );
  }

  const lines = text.split("\n");
  return (
    <div className="ui-rich-text">
      {lines.map((line, idx) => (
        <p key={idx}>
          {renderInlineTokens(line,root,onLocation)}
          {streamingCursor && idx === lines.length - 1 ? <span className="mono"> ▍</span> : null}
        </p>
      ))}
    </div>
  );
}
