import type { ApprovalRequest } from "@hlhaya-porta/contracts";
import { Button, Icon, Tag, type TagTone } from "../../../ui";

interface ApprovalListProps {
  approvals: ApprovalRequest[];
  decidingId: string | null;
  onDecide: (approvalId: string, approve: boolean) => void;
}

const KIND_LABELS: Record<ApprovalRequest["kind"], string> = {
  "file-diff": "文件补丁提案",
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

export function ApprovalList({ approvals, decidingId, onDecide }: ApprovalListProps) {
  if (approvals.length === 0) return null;

  const pendingCount = approvals.filter((a) => a.status === "pending").length;

  return (
    <section className="chat-approvals" aria-label="工具与文件修改审批栏">
      <div className="chat-approvals-head">
        <span className="chat-approvals-title">
          <Icon name="alert" size={14} />
          <span>受控动作审批（前像 SHA-256 校验保护）</span>
        </span>
        <Tag tone={pendingCount > 0 ? "warn" : "ok"}>
          {pendingCount > 0 ? `${pendingCount} 项待决` : "本轮审批已处理"}
        </Tag>
      </div>

      <div className="chat-approvals-list">
        {approvals.map((item) => {
          const st = statusBadge(item.status);
          const busy = decidingId === item.id;
          const filePayload =
            item.kind === "file-diff"
              ? {
                  file:
                    typeof item.payload.file === "string" ? item.payload.file : item.summary,
                  diff: typeof item.payload.diff === "string" ? item.payload.diff : "",
                }
              : null;
          const execPayload =
            item.kind === "shell-exec"
              ? {
                  program:
                    typeof item.payload.program === "string" ? item.payload.program : "",
                  args: Array.isArray(item.payload.args)
                    ? item.payload.args.map(String)
                    : [],
                  cwd: typeof item.payload.cwd === "string" ? item.payload.cwd : "",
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

              {filePayload && filePayload.diff && (
                <pre className="chat-diff-preview mono" aria-label={`${filePayload.file} 补丁预览`}>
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

              {execPayload && (
                <div className="chat-exec-preview mono">
                  <div>
                    <span className="chat-exec-label">命令数组：</span>
                    <code>
                      {[execPayload.program, ...execPayload.args].filter(Boolean).join(" ")}
                    </code>
                  </div>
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
