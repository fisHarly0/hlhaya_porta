import { useState } from "react";
import {
  BRAND_MARK_OPTIONS,
  BrandMark,
  Button,
  HEX_GATE_PALETTES,
  Icon,
  PenroseHexArtwork,
  SectionHeader,
  Tag,
  type BrandMarkMeta,
  type BrandMarkVariant,
  type HexGatePalette,
} from "../ui";
import type { TerminalThemeMode } from "./tokens";
import "./icon-picker.css";

interface IconPickerModalProps {
  open: boolean;
  selected: BrandMarkVariant;
  hexPalette: HexGatePalette;
  mode: TerminalThemeMode;
  onSelect: (variant: BrandMarkVariant) => void;
  onHexPaletteChange: (palette: HexGatePalette) => void;
  onSelectMode: (mode: TerminalThemeMode) => void;
  onClose: () => void;
}

const COLOR_SLOTS: Array<{ key: keyof HexGatePalette; label: string }> = [
  { key: "topFacet", label: "上切面高光" },
  { key: "rightFacet", label: "右切面主色" },
  { key: "bottomFacet", label: "下切面暗部" },
  { key: "bezelTop", label: "底座上沿" },
  { key: "border", label: "外框描边" },
  { key: "core", label: "中心瞳点" },
];

const TRAY_STATES = [
  { label: "空闲", color: "#94a3b8" },
  { label: "运行中", color: "#38bdf8" },
  { label: "待审批", color: "#f59e0b" },
  { label: "待核对", color: "#ef4444" },
] as const;

function renderOtherArtwork(item: BrandMarkMeta) {
  if (item.series === "vector" && item.svgPath) {
    return <img src={item.svgPath} alt={item.name} width={60} height={60} />;
  }
  return (
    <div
      className="ipm-tactile-crop"
      style={{
        backgroundImage: `url(${item.sheetPath})`,
        backgroundPosition: item.cropPos ?? "50% 50%",
      }}
      aria-hidden="true"
    />
  );
}

