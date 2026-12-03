import type { GitFilePatch } from "@hlhaya-porta/contracts";
const STATUS = {
  binary: "二进制文件，没有文本补丁。",
  empty: "本次提交没有文本差异。",
  restricted: "该文件的补丁受访问限制。",
  too_large: "补丁超过显示上限。",
  unavailable: "当前接口仅提供文件统计，未提供行级差异。",
};

export function lineClass(line: string) {
  if (line.startsWith("+")) return "gv-diff-line--add";
  if (line.startsWith("-")) return "gv-diff-line--del";
  if (line.startsWith("@@")) return "gv-diff-line--hunk";
  return "";
}

export function GitPatchView({ patch, label }: { patch?: GitFilePatch; label: string }) {
  if (patch?.kind !== "text") {
    return (
      <p className="gv-diff-patch" data-patch-kind={patch?.kind ?? "unavailable"}>
        {STATUS[patch?.kind ?? "unavailable"]}
      </p>
    );
  }
  return (
    <div className="gv-diff-patch mono" aria-label={label} data-patch-kind="text">
      {patch.hunks.map((hunk, index) => {
        let old = hunk.oldStart;
        let next = hunk.newStart;
        return (
          <div key={index}>
            <div className="gv-diff-line gv-diff-line--hunk">{hunk.header}</div>
            {hunk.lines.map((line, i) => {
              const prefix = line[0];
              const oldLine = prefix === " " || prefix === "-" ? old++ : undefined;
              const newLine = prefix === " " || prefix === "+" ? next++ : undefined;
              return (
                <div
                  key={i}
                  className={`gv-diff-line ${lineClass(line)}`}
                  data-old-line={oldLine}
                  data-new-line={newLine}
                >
                  <span className="gv-line-no" title="旧行号">
                    {oldLine}
                  </span>
                  <span className="gv-line-no" title="新行号">
                    {newLine}
                  </span>
                  <code className="gv-diff-content">{line}</code>
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
