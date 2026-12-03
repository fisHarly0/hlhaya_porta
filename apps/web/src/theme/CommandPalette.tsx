import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { FilePanelContext } from "../shared/file-panel";
import { dispatchZoneAction } from "../shared/zone-bus";
import { Button, Icon, Tag } from "../ui";
import { ZONE_MANIFESTS } from "../zones/registry";
import type { TerminalThemeMode } from "./tokens";
import "./command-palette.css";

interface CommandItem {
  id: string;
  group: string;
  title: string;
  hint: string;
  keywords: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  mode: TerminalThemeMode;
  onClose: () => void;
  onSelectMode: (mode: TerminalThemeMode) => void;
  onOpenCustomizer: () => void;
}

export function CommandPalette({
  open,
  mode,
  onClose,
  onSelectMode,
  onOpenCustomizer,
}: CommandPaletteProps) {
  const filePanel = useContext(FilePanelContext);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  const commands = useMemo<CommandItem[]>(() => {
    const zoneItems: CommandItem[] = ZONE_MANIFESTS.map((z) => ({
      id: `zone:${z.id}`,
      group: "分区跳转",
      title: `前往：${z.shortLabel}`,
      hint: z.description,
      keywords: `${z.id} ${z.shortLabel} ${z.description}`,
      run: () => {
        dispatchZoneAction({ type: "switch_zone", target: z.id });
        onClose();
      },
    }));

    const panelItems: CommandItem[] = filePanel?.available
      ? [
          {
            id: "panel:toggle-files",
            group: "工作区",
            title: filePanel.open ? "收起右侧共享文件面板" : "打开右侧共享文件面板",
            hint: filePanel.binding?.path ?? "查看授权目录、原文行号与手改草稿",
            keywords: "file tree explorer workspace 文件 面板 草稿",
            run: () => {
              if (filePanel.open) filePanel.setOpen(false);
              else filePanel.show(filePanel.binding?.path);
              onClose();
            },
          },
        ]
      : [];

    const themeItems: CommandItem[] = [
      {
        id: "theme:night",
        group: "终端主题",
        title: "切换至：夜间磷光模式",
        hint: mode === "night" ? "当前已启用" : "黑底细绿框 + CRT 扫描线",
        keywords: "night dark green 夜间 黑底 终端",
        run: () => {
          onSelectMode("night");
          onClose();
        },
      },
      {
        id: "theme:day",
        group: "终端主题",
        title: "切换至：白天纸墨模式",
        hint: mode === "day" ? "当前已启用" : "暖米白纸底 + 墨绿字",
        keywords: "day light paper 白天 纸墨 护眼",
        run: () => {
          onSelectMode("day");
          onClose();
        },
      },
      {
        id: "theme:drawer",
        group: "终端主题",
        title: "打开终端主题与调色台",
        hint: "切换 P3 琥珀 / 深海冰蓝预设或微调十六进制色板",
        keywords: "custom palette color 调色 自定义 琥珀",
        run: () => {
          onClose();
          onOpenCustomizer();
        },
      },
    ];

    const workflowItems: CommandItem[] = [
      {
        id: "workflow:icon-picker",
        group: "品牌视觉",
        title: "打开品牌与托盘图标挑选台（16 款候选）",
        hint: "对比 #01–#08 精密几何矢量与 #09–#16 立体工业质感及 16×16 托盘四态",
        keywords: "icon logo brand tray 图标 徽标 托盘 挑选",
        run: () => {
          onClose();
          window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("porta:open-icon-picker"));
          }, 0);
        },
      },
      {
        id: "workflow:session-archive",
        group: "会话归档",
        title: "会话归档：导入外部 CLI 日志 / 导出复盘 Markdown",
        hint: "兼容 Codex CLI / Claude Code / Gemini CLI 日志脱敏导入与复盘稿下载",
        keywords: "import export archive markdown jsonl 复盘 导出 导入 归档",
        run: () => {
          dispatchZoneAction({ type: "switch_zone", target: "chat" });
          window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("porta:open-session-archive"));
          }, 0);
          onClose();
        },
      },
    ];

    return [...zoneItems, ...panelItems, ...workflowItems, ...themeItems];
  }, [filePanel, mode, onClose, onOpenCustomizer, onSelectMode]);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return commands;
    return commands.filter((item) =>
      `${item.group} ${item.title} ${item.hint} ${item.keywords}`
        .toLocaleLowerCase()
        .includes(q),
    );
  }, [commands, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  return (
    <div
      className="cmdk-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="终端命令面板"
      onClick={onClose}
    >
      <div className="cmdk-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="cmdk-input-bar">
          <span className="cmdk-prompt mono">&gt;</span>
          <input
            ref={inputRef}
            aria-label="输入命令名称筛选"
            className="cmdk-input"
            placeholder="输入分区、文件面板或主题指令（上下键选择，回车执行）…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                if (filtered.length > 0) {
                  setActiveIndex((i) => (i + 1) % filtered.length);
                }
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                if (filtered.length > 0) {
                  setActiveIndex((i) => (i - 1 + filtered.length) % filtered.length);
                }
              } else if (e.key === "Enter") {
                e.preventDefault();
                filtered[activeIndex]?.run();
              }
            }}
          />
          <Button size="sm" variant="quiet" onClick={onClose}>
            <Icon name="close" size={12} />
            ESC
          </Button>
        </div>

        <div className="cmdk-list" role="listbox" aria-label="匹配命令列表">
          {filtered.length === 0 ? (
            <div className="cmdk-empty mono">// 未匹配到对应终端指令</div>
          ) : (
            filtered.map((item, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`cmdk-item ${selected ? "is-active" : ""}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={item.run}
                >
                  <div className="cmdk-item-main">
                    <Tag tone={selected ? "ok" : "neutral"}>{item.group}</Tag>
                    <span className="cmdk-item-title">{item.title}</span>
                  </div>
                  <span className="cmdk-item-hint">{item.hint}</span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
