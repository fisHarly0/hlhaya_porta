import { useEffect, useRef, useState } from "react";
import type {
  WorkspaceDiagnosticItem,
  WorkspaceDiagnosticsReport,
} from "@hlhaya-porta/contracts";
import { useFilePanel } from "../../shared/file-panel";
import { formatPortaErrorMessage } from "../../shared/error-presenter";
import { Button, Tag } from "../../ui";

export function summarizeDiagnosticsReport(report: WorkspaceDiagnosticsReport | null): {
  total: number;
  errors: number;
  warnings: number;
  infos: number;
  groupedByPath: Array<{ path: string; items: WorkspaceDiagnosticItem[] }>;
} {
  if (!report) return { total: 0, errors: 0, warnings: 0, infos: 0, groupedByPath: [] };
  let errors = 0;
  let warnings = 0;
  let infos = 0;
  const byPath = new Map<string, WorkspaceDiagnosticItem[]>();
  for (const item of report.items) {
    if (item.severity === "error") errors++;
    else if (item.severity === "warning") warnings++;
    else infos++;
    const bucket = byPath.get(item.path);
    if (bucket) bucket.push(item);
    else byPath.set(item.path, [item]);
  }
  const groupedByPath = [...byPath.entries()].map(([p, items]) => ({ path: p, items }));
  return { total: report.items.length, errors, warnings, infos, groupedByPath };
}

export function ProblemsBar() {
  const panel = useFilePanel();
  const [expanded, setExpanded] = useState(false);
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<WorkspaceDiagnosticsReport | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const activeWsRef = useRef(panel.workspaceId);

  useEffect(() => {
    activeWsRef.current = panel.workspaceId;
    setReport(null);
    setErrorMsg("");
    setRunning(false);
    setExpanded(false);
  }, [panel.workspaceId]);

  if (panel.dockMode !== "files" || !panel.workspaceId) return null;

  const summary = summarizeDiagnosticsReport(report);

  async function runDiagnostics() {
    const targetWs = panel.workspaceId;
    if (running || !targetWs) return;
    setRunning(true);
    setErrorMsg("");
    try {
      const next = await panel.api.diagnostics(targetWs, { maxItems: 100, includeTsc: true });
      if (activeWsRef.current !== targetWs) return;
      setReport(next);
      setExpanded(true);
    } catch (err) {
      if (activeWsRef.current !== targetWs) return;
      setErrorMsg(formatPortaErrorMessage(err));
      setExpanded(true);
    } finally {
      if (activeWsRef.current === targetWs) setRunning(false);
    }
  }

  return (
    <section className="wd-problems-bar" aria-label="工作区诊断问题栏">
      <div className="wd-problems-head">
        <button
          type="button"
          className="wd-problems-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
        >
          <span>{expanded ? "▾" : "▸"} 问题面板</span>
          {report ? (
            <>
              <Tag tone={summary.errors > 0 ? "danger" : "ok"}>错误 {summary.errors}</Tag>
              <Tag tone={summary.warnings > 0 ? "warn" : "neutral"}>警告 {summary.warnings}</Tag>
            </>
          ) : (
            <Tag tone="neutral">未扫描</Tag>
          )}
          {report && <span>（{report.sources.join(" + ")} · {report.durationMs}ms{report.truncated ? " · 已截断" : ""}）</span>}
        </button>
        <Button size="sm" disabled={running} onClick={() => void runDiagnostics()}>
          {running ? "扫描中…" : "运行诊断"}
        </Button>
      </div>
      {expanded && (
        <div className="wd-problems-list" role="region" aria-label="诊断列表">
          {errorMsg && <p role="alert">{errorMsg}</p>}
          {!errorMsg && !report && <p>点击右侧「运行诊断」检查 JSON 语法与本地 TypeScript 类型。</p>}
          {!errorMsg && report && report.items.length === 0 && <p>当前工作区未发现诊断问题。</p>}
          {report?.items.map((item, idx) => (
            <button
              key={`${item.path}:${item.line}:${item.column}:${idx}`}
              type="button"
              className="wd-problem-row"
              onClick={() => void panel.openFile(panel.workspaceId, item.path, item.line)}
            >
              <span className={`wd-problem-sev is-${item.severity}`}>{item.severity}</span>
              <span className="wd-problem-loc">
                {item.path}:{item.line}:{item.column}
              </span>
              <span>
                {item.code ? `[${item.code}] ` : ""}
                {item.message}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
