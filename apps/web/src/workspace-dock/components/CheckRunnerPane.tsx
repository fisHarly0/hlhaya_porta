import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CheckProfileSummary,
  CheckRunSnapshot,
  RegisterCheckProfileInput,
} from "@hlhaya-porta/contracts";
import { checkClient } from "../../shared/check-client";
import { useFilePanel } from "../../shared/file-panel";
import { dispatchZoneAction } from "../../shared/zone-bus";
import { Button, Icon, Tag } from "../../ui";
import { parseAnsiSegments, segmentClassName } from "../ansi-render";
import { RegisterCheckModal } from "./RegisterCheckModal";
import { TerminalInputBar } from "./TerminalInputBar";

function appendCapped(
  base: string,
  delta: string,
  maxChars = 262_144,
  headChars = 65_536,
): string {
  const combined = base + delta;
  if (combined.length <= maxChars) return combined;
  const tailBudget = Math.max(1024, maxChars - headChars);
  return (
    combined.slice(0, headChars) +
    "\n... [输出已滚动截断] ...\n" +
    combined.slice(-tailBudget)
  );
}

function statusMeta(status: CheckRunSnapshot["status"]): {
  label: string;
  tone: "neutral" | "ok" | "warn" | "danger" | "info";
} {
  switch (status) {
    case "running":
      return { label: "运行中", tone: "info" };
    case "passed":
      return { label: "通过", tone: "ok" };
    case "failed":
      return { label: "未通过", tone: "danger" };
    case "cancelled":
      return { label: "已中止", tone: "warn" };
    case "timed_out":
      return { label: "已超时", tone: "danger" };
  }
}

