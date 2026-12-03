import { isTrackedMetadataName, trackedMetadataProof } from './workspace-object.js';
import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import type { CapabilityBus } from './index.js';
import { digest, preview, requireOk } from './file-data.js';
import {
  baseEntry,
  budget,
  command,
  currentHead,
  exactPath,
  gitBytes,
  shaObject,
  utf8,
  workingBytes,
} from './collaboration-git.js';

export interface DeliverySnapshot {
  baseCommit: string;
  deliveryCommit: string;
  contractHash: string;
  worktreeHash: string;
}
export interface AuthorizedReviewFile {
  relativePath: string;
  beforeSha256: string | null;
  afterSha256: string | null;
}
const fingerprint = (parts: unknown) => digest(JSON.stringify(parts));
function list(bytes: Buffer) {
  const values = utf8(bytes).split('\0');
  requireOk(values.pop() === '', 'INVALID_GIT_LIST');
  return values;
}

async function capture(
  bus: CapabilityBus,
  base: string | null,
  contracts: string[],
  signal: AbortSignal,
): Promise<DeliverySnapshot> {
  const head = await currentHead(bus, signal);
  base ??= head;
  requireOk(
    shaObject.test(base) &&
      (await command(bus, ['merge-base', '--is-ancestor', base, head], signal)).code === 0,
    'BASE_COMMIT_MISMATCH',
  );
  const entries = list(await gitBytes(bus, ['ls-files', '--stage', '-z'], signal));
  const others = list(await gitBytes(bus, ['ls-files', '--others', '--exclude-standard', '-z'], signal));
  requireOk(entries.length + others.length <= 4096, 'FINGERPRINT_LIMIT');
  contracts.forEach(exactPath);
  const indexedPaths = new Set<string>(),
    objects = new Set<string>();
  for (const row of entries) {
    const m = /^(100644|100755) ([a-f0-9]+) 0\t(.+)$/u.exec(row);
    requireOk(m && shaObject.test(m[2]), 'UNSUPPORTED_INDEX');
    if (!isTrackedMetadataName(m[3])) exactPath(m[3]);
    indexedPaths.add(m[3]);
    objects.add(m[2]);
  }
  others.forEach(exactPath);
  const objectInput = Buffer.from(
    [...objects]
      .sort()
      .map((oid) => oid + '\n')
      .join(''),
  );
  const stage = objects.size
    ? await gitBytes(bus, ['cat-file', '--batch'], signal, budget, { input: objectInput })
    : Buffer.alloc(0);
  let offset = 0;
  for (const oid of [...objects].sort()) {
    const end = stage.indexOf(10, offset);
    requireOk(end > offset && end - offset <= 100, 'INVALID_GIT_BLOB');
    const fields = stage.toString('ascii', offset, end).split(' '),
      length = Number(fields[2]);
    requireOk(
      fields[0] === oid &&
        fields[1] === 'blob' &&
        Number.isSafeInteger(length) &&
        length >= 0 &&
        length <= 4 * 1024 * 1024,
      'INVALID_GIT_BLOB',
    );
    offset = end + 1 + length;
    requireOk(offset < stage.length && stage[offset] === 10, 'INVALID_GIT_BLOB');
    offset++;
  }
  requireOk(offset === stage.length, 'INVALID_GIT_BLOB');
  const poses = new Map<string, string | null>();
  const disk: (string | number | null)[][] = [];
  let total = 0;
  for (const file of [...new Set([...indexedPaths, ...others, ...contracts])].sort()) {
    signal.throwIfAborted();
    if (isTrackedMetadataName(file)) {
      const proof = await trackedMetadataProof(bus.workspace, file, indexedPaths);
      total += proof.byteLength;
      requireOk(total <= budget, 'FINGERPRINT_LIMIT');
      disk.push([file, proof.mode, proof.hash]);
      continue;
    }
    exactPath(file);
    const bytes = await workingBytes(bus, file);
    total += bytes?.length ?? 0;
    requireOk(total <= budget, 'FINGERPRINT_LIMIT');
    const hash = bytes ? digest(bytes) : null;
    poses.set(file, hash);
    const mode = bytes ? (await lstat(await bus.workspace.locate(file))).mode & 0o111 : 0;
    disk.push([file, mode, hash]);
  }
  const contractHash = fingerprint(
    contracts.map((file) => {
      const hash = poses.get(file);
      requireOk(hash, 'MISSING_CONTRACT');
      return [file, hash];
    }),
  );
  return {
    baseCommit: base,
    deliveryCommit: head,
    contractHash,
    worktreeHash: fingerprint([
      bus.workspace.root,
      bus.workspace.identity,
      entries,
      createHash('sha256').update(stage).digest('hex'),
      others,
      disk,
    ]),
  };
}

