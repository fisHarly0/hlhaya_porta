import { z } from 'zod';
import type { NativeTaskSpec, NativeTaskAction } from '@hlhaya-porta/contracts';
const key = z.string().regex(/^[\w.-]{1,100}$/);
const model = z.string().min(1).max(200);
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const file = z
  .string()
  .min(1)
  .max(1024)
  .refine((p) =>
    p
      .split('/')
      .every((s) => s && s !== '.' && s !== '..' && !/[\\:<>|?*"\x00-\x1f]/u.test(s) && !/[. ]$/.test(s)),
  );
const target=z.strictObject({channelId:z.string().regex(/^(?:group\/)?[\w.-]{1,100}$/),model,billingFingerprint:sha.optional()}).refine(t=>!t.channelId.startsWith('group/')||t.model===t.channelId);
const range = z.number().int().positive().max(131073);
const material = z.union([
  z.strictObject({ kind: z.literal('file'), path: file, expectedSha256: sha }),
  z
    .strictObject({
      kind: z.literal('selection'),
      path: file,
      expectedSha256: sha,
      startLine: range,
      endLine: range,
    })
    .refine((v) => v.startLine <= v.endLine),
  z.strictObject({ kind: z.enum(['diff', 'check']), sourceStepId: key }),
  z.strictObject({
    kind: z.literal('asset'),
    assetId: z.uuid(),
    expectedSha256: sha,
    role: z.literal('first_frame'),
  }),
  z.strictObject({ kind: z.literal('output'), sourceStepId: key, role: z.literal('first_frame') }),
]);
const calls = z.number().int().positive().max(64);
const dimension = z.number().int().positive().max(2048);
const step = z.strictObject({
  id: key,
  capability: z.enum(['code', 'review', 'image', 'video']),
  targets: z.array(target).min(1).max(4),
  materials: z.array(material).max(12),
  maxCalls: calls,
  width: dimension.optional(),
  height: dimension.optional(),
  seconds: z.number().int().positive().max(5).optional(),
});
export const nativeSpecInput = z
  .strictObject({
    requestId: z.uuid(),
    sessionId: z.uuid(),
    instruction: z.string().trim().min(1).max(8000),
    writableDirs: z.array(file).max(16),
    checks: z.array(key).max(8),
    contractPaths: z.array(file).max(16),
    maxCalls: calls,
    expiresAt: z.iso.datetime({ offset: true }),
    steps: z.array(step).min(1).max(12),
  })
  .refine((s) => {
    const ids = new Set<string>();
    for (const st of s.steps) {
      if (ids.has(st.id) || st.targets.length !== new Set(st.targets.map((t) => JSON.stringify(t))).size)
        return false;
      if (st.materials.some((m) => 'sourceStepId' in m && !ids.has(m.sourceStepId))) return false;
      ids.add(st.id);
      if (st.capability === 'image' && (!st.width || !st.height || st.seconds)) return false;
      if (st.capability === 'video' && (!st.seconds || st.width || st.height)) return false;
      if (['review', 'code'].includes(st.capability) && (st.width || st.height || st.seconds)) return false;
    }
    const code = s.steps.some((st) => st.capability === 'code');
    if (code)
      return (
        s.steps.map((st) => st.capability).join(',') === 'code,review' &&
        !!s.writableDirs.length &&
        !!s.contractPaths.length &&
        !!s.checks.length &&
        s.steps[1]!.materials.some((m) => m.kind === 'check' || m.kind === 'diff')
      );
    return !s.steps.some((st) => st.capability === 'review') && !s.writableDirs.length && !s.checks.length;
  }) satisfies z.ZodType<NativeTaskSpec>;
const specRev = z.number().int().positive();
export const nativeActionInput = z.union([
  z.strictObject({ kind: z.enum(['start', 'query', 'revoke', 'accept']), specRev }),
  z.strictObject({ kind: z.literal('rework'), specRev, feedbackAttemptId: z.uuid().optional() }),
  z.strictObject({ kind: z.literal('reconcile'), specRev, reason: z.string().trim().min(1).max(500) }),
  z.strictObject({ kind: z.literal('ack'), specRev, role: z.enum(['executor', 'reviewer']) }),
  z.strictObject({ kind: z.literal('revise'), specRev, spec: nativeSpecInput }),
]) satisfies z.ZodType<NativeTaskAction>;
