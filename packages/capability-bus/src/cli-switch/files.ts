import * as fs from 'node:fs/promises';
import { constants } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { performance } from 'node:perf_hooks';
import path from 'node:path';
import { paths } from './clients.js';
import { digest, requireSwitch } from './surgical-config.js';
import { withFileLock } from '../write-lock.js';

const allowed = new Set(Object.values(paths).flat());
const maxFile = 768 * 1024;
const run = promisify(execFile);
const win = process.platform === 'win32';
const normalized = (s: string) => (win ? s.toLowerCase() : s);
const enoent = (err: unknown) => (err as NodeJS.ErrnoException).code === 'ENOENT';
const identity = (s: { dev: bigint; ino: bigint; birthtimeNs: bigint }) =>
  [s.dev, s.ino, s.birthtimeNs].join(':');

// Windows 编辑器和防病毒扫描器可能以不共享删除的方式短暂打开目标。
// 每次重试前重新验证文件与目录，不用复制覆盖代替原子 rename。
async function publishFile(verify: () => Promise<void>, publish: () => Promise<void>) {
  const deadline = performance.now() + 2000;
  let interval = 15;
  for (;;) {
    await verify();
    try {
      await publish();
      return;
    } catch (error) {
      if (!win || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? ''))
        throw error;
      if (performance.now() >= deadline) throw Error('CLI_CONFIG_BUSY_OR_DENIED');
      await delay(interval);
      interval = Math.min(interval * 2, 160);
    }
  }
}
export async function configHome(home: string) {
  requireSwitch(
    typeof home === 'string' &&
      path.isAbsolute(home) &&
      !home.startsWith('\\\\') &&
      !home.split(/[\\/]/).some((p) => p === '.' || p === '..') &&
      (!win || /^[a-z]:[\\/][^:]+$/i.test(home)),
    'INVALID_CLI_HOME',
  );
  const root = path.resolve(home);
  requireSwitch(root !== path.parse(root).root, 'INVALID_CLI_HOME');
  async function checkDir(dir: string) {
    const st = await fs.lstat(dir, { bigint: true });
    requireSwitch(
      st.isDirectory() && !st.isSymbolicLink() && normalized(await fs.realpath(dir)) === normalized(dir),
      'CLI_PATH_REDIRECTED',
    );
    return identity(st);
  }
  const parts: string[] = [];
  for (let cursor = root; cursor !== path.parse(cursor).root; cursor = path.dirname(cursor))
    parts.unshift(cursor);
  for (const ancestor of parts) await checkDir(ancestor);
  const owner = await checkDir(root);
  async function target(relative: string, create = false) {
    requireSwitch(allowed.has(relative), 'CLI_PATH_DENIED');
    requireSwitch((await checkDir(root)) === owner, 'CLI_HOME_CHANGED');
    let dir = root;
    for (const part of relative.split('/').slice(0, -1)) {
      dir = path.join(dir, part);
      try {
        await checkDir(dir);
      } catch (e) {
        if (!enoent(e)) throw e;
        if (!create) return null;
        await fs.mkdir(dir, { mode: 0o700 }).catch((err) => {
          if (err.code !== 'EEXIST') throw err;
        });
        await checkDir(dir);
      }
    }
    return path.join(root, relative);
  }
  async function read(relative: string): Promise<string | null> {
    const file = await target(relative);
    if (!file) return null;
    const first = await fs.lstat(file, { bigint: true }).catch((e) => {
      if (enoent(e)) return null;
      throw e;
    });
    if (!first) return null;
    requireSwitch(
      first.isFile() &&
        !first.isSymbolicLink() &&
        first.nlink === 1n &&
        normalized(await fs.realpath(file)) === normalized(file),
      'CLI_PATH_REDIRECTED',
    );
    const h = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const st = await h.stat({ bigint: true });
      requireSwitch(
        st.isFile() && st.nlink === 1n && identity(st) === identity(first) && st.size <= BigInt(maxFile),
        'CLI_CONFIG_UNSAFE',
      );
      const b = Buffer.alloc(Number(st.size) + 1);
      let n = 0;
      while (n < b.length) {
        const part = await h.read(b, n, b.length - n);
        if (!part.bytesRead) break;
        n += part.bytesRead;
      }
      const named = await fs.lstat(file, { bigint: true });
      const end = await h.stat({ bigint: true });
      requireSwitch(
        (await target(relative)) === file &&
          identity(named) === identity(st) &&
          named.nlink === 1n &&
          end.ctimeNs === st.ctimeNs &&
          BigInt(n) === st.size,
        'CLI_PREIMAGE_CHANGED',
      );
      requireSwitch(!b.subarray(0, n).includes(0), 'CLI_CONFIG_NOT_UTF8');
      try {
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b.subarray(0, n));
      } catch {
        throw Error('CLI_CONFIG_NOT_UTF8');
      }
    } finally {
      await h.close();
    }
  }
  async function write(relative: string, before: string | null, after: string | null) {
    const file = await target(relative, after !== null);
    requireSwitch(digest(await read(relative)) === digest(before), 'CLI_PREIMAGE_CHANGED');
    if (before === after) return;
    requireSwitch(file, 'CLI_PREIMAGE_CHANGED');
    const parent = path.dirname(file),
      parentId = await checkDir(parent);
    async function verifyTarget() {
      requireSwitch(
        (await target(relative)) === file &&
          (await checkDir(parent)) === parentId &&
          digest(await read(relative)) === digest(before),
        'CLI_PREIMAGE_CHANGED',
      );
    }
    if (after === null) {
      await publishFile(verifyTarget, () => fs.unlink(file));
      return;
    }
    requireSwitch(Buffer.byteLength(after) <= maxFile, 'CLI_CONFIG_TOO_LARGE');
    const tmp = path.join(parent, '.porta-write-' + randomUUID());
    const h = await fs.open(tmp, 'wx', 0o600);
    let handleOpen = true,
      published = false;
    try {
      if (win) await protectTemp(tmp);
      await h.writeFile(after, 'utf8');
      await h.sync();
      const staged = await h.stat({ bigint: true });
      await h.close();
      handleOpen = false;
      await publishFile(
        async () => {
          await verifyTarget();
          const st = await fs.lstat(tmp, { bigint: true });
          requireSwitch(
            st.isFile() &&
              !st.isSymbolicLink() &&
              st.nlink === 1n &&
              identity(st) === identity(staged) &&
              st.ctimeNs === staged.ctimeNs &&
              st.size === staged.size &&
              normalized(await fs.realpath(tmp)) === normalized(tmp),
            'CLI_PATH_REDIRECTED',
          );
        },
        () => fs.rename(tmp, file),
      );
      published = true;
    } finally {
      if (handleOpen) await h.close();
      if (!published && (await checkDir(parent)) === parentId)
        await fs.unlink(tmp).catch((e) => {
          if (!enoent(e)) throw e;
        });
    }
  }
  return {
    root,
    read,
    write,
    lock: <T>(fn: () => Promise<T>) => withFileLock(path.join(root, '.porta-cli-switch'), fn),
    managementLock: <T>(fn: () => Promise<T>) => withFileLock(path.join(root, '.porta-cli-management'), fn),
  };
}
// The sibling starts empty. Set its per-user DACL before populating a token; rename publishes the private file.
async function protectTemp(file: string) {
  const root = process.env.SystemRoot;
  requireSwitch(root && path.isAbsolute(root), 'CLI_WINDOWS_RUNTIME_MISSING');
  const ps = path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script =
    "$ErrorActionPreference='Stop'; $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User; " +
    "$d=Get-Acl -LiteralPath $env:PORTA_STAGE_FILE; if($d.GetOwner([Security.Principal.SecurityIdentifier]) -ne $sid){throw 'owner'}; " +
    '$d.SetAccessRuleProtection($true,$false); foreach($r in @($d.Access)){$d.RemoveAccessRuleSpecific($r)}; ' +
    "$rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','Allow'); $d.AddAccessRule($rule); " +
    'Set-Acl -LiteralPath $env:PORTA_STAGE_FILE -AclObject $d';
  const env: NodeJS.ProcessEnv = {
    SystemRoot: root,
    PSModulePath: path.join(path.dirname(ps), 'Modules'),
    PORTA_STAGE_FILE: file,
  };
  for (const k of [
    'WINDIR',
    'SystemDrive',
    'TEMP',
    'TMP',
    'USERPROFILE',
    'HOME',
    'APPDATA',
    'LOCALAPPDATA',
    'CODEX_HOME',
    'XDG_CONFIG_HOME',
  ])
    if (process.env[k]) env[k] = process.env[k];
  await run(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    env,
    windowsHide: true,
    // A busy Windows desktop may start PowerShell slowly. The file stays empty until DACL verification.
    timeout: 30000,
  }).catch((error: { killed?: boolean }) => {
    throw Error(error.killed ? 'CLI_PRIVATE_ACL_TIMEOUT' : 'CLI_PRIVATE_ACL_FAILED');
  });
}
