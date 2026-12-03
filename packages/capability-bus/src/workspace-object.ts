import * as fs from 'node:fs/promises';
import path from 'node:path';
import { digest, requireOk } from './file-data.js';
import { withFileAccess } from './write-lock.js';

type Root = { root: string; verify(): Promise<void> };
type Options = { missing?: boolean; directory?: boolean };

const protectedName =
  /^(?:\.git(?:modules|config|credentials)?|\.hg|\.svn|\.aoci|node_modules|\.env(?:[._-].*)?|\.ssh|\.aws|\.npmrc|\.netrc|\.pypirc|(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])(?:\..*)?)$|\.(?:pem|key|pfx|p12|kdbx)$/i;
export function isWorkspacePathAllowed(file: string): boolean {
  const parts = file.replaceAll('\\', '/').split('/');
  return (
    file.length <= 1024 &&
    parts.every(
      (s) =>
        s &&
        s !== '.' &&
        s !== '..' &&
        !/[<>:"|?*~\x00-\x1f]/.test(s) &&
        !/[. ]$/.test(s) &&
        !protectedName.test(s) &&
        !s.toLowerCase().startsWith('.porta-tmp-'),
    )
  );
}

async function locateSegments(ws: Root, file: string, opts: Options) {
  await ws.verify();
  const parts = file.replaceAll('\\', '/').split('/');
  let target = ws.root;
  for (const [i, p] of parts.entries()) {
    target = path.join(target, p);
    const last = i === parts.length - 1;
    const info = await fs.lstat(target).catch((e) => {
      if (e.code === 'ENOENT' && last && opts.missing) return null;
      throw e;
    });
    if (!info) return target;
    requireOk(!info.isSymbolicLink() && (await fs.realpath(target)) === target, 'REDIRECTED_PATH');
    requireOk(
      !last || opts.directory ? info.isDirectory() : info.isFile() && info.nlink === 1,
      'UNSUPPORTED_FILE',
    );
  }
  return target;
}
async function rawObject(ws: Root, file: string, missing: boolean, byteLimit: number) {
  requireOk(
    Number.isSafeInteger(byteLimit) && byteLimit > 0 && byteLimit <= 4 * 1024 * 1024,
    'INVALID_LIMIT',
  );
  const target = await locateSegments(ws, file, { missing });
  const h = await fs.open(target, 'r').catch((e) => {
    if (missing && e.code === 'ENOENT') return null;
    throw e;
  });
  if (!h) return null;
  try {
    const st = await h.stat({ bigint: true }),
      live = await fs.lstat(await locateSegments(ws, file, {}), { bigint: true });
    requireOk(st.isFile() && st.nlink === 1n && st.ino === live.ino && st.dev === live.dev, 'FILE_CHANGED');
    requireOk(st.size <= BigInt(byteLimit), 'FILE_TOO_LARGE');
    const bytes = Buffer.alloc(Number(st.size) + 1);
    let n = 0;
    while (n < bytes.length) {
      const part = await h.read(bytes, n, bytes.length - n);
      if (!part.bytesRead) break;
      n += part.bytesRead;
    }
    requireOk(n <= byteLimit, 'FILE_TOO_LARGE');
    const end = await h.stat({ bigint: true });
    const named = await fs.lstat(await locateSegments(ws, file, {}), { bigint: true });
    requireOk(
      st.ctimeNs === end.ctimeNs && st.size === BigInt(n) && named.ino === st.ino && named.dev === st.dev,
      'FILE_CHANGED',
    );
    return { bytes: bytes.subarray(0, n), mode: Number(st.mode & 0o111n) };
  } finally {
    await h.close();
  }
}

export function locateWorkspaceObject(ws: Root, file: string, opts: Options) {
  requireOk(isWorkspacePathAllowed(file), 'PATH_DENIED');
  return locateSegments(ws, file, opts);
}
export async function readWorkspaceObject(ws: Root, file: string, missing: boolean, byteLimit: number) {
  requireOk(isWorkspacePathAllowed(file), 'PATH_DENIED');
  return (await rawObject(ws, file, missing, byteLimit))?.bytes ?? null;
}
const metadataPaths = new Set([
  '.env.example',
  '.aoci/.gitignore',
  '.aoci/config.json',
  '.aoci/baseline.json',
]);
export const isTrackedMetadataName = (file: string) => metadataPaths.has(file);

// This module is package-private. Only the delivery capture passes this path; no editor, tool or outbound route receives bytes.
export async function trackedMetadataProof(ws: Root, file: string, indexed: ReadonlySet<string>) {
  requireOk(metadataPaths.has(file) && indexed.has(file), 'PATH_DENIED');
  return withFileAccess(path.resolve(ws.root, file), 'read', async () => {
    const raw = await rawObject(ws, file, true, 4 * 1024 * 1024).catch((e) => {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw e;
    });
    return { hash: raw ? digest(raw.bytes) : null, byteLength: raw?.bytes.length ?? 0, mode: raw?.mode ?? 0 };
  });
}
