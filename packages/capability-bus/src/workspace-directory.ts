import * as fs from 'node:fs/promises';
import { digest, requireOk } from './file-data.js';
import { type Workspace, isWorkspacePathAllowed } from './workspace.js';
export interface Entry {
  name: string;
  relativePath: string;
  kind: 'directory' | 'file';
}
export async function directoryPage(ws: Workspace, relativeDir: string, cursor?: string, limit = 100) {
  requireOk(Number.isInteger(limit) && limit >= 1 && limit <= 200, 'INVALID_PAGE');
  const locate = async () =>
    relativeDir ? ws.locate(relativeDir, { directory: true }) : (await ws.verify(), ws.root);
  const target = await locate();
  const before = await fs.lstat(target, { bigint: true });
  const entries: Entry[] = [];
  for await (const entry of await fs.opendir(target)) {
    const relativePath = relativeDir ? relativeDir + '/' + entry.name : entry.name;
    if (!isWorkspacePathAllowed(relativePath) || (!entry.isDirectory() && !entry.isFile())) continue;
    try {
      await ws.locate(relativePath, { directory: entry.isDirectory() });
    } catch (e) {
      if (['ENOENT', 'UNSUPPORTED_FILE', 'REDIRECTED_PATH'].includes((e as NodeJS.ErrnoException).code ?? ''))
        continue;
      throw e;
    }
    entries.push({ name: entry.name, relativePath, kind: entry.isDirectory() ? 'directory' : 'file' });
  }
  const after = await fs.lstat(await locate(), { bigint: true });
  requireOk(
    before.dev === after.dev && before.ino === after.ino && before.mtimeNs === after.mtimeNs,
    'STALE_CURSOR',
  );
  entries.sort((a, b) =>
    a.kind === b.kind ? (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) : a.kind === 'directory' ? -1 : 1,
  );
  const revision = digest(
    JSON.stringify([ws.identity, relativeDir, String(after.ino), String(after.mtimeNs), entries]),
  );
  let offset = 0;
  if (cursor !== undefined) {
    const match = /^([0-9a-f]{64})\.([0-9]{1,10})$/.exec(cursor);
    requireOk(match && match[1] === revision && Number(match[2]) < entries.length, 'STALE_CURSOR');
    offset = Number(match[2]);
  }
  return {
    relativeDir,
    revision,
    entries: entries.slice(offset, offset + limit),
    nextCursor: offset + limit < entries.length ? revision + '.' + (offset + limit) : undefined,
  };
}
