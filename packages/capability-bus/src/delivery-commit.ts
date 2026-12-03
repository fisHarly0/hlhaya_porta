import * as fs from 'node:fs/promises';
import path from 'node:path';
import type { CapabilityBus } from './index.js';
import { runProcess } from './process.js';
import { checkedPreimage, requireOk } from './file-data.js';
import {
  baseEntry,
  command,
  currentHead,
  exactPath,
  git,
  gitBytes,
  shaObject,
  utf8,
  workingBytes,
} from './collaboration-git.js';

interface FileReceipt {
  relativePath: string;
  expectedSha256: string | null;
}
async function checkDigest(bus: CapabilityBus, f: FileReceipt) {
  exactPath(f.relativePath);
  return checkedPreimage(workingBytes(bus, f.relativePath), f.expectedSha256);
}
async function commitIdentity(bus: CapabilityBus, signal: AbortSignal) {
  const fields: string[] = [];
  for (const name of ['user.name', 'user.email']) {
    // Only read the effective identity from the user's ordinary Git configuration. Plumbing commands keep their restricted environment.
    const r = await runProcess(git, ['config', '--get', name], bus.workspace.root, signal, 512);
    const value = utf8(r.bytes).trim();
    requireOk(r.code === 0 && value.length > 0 && !/[\x00-\x1f<>]/.test(value), 'GIT_IDENTITY_REQUIRED');
    fields.push('-c', name + '=' + value);
  }
  return fields;
}
async function indexLocation(bus: CapabilityBus, signal: AbortSignal) {
  const admin = utf8(await gitBytes(bus, ['rev-parse', '--absolute-git-dir'], signal)).trimEnd();
  const gitDir = await fs.realpath(admin),
    mark = path.join(bus.workspace.root, '.git');
  const marker = await fs.lstat(mark);
  requireOk(!marker.isSymbolicLink(), 'REDIRECTED_GIT_DIR');
  if (marker.isDirectory()) requireOk((await fs.realpath(mark)) === gitDir, 'REDIRECTED_GIT_DIR');
  else {
    const back = (await fs.readFile(path.join(gitDir, 'gitdir'), 'utf8')).trimEnd();
    requireOk(
      marker.isFile() && (await fs.realpath(path.resolve(gitDir, back))) === (await fs.realpath(mark)),
      'REDIRECTED_GIT_DIR',
    );
  }
  const location = path.join(gitDir, 'index');
  requireOk(
    (await fs.realpath(location)) === location && (await fs.lstat(location)).nlink === 1,
    'REDIRECTED_GIT_INDEX',
  );
  return location;
}

async function checkIndexEntry(
  bus: CapabilityBus,
  baseCommit: string,
  relativePath: string,
  signal: AbortSignal,
  indexFile?: string,
) {
  const old = await baseEntry(bus, baseCommit, relativePath, signal);
  const row = utf8(
    await gitBytes(bus, ['ls-files', '--stage', '-z', '--', relativePath], signal, 4096, {
      indexFile,
    }),
  );
  requireOk(
    row === (old ? old.mode + ' ' + old.oid + ' 0\t' + relativePath + '\0' : ''),
    'FILE_ALREADY_STAGED',
  );
  return old;
}

export async function assertDeliveryPath(
  bus: CapabilityBus,
  baseCommit: string,
  relativePath: string,
  signal: AbortSignal,
) {
  requireOk(
    shaObject.test(baseCommit) && (await currentHead(bus, signal)) === baseCommit,
    'BASE_COMMIT_MISMATCH',
  );
  await checkIndexEntry(bus, baseCommit, relativePath, signal);
}

