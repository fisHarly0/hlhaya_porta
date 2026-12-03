import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./test-private-directory.ps1', import.meta.url));

function windowsDirectory(directory, action) {
  const root = process.env.SystemRoot;
  if (!root || !path.isAbsolute(root)) throw Error('TEST_ROOT_WINDOWS_RUNTIME_MISSING');
  const ps = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const result = spawnSync(
    ps,
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      script,
      '-Directory',
      directory,
      '-Action',
      action,
    ],
    { encoding: 'utf8', windowsHide: true, timeout: 30000 },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error('TEST_ROOT_NOT_PRIVATE: ' + result.stderr.trim());
}

export function verifyPrivateTestDirectory(directory) {
  if (process.platform === 'win32') return windowsDirectory(directory, 'Verify');
  const info = lstatSync(directory);
  if (!info.isDirectory() || info.uid !== process.getuid() || (info.mode & 0o777) !== 0o700)
    throw Error('TEST_ROOT_NOT_PRIVATE');
}

export function createPrivateTestDirectory(parent, prefix) {
  if (!/^[a-z0-9-]+$/i.test(prefix)) throw Error('TEST_ROOT_INVALID_PREFIX');
  const directory = path.join(realpathSync(parent), prefix + randomUUID());
  if (process.platform === 'win32') windowsDirectory(directory, 'Create');
  else {
    mkdirSync(directory, { mode: 0o700 });
    verifyPrivateTestDirectory(directory);
  }
  return directory;
}
