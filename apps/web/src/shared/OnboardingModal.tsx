import { useEffect, useRef, useState } from "react";
import type { ZoneId } from "@hlhaya-porta/contracts";
import { requireBridge, type DaemonConnectionConfig } from "./daemon-client";
import { formatPortaErrorMessage } from "./error-presenter";
import { dispatchZoneCommand } from "./zone-bus";
import { Button, Tag } from "../ui";
import "./onboarding-modal.css";

export interface OnboardingChecklistInput {
  mode: DaemonConnectionConfig["mode"];
  daemonOnline: boolean;
  channelCount: number;
  workspaceCount: number;
}

export interface OnboardingStepState {
  id: "connect" | "channel" | "workspace";
  stepNumber: 1 | 2 | 3;
  title: string;
  ready: boolean;
  summary: string;
}

export function computeOnboardingChecklist(input: OnboardingChecklistInput): {
  completedCount: number;
  totalCount: 3;
  allReady: boolean;
  steps: OnboardingStepState[];
} {
  const step1Ready = input.mode === "mock" || input.daemonOnline;
  const step2Ready = input.mode === "mock" || input.channelCount > 0;
  const step3Ready = input.mode === "mock" || input.workspaceCount > 0;
  const steps: OnboardingStepState[] = [
    {
      id: "connect",
      stepNumber: 1,
      title: "1. 连接与运行检测",
      ready: step1Ready,
      summary:
        input.mode === "desktop"
          ? step1Ready
            ? "桌面宿主窄桥已就绪，Core 与本地 DPAPI 凭据库运行中。"
            : "Core 服务尚未连接，请查看连接状态或导出支持包。"
          : input.mode === "live"
            ? step1Ready
              ? "已直连本地/远程 Core Daemon。"
              : "直连模式未连接，请核对 Base URL 与 X-Porta-Token。"
            : "当前处于本地预览态（Mock），可随时切换为桌面或直连模式。",
    },
    {
      id: "channel",
      stepNumber: 2,
      title: "2. 配置模型渠道与代理",
      ready: step2Ready,
      summary:
        input.channelCount > 0
          ? `已登记 ${input.channelCount} 个受管/宿主密钥引用（可在桌面环境变量设 HLHAYA_PORTA_PROXY）。`
          : "尚未配置可用渠道密钥，建议前往「中转路由」加密保存 API Key（代理可通过 HLHAYA_PORTA_PROXY 环境变量配置）。",
    },
    {
      id: "workspace",
      stepNumber: 3,
      title: "3. 授权工作区并开始对话",
      ready: step3Ready,
      summary:
        input.workspaceCount > 0
          ? `已授权 ${input.workspaceCount} 个工作区根目录，可在代码编辑器与验证台直接操作。`
          : "尚未授权项目根目录，点击下方按钮选择文件夹后即可在主区展开对话与编码。",
    },
  ];
  const completedCount = steps.filter((s) => s.ready).length;
  return { completedCount, totalCount: 3, allReady: completedCount === 3, steps };
}

interface OnboardingModalProps {
  open: boolean;
  conn: DaemonConnectionConfig;
  daemonStatus: string;
  channelCount: number;
  workspaceCount: number;
  onRootsAdded: (nextRoot: string) => void;
  onOpenConnBar: () => void;
  onJumpZone: (zone: ZoneId) => void;
  onClose: () => void;
}

export function OnboardingModal({
  open,
  conn,
  daemonStatus,
  channelCount,
  workspaceCount,
  onRootsAdded,
  onOpenConnBar,
  onJumpZone,
  onClose,
}: OnboardingModalProps) {
  const [notice, setNotice] = useState("");
  const [picking, setPicking] = useState(false);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) requestAnimationFrame(() => closeBtnRef.current?.focus());
  }, [open]);

  if (!open) return null;

  const daemonOnline =
    conn.mode === "mock" || (!daemonStatus.includes("未就绪") && daemonStatus !== "连接中");
  const checklist = computeOnboardingChecklist({
    mode: conn.mode,
    daemonOnline,
    channelCount,
    workspaceCount,
  });

  async function pickWorkspace() {
    if (picking || conn.mode !== "desktop") return;
    setPicking(true);
    setNotice("");
    try {
      const picked = await requireBridge().pickWorkspace();
      if (picked?.path) {
        onRootsAdded(picked.path);
        setNotice(`已授权工作区：${picked.path}`);
      }
    } catch (err) {
      setNotice(formatPortaErrorMessage(err));
    } finally {
      setPicking(false);
    }
  }

  return (
    <div
      className="ob-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section className="ob-dialog" role="dialog" aria-modal="true" aria-label="Porta 三步快速引导">
        <header className="ob-head">
          <div>
            <h2 className="ob-title">Porta 三步快速上手引导</h2>
            <p className="ob-subtitle">
              已完成 {checklist.completedCount} / {checklist.totalCount} 项就绪检查 · 当前模式：
              {conn.mode === "desktop" ? "桌面端" : conn.mode === "live" ? "直连 Daemon" : "预览态"}
            </p>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="ui-btn ui-btn--sm ui-btn--quiet"
            onClick={onClose}
            aria-label="关闭快速引导"
          >
            关闭
          </button>
        </header>

        <div className="ob-steps">
          {checklist.steps.map((step) => (
            <article
              key={step.id}
              className={"ob-step-card" + (step.ready ? " is-done" : "")}
            >
              <div className="ob-step-head">
                <h3 className="ob-step-title">{step.title}</h3>
                <Tag tone={step.ready ? "ok" : "warn"}>{step.ready ? "已就绪" : "待配置"}</Tag>
              </div>
              <p className="ob-step-desc">{step.summary}</p>
              <div className="ob-step-actions">
                {step.id === "connect" && (
                  <>
                    <Button
                      size="sm"
                      onClick={() => {
                        onOpenConnBar();
                        onClose();
                      }}
                    >
                      打开连接配置
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => {
                        onJumpZone("extensions");
                        dispatchZoneCommand("porta:open-health-tab");
                        onClose();
                      }}
                    >
                      查看诊断与支持包
                    </Button>
                  </>
                )}
                {step.id === "channel" && (
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => {
                      onJumpZone("relay-hub");
                      onClose();
                    }}
                  >
                    前往中转路由配置密钥与代理
                  </Button>
                )}
                {step.id === "workspace" && (
                  <>
                    {conn.mode === "desktop" && (
                      <Button size="sm" disabled={picking} onClick={() => void pickWorkspace()}>
                        {picking ? "等待目录选择…" : "选择并授权本地工作区"}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => {
                        onJumpZone("chat");
                        onClose();
                      }}
                    >
                      进入主对话工作区
                    </Button>
                  </>
                )}
              </div>
            </article>
          ))}
          {notice && (
            <p className="ob-step-desc" role="status">
              {notice}
            </p>
          )}
        </div>

        <footer className="ob-foot">
          <span>随时可通过左下角「快速引导」重新打开</span>
          <Button size="sm" variant="primary" onClick={onClose}>
            {checklist.allReady ? "开始使用" : "稍后配置"}
          </Button>
        </footer>
      </section>
    </div>
  );
}