export async function deliverySnapshot(
  bus: CapabilityBus,
  base: string | null,
  contractPaths: string[],
  signal: AbortSignal = new AbortController().signal,
) {
  requireOk(contractPaths.length > 0 && contractPaths.length <= 64, 'INVALID_CONTRACT_PATHS');
  const contracts = [...new Set(contractPaths)].sort();
  const first = await capture(bus, base, contracts, signal);
  const verified = await capture(bus, first.baseCommit, contracts, signal);
  requireOk(
    first.worktreeHash === verified.worktreeHash &&
      first.deliveryCommit === verified.deliveryCommit &&
      first.contractHash === verified.contractHash,
    'DELIVERY_CHANGED',
  );
  return verified;
}

export async function reviewMaterial(
  bus: CapabilityBus,
  scope: {
    baseCommit: string;
    contractPaths: string[];
    allowedPaths: string[];
    includeDiff: boolean;
    expectedFiles?: AuthorizedReviewFile[];
    checkSummary?: string;
  },
  signal: AbortSignal = new AbortController().signal,
) {
  const snapshot = await deliverySnapshot(bus, scope.baseCommit, scope.contractPaths, signal);
  requireOk(Buffer.byteLength(scope.checkSummary ?? '') <= 65536, 'SUMMARY_LIMIT');
  const result: { snapshot: DeliverySnapshot; diff?: string; checkSummary?: string } = { snapshot };
  if (scope.checkSummary !== undefined) result.checkSummary = scope.checkSummary;
  if (!scope.includeDiff) return result;
  const expected = scope.expectedFiles;
  requireOk(
    expected && expected.length > 0 && expected.length <= 64 && scope.allowedPaths.length <= 64,
    'DIFF_NOT_AUTHORIZED',
  );
  const allowed = new Set(scope.allowedPaths);
  allowed.forEach(exactPath);
  const chunks: string[] = [],
    seen = new Set<string>();
  let size = 0;
  for (const item of expected) {
    const file = item.relativePath;
    exactPath(file);
    requireOk(allowed.has(file) && !seen.has(file), 'DIFF_NOT_AUTHORIZED');
    seen.add(file);
    const entry = await baseEntry(bus, scope.baseCommit, file, signal);
    let before = entry ? await gitBytes(bus, ['cat-file', 'blob', entry.oid], signal, 131072) : null;
    // A Windows checkout may use CRLF even though its immutable Git blob uses LF.
    // Only an exact match to the authorized preimage is eligible, including after this conversion.
    if (before && digest(before) !== item.beforeSha256 && !before.includes(13)) {
      const converted = Buffer.from(utf8(before).replaceAll('\n', '\r\n'));
      if (digest(converted) === item.beforeSha256) before = converted;
    }
    const after = await workingBytes(bus, file);
    requireOk(
      (before ? digest(before) : null) === item.beforeSha256 &&
        (after ? digest(after) : null) === item.afterSha256,
      'DIFF_PREIMAGE_MISMATCH',
    );
    if (item.beforeSha256 === item.afterSha256) continue;
    const chunk = preview(file, before, after);
    size += Buffer.byteLength(chunk);
    requireOk(size <= 131072, 'DIFF_LIMIT');
    chunks.push(chunk);
  }
  result.diff = chunks.join('\n');
  return result;
}
