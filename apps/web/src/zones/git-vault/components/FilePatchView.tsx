import type { FileDiffPatch } from "../fixtures";

import { GitPatchView, lineClass } from "../../../shared/GitPatchView";
export function FilePatchView({ file, readOnly }: { file: FileDiffPatch; readOnly: boolean }) {
  const label = `${file.path} 差异补丁`;
  if (!readOnly) {
    return (
      <pre className="gv-diff-patch mono" aria-label={label}>
        {file.hunks.map((line, i) => (
          <span className={`gv-diff-line ${lineClass(line)}`} key={i}>
            {line}
            {"\n"}
          </span>
        ))}
      </pre>
    );
  }
  return <GitPatchView patch={file.patch} label={label} />;
}
