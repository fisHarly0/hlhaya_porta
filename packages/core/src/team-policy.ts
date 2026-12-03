import { z } from 'zod';
import type { TeamAction, TeamSpec } from '@hlhaya-porta/contracts';
const id = z.uuid(),
  role = z.enum(['engineering', 'ui']),
  text = z.string().trim().min(1).max(8000);
const path = z.string().min(1).max(1024),
  paths = z.array(path).max(64);
const target = z.strictObject({
  channelId: z.string().regex(/^(?:group\/)?[\w.-]{1,100}$/),
  model: z.string().min(1).max(200),
  billingFingerprint:z.string().regex(/^[a-f0-9]{64}$/).optional(),
}).refine(t=>!t.channelId.startsWith('group/')||t.model===t.channelId);
const slot = z.strictObject({
  sessionId: id,
  writablePaths: paths,
  writableGlobs: paths,
  requestedPaths: paths,
  writer: target,
  reviewer: target,
  checks: z
    .array(z.string().regex(/^[\w.-]{1,100}$/))
    .min(1)
    .max(8),
});
export const teamSpecInput = z.strictObject({
  requestId: id,
  sessionId: id,
  title: z.string().trim().min(1).max(200),
  instruction: text,
  contractPaths: paths.min(1),
  expiresAt: z.iso.datetime({ offset: true }),
  maxCalls: z.number().int().min(1).max(128),
  slots: z.strictObject({ engineering: slot, ui: slot }),
  owners: z.array(z.strictObject({ path, ownerRole: role })).max(128),
}) satisfies z.ZodType<TeamSpec>;
const specRev = z.number().int().positive();
export const teamActionInput = z.union([
  z.strictObject({ kind: z.enum(['start', 'accept', 'revoke']), specRev }),
  z.strictObject({ kind: z.enum(['ack', 'cancel']), specRev, role }),
  z.strictObject({ kind: z.literal('run'), specRev, role, feedbackAttemptId: id.optional() }),
  z.strictObject({
    kind: z.literal('revise'),
    specRev,
    spec: teamSpecInput,
    inFlight: z.enum(['finish', 'cancel']),
  }),
  z.strictObject({
    kind: z.literal('request'),
    specRev,
    from: role,
    to: role,
    contractPath: path,
    expectedSha256: z.string().regex(/^[a-f0-9]{64}$/),
    description: text,
  }),
  z.strictObject({
    kind: z.literal('requestStatus'),
    specRev,
    requestId: id,
    status: z.enum(['acknowledged', 'fulfilled']),
  }),
  z.strictObject({ kind: z.literal('reconcile'), specRev, runId: id, reason: text }),
]) satisfies z.ZodType<TeamAction>;
