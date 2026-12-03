import { useMemo, useState } from "react";
import type { SessionDetail, SessionSummary } from "@hlhaya-porta/contracts";
import { Button, Icon, InlineNotice, SectionHeader, Tag } from "../ui";
import { exportSessionToArchiveJson, exportSessionToMarkdown } from "./exporter";
import { importExternalTranscript, type ImportedSessionResult } from "./importers";
import "./session-archive.css";

export interface SessionArchiveModalProps {
  open: boolean;
  allowImport?: boolean;
  currentSession?: SessionDetail;
  lineageAncestors?: SessionSummary[];
  onClose: () => void;
  onImportSession: (session: SessionDetail) => void;
}

export function SessionArchiveModal({
  open,
  allowImport = true,
  currentSession,
  lineageAncestors,
  onClose,
  onImportSession,
}: SessionArchiveModalProps) {
  const [tab, setTab] = useState<"import" | "export">(() =>
    allowImport ? "import" : "export",
  );
  const activeTab = !allowImport && currentSession ? "export" : tab;
  const [rawInput, setRawInput] = useState("");
  const [fileName, setFileName] = useState("");
  const [error, setError] = useState("");
  const [copiedNotice, setCopiedNotice] = useState("");
  const [includeInterrupted, setIncludeInterrupted] = useState(true);
  const [includeTools, setIncludeTools] = useState(true);

  const preview: ImportedSessionResult | null = useMemo(() => {
    if (!rawInput.trim()) return null;
    try {
      return importExternalTranscript(rawInput, fileName || undefined);
    } catch {
      return null;
    }
  }, [rawInput, fileName]);

  const exported = useMemo(() => {
    if (!currentSession) return null;
    return {
      md: exportSessionToMarkdown(currentSession, {
        includeInterrupted,
        includeToolPayloads: includeTools,
        lineageAncestors,
      }),
      archive: exportSessionToArchiveJson(currentSession),
    };
  }, [currentSession, includeInterrupted, includeTools, lineageAncestors]);

  if (!open) return null;

  const handleParseAndImport = () => {
    setError("");
    try {
      const parsed = importExternalTranscript(rawInput, fileName || undefined);
      onImportSession(parsed.session);
      setRawInput("");
      setFileName("");
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const triggerDownload = (content: string, ext: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${currentSession?.id ?? "porta-session"}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div
      className="sa-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="外部会话导入与复盘导出"
      onClick={onClose}
    >
      <div className="sa-dialog" onClick={(e) => e.stopPropagation()}>
        <header className="sa-head">
          <div className="sa-tabs" role="tablist" aria-label="会话归档模式切换">
            {allowImport && (
              <Button
                size="sm"
                variant={activeTab === "import" ? "primary" : "default"}
                onClick={() => {
                  setTab("import");
                  setError("");
                }}
              >
                导入外部 CLI 会话
              </Button>
            )}
            <Button
              size="sm"
              variant={activeTab === "export" ? "primary" : "default"}
              disabled={!currentSession}
              onClick={() => {
                setTab("export");
                setError("");
              }}
            >
              导出当前会话复盘稿
            </Button>
          </div>
          <Button size="sm" variant="quiet" onClick={onClose}>
            <Icon name="close" size={12} />
            关闭
          </Button>
        </header>

        {error && (
          <InlineNotice tone="danger" onDismiss={() => setError("")}>
            {error}
          </InlineNotice>
        )}
        {copiedNotice && (
          <InlineNotice onDismiss={() => setCopiedNotice("")}>{copiedNotice}</InlineNotice>
        )}

        {activeTab === "import" ? (
          <div className="sa-body">
            <SectionHeader title="导入 Codex CLI / Claude Code / Gemini CLI / Porta 归档日志" />
            <div className="sa-file-bar">
              <input
                type="file"
                accept=".jsonl,.json,.log,.txt"
                aria-label="选择外部会话日志文件"
                className="ui-input sa-file-input"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setFileName(file.name);
                  file
                    .text()
                    .then((txt) => {
                      setRawInput(txt);
                      setError("");
                    })
                    .catch((err) => setError(String(err)));
                }}
              />
              <Tag tone="info">只读导入 · 自动剥离敏感密钥</Tag>
            </div>

            <textarea
              aria-label="粘贴 JSONL 或 JSON 会话内容"
              className="ui-textarea ui-input--mono sa-textarea"
              rows={8}
              placeholder="选择本地 .jsonl / .json 日志文件，或直接粘贴 Codex rollout / Claude Code 会话记录…"
              value={rawInput}
              onChange={(e) => {
                setRawInput(e.target.value);
                setError("");
              }}
            />

            {preview && (
              <div className="sa-preview-box" role="status">
                <div className="sa-preview-meta">
                  <Tag tone="ok">{preview.detectedFormat}</Tag>
                  <span>识别来源：{preview.session.origin}</span>
                  <span>消息数：{preview.session.messages.length}</span>
                  {preview.redactionCount > 0 && (
                    <Tag tone="warn">已自动脱敏 {preview.redactionCount} 处凭据</Tag>
                  )}
                </div>
                <div className="mono sa-preview-title">{preview.session.title}</div>
              </div>
            )}

            <footer className="sa-foot">
              <Button variant="primary" disabled={!rawInput.trim()} onClick={handleParseAndImport}>
                解析并导入到会话谱系树
              </Button>
            </footer>
          </div>
        ) : (
          exported && (
            <div className="sa-body">
              <SectionHeader title="结构化复盘文档与无损归档导出" />
              <div className="sa-toggle-row">
                <label className="sa-check">
                  <input
                    type="checkbox"
                    checked={includeInterrupted}
                    onChange={(e) => setIncludeInterrupted(e.target.checked)}
                  />
                  <span>保留已中断残片标记 (interrupted_partial)</span>
                </label>
                <label className="sa-check">
                  <input
                    type="checkbox"
                    checked={includeTools}
                    onChange={(e) => setIncludeTools(e.target.checked)}
                  />
                  <span>附带折叠工具调用与返回载荷</span>
                </label>
                {exported.md.redactionCount > 0 && (
                  <Tag tone="warn">导出已脱敏 {exported.md.redactionCount} 处凭据</Tag>
                )}
              </div>

              <textarea
                readOnly
                aria-label="Markdown 复盘稿预览"
                className="ui-textarea ui-input--mono sa-textarea"
                rows={10}
                value={exported.md.markdown}
              />

              <footer className="sa-foot">
                <Button
                  variant="primary"
                  onClick={() => {
                    void navigator.clipboard?.writeText(exported.md.markdown);
                    setCopiedNotice("已复制 Markdown 复盘稿到剪贴板。");
                  }}
                >
                  复制 Markdown
                </Button>
                <Button
                  onClick={() =>
                    triggerDownload(exported.md.markdown, "review.md", "text/markdown;charset=utf-8")
                  }
                >
                  下载 .md 复盘稿
                </Button>
                <Button
                  onClick={() =>
                    triggerDownload(
                      exported.archive.json,
                      "porta.json",
                      "application/json;charset=utf-8",
                    )
                  }
                >
                  下载无损归档 .json
                </Button>
              </footer>
            </div>
          )
        )}
      </div>
    </div>
  );
}