export async function commitDelivery(
  bus: CapabilityBus,
  input: { baseCommit: string; files: FileReceipt[]; message: string },
  signal: AbortSignal = new AbortController().signal,
  authorize?: () => void,
) {
  const { baseCommit, files, message } = input;
  requireOk(
    shaObject.test(baseCommit) && (await currentHead(bus, signal)) === baseCommit,
    'BASE_COMMIT_MISMATCH',
  );
  requireOk(
    files.length > 0 && files.length <= 64 && new Set(files.map((f) => f.relativePath)).size === files.length,
    'INVALID_DELIVERY_FILES',
  );
  requireOk(
    message.trim() && Buffer.byteLength(message) <= 4096 && !message.includes('\0'),
    'INVALID_COMMIT_MESSAGE',
  );
  const liveIndex = await indexLocation(bus, signal),
    lock = liveIndex + '.lock';
  return bus.workspace.withScratch(async (dir) => {
    const treeIndex = path.join(dir, 'tree-index'),
      nextIndex = path.join(dir, 'next-index');
    const lockHandle = await fs.open(lock, 'wx', 0o600);
    const own = await lockHandle.stat({ bigint: true });
    let closed = false,
      transitioned = false,
      published = false;
    async function isOurLock() {
      const named = await fs.lstat(lock, { bigint: true }).catch(() => null);
      return named && named.ino === own.ino && named.dev === own.dev;
    }
    try {
      await fs.copyFile(liveIndex, nextIndex);
      await gitBytes(bus, ['read-tree', baseCommit], signal, 1024, { indexFile: treeIndex });
      const patches: Buffer[] = [];
      for (const f of files) {
        const bytes = await checkDigest(bus, f);
        const old = await checkIndexEntry(bus, baseCommit, f.relativePath, signal, nextIndex);
        const newOid = bytes
          ? utf8(
              await gitBytes(bus, ['hash-object', '-w', '--no-filters', '--stdin'], signal, 512, {
                input: bytes,
              }),
            ).trim()
          : '0'.repeat(baseCommit.length);
        requireOk(shaObject.test(newOid), 'INVALID_OBJECT');
        const mode = bytes ? (old?.mode ?? '100644') : '0';
        patches.push(Buffer.from(mode + ' ' + newOid + '\t' + f.relativePath + '\0'));
      }
      for (const indexFile of [treeIndex, nextIndex]) {
        await gitBytes(bus, ['update-index', '-z', '--index-info'], signal, 512, {
          indexFile,
          input: Buffer.concat(patches),
        });
      }
      const tree = utf8(await gitBytes(bus, ['write-tree'], signal, 512, { indexFile: treeIndex })).trim();
      requireOk(shaObject.test(tree), 'INVALID_OBJECT');
      const originalTree = utf8(
        await gitBytes(bus, ['rev-parse', baseCommit + '^{tree}'], signal, 512),
      ).trim();
      if (tree === originalTree) return baseCommit;
      const identity = await commitIdentity(bus, signal);
      const commit = utf8(
        await gitBytes(
          bus,
          [
            ...identity,
            '-c',
            'user.useConfigOnly=true',
            '-c',
            'commit.gpgsign=false',
            'commit-tree',
            tree,
            '-p',
            baseCommit,
            '-F',
            '-',
          ],
          signal,
          512,
          { input: Buffer.from(message.trim() + '\n') },
        ),
      ).trim();
      requireOk(shaObject.test(commit), 'INVALID_OBJECT');
      requireOk((await fs.stat(nextIndex)).size <= 16 * 1024 * 1024, 'INDEX_LIMIT');
      await lockHandle.writeFile(await fs.readFile(nextIndex));
      await lockHandle.sync();
      await lockHandle.close();
      closed = true;
      for (const f of files) await checkDigest(bus, f);
      requireOk((await indexLocation(bus, signal)) === liveIndex && (await isOurLock()), 'INDEX_CHANGED');
      authorize?.();
      signal.throwIfAborted();
      // Only advance HEAD if its owner still sees the original base. Other staged entries live in nextIndex.
      const result = await command(
        bus,
        ['update-ref', '-m', 'Porta delivery', 'HEAD', commit, baseCommit],
        new AbortController().signal,
        512,
      );
      requireOk(result.code === 0, 'BASE_COMMIT_MISMATCH');
      transitioned = true;
      requireOk(await isOurLock(), 'COMMIT_RECOVERY_REQUIRED');
      await fs.rename(lock, liveIndex);
      published = true;
      return commit;
    } finally {
      if (!closed) await lockHandle.close();
      // A post-ref publication failure keeps the prepared index for operator recovery.
      if (!transitioned && !published && (await isOurLock())) await fs.unlink(lock);
    }
  });
}
