import { useMemo } from "react";

// A single replacement hunk remains exact even when two distant edits have unchanged lines between them.
export function compareProposal(current: string, proposed: string) {
  function lines(text: string) {
    const result = text.replace(/\r\n?/g, "\n").split("\n");
    if (result.at(-1) === "") result.pop();
    return result;
  }
  const before = lines(current),
    after = lines(proposed);
  let head = 0;
  while (head < before.length && head < after.length && before[head] === after[head]) head++;
  let oldEnd = before.length,
    newEnd = after.length;
  while (oldEnd > head && newEnd > head && before[oldEnd - 1] === after[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  const removed = oldEnd - head,
    added = newEnd - head;
  if (!removed && !added) return current === proposed ? "正文一致。" : "仅换行或文件末尾换行有差异。";
  return [
    `@@ -${removed ? head + 1 : head},${removed} +${added ? head + 1 : head},${added} @@`,
    ...before.slice(head, oldEnd).map((line) => "-" + line),
    ...after.slice(head, newEnd).map((line) => "+" + line),
  ].join("\n");
}
export function ProposalComparison({ disk, proposed }: { disk: string; proposed: string }) {
  const diff = useMemo(() => compareProposal(disk, proposed), [disk, proposed]);
  return (
    <div>
      当前磁盘与提案差异
      <pre className="wd-mini-diff" aria-label="当前磁盘与提案差异">
        {diff}
      </pre>
    </div>
  );
}
