import { z } from 'zod';
import type { StudioRequest, StudioImport, StudioJobAction } from '@hlhaya-porta/contracts';
const rel = z
    .string()
    .min(1)
    .max(1024)
    .refine((s) =>
      s
        .split('/')
        .every((part) => part && part !== '.' && part !== '..' && !/[\\:<>"?*|\x00-\x1f]/.test(part)),
    ),
  id = z.uuid();
const hash = z.string().regex(/^[a-f0-9]{64}$/),
  name = z.string().min(1).max(200),
  line = z.number().int().positive().max(131073);
const doc = z
  .strictObject({ relativePath: rel, startLine: line.optional(), endLine: line.optional() })
  .refine(
    (s) =>
      (s.startLine === undefined && s.endLine === undefined) ||
      (!!s.startLine && !!s.endLine && s.startLine <= s.endLine),
  );
export const studioInput = z.strictObject({
  sessionId: id,
  requestId: id,
  kind: z.enum(['image', 'video']),
  channelId: name,
  model: name,
  prompt: z.string().trim().min(1).max(16000),
  negativePrompt: z.string().max(8000).optional(),
  aspectRatio: z.string().regex(/^[1-9][0-9]?:[1-9][0-9]?$/).optional(),
  seed: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
  batchCount: z.number().int().min(1).max(8).optional(),
  workflowTemplateId: name.optional(),
  params: z
    .record(z.string().min(1).max(80), z.union([z.string().max(1024), z.number().finite(), z.boolean()]))
    .refine((s) => Object.keys(s).length <= 32)
    .optional(),
  document: doc.optional(),
  references: z
    .array(
      z.strictObject({
        assetId: id,
        role: z.enum([
          'first_frame',
          'last_frame',
          'style_ref',
          'subject_ref',
          'mask',
          'controlnet',
          'audio_track',
        ]),
        expectedSha256: hash,
      }),
    )
    .max(8),
  fromAssetId: id.optional(),
}) satisfies z.ZodType<StudioRequest>;
export const studioSubmitInput = z.strictObject({ request: studioInput, confirmation: hash.optional() });
export const studioImportInput = z.strictObject({
  sessionId: id,
  relativePath: rel,
  expectedSha256: hash.optional(),
}) satisfies z.ZodType<StudioImport>;
export const studioActionInput = z.union([
  z.strictObject({ kind: z.enum(['query', 'cancel']) }),
  z.strictObject({ kind: z.literal('write-off'), reason: z.string().trim().min(1).max(500) }),
]) satisfies z.ZodType<StudioJobAction>;
