import { useMemo } from "react";
import { computeDiffHunks, type DiffHunkItem } from "@hlhaya-porta/contracts";
import { Button, Tag } from "../../ui";

export function summarizeInlineProposalDiff(diskText: string, proposedText: string): {
  hunks: DiffHunkItem[];
  addedCount: number;
  removedCount: number;
} {
  const hunks = computeDiffHunks(diskText, proposedText, 3);
  let addedCount = 0;
  let removedCount = 0;
  for (const h of hunks) {
    addedCount += h.addedLines.length;
    removedCount += h.removedLines.length;
  }
  return { hunks, addedCount, removedCount };
}

interface InlineDiffReviewPaneProps {
  filePath: string;
  diskText: string;
  proposedText: string;
  approvalId?: string;
  stale: boolean;
  busy: boolean;
  onApprove?: (approvalId: string) => void;
  onReject?: (approvalId: string) => void;
}

export default function InlineDiffReviewPane({
  filePath,
  diskText,
  proposedText,
  approvalId,
  stale,
  busy,
  onApprove,
  onReject,
}: InlineDiffReviewPaneProps) {
  const summary = useMemo(
    () => summarizeInlineProposalDiff(diskText, proposedText),
    [diskText, proposedText],
  );

  return (
    <section className="wd-inline-diff-card" aria-label="内联 AI 提案差异审批">
      <header className="wd-inline-diff-head">
        <div className="wd-inline-diff-meta">
          <strong>AI 提案内联 Diff</strong>
          <code>{filePath}</code>
          <Tag tone="ok">+{summary.addedCount}</Tag>
          <Tag tone="warn">-{summary.removedCount}</Tag>
          {stale && <Tag tone="danger">前像已变化</Tag>}
        </div>
        {approvalId && onApprove && onReject && (
          <div className="wd-inline-diff-actions">
            <Button
              size="sm"
              variant="primary"
              disabled={busy || stale}
              onClick={() => onApprove(approvalId)}
            >
              批准并应用提案
            </Button>
            <Button
              size="sm"
              disabled={busy}
              onClick={() => onReject(approvalId)}
            >
              拒绝提案
            </Button>
          </div>
        )}
      </header>
      <div className="wd-inline-diff-hunks">
        {summary.hunks.length === 0 ? (
          <p className="wd-inline-diff-hunk-hdr">内容与磁盘当前文本一致，无差异块。</p>
        ) : (
          summary.hunks.map((hunk) => (
            <div className="wd-inline-diff-hunk" key={hunk.id}>
              <div className="wd-inline-diff-hunk-hdr">{hunk.header}</div>
              {hunk.contextBefore.map((line, idx) => (
                <div className="wd-diff-line is-ctx" key={`cb-${idx}`}>
                  <span> </span>
                  <span>{line}</span>
                </div>
              ))}
              {hunk.removedLines.map((line, idx) => (
                <div className="wd-diff-line is-del" key={`rm-${idx}`}>
                  <span>-</span>
                  <span>{line}</span>
                </div>
              ))}
              {hunk.addedLines.map((line, idx) => (
                <div className="wd-diff-line is-add" key={`ad-${idx}`}>
                  <span>+</span>
                  <span>{line}</span>
                </div>
              ))}
              {hunk.contextAfter.map((line, idx) => (
                <div className="wd-diff-line is-ctx" key={`ca-${idx}`}>
                  <span> </span>
                  <span>{line}</span>
                </div>
              ))}
            </div>
          ))
        )}
      </div>
    </section>
  );
}
