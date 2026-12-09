import { z } from 'zod';

export const workspaceKey = z.string().regex(/^[a-f0-9]{64}$/);
const relativePath = z
  .string()
  .min(1)
  .max(1024)
  .refine((value) => !value.includes('\\'));
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const commitSha = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const operationId = z.uuid();
const file = z.strictObject({ relativePath });
const restore = file.extend({ commitSha });
export const workspaceInputs = {
  listDirectory: z.strictObject({
    relativePath: z.union([z.literal(''), relativePath]),
    cursor: z.string().min(1).max(4096).optional(),
    limit: z.int().min(1).max(200).optional(),
  }),
  readText: file,
  workingDiff: file,
  fileChanges: file,
  previewRestore: restore,
  saveText: file.extend({ expectedSha256: sha.nullable(), text: z.string().max(1024 * 1024), operationId }),
  undoFile: file.extend({ changeId: z.uuid(), operationId }),
  restoreFile: restore.extend({ expectedSha256: sha.nullable(), operationId }),
};
export const contextWorkspaceInputs = {
  searchFiles: z.strictObject({
    query: z.string().max(256),
    limit: z.int().min(1).max(50).optional(),
  }),
  searchSymbols: z.strictObject({
    query: z.string().max(256),
    limit: z.int().min(1).max(50).optional(),
  }),
  findReferences: z.strictObject({
    symbol: z.string().min(1).max(128),
    subDir: z.string().max(1024).optional(),
    limit: z.int().min(1).max(200).optional(),
  }),
  diagnostics: z.strictObject({
    maxItems: z.int().min(1).max(200).optional(),
    includeTsc: z.boolean().optional(),
  }),
  gitContext: z.strictObject({
    target: z.enum(['unstaged', 'staged', 'head']),
  }),
};
export const gitContextsInput = z.array(z.enum(['unstaged', 'staged', 'head'])).min(1).max(3);
export const selectionsInput = z
  .array(
    file.extend({
      workspaceId: workspaceKey,
      startLine: z.int().positive(),
      endLine: z.int().positive(),
      sha256: sha,
    }),
  )
  .min(1)
  .max(8);
