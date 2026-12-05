import { useMemo, useState } from "react";
import {
  computeDiffHunks,
  reconstructBaseFromGitPatch,
  revertSingleDiffHunk,
  type DiffHunkItem,
} from "@hlhaya-porta/contracts";
import { useFilePanel } from "../../shared/file-panel";
import { dispatchZoneAction } from "../../shared/zone-bus";
import { GitPatchView } from "../../shared/GitPatchView";
import { Button } from "../../ui";
import { DiffHunkViewer } from "../../zones/chat/DiffHunkViewer";

const actors = {
  "manual-save": "人工手改",
  "agent-proposal": "模型提案",
  "vault-restore": "存档回退",
  undo: "撤回改动",
};
const sources = { staged: "已暂存", unstaged: "未暂存", untracked: "未跟踪" } as const;

function hunkKeepKey(fileKey: string, h: DiffHunkItem): string {
  return `${fileKey}\0${h.oldCount}:${h.newCount}:${h.removedLines.join("\n")}\0${h.addedLines.join("\n")}`;
}

export function FileReview() {
  const panel = useFilePanel();
  const { active, review, busy, restore } = panel;
  const [busyHunkId, setBusyHunkId] = useState<string | null>(null);
  const [keptHunkIds, setKeptHunkIds] = useState<Record<string, boolean>>({});

  const unstagedHunks = useMemo(() => {
    if (!active?.doc || !review?.diff?.unstaged || review.diff.unstaged.kind !== "text") {
      return [];
    }
    const baseText = reconstructBaseFromGitPatch(active.doc.text, review.diff.unstaged);
    if (baseText === null) return [];
    return computeDiffHunks(baseText, active.doc.text, 2).filter(
      (h) => !keptHunkIds[hunkKeepKey(active.key, h)],
    );
  }, [active?.doc, active?.key, review?.diff?.unstaged, keptHunkIds]);

  if (!active) return null;
  const preview = restore?.key === active.key ? restore.preview : undefined;
  const revertLocked = busy || Boolean(active.doc?.readonlyReason) || active.draft !== undefined;

  const handleRevertHunk = async (hunk: DiffHunkItem) => {
    if (!active.doc || revertLocked || busyHunkId) return;
    const reverted = revertSingleDiffHunk({ currentText: active.doc.text, hunk });
    if (!reverted.ok) {
      panel.setNotice("该差异块上下文已发生漂移，正在刷新最新文件与差异快照。");
      await panel.read(active.workspaceId, active.path);
      await panel.loadReview(active.key, active.workspaceId, active.path);
      return;
    }
    setBusyHunkId(hunk.id);
    try {
      await panel.api.saveText(active.workspaceId, {
        operationId: crypto.randomUUID(),
        relativePath: active.path,
        text: reverted.nextText,
        expectedSha256: active.doc.sha256,
      });
      await panel.read(active.workspaceId, active.path);
      await panel.loadReview(active.key, active.workspaceId, active.path);
    } catch (err) {
      panel.setNotice(err instanceof Error ? err.message : String(err));
      await panel.read(active.workspaceId, active.path);
      await panel.loadReview(active.key, active.workspaceId, active.path);
    } finally {
      setBusyHunkId(null);
    }
  };

  return (
    <section className="wd-review" aria-label="文件变更审阅">
      <Button
        size="sm"
        onClick={() => {
          setKeptHunkIds({});
          void panel.read(active.workspaceId, active.path);
          void panel.loadReview(active.key, active.workspaceId, active.path);
        }}
      >
        刷新文件审阅
      </Button>
      {unstagedHunks.length > 0 && (
        <div>
          <h4>逐块差异审批（{unstagedHunks.length} 块）</h4>
          {active.draft !== undefined && (
            <p className="wd-subtle">编辑器存在未保存草稿，请先保存或放弃草稿后再退回差异块。</p>
          )}
          <DiffHunkViewer
            hunks={unstagedHunks}
            busyHunkId={busyHunkId}
            disableRevert={revertLocked}
            onKeepHunk={(h) =>
              setKeptHunkIds((prev) => ({ ...prev, [hunkKeepKey(active.key, h)]: true }))
            }
            onRevertHunk={(h) => void handleRevertHunk(h)}
          />
        </div>
      )}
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
