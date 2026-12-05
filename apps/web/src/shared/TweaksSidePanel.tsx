import { useEffect, useRef, useState } from "react";
import type { TweaksManifest } from "@hlhaya-porta/contracts";
import { Button } from "../ui";
import "./tweaks-panel.css";

interface TweaksSidePanelProps {
  manifest: TweaksManifest;
  values: Record<string, number | string | boolean>;
  iframeRef: React.RefObject<HTMLIFrameElement | null>;
  onChange: (nextValues: Record<string, number | string | boolean>) => void;
  onBakeIntoHtml: () => void;
  onExportMp4Chip?: () => void;
  exportingMp4?: boolean;
}

export function TweaksSidePanel({
  manifest,
  values,
  iframeRef,
  onChange,
  onBakeIntoHtml,
  onExportMp4Chip,
  exportingMp4 = false,
}: TweaksSidePanelProps) {
  const rafRef = useRef<number | null>(null);
  const pendingValuesRef = useRef<Record<string, number | string | boolean> | null>(null);
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const [ackJson, setAckJson] = useState("");

  useEffect(() => {
    const frameEl = iframeRef.current;
    const syncLatestOnLoad = () => {
      frameEl?.contentWindow?.postMessage(
        { type: "porta:tweaks:update", values: valuesRef.current },
        "*",
      );
    };
    frameEl?.addEventListener("load", syncLatestOnLoad);
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== iframeRef.current?.contentWindow) return;
      if (ev.data && typeof ev.data === "object" && ev.data.type === "porta:tweaks:ack") {
        setAckJson(JSON.stringify(ev.data.values ?? {}));
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      frameEl?.removeEventListener("load", syncLatestOnLoad);
      window.removeEventListener("message", onMessage);
    };
  }, [iframeRef]);

  const schedulePostToSandbox = (next: Record<string, number | string | boolean>) => {
    pendingValuesRef.current = next;
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const payload = pendingValuesRef.current;
      const win = iframeRef.current?.contentWindow;
      if (payload && win) {
        win.postMessage({ type: "porta:tweaks:update", values: payload }, "*");
      }
    });
  };

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const updateField = (key: string, val: number | string | boolean) => {
    const next = { ...values, [key]: val };
    onChange(next);
    schedulePostToSandbox(next);
  };

  const resetDefaults = () => {
    const defaults: Record<string, number | string | boolean> = {};
    for (const c of manifest.controls) defaults[c.key] = c.defaultValue;
    onChange(defaults);
    schedulePostToSandbox(defaults);
  };

  return (
    <aside
      className="tweaks-side-panel"
      data-tweaks-panel="true"
      data-tweaks-ack={ackJson}
      aria-label="免重跑实时参数微调面板"
    >
      <header className="tweaks-head">
        <div>
          <strong className="tweaks-title">{manifest.title || "实时微调 (Tweaks)"}</strong>
          <span className="tweaks-sub">零 Token 实时驱动沙盒 CSS / 状态</span>
        </div>
        <button type="button" className="canvas-mini-btn" onClick={resetDefaults}>
          重置默认
        </button>
      </header>

      <div className="tweaks-controls-list">
        {manifest.controls.map((ctrl) => {
          const cur = values[ctrl.key] ?? ctrl.defaultValue;
          return (
            <div key={ctrl.key} className="tweaks-control-row" data-tweak-key={ctrl.key}>
              <div className="tweaks-label-line">
                <span>{ctrl.label}</span>
                {ctrl.kind === "range" && (
                  <code className="tweaks-val-badge">
                    {String(cur)}
                    {ctrl.unit ?? ""}
                  </code>
                )}
              </div>

              {ctrl.kind === "range" && (
                <input
                  aria-label={ctrl.label}
                  type="range"
                  className="tweaks-range-input"
                  min={ctrl.min ?? 0}
                  max={ctrl.max ?? 100}
                  step={ctrl.step ?? 1}
                  value={Number(cur)}
                  onChange={(e) => updateField(ctrl.key, Number(e.target.value))}
                />
              )}

              {ctrl.kind === "color" && (
                <div className="tweaks-color-wrap">
                  <input
                    aria-label={ctrl.label}
                    type="color"
                    className="tweaks-color-picker"
                    value={String(cur)}
                    onChange={(e) => updateField(ctrl.key, e.target.value)}
                  />
                  <code>{String(cur)}</code>
                </div>
              )}

              {ctrl.kind === "select" && (
                <div className="tweaks-seg-pills">
                  {(ctrl.options ?? []).map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      className={`canvas-mini-btn ${cur === opt.value ? "is-active" : ""}`}
                      onClick={() => updateField(ctrl.key, opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}

              {ctrl.kind === "boolean" && (
                <label className="tweaks-bool-toggle">
                  <input
                    aria-label={ctrl.label}
                    type="checkbox"
                    checked={Boolean(cur)}
                    onChange={(e) => updateField(ctrl.key, e.target.checked)}
                  />
                  <span>{cur ? "已开启" : "已关闭"}</span>
                </label>
              )}

              {ctrl.kind === "text" && (
                <input
                  aria-label={ctrl.label}
                  type="text"
                  className="ui-input"
                  value={String(cur)}
                  onChange={(e) => updateField(ctrl.key, e.target.value)}
                />
              )}
            </div>
          );
        })}
      </div>

      <footer className="tweaks-foot">
        <Button size="sm" variant="primary" onClick={onBakeIntoHtml}>
          固化当前参数
        </Button>
        {onExportMp4Chip && (
          <Button size="sm" variant="quiet" disabled={exportingMp4} onClick={onExportMp4Chip}>
            {exportingMp4 ? "正在逐帧合成..." : "导出动效 MP4 芯片"}
          </Button>
        )}
      </footer>
    </aside>
  );
}
