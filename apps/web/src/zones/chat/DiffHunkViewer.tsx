import type { DiffHunkItem } from "@hlhaya-porta/contracts";
import { Button } from "../../ui";

interface DiffHunkViewerProps {
  hunks: DiffHunkItem[];
  busyHunkId?: string | null;
  disableRevert?: boolean;
  onRevertHunk: (hunk: DiffHunkItem) => void;
  onKeepHunk?: (hunk: DiffHunkItem) => void;
}

export function DiffHunkViewer({
  hunks,
  busyHunkId = null,
  disableRevert = false,
  onRevertHunk,
  onKeepHunk,
}: DiffHunkViewerProps) {
  if (hunks.length === 0) {
    return <p className="diff-hunk-empty">当前文件无待审阅的行级差异块。</p>;
  }

  return (
    <div className="diff-hunk-list" data-diff-hunk-viewer="true" aria-label="逐块差异审阅器">
      {hunks.map((hunk, idx) => (
        <article key={hunk.id} data-diff-hunk={hunk.id} className="diff-hunk-card">
          <header className="diff-hunk-bar">
            <code className="diff-hunk-header">
              #{idx + 1} {hunk.header}
            </code>
            <div className="diff-hunk-actions">
              {onKeepHunk && (
                <Button size="sm" variant="quiet" onClick={() => onKeepHunk(hunk)}>
                  保留此块
                </Button>
              )}
              <Button
                size="sm"
                variant="quiet"
                disabled={disableRevert || busyHunkId === hunk.id}
                onClick={() => onRevertHunk(hunk)}
              >
                {busyHunkId === hunk.id ? "还原中..." : "退回此块"}
              </Button>
            </div>
          </header>

          <pre className="diff-hunk-code mono">
            {hunk.contextBefore.map((ln, i) => (
              <div key={`cb-${i}`} className="diff-ln is-ctx">{`  ${ln}`}</div>
            ))}
            {hunk.removedLines.map((ln, i) => (
              <div key={`rm-${i}`} className="diff-ln is-del">{`- ${ln}`}</div>
            ))}
            {hunk.addedLines.map((ln, i) => (
              <div key={`ad-${i}`} className="diff-ln is-add">{`+ ${ln}`}</div>
            ))}
            {hunk.contextAfter.map((ln, i) => (
              <div key={`ca-${i}`} className="diff-ln is-ctx">{`  ${ln}`}</div>
            ))}
          </pre>
        </article>
      ))}
    </div>
  );
}
