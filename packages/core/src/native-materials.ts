import { reviewMaterial, type CapabilityBus } from '@hlhaya-porta/capability-bus';
import type { NativeMaterial } from '@hlhaya-porta/contracts';
import { demand, type TaskRow, type Binding } from './native-ledger.js';
export function sameBinding(a: Binding, b: Binding) {
  return (
    a.baseCommit === b.baseCommit &&
    a.deliveryCommit === b.deliveryCommit &&
    a.contractHash === b.contractHash &&
    a.worktreeHash === b.worktreeHash
  );
}
export function source(r: TaskRow, step: string) {
  const a = r.attempts.findLast(
    (x) => x.stepId === step && x.round === r.round && x.boundSpecRev === r.specRev,
  );
  demand(a?.status === 'completed', 'SOURCE_JOB_MISMATCH');
  return a;
}
export async function material(
  r: TaskRow,
  m: Exclude<NativeMaterial, { kind: 'asset' | 'output' }>,
  bus: CapabilityBus,
  signal: AbortSignal,
) {
  if (m.kind === 'file' || m.kind === 'selection') {
    const doc = await bus.workspace.readText(m.path);
    demand(doc.sha256 === m.expectedSha256, 'MATERIAL_CHANGED');
    const content =
      m.kind === 'file'
        ? doc.text
        : await bus.workspace.selection(m.path, m.startLine!, m.endLine!, m.expectedSha256);
    return JSON.stringify({ path: m.path, sha256: doc.sha256, content });
  }
  demand('sourceStepId' in m, 'MATERIAL_DENIED');
  const src = source(r, m.sourceStepId);
  demand(src.capability === 'code' && src.snapshot && src.files, 'SOURCE_JOB_MISMATCH');
  const material = await reviewMaterial(
    bus,
    {
      baseCommit: r.base.baseCommit,
      contractPaths: r.spec.contractPaths,
      allowedPaths: src.files.map((x) => x.relativePath),
      expectedFiles: src.files,
      includeDiff: m.kind === 'diff',
      checkSummary: m.kind === 'check' ? src.checkSummary : undefined,
    },
    signal,
  );
  demand(sameBinding(material.snapshot, src.snapshot), 'DELIVERY_CHANGED');
  return m.kind === 'check' ? material.checkSummary! : material.diff!;
}