export function CheckRunnerPane() {
  const dock = useFilePanel();
  const { conn, workspaceId, workspaces, descriptor, setNotice } = dock;
  const effectiveWsId = workspaceId || workspaces[0]?.workspaceId || "";
  const effectiveRoot =
    descriptor?.rootPath ??
    workspaces.find((w) => w.workspaceId === effectiveWsId)?.rootPath;
  const [profiles, setProfiles] = useState<CheckProfileSummary[]>([]);
  const [runs, setRuns] = useState<CheckRunSnapshot[]>([]);
  const [selectedProfileId, setSelectedProfileId] = useState("");
  const [activeRunId, setActiveRunId] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingRiskConfirm, setPendingRiskConfirm] = useState<{
    command: string;
    cwd: string;
    reason: string;
  } | null>(null);
  const outputRef = useRef<HTMLPreElement>(null);

  const loadState = useCallback(async () => {
    if (!effectiveWsId || conn.mode === "mock") return;
    try {
      const state = await checkClient.state(conn, effectiveWsId);
      setProfiles(state.profiles);
      setRuns(state.runs);
      setSelectedProfileId((prev) =>
        state.profiles.some((p) => p.id === prev)
          ? prev
          : state.runs[0]?.profileId ?? state.profiles[0]?.id ?? "",
      );
      setActiveRunId((prev) =>
        state.runs.some((r) => r.runId === prev)
          ? prev
          : state.runs[0]?.runId ?? "",
      );
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }, [conn, effectiveWsId, setNotice]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const currentRun = runs.find((r) => r.runId === activeRunId) ?? runs[0];
  const currentProfile = profiles.find((p) => p.id === selectedProfileId);
  const isRunning = currentRun?.status === "running";
  const renderedSegments = useMemo(
    () => parseAnsiSegments(currentRun ? (currentRun.ansiOutput ?? currentRun.output) : ""),
    [currentRun?.ansiOutput, currentRun?.output, currentRun],
  );

  useEffect(() => {
    if (!effectiveWsId || !currentRun || currentRun.status !== "running") return;
    const stop = checkClient.subscribeRun(
      conn,
      effectiveWsId,
      currentRun.runId,
      (ev) => {
        setRuns((prev) =>
          prev.map((r) => {
            if (r.runId !== currentRun.runId) return r;
            if (ev.type === "snapshot" || ev.type === "done") return ev.snapshot;
            const nextOutput = appendCapped(r.output, ev.text);
            const nextAnsi = appendCapped(r.ansiOutput ?? r.output, ev.ansi);
            return {
              ...r,
              output: nextOutput,
              ansiOutput: nextAnsi,
              truncated: ev.truncated,
              locations: ev.locations,
            };
          }),
        );
        if (outputRef.current) {
          outputRef.current.scrollTop = outputRef.current.scrollHeight;
        }
      },
      () => {
        void checkClient
          .getRun(conn, effectiveWsId, currentRun.runId)
          .then((fresh) => {
            setRuns((prev) => prev.map((r) => (r.runId === fresh.runId ? fresh : r)));
          })
          .catch(() => {});
      },
    );
    return stop;
  }, [conn, effectiveWsId, currentRun?.runId, currentRun?.status]);

  const handleStart = async () => {
    if (!effectiveWsId || !selectedProfileId || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const started = await checkClient.startRun(conn, effectiveWsId, selectedProfileId);
      setRuns((prev) => [started, ...prev.filter((r) => r.runId !== started.runId)].slice(0, 20));
      setActiveRunId(started.runId);
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!effectiveWsId || !currentRun || currentRun.status !== "running") return;
    setBusy(true);
    try {
      const cancelled = await checkClient.cancelRun(conn, effectiveWsId, currentRun.runId);
      setRuns((prev) =>
        prev.map((r) => (r.runId === cancelled.runId ? cancelled : r)),
      );
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveProfile = async (input: RegisterCheckProfileInput) => {
    if (!effectiveWsId) throw new Error("请先选择已授权工作区");
    setBusy(true);
    try {
      const updated = await checkClient.saveProfile(conn, effectiveWsId, input);
      setProfiles(updated);
      setSelectedProfileId(input.id);
      setModalOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteProfile = async () => {
    if (!effectiveWsId || !currentProfile || currentProfile.source !== "workspace") return;
    setBusy(true);
    try {
      const updated = await checkClient.deleteProfile(conn, effectiveWsId, currentProfile.id);
      setProfiles(updated);
      setSelectedProfileId(updated[0]?.id ?? "");
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleSendToChat = async () => {
    if (!effectiveWsId || !currentRun) return;
    setBusy(true);
    try {
      const handoff = await checkClient.handoffFailure(conn, effectiveWsId, currentRun.runId);
      dispatchZoneAction({ type: "send_check_failure_to_chat", handoff });
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRunTerminal = async (
    command: string,
    cwd: string,
    confirmedHighRisk = false,
  ) => {
    if (!effectiveWsId || busy) return;
    setBusy(true);
    setNotice("");
    try {
      const started = await checkClient.startTerminal(conn, effectiveWsId, {
        command,
        ...(cwd ? { cwd } : {}),
        ...(confirmedHighRisk ? { confirmedHighRisk: true } : {}),
      });
      setPendingRiskConfirm(null);
      setRuns((prev) => [started, ...prev.filter((r) => r.runId !== started.runId)].slice(0, 20));
      setActiveRunId(started.runId);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes("HIGH_RISK_CONFIRMATION_REQUIRED")) {
        setPendingRiskConfirm({
          command,
          cwd,
          reason: "命令包含删除、Git 重置/推送或提权等高风险关键字，确认后才会启动子进程。",
        });
      } else {
        setNotice(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleWriteStdin = async (input: string) => {
    if (!effectiveWsId || !currentRun || busy) return;
    setBusy(true);
    try {
      const fresh = await checkClient.writeStdin(conn, effectiveWsId, currentRun.runId, { input });
      setRuns((prev) => prev.map((r) => (r.runId === fresh.runId ? fresh : r)));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const handleCloseStdin = async () => {
    if (!effectiveWsId || !currentRun || busy) return;
    setBusy(true);
    try {
      const fresh = await checkClient.writeStdin(conn, effectiveWsId, currentRun.runId, {
        close: true,
      });
      setRuns((prev) => prev.map((r) => (r.runId === fresh.runId ? fresh : r)));
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="wd-check-pane" aria-label="工作区受控验证台">
      {modalOpen && (
        <RegisterCheckModal
          busy={busy}
          onClose={() => setModalOpen(false)}
          onSave={handleSaveProfile}
        />
      )}

      <div className="wd-check-toolbar">
        <div className="wd-check-ws-row">
          <label className="wd-label" htmlFor="wd-check-workspace-select">
            受控工作区
          </label>
          <select
            id="wd-check-workspace-select"
            aria-label="选择检查工作区"
            className="ui-select mono wd-check-ws-select"
            value={effectiveWsId}
            onChange={(e) => dock.select(e.target.value)}
          >
            {workspaces.map((w) => (
              <option key={w.workspaceId} value={w.workspaceId}>
                {w.rootPath}
              </option>
            ))}
          </select>
          <Button size="sm" disabled={!effectiveWsId} onClick={() => setModalOpen(true)}>
            <Icon name="plus" size={12} />
            登记检查
          </Button>
        </div>

        <div className="wd-check-run-row">
          <select
            aria-label="选择已登记检查配置"
            className="ui-select wd-check-profile-select"
            value={selectedProfileId}
            onChange={(e) => setSelectedProfileId(e.target.value)}
            disabled={profiles.length === 0}
          >
            {profiles.length === 0 ? (
              <option value="">暂无已登记检查配置（请点击右上角登记）</option>
            ) : (
              profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label} ({p.id}{p.source === "host" ? " · 宿主预设" : ""})
                </option>
              ))
            )}
          </select>

          {currentProfile?.source === "workspace" && !isRunning && (
            <Button
              size="sm"
              variant="quiet"
              title="移除此工作区级检查配置"
              aria-label="删除当前检查配置"
              disabled={busy}
              onClick={() => void handleDeleteProfile()}
            >
              <Icon name="trash" size={12} />
            </Button>
          )}

          {isRunning ? (
            <Button
              size="sm"
              variant="danger"
              disabled={busy}
              onClick={() => void handleCancel()}
            >
              <Icon name="stop" size={12} />
              停止检查
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              disabled={!selectedProfileId || busy}
              onClick={() => void handleStart()}
            >
              <Icon name="play" size={12} />
              运行检查
            </Button>
          )}
        </div>

        {currentProfile && (
          <div className="wd-check-cmd-preview mono" title={`${currentProfile.program} ${currentProfile.args.join(" ")}`}>
            <span>cwd: {effectiveRoot}</span>
            <span>
              exec: {currentProfile.program} {currentProfile.args.join(" ")}
            </span>
          </div>
        )}
      </div>

      <TerminalInputBar
        workspaceReady={Boolean(effectiveWsId)}
        busy={busy}
        isRunning={isRunning}
        stdinOpen={Boolean(currentRun?.stdinOpen)}
        pendingRiskConfirm={pendingRiskConfirm}
        onRunCommand={handleRunTerminal}
        onDismissRisk={() => setPendingRiskConfirm(null)}
        onSendStdin={handleWriteStdin}
        onSendEof={handleCloseStdin}
        onCancelRun={handleCancel}
      />

      {runs.length > 1 && (
        <div className="wd-check-history-strip" role="tablist" aria-label="最近检查记录">
          {runs.slice(0, 6).map((r) => {
            const meta = statusMeta(r.status);
            return (
              <button
                key={r.runId}
                type="button"
                role="tab"
                aria-selected={r.runId === currentRun?.runId}
                className={"wd-check-history-chip" + (r.runId === currentRun?.runId ? " is-active" : "")}
                onClick={() => setActiveRunId(r.runId)}
              >
                <span>{r.profileLabel}</span>
                <Tag tone={meta.tone}>{meta.label}</Tag>
              </button>
            );
          })}
        </div>
      )}

      {!currentRun ? (
        <div className="wd-check-empty">
          选择上方已批准登记的检查配置并点击「运行检查」，实时输出与报错定位将在此处呈现。
        </div>
      ) : (
        <div className="wd-check-result">
          <header className="wd-check-status-bar">
            <div className="wd-check-status-left">
              <strong>{currentRun.profileLabel}</strong>
              <Tag tone={statusMeta(currentRun.status).tone}>
                {statusMeta(currentRun.status).label}
              </Tag>
              {currentRun.exitCode !== null && (
                <span className="mono wd-check-metric">exit {currentRun.exitCode}</span>
              )}
              <span className="mono wd-check-metric">{currentRun.durationMs} ms</span>
            </div>

            {(currentRun.status === "failed" || currentRun.status === "timed_out") && (
              <Button
                size="sm"
                variant="primary"
                disabled={busy}
                onClick={() => void handleSendToChat()}
              >
                <Icon name="send" size={12} />
                发送失败摘要到当前对话
              </Button>
            )}
          </header>

          {currentRun.locations.length > 0 && (
            <div className="wd-check-locations" aria-label="解析到的源码位置">
              <span className="wd-label">定位源码（点击跳转对应行）：</span>
              <div className="wd-check-location-chips">
                {currentRun.locations.map((loc) => (
                  <button
                    key={loc.label}
                    type="button"
                    className="wd-check-loc-chip mono"
                    data-check-location={loc.relativePath}
                    data-line={loc.line}
                    title={loc.message ?? loc.label}
                    onClick={() =>
                      void dock.openFile(effectiveWsId, loc.relativePath, loc.line)
                    }
                  >
                    <Icon name="file" size={11} />
                    <span>{loc.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <pre
            ref={outputRef}
            className="wd-check-output mono"
            aria-label="检查标准输出与错误日志"
          >
            {renderedSegments.length > 0
              ? renderedSegments.map((seg, idx) => {
                  const cls = segmentClassName(seg);
                  return cls ? (
                    <span key={idx} className={cls}>
                      {seg.text}
                    </span>
                  ) : (
                    seg.text
                  );
                })
              : currentRun.status === "running"
                ? "正在启动受控检查子进程…"
                : "（无输出内容）"}
          </pre>
        </div>
      )}
    </section>
  );
}
