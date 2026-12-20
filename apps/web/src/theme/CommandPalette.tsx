import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { FilePanelContext } from "../shared/file-panel";
import { dispatchZoneAction, dispatchZoneCommand } from "../shared/zone-bus";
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
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onEscape);
    return () => window.removeEventListener("keydown", onEscape);
  }, [open, onClose]);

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
          {
            id: "panel:open-checks",
            group: "工作区",
            title: "打开工作区受控验证台（Checks）",
            hint: "运行显式批准的编译/单测检查命令并直跳报错源码行",
            keywords: "check test lint typecheck 验证台 检查 测试 报错",
            run: () => {
              filePanel.show(filePanel.binding?.path);
              filePanel.setDockMode("checks");
              onClose();
            },
          },
          {
            id: "panel:open-artifacts",
            group: "工作区",
            title: "打开右侧沙盒产物预览舱（Artifacts）",
            hint: "隔离预览 HTML 原型、SVG、Mermaid 图与结构化报告",
            keywords: "artifact preview html svg mermaid 产物 预览 沙盒",
            run: () => {
              filePanel.show(filePanel.binding?.path);
              filePanel.setDockMode("artifact");
              onClose();
            },
          },
        ]
      : [];

    const themeItems: CommandItem[] = [
      {
        id: "theme:system",
        group: "界面外观",
        title: "切换至：跟随系统自动日夜（默认）",
        hint: mode === "system" ? "当前已启用" : "白天自动温润书页，夜晚自动现代云白",
        keywords: "system auto 跟随系统 自动 日夜 默认",
        run: () => {
          onSelectMode("system");
          onClose();
        },
      },
      {
        id: "theme:day",
        group: "界面外观",
        title: "锁定日间：温润书页 · 日",
        hint: mode === "day" ? "当前已启用" : "暖棉纸底 + 静谧松墨",
        keywords: "day light paper 白天 温润书页 浅色 护眼",
        run: () => {
          onSelectMode("day");
          onClose();
        },
      },
      {
        id: "theme:night",
        group: "界面外观",
        title: "锁定夜间：现代云白 · 夜",
        hint: mode === "night" ? "当前已启用" : "柔雾深灰 + 呼吸感暗色",
        keywords: "night dark modern 夜间 现代云白 深色",
        run: () => {
          onSelectMode("night");
          onClose();
        },
      },
      {
        id: "theme:terminal-night",
        group: "界面外观",
        title: "手动开启：终端黑夜模式（仅限手动触发）",
        hint: mode === "terminal-night" ? "当前已启用" : "深邃碳黑底 + 低眩光翡翠磷光（不随系统自动切入）",
        keywords: "terminal night phosphor 终端黑夜 终端 磷光 暗黑",
        run: () => {
          onSelectMode("terminal-night");
          onClose();
        },
      },
      {
        id: "theme:drawer",
        group: "界面外观",
        title: "打开外观与主题设置抽屉",
        hint: "管理日夜节律、手动终端黑夜与自定义色值",
        keywords: "custom palette color 调色 自定义 风格 书页 云白",
        run: () => {
          onClose();
          onOpenCustomizer();
        },
      },
      {
        id: "workflow:credits",
        group: "关于与致谢",
        title: "查看开源项目与设计灵感致谢名录",
        hint: "浏览 Porta 复用代码、兼容开放协议与吸收交互灵感的全部致谢来源",
        keywords: "credits acknowledgments thanks open source 开源致谢 致谢 感谢 开源 来源 灵感",
        run: () => {
          onClose();
          window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("porta:open-credits"));
          }, 0);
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
        id: "workflow:open-hive",
        group: "对话工作台",
        title: "进入蜂巢协同模式（Porta Hex Hive）",
        hint: "多 Agent 六角席位盘：并行独立思考汇总 + 共享分工任务板",
        keywords: "hive hex swarm council multi-agent 蜂巢 协同 议事 分工 多智能体",
        run: () => {
          dispatchZoneAction({ type: "switch_zone", target: "chat" });
          dispatchZoneCommand("porta:open-hive");
          onClose();
        },
      },
      {
        id: "workflow:session-trash",
        group: "对话工作台",
        title: "打开会话回收站（恢复或彻底清理）",
        hint: "管理已软删会话，彻底清理时完整保留计费与预算台账",
        keywords: "trash recycle restore purge 回收站 恢复 删除 会话",
        run: () => {
          dispatchZoneAction({ type: "switch_zone", target: "chat" });
          dispatchZoneCommand("porta:open-session-trash");
          onClose();
        },
      },
      {
        id: "workflow:cli-profiles",
        group: "中转与 CLI",
        title: "切换本机 CLI Profile 与六大客户端配置",
        hint: "管理 Codex / Claude / Gemini / OpenCode / Continue / Aider 路由切换",
        keywords: "cli profile switch codex claude gemini 切换 客户端",
        run: () => {
          dispatchZoneAction({ type: "switch_zone", target: "relay-hub" });
          dispatchZoneCommand("porta:open-cli-tab");
          onClose();
        },
      },
      {
        id: "workflow:eval-runner",
        group: "中转与 CLI",
        title: "打开渠道与模型批量回归对比沙盒",
        hint: "本地多用例回环对比两个候选模型或路由组的通过率、延迟与精确成本",
        keywords: "eval benchmark compare model 评测 回归 对比 延迟 成本",
        run: () => {
          dispatchZoneAction({ type: "switch_zone", target: "relay-hub" });
          dispatchZoneCommand("porta:open-eval-runner");
          onClose();
        },
      },
      {
        id: "workflow:knowledge-vault",
        group: "扩展与知识",
        title: "前往本地混合检索项目知识库（RAG Vault）",
        hint: "SQLite FTS5 BM25 + 可选向量混合重排与客户仓零串仓索引",
        keywords: "knowledge rag vault bm25 embedding 知识库 检索 向量",
        run: () => {
          dispatchZoneAction({ type: "switch_zone", target: "extensions" });
          dispatchZoneCommand("porta:open-knowledge-tab");
          onClose();
        },
      },
      {
        id: "workflow:remote-bridge",
        group: "扩展与知识",
        title: "打开受控远程通知与审批桥配置",
        hint: "零入站端口、DPAPI 凭据加密、6 位单次配对与前像确认码审批",
        keywords: "remote bridge telegram im approval 远程 通知 审批 配对",
        run: () => {
          dispatchZoneAction({ type: "switch_zone", target: "extensions" });
          dispatchZoneCommand("porta:open-remote-bridge");
          onClose();
        },
      },
      {
        id: "workflow:open-plaza",
        group: "官方服务",
        title: "打开 hlhaya 官方模型广场",
        hint: "按计费分组免密钥直连、同名跨组比价与 SSE 流式对话",
        keywords: "plaza official hlhaya model stream 广场 模型广场 官方 计费",
        run: () => {
          onClose();
          window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("porta:open-plaza"));
          }, 0);
        },
      },
      {
        id: "workflow:check-update",
        group: "版本与更新",
        title: "检查桌面端版本更新（双源 SHA-256 校验）",
        hint: "优先查询 api.hlhaya.cn 更新清单，失败自动回退 GitHub Releases",
        keywords: "update version upgrade release sha256 更新 版本 升级 下载",
        run: () => {
          onClose();
          window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent("porta:check-update"));
          }, 0);
        },
      },
      {
        id: "workflow:open-onboarding",
        group: "引导与诊断",
        title: "打开 Porta 三步快速引导",
        hint: "检测连接状态、配置模型渠道密钥/代理并授权本地工作区",
        keywords: "onboarding setup wizard guide 引导 上手 向导 新手",
        run: () => {
          window.dispatchEvent(new CustomEvent("porta:open-onboarding"));
          onClose();
        },
      },
      {
        id: "workflow:open-diagnostics",
        group: "引导与诊断",
        title: "打开本地诊断与完整支持包导出",
        hint: "导出含脱敏日志尾部、熔断状态与版本摘要的支持包",
        keywords: "diagnostics support bundle log health 诊断 支持包 日志 健康",
        run: () => {
          dispatchZoneAction({ type: "switch_zone", target: "extensions" });
          dispatchZoneCommand("porta:open-health-tab");
          onClose();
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
          dispatchZoneCommand("porta:open-session-archive");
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

  useEffect(() => {
    if (filtered.length > 0 && activeIndex >= filtered.length) {
      setActiveIndex(filtered.length - 1);
    }
  }, [filtered.length, activeIndex]);

  useEffect(() => {
    if (!open || typeof listRef.current?.querySelector !== "function") return;
    listRef.current.querySelector(`[aria-selected="true"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [open, activeIndex, filtered.length]);

  if (!open) return null;

  return (
    <div
      className="cmdk-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="全局命令面板"
      onClick={onClose}
    >
      <div className="cmdk-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="cmdk-input-bar">
          <span className="cmdk-prompt">
            <Icon name="search" size={14} />
          </span>
          <input
            ref={inputRef}
            aria-label="输入命令名称筛选"
            aria-activedescendant={filtered[activeIndex] ? `cmdk-opt-${activeIndex}` : undefined}
            className="cmdk-input"
            placeholder="搜索分区、会话、工作区或外观设置…"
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
            Esc
          </Button>
        </div>

        <div ref={listRef} className="cmdk-list" role="listbox" aria-label="匹配命令列表">
          {filtered.length === 0 ? (
            <div className="cmdk-empty">未找到匹配的命令</div>
          ) : (
            filtered.map((item, idx) => {
              const selected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  id={`cmdk-opt-${idx}`}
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