export function IconPickerModal({
  open,
  selected,
  hexPalette,
  mode,
  onSelect,
  onHexPaletteChange,
  onSelectMode,
  onClose,
}: IconPickerModalProps) {
  const [tab, setTab] = useState<"hex-colors" | "all-shapes">("hex-colors");

  if (!open) return null;

  const updateSlot = (key: keyof HexGatePalette, val: string) => {
    onSelect("06");
    onHexPaletteChange({
      ...hexPalette,
      id: "CUSTOM",
      name: "自定义精调",
      en: "Custom Tuned",
      [key]: val,
    });
  };

  return (
    <div
      className="ipm-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="品牌与托盘图标挑选工作台"
      onClick={onClose}
    >
      <div className="ipm-dialog" onClick={(e) => e.stopPropagation()}>
        <header className="ipm-head">
          <div className="ipm-head-title">
            <span>// #06 彭罗斯六角回环 · 专属选色与自由微调台</span>
            <Tag tone="ok">
              当前配色 {hexPalette.id} · {hexPalette.name}
            </Tag>
          </div>

          <div className="ipm-head-controls">
            <Button
              size="sm"
              variant={tab === "hex-colors" ? "primary" : "default"}
              onClick={() => setTab("hex-colors")}
            >
              #06 配色方案 (12款+自调)
            </Button>
            <Button
              size="sm"
              variant={tab === "all-shapes" ? "primary" : "default"}
              onClick={() => setTab("all-shapes")}
            >
              切换其他造型 (16款)
            </Button>
            <Button
              size="sm"
              variant={mode === "night" ? "primary" : "default"}
              onClick={() => onSelectMode("night")}
            >
              深底环境
            </Button>
            <Button
              size="sm"
              variant={mode === "day" ? "primary" : "default"}
              onClick={() => onSelectMode("day")}
            >
              浅底环境
            </Button>
            <Button size="sm" onClick={onClose}>
              <Icon name="close" size={12} />
              选好收起
            </Button>
          </div>
        </header>

        <div className="ipm-body">
          <div className="ipm-catalog">
            {tab === "hex-colors" ? (
              <>
                <section>
                  <SectionHeader title="精选 12 款去荧光高定配色（点击即刻应用至顶栏与窗标）" />
                  <div className="ipm-grid">
                    {HEX_GATE_PALETTES.map((p) => {
                      const active = selected === "06" && hexPalette.id === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`ipm-tile ${active ? "is-selected" : ""}`}
                          onClick={() => {
                            onSelect("06");
                            onHexPaletteChange(p);
                          }}
                        >
                          <div className="ipm-tile-art">
                            <PenroseHexArtwork palette={p} size={64} />
                          </div>
                          <span className="ipm-tile-code">{p.id}</span>
                          <span className="ipm-tile-name">{p.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section>
                  <SectionHeader title="不满意预设？直接点色块单独微调 #06 每一块折面颜色" />
                  <div className="ipm-color-grid">
                    {COLOR_SLOTS.map(({ key, label }) => (
                      <label key={key} className="ipm-color-slot">
                        <span>{label}</span>
                        <div className="ipm-color-inputs">
                          <input
                            type="color"
                            aria-label={label}
                            className="ipm-color-swatch"
                            value={String(hexPalette[key])}
                            onChange={(e) => updateSlot(key, e.target.value)}
                          />
                          <input
                            className="ui-input ui-input--mono ipm-hex-input"
                            value={String(hexPalette[key])}
                            onChange={(e) => updateSlot(key, e.target.value)}
                          />
                        </div>
                      </label>
                    ))}
                  </div>
                </section>
              </>
            ) : (
              <section>
                <SectionHeader title="全部 16 款造型候选 (#01 – #16)" />
                <div className="ipm-grid">
                  {BRAND_MARK_OPTIONS.map((item) => (
                    <button
                      key={item.code}
                      type="button"
                      className={`ipm-tile ${item.code === selected ? "is-selected" : ""}`}
                      onClick={() => {
                        onSelect(item.code);
                        if (item.code === "06") setTab("hex-colors");
                      }}
                    >
                      <div className="ipm-tile-art">
                        {item.code === "06" ? (
                          <PenroseHexArtwork palette={hexPalette} size={60} />
                        ) : (
                          renderOtherArtwork(item)
                        )}
                      </div>
                      <span className="ipm-tile-code">#{item.code}</span>
                      <span className="ipm-tile-name">{item.name}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </div>

          <aside className="ipm-inspector">
            <div className="ipm-hero">
              <div className="ipm-hero-preview">
                <PenroseHexArtwork palette={hexPalette} size={124} />
              </div>
              <div className="ipm-hero-meta">
                <h3>
                  #06 · 彭罗斯六角回环（{hexPalette.id} {hexPalette.name}）
                </h3>
                <div className="ipm-hero-en">{hexPalette.en}</div>
                <p className="ipm-hero-desc">
                  上折面 <code>{hexPalette.topFacet}</code> · 右折面{" "}
                  <code>{hexPalette.rightFacet}</code> · 下折面{" "}
                  <code>{hexPalette.bottomFacet}</code>
                </p>
              </div>
            </div>

            <div className="ipm-scale-box">
              <div className="ipm-scale-row">
                <span className="ipm-scale-item">
                  <PenroseHexArtwork palette={hexPalette} size={48} />
                  <span>48px 桌面图标</span>
                </span>
                <span className="ipm-scale-item">
                  <PenroseHexArtwork palette={hexPalette} size={32} />
                  <span>32px 任务栏</span>
                </span>
                <span className="ipm-scale-item">
                  <PenroseHexArtwork palette={hexPalette} size={20} />
                  <span>20px 窗口顶栏</span>
                </span>
              </div>

              <div className="ipm-taskbar" aria-label="Windows 11 深浅任务栏与托盘实景">
                <span>Win11 托盘 16×16 四态</span>
                <div className="ipm-tray-states">
                  {TRAY_STATES.map((st) => (
                    <span key={st.label} className="ipm-tray-item" style={{ color: st.color }}>
                      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                        <polygon
                          points="8,1.8 13.4,4.9 13.4,11.1 8,14.2 2.6,11.1 2.6,4.9"
                          fill="none"
                          stroke={st.color}
                          strokeWidth="1.5"
                          strokeLinejoin="round"
                        />
                        <polygon
                          points="8,5.1 10.5,6.5 10.5,9.5 8,10.9 5.5,9.5 5.5,6.5"
                          fill={st.color}
                        />
                      </svg>
                      <span>{st.label}</span>
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <footer className="ipm-foot">
              <span className="mono">
                当前定稿：<strong>#06 · {hexPalette.id} ({hexPalette.name})</strong>
              </span>
              <Button variant="primary" size="sm" onClick={onClose}>
                确认此配色并返回工作台
              </Button>
            </footer>
          </aside>
        </div>
      </div>
    </div>
  );
}
