import { useState } from "react";
import type { RegisterCheckProfileInput } from "@hlhaya-porta/contracts";
import { Button, InlineNotice, SettingsDialog } from "../../ui";

export function RegisterCheckModal({
  busy,
  onClose,
  onSave,
}: {
  busy: boolean;
  onClose: () => void;
  onSave: (input: RegisterCheckProfileInput) => Promise<void>;
}) {
  const [id, setId] = useState("workspace-check");
  const [label, setLabel] = useState("构建与类型检查");
  const [program, setProgram] = useState("");
  const [argsText, setArgsText] = useState("");
  const [timeoutSec, setTimeoutSec] = useState("45");
  const [err, setErr] = useState("");

  const handleSubmit = async () => {
    setErr("");
    const cleanId = id.trim();
    const cleanLabel = label.trim();
    const cleanProgram = program.trim();
    if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(cleanId)) {
      setErr("配置标识仅支持字母、数字、点、下划线与连字符。");
      return;
    }
    if (!cleanLabel) {
      setErr("请填写检查显示名称。");
      return;
    }
    if (!cleanProgram) {
      setErr("请填写本机可执行程序的绝对路径（不经过 Shell 解析）。");
      return;
    }
    const args = argsText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const sec = Number(timeoutSec);
    const timeoutMs = Number.isFinite(sec)
      ? Math.min(120_000, Math.max(1000, Math.round(sec * 1000)))
      : 45_000;
    try {
      await onSave({
        id: cleanId,
        label: cleanLabel,
        program: cleanProgram,
        args,
        timeoutMs,
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <SettingsDialog
      title="登记受控工作区检查"
      busy={busy}
      onClose={onClose}
    >
      <div className="wd-check-modal-form">
        <p className="wd-label">
          仅允许绑定固定可执行程序绝对路径与显式参数数组，零 Shell 拼接执行。
        </p>
        {err && <InlineNotice tone="danger">{err}</InlineNotice>}
        <div className="wd-check-form-grid">
          <label className="wd-check-field">
            <span>配置 ID</span>
            <input
              aria-label="检查配置 ID"
              className="ui-input mono"
              value={id}
              onChange={(e) => setId(e.target.value)}
              placeholder="例如 tsc-check"
            />
          </label>
          <label className="wd-check-field">
            <span>显示名称</span>
            <input
              aria-label="检查显示名称"
              className="ui-input"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="例如 TypeScript 类型检查"
            />
          </label>
        </div>

        <label className="wd-check-field">
          <span>可执行程序绝对路径（Program）</span>
          <input
            aria-label="检查可执行程序绝对路径"
            className="ui-input mono"
            value={program}
            onChange={(e) => setProgram(e.target.value)}
            placeholder="例如 C:\Program Files\nodejs\node.exe"
          />
        </label>

        <label className="wd-check-field">
          <span>参数列表（每行一项独立参数，不经 Shell 转义）</span>
          <textarea
            aria-label="检查参数列表"
            className="ui-textarea mono"
            rows={4}
            value={argsText}
            onChange={(e) => setArgsText(e.target.value)}
            placeholder={"--test\nsrc/math.test.mjs"}
          />
        </label>

        <label className="wd-check-field">
          <span>超时上限（秒，1–120）</span>
          <input
            aria-label="检查超时秒数"
            type="number"
            min={1}
            max={120}
            className="ui-input mono"
            value={timeoutSec}
            onChange={(e) => setTimeoutSec(e.target.value)}
          />
        </label>

        <div className="wd-row-actions">
          <Button size="sm" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={busy}
            onClick={() => void handleSubmit()}
          >
            保存检查配置
          </Button>
        </div>
      </div>
    </SettingsDialog>
  );
}
