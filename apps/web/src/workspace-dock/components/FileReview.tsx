import { useFilePanel } from "../../shared/file-panel";
import { dispatchZoneAction } from "../../shared/zone-bus";
import { GitPatchView } from "../../shared/GitPatchView";
import { Button } from "../../ui";

const actors = {
  "manual-save": "人工手改",
  "agent-proposal": "模型提案",
  "vault-restore": "存档回退",
  undo: "撤回改动",
};
const sources = { staged: "已暂存", unstaged: "未暂存", untracked: "未跟踪" } as const;
export function FileReview() {
  const panel = useFilePanel();
  const { active, review, busy, restore } = panel;
  if (!active) return null;
  const preview = restore?.key === active.key ? restore.preview : undefined;
  return (
    <section className="wd-review" aria-label="文件变更审阅">
      <Button
        size="sm"
        onClick={() => {
          void panel.read(active.workspaceId, active.path);
          void panel.loadReview(active.key, active.workspaceId, active.path);
        }}
      >
        刷新文件审阅
      </Button>
      {preview && (
        <div role="region" aria-label="单文件恢复预览">
          <p>
            恢复 {preview.relativePath} 至存档 <code>{preview.sourceCommitSha}</code>
          </p>
          <pre className="wd-mini-diff">{preview.diff || "文件内容一致。"}</pre>
          <Button
            variant="primary"
            disabled={busy || preview.sourceSha256 === preview.expectedSha256}
            onClick={() => panel.mutate(active, "restore", preview)}
          >
            确认恢复此文件
          </Button>
          <Button onClick={() => panel.setRestore(undefined)}>取消恢复</Button>
        </div>
      )}
      {review?.error && <p role="alert">{review.error}</p>}
      {review?.diff &&
        (Object.keys(sources) as (keyof typeof sources)[]).map((source) => (
          <div key={source} data-worktree-patch={source}>
            <h4>{sources[source]}</h4>
            {review.diff![source].kind === "empty" ? (
              <p>没有差异</p>
            ) : (
              <GitPatchView patch={review.diff![source]} label={sources[source] + " · " + active.path} />
            )}
          </div>
        ))}
      <h4>本文件变更记录</h4>
      {review && !review.ledger.length && <p>暂无记录。</p>}
      {review?.ledger.map((r) => (
        <article className="wd-audit-row" key={r.id} data-change-actor={r.actor} data-change-id={r.id}>
          <div>
            <strong>{actors[r.actor]}</strong> <time>{r.createdAt}</time>
            <div className="mono">
              {r.beforeSha256 ?? "不存在"} → {r.afterSha256 ?? "不存在"}
            </div>
            {r.commitSha && (
              <div>
                来源提交 <code>{r.commitSha}</code>
              </div>
            )}
            {r.approvalId && (
              <div>
                审批 <code>{r.approvalId}</code> · Run <code>{r.runId}</code>
              </div>
            )}
            {r.sessionId && r.messageId && (
              <Button
                size="sm"
                onClick={() => {
                  panel.setOpen(false);
                  dispatchZoneAction({
                    type: "open_session_in_chat",
                    sessionId: r.sessionId!,
                    highlightMessageId: r.messageId,
                  });
                }}
              >
                返回提案消息
              </Button>
            )}
          </div>
          {(r.actor === "manual-save" || r.actor === "agent-proposal") &&
            !review.ledger.some((item) => item.revertsChangeId === r.id) && (
              <Button size="sm" disabled={busy} onClick={() => panel.mutate(active, "undo", r)}>
                撤回此项改动
              </Button>
            )}
        </article>
      ))}
    </section>
  );
}
