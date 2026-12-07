import type { ApprovalRequest } from "@hlhaya-porta/contracts";
import { useFilePanel } from "../../../shared/file-panel";
import { ProposalComparison } from "../../../shared/ProposalComparison";
import { isTabDirty } from "../../../workspace-dock/tab-draft-store";
import { sameRoot } from "../../../workspace-dock/useWorkspaceDock";
import { Button, Icon, Tag, type TagTone } from "../../../ui";

interface ApprovalListProps {
  approvals: ApprovalRequest[];
  root?: string;
  decidingId: string | null;
  onDecide: (approvalId: string, approve: boolean) => void;
}

const KIND_LABELS: Record<ApprovalRequest["kind"], string> = {
  "file-diff": "文件补丁提案",
  changeset: "多文件原子变更集",
  "shell-exec": "受控命令执行",
  "media-paid": "付费媒体调用",
  "mcp-action": "外部工具动作",
};

function statusBadge(status: ApprovalRequest["status"]): { label: string; tone: TagTone } {
  switch (status) {
    case "pending":
      return { label: "待人工审批", tone: "warn" };
    case "approved":
    case "applied":
      return { label: "已批准应用", tone: "ok" };
    case "rejected":
      return { label: "已拒绝", tone: "neutral" };
    case "failed":
      return { label: "执行失败", tone: "danger" };
  }
}

