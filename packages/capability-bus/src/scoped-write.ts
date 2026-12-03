import type { CapabilityBus } from './index.js';
import { exactPath } from './collaboration-git.js';
import { requireOk, type FileMutation } from './file-data.js';

export function writeScopedFile(
  bus: CapabilityBus,
  input: { directories: string[]; relativePath: string; expectedSha256: string | null; text: string },
  signal: AbortSignal,
  authorize: () => void | Promise<void>,
  prepare?: (change: FileMutation) => void,
) {
  const { relativePath, directories, expectedSha256, text } = input;
  exactPath(relativePath);
  requireOk(directories.length > 0 && directories.length <= 64, 'WRITE_SCOPE_DENIED');
  directories.forEach((dir) => {
    if (dir !== '') exactPath(dir);
  });
  requireOk(
    directories.some((dir) => dir === '' || relativePath.startsWith(dir + '/')),
    'WRITE_SCOPE_DENIED',
  );
  signal.throwIfAborted();
  return bus.workspace.saveText(
    relativePath,
    expectedSha256,
    text,
    { authorizeWrite: authorize, beforeWrite: prepare },
    signal,
  );
}
