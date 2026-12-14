import { useState } from "react";
import { PersonalPanel } from "./PersonalPanel";
import type { DaemonConnectionConfig } from "./shared/daemon-client";
import type { ZoneId } from "@hlhaya-porta/contracts";
import { useSpringLoadedRail } from "./shared/drag-bus";
import {
  BrandMark,
  Icon,
  Tag,
  type BrandMarkVariant,
  type HexGatePalette,
  type IconName,
} from "./ui";
import { ZONE_MANIFESTS, normalizeZoneId } from "./zones/registry";

interface ShellRailProps {
  conn: DaemonConnectionConfig;
  activeZone: ZoneId;
  railCollapsed: boolean;
  brandMark: BrandMarkVariant;
  hexPalette: HexGatePalette;
  hasPendingFirstFrame: boolean;
  modeIcon: IconName;
  modeLabel: string;
  daemonStatus: string;
  onToggleCollapse: () => void;
  onSelectZone: (zoneId: ZoneId) => void;
  onCycleDailyMode: () => void;
  onOpenThemeDrawer: () => void;
  onOpenCredits: () => void;
  onOpenOnboarding: () => void;
  onToggleConnBar: () => void;
}

export function ShellRail({
  conn,
  activeZone,
  railCollapsed,
  brandMark,
  hexPalette,
  hasPendingFirstFrame,
  modeIcon,
  modeLabel,
  daemonStatus,
  onToggleCollapse,
  onSelectZone,
  onCycleDailyMode,
  onOpenThemeDrawer,
  onOpenCredits,
  onOpenOnboarding,
  onToggleConnBar,
}: ShellRailProps) {
  const [personal, showPersonal] = useState(false);
  const normalizedActive = normalizeZoneId(activeZone);
  const { primingZoneId, bindRailItem } = useSpringLoadedRail(onSelectZone);

  return (
    <nav className="porta-rail" aria-label="功能区导航">
      <div className="porta-rail-top">
        <button
          type="button"
          className="porta-rail-brand"
          onClick={onToggleCollapse}
          aria-label={railCollapsed ? "展开功能导航" : "收起功能导航"}
          title={railCollapsed ? "Porta · 点击展开导航文字" : "收起为极简图标栏"}
        >
          <BrandMark variant={brandMark} hexPalette={hexPalette} size={18} />
          <span className="porta-rail-brand-text">Porta</span>
        </button>

        <div className="porta-rail-nav">
          {ZONE_MANIFESTS.map((z, idx) => {
            const isPriming = primingZoneId === z.id;
            return (
              <button
                key={z.id}
                type="button"
                data-zone-id={z.id}
                data-spring-priming={isPriming || undefined}
                className={[
                  "rail-item",
                  normalizedActive === z.id ? "is-active" : "",
                  isPriming ? "is-spring-priming" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => onSelectZone(z.id)}
                title={`${z.shortLabel} (Alt+${idx + 1})`}
                {...bindRailItem(z.id)}
              >
                <span className="rail-item-label">
                  <Icon name={z.icon} size={15} />
                  <span className="rail-item-text">{z.shortLabel}</span>
                </span>
                {z.id === "studio" && hasPendingFirstFrame && <Tag tone="warn">首帧</Tag>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="porta-rail-foot">
        <button type="button" className="rail-util-btn" title="个人记录" aria-label="个人记录"
          onClick={() => showPersonal(true)}>
          <Icon name="history" size={14} />
          <span className="rail-util-text">个人记录</span>
        </button>
        {personal && <PersonalPanel conn={conn} close={() => showPersonal(false)} />}
        <button
          type="button"
          className="rail-util-btn"
          title="搜索与命令面板 (Ctrl+K)"
          aria-label="打开命令面板"
          onClick={() => window.dispatchEvent(new CustomEvent("porta:open-cmdk"))}
        >
          <Icon name="search" size={14} />
          <span className="rail-util-text">命令面板</span>
        </button>

        <button
          type="button"
          className="rail-util-btn"
          title="Porta 三步快速上手引导"
          aria-label="新手引导"
          onClick={onOpenOnboarding}
        >
          <Icon name="sparkles" size={14} />
          <span className="rail-util-text">快速引导</span>
        </button>

        <button
          type="button"
          className="rail-util-btn"
          title={`当前：${modeLabel}（点击轮换 跟随系统 / 日 / 夜）`}
          aria-label={`主题模式：${modeLabel}`}
          onClick={onCycleDailyMode}
        >
          <Icon name={modeIcon} size={14} />
          <span className="rail-util-text">{modeLabel}</span>
        </button>

        <button
          type="button"
          className="rail-util-btn"
          title="外观设置与手动终端黑夜模式"
          aria-label="外观与主题"
          onClick={onOpenThemeDrawer}
        >
          <Icon name="sliders" size={14} />
          <span className="rail-util-text">外观与主题</span>
        </button>

        <button
          type="button"
          className="rail-util-btn"
          title="查看开源项目与设计灵感致谢名录"
          aria-label="开源致谢"
          onClick={onOpenCredits}
        >
          <Icon name="heart" size={14} />
          <span className="rail-util-text">开源致谢</span>
        </button>

        <button
          type="button"
          className="rail-util-btn"
          title={`${daemonStatus} · 点击配置连接`}
          aria-label="切换连接通道"
          onClick={onToggleConnBar}
        >
          <span className="porta-status-dot" aria-hidden="true" />
          <span className="rail-util-text">{daemonStatus}</span>
        </button>
      </div>
    </nav>
  );
}
