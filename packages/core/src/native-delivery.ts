import { z } from 'zod';
import {
  assertDeliveryPath,
  commitDelivery,
  deliverySnapshot,
  runCheck,
  writeScopedFile,
  type CapabilityBus,
} from '@hlhaya-porta/capability-bus';
import { NativeLedger, demand, type TaskRow, type Attempt } from './native-ledger.js';
import { sameBinding, source } from './native-materials.js';
const patch = z.strictObject({
  relativePath: z.string().min(1),
  expectedSha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  text: z.string().max(131072),
});
const verdict = z.strictObject({ verdict: z.enum(['pass', 'rework']), reason: z.string().min(1).max(1000) });
export async function finishDelivery(
  ledger: NativeLedger,
  r: TaskRow,
  a: Attempt,
  bus: CapabilityBus,
  signal: AbortSignal,
  output: string,
  err: string,
  expected: string,
) {
  const id = r.id,
    spec = r.spec,
    s = spec.steps[r.next]!;
  const live = () => {
    signal.throwIfAborted();
    const current = ledger.get(id);
    demand(
      !current.revoked &&
        current.specRev === a.boundSpecRev &&
        current.epoch === a.epoch &&
        Date.parse(current.spec.expiresAt) > Date.now(),
      'GRANT_INVALID',
    );
  };
  live();
  if (err) throw new Error(err);
  let reply: unknown;
  try {
    reply = JSON.parse(output);
  } catch {
    throw new Error('INVALID_MODEL_REPLY');
  }
  if (s.capability === 'review') {
    const result = verdict.safeParse(reply);
    demand(result.success, 'READ_ONLY_REVIEW');
    const src = source(r, spec.steps[0]!.id);
    const snapshot = await deliverySnapshot(bus, r.base.baseCommit, spec.contractPaths, signal);
    demand(src.snapshot && sameBinding(src.snapshot, snapshot), 'DELIVERY_CHANGED');
    live();
    ledger.change(id, (row, log) => {
      const attempt = row.attempts.find((x) => x.id === a.id)!;
      attempt.status = 'completed';
      row.deliveries.push({
        specRev: a.boundSpecRev,
        baseCommit: snapshot.baseCommit,
        deliveryCommit: snapshot.deliveryCommit,
        contractSha256: snapshot.contractHash,
        workspaceSha256: snapshot.worktreeHash,
        attemptId: a.id,
        ...result.data,
      });
      row.status = result.data.verdict === 'pass' ? 'passed' : 'needs_rework';
      row.reason = result.data.reason;
      log('review_decision', { verdict: result.data.verdict, snapshot }, attempt);
    });
    return;
  }
  const p = patch.safeParse(reply);
  demand(p.success, 'INVALID_FILE_PROPOSAL');
  live();
  const prev = r.attempts.filter(
    (x) => x.capability === 'code' && x.files?.length && x.boundSpecRev === r.specRev,
  );
  const before = await deliverySnapshot(bus, r.base.baseCommit, spec.contractPaths, signal);

  demand(before.deliveryCommit === expected, 'DELIVERY_CHANGED');
  demand(before.contractHash === r.base.contractHash, 'CONTRACT_CHANGED');
  const files = new Map(prev.flatMap((x) => x.files ?? []).map((x) => [x.relativePath, x]));
  const old = files.get(p.data.relativePath);
  if (old) demand(old.afterSha256 === p.data.expectedSha256, 'PREIMAGE_CONFLICT');
  const guardWrite = () => {
    live();
    ledger.teams.write(r, p.data.relativePath);
  };
  const team = ledger.teams.write(r, p.data.relativePath);
  await assertDeliveryPath(bus, expected, p.data.relativePath, signal);
  const write = await writeScopedFile(
    bus,
    { directories: team ? [''] : spec.writableDirs, ...p.data },
    signal,
    guardWrite,
    (change) => {
      ledger.change(id, (row, log) => {
        const grant = row.attempts.find((x) => x.id === a.id)!;
        grant.writeIntent = { ...change, expectedHead: expected };
        log('file_write_prepared', { ...change, expectedHead: expected }, grant);
      });
    },
  );
  const after = write.afterSha256;
  const proof = {
    relativePath: p.data.relativePath,
    beforeSha256: old ? old.beforeSha256 : p.data.expectedSha256,
    afterSha256: after,
  };
  files.set(proof.relativePath, proof);
  live();
  const committed = await commitDelivery(
    bus,
    {
      baseCommit: expected,
      files: [{ relativePath: proof.relativePath, expectedSha256: after }],
      message: 'feat，task，tijiao shouquan jiaofu',
    },
    signal,
    guardWrite,
  );
  ledger.change(id, (row, log) => {
    const grant = row.attempts.find((x) => x.id === a.id)!;
    grant.writeIntent!.committedHead = committed;
    log('file_committed', { sha: committed, relativePath: proof.relativePath, afterSha256: after }, grant);
  });
  const checked = await deliverySnapshot(bus, r.base.baseCommit, spec.contractPaths, signal);
  demand(
    checked.deliveryCommit === committed && (await bus.workspace.currentHash(proof.relativePath)) === after,
    'DELIVERY_CHANGED',
  );
  const checks: { id: string; exitCode: number; pid: number }[] = [];
  for (const profile of spec.checks) {
    live();
    const check = await runCheck(bus, profile, signal, live);
    checks.push({ id: profile, exitCode: check.exitCode, pid: check.pid });
  }
  const bound = await deliverySnapshot(bus, r.base.baseCommit, spec.contractPaths, signal);
  demand(sameBinding(checked, bound), 'CHECK_CHANGED_WORKTREE');
  live();
  ledger.change(id, (row, log) => {
    const attempt = row.attempts.find((x) => x.id === a.id)!;
    attempt.files = [...files.values()];
    attempt.checks = checks;
    attempt.checkSummary = JSON.stringify(checks.map(({ id, exitCode }) => ({ id, exitCode })));
    attempt.snapshot = bound;
    attempt.status = 'completed';
    row.next++;
    row.candidate = 0;
    if (bound.contractHash !== r.base.contractHash) {
      row.status = 'stale';
      row.reason = 'CONTRACT_CHANGED';
    } else if (checks.some((c) => c.exitCode !== 0)) {
      row.status = 'needs_rework';
      row.reason = 'CHECK_FAILED';
    }
    log('registered_checks', { checks, snapshot: bound }, attempt);
  });
}