export function ApprovalList({ approvals, root, decidingId, onDecide }: ApprovalListProps) {
  const panel = useFilePanel();
  if (approvals.length === 0) return null;

  const pendingCount = approvals.filter((a) => a.status === "pending").length;

  return (
    <section className="chat-approvals" aria-label="工具与文件修改审批栏">
      <div className="chat-approvals-head">
        <span className="chat-approvals-title">
          <Icon name="alert" size={14} />
          <span>受控动作审批</span>
        </span>
        <Tag tone={pendingCount > 0 ? "warn" : "ok"}>
          {pendingCount > 0 ? `${pendingCount} 项待决` : "本轮审批已处理"}
        </Tag>
      </div>

      <div className="chat-approvals-list">
        {approvals.map((item) => {
          const st = statusBadge(item.status);
          const codex = item.payload.engine === "codex-app-server";
          const paths = codex && Array.isArray(item.payload.files) ? item.payload.files.filter((p): p is string => typeof p === "string") : [];
          const busy = decidingId === item.id;
          const filePayload =
            item.kind === "file-diff"
              ? {
                  file:
                    typeof item.payload.file === "string" ? item.payload.file : item.summary,
                  diff: typeof item.payload.diff === "string" ? item.payload.diff : "",
                }
              : null;
          const ws = panel.workspaces.find(w => sameRoot(root,w.rootPath));
          const tab = panel.tabs.find(t => t.workspaceId === ws?.workspaceId && t.path === filePayload?.file);
          const before = item.fileSnapshots?.[0];
          const changed = tab?.doc && before && (!before.existedBefore || tab.doc.sha256 !== before.beforeSha256);
          const execPayload =
            item.kind === "shell-exec"
              ? {
                  program:
                    typeof item.payload.program === "string" ? item.payload.program : "",
                  args: Array.isArray(item.payload.args)
                    ? item.payload.args.map(String)
                    : [],
                  cwd: typeof item.payload.cwd === "string" ? item.payload.cwd : "",
                  adHoc: item.payload.adHoc === true,
                  command: typeof item.payload.command === "string" ? item.payload.command : "",
                  reason: typeof item.payload.reason === "string" ? item.payload.reason : "",
                  riskHints: Array.isArray(item.payload.riskHints)
                    ? item.payload.riskHints.filter((h): h is string => typeof h === "string")
                    : [],
                }
              : null;

          return (
            <article
              key={item.id}
              className={`chat-approval-card ${item.status === "pending" ? "is-pending" : ""}`}
            >
              <div className="chat-approval-row">
                <div className="chat-approval-meta">
                  <Tag tone="info">{KIND_LABELS[item.kind]}</Tag>
                  {item.kind === "file-diff" && item.payload.deleted === true && (
                    <Tag tone="danger">删除文件（可撤回）</Tag>
                  )}
                  {execPayload?.adHoc && <Tag tone="warn">临时命令</Tag>}
                  <strong className="chat-approval-summary">{item.title}</strong>
                  <code className="chat-approval-target">{item.summary}</code>
                </div>
                <div className="chat-approval-actions">
                  <Tag tone={st.tone}>{st.label}</Tag>
                  {item.status === "pending" && (
                    <>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={busy}
                        onClick={() => onDecide(item.id, true)}
                      >
                        <Icon name="check" size={12} />
                        批准执行
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={busy}
                        onClick={() => onDecide(item.id, false)}
                      >
                        <Icon name="close" size={12} />
                        拒绝提案
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {codex && <section aria-label="Codex 单次审批" data-codex-approval={item.id}>
                <strong>Codex CLI · 仅批准本次{item.kind==="file-diff"?"文件变更":"命令执行"}</strong>
                {paths.length>0&&<ul>{paths.map(path=><li key={path}><code>{path}</code></li>)}</ul>}
              </section>}
              {filePayload && !codex && ws && <Button size="sm" onClick={() => panel.show(root,filePayload.file)}>查看提案文件</Button>}
              {tab && (changed || isTabDirty(tab)) && <div data-proposal-conflict role="alert" className="wd-conflict-box">
                <strong>{changed ? "提案前像与磁盘版本冲突，请重新生成并审批新版提案。" : "此文件同时有未保存草稿，请对照两个版本。"}</strong>
                {changed && tab.doc && typeof item.payload.proposedText === "string" && <ProposalComparison disk={tab.doc.text} proposed={item.payload.proposedText}/>}
                <details><summary>查看草稿、磁盘与提案</summary>
                  {tab.draft && <pre>{tab.draft.text}</pre>}<pre>{tab.doc?.text}</pre><pre>{String(item.payload.proposedText ?? filePayload?.diff ?? "")}</pre>
                </details>
              </div>}
              {filePayload && filePayload.diff && (
                <pre className="chat-diff-preview mono" aria-label={codex ? "Codex 文件变更" : `${filePayload.file} 补丁预览`}>
                  {filePayload.diff.split("\n").map((line, idx) => {
                    const cls = line.startsWith("+")
                      ? "chat-diff-line--add"
                      : line.startsWith("-")
                        ? "chat-diff-line--del"
                        : line.startsWith("@@")
                          ? "chat-diff-line--hunk"
                          : "";
                    return (
                      <div key={idx} className={`chat-diff-line ${cls}`}>
                        {line}
                      </div>
                    );
                  })}
                </pre>
              )}

              {item.kind === "changeset" && Array.isArray(item.payload.files) && (
                <div className="chat-changeset-files" data-changeset-approval={item.id}>
                  {(item.payload.files as Array<{ file?: string; diff?: string; deleted?: boolean }>).map((entry, fIdx) => (
                    <div key={entry.file ?? fIdx} className="chat-changeset-item" data-changeset-file={entry.file}>
                      <div className="chat-changeset-head">
                        <code className="mono">{entry.file}</code>
                        {entry.deleted === true && <Tag tone="danger">删除文件（可撤回）</Tag>}
                        {ws && entry.file && (
                          <Button size="sm" variant="quiet" onClick={() => panel.show(root, entry.file!)}>
                            打开文件
                          </Button>
                        )}
                      </div>
                      {entry.diff && (
                        <pre className="chat-diff-preview mono">
                          {entry.diff.split("\n").map((line, idx) => {
                            const cls = line.startsWith("+")
                              ? "chat-diff-line--add"
                              : line.startsWith("-")
                                ? "chat-diff-line--del"
                                : line.startsWith("@@")
                                  ? "chat-diff-line--hunk"
                                  : "";
                            return (
                              <div key={idx} className={`chat-diff-line ${cls}`}>
                                {line}
                              </div>
                            );
                          })}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {item.kind === "mcp-action" && (
                <section aria-label="MCP 调用授权" data-mcp-approval={item.id}>
                  <p>目标服务 <code>{String(item.payload.serverId)}</code> · 工具 <code>{String(item.payload.toolName)}</code></p>
                  <p>授权工作区 <code>{String(item.payload.workspaceId)}</code></p>
                  <p>批准后将把以下参数发送给该服务。</p>
                  <pre className="chat-exec-preview mono">{JSON.stringify(item.payload.arguments, null, 2)}</pre>
                </section>
              )}
              {execPayload && (
                <div className="chat-exec-preview mono">
                  <div>
                    <span className="chat-exec-label">{execPayload.adHoc ? "执行命令：" : "命令数组："}</span>
                    <code>
                      {execPayload.adHoc
                        ? execPayload.command
                        : codex
                          ? JSON.stringify([execPayload.program, ...execPayload.args])
                          : [execPayload.program, ...execPayload.args].filter(Boolean).join(" ")}
                    </code>
                  </div>
                  {execPayload.reason && (
                    <div>
                      <span className="chat-exec-label">执行原因：</span>
                      <span>{execPayload.reason}</span>
                    </div>
                  )}
                  {execPayload.riskHints.length > 0 && (
                    <div className="chat-exec-risks" data-command-risk-hints>
                      <span className="chat-exec-label">风险提示：</span>
                      {execPayload.riskHints.map((hint) => (
                        <Tag key={hint} tone="danger">
                          {hint}
                        </Tag>
                      ))}
                    </div>
                  )}
                  {execPayload.cwd && (
                    <div>
                      <span className="chat-exec-label">工作目录：</span>
                      <span>{execPayload.cwd}</span>
                    </div>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
