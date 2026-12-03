import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as wait } from 'node:timers/promises';

const run = promisify(execFile);
const win = process.platform === 'win32';
const equal = (a: string, b: string) => (win ? a.toLowerCase() === b.toLowerCase() : a === b);
function check(ok: unknown, code: string): asserts ok {
  if (!ok) throw Error(code);
}
async function checkedDir(dir: string) {
  const st = await fs.lstat(dir, { bigint: true });
  check(
    st.isDirectory() && !st.isSymbolicLink() && equal(await fs.realpath(dir), dir),
    'SWITCH_PRIVATE_DIR_UNSAFE',
  );
  return [st.dev, st.ino, st.birthtimeNs].join(':');
}
async function prepareDir(dir: string) {
  check(
    path.isAbsolute(dir) &&
      !dir.startsWith('\\\\') &&
      !dir.split(/[\\/]/).some((v) => v === '..' || v === '.') &&
      (!win || /^[a-z]:[\\/][^:]+$/i.test(dir)),
    'SWITCH_PRIVATE_DIR_UNSAFE',
  );
  const full = path.resolve(dir),
    parents: string[] = [];
  for (let p = full; p !== path.parse(p).root; p = path.dirname(p)) parents.unshift(p);
  check(parents.length, 'SWITCH_PRIVATE_DIR_UNSAFE');
  for (const p of parents) {
    try {
      await checkedDir(p);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      await fs.mkdir(p, { mode: 0o700 }).catch((e) => {
        if (e.code !== 'EEXIST') throw e;
      });
      await checkedDir(p);
    }
  }
  return full;
}
async function windowsKeyAcl(file: string, initialize: boolean) {
  const system = process.env.SystemRoot;
  check(system && path.isAbsolute(system), 'SWITCH_PRIVATE_ACL_UNAVAILABLE');
  const ps = path.join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const get =
    "$ErrorActionPreference='Stop'; $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User; " +
    '$d=Get-Acl -LiteralPath $env:PORTA_KEY_FILE; if($d.GetOwner([Security.Principal.SecurityIdentifier]) -ne $sid){exit 1}; ';
  const set =
    '$d.SetAccessRuleProtection($true,$false); foreach($r in @($d.Access)){$d.RemoveAccessRuleSpecific($r)}; ' +
    "$rule=[Security.AccessControl.FileSystemAccessRule]::new($sid,'FullControl','Allow'); $d.AddAccessRule($rule); " +
    'Set-Acl -LiteralPath $env:PORTA_KEY_FILE -AclObject $d; $d=Get-Acl -LiteralPath $env:PORTA_KEY_FILE; ';
  const verify =
    'if(!$d.AreAccessRulesProtected){exit 1}; $rs=@($d.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])); ' +
    "if($rs.Count -ne 1 -or $rs[0].IdentityReference -ne $sid -or $rs[0].AccessControlType -ne 'Allow'){exit 1}";
  const env: NodeJS.ProcessEnv = {
    PORTA_KEY_FILE: file,
    PSModulePath: path.join(path.dirname(ps), 'Modules'),
    SystemRoot: system,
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
  await run(ps, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', get + (initialize ? set : '') + verify], {
    env,
    windowsHide: true,
    timeout: 12000,
  }).catch(() => {
    throw Error('SWITCH_PRIVATE_ACL_UNSAFE');
  });
}
async function master(dir: string, required: boolean): Promise<Buffer> {
  const root = await prepareDir(dir),
    identity = await checkedDir(root),
    keyPath = path.join(root, 'switchboard.key');
  async function existing() {
    const meta = await fs.lstat(keyPath, { bigint: true }).catch((e) => {
      if (e.code === 'ENOENT') return null;
      throw e;
    });
    if (!meta) return null;
    check(
      meta.isFile() && !meta.isSymbolicLink() && meta.nlink === 1n && equal(await fs.realpath(keyPath), keyPath),
      'SWITCH_PRIVATE_KEY_UNSAFE',
    );
    if (meta.size === 0n) return Buffer.alloc(0);
    check(
      meta.size === 32n && (win || (meta.uid === BigInt(process.getuid!()) && (meta.mode & 0o077n) === 0n)),
      'SWITCH_PRIVATE_KEY_UNSAFE',
    );
    if (win) await windowsKeyAcl(keyPath, false);
    const h = await fs.open(keyPath, 'r');
    try {
      const st = await h.stat({ bigint: true });
      check(
        st.ino === meta.ino &&
          st.dev === meta.dev &&
          st.size === 32n &&
          st.nlink === 1n &&
          (await checkedDir(root)) === identity,
        'SWITCH_PRIVATE_KEY_UNSAFE',
      );
      const key = Buffer.alloc(32);
      const r = await h.read(key, 0, key.length, 0);
      const end = await h.stat({ bigint: true }),
        named = await fs.lstat(keyPath, { bigint: true });
      check(
        r.bytesRead === 32 &&
          end.ctimeNs === st.ctimeNs &&
          named.ino === st.ino &&
          named.dev === st.dev &&
          named.nlink === 1n,
        'SWITCH_PRIVATE_KEY_UNSAFE',
      );
      return key;
    } finally {
      await h.close();
    }
  }
  const prior = await existing();
  if (prior?.length) return prior;
  check(!required || prior !== null, 'SWITCH_PRIVATE_KEY_MISSING');
  if (!prior) {
    const h = await fs.open(keyPath, 'wx', 0o600).catch((e) => {
      if (e.code === 'EEXIST') return null;
      throw e;
    });
    if (h) {
      try {
        if (win) await windowsKeyAcl(keyPath, true);
        const key = randomBytes(32);
        await h.writeFile(key);
        await h.sync();
        return key;
      } finally {
        await h.close();
      }
    }
  }
  for (let i = 0; i < 30; i++) {
    await wait(100);
    const key = await existing();
    if (key?.length) return key;
  }
  throw Error('SWITCH_PRIVATE_KEY_INCOMPLETE');
}
export async function switchCipher(dataDir: string, required: boolean) {
  const key = await master(dataDir, required);
  const aad = (label: string) => Buffer.from('hlhaya-porta/switch/v1/' + label);
  function seal(label: string, data: unknown) {
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(aad(label));
    const body = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
    return Buffer.concat([Buffer.from([1]), iv, cipher.getAuthTag(), body]);
  }
  function open<T>(label: string, blob: unknown): T {
    try {
      check(blob instanceof Uint8Array && blob.length > 29 && blob[0] === 1, 'bad-envelope');
      const b = Buffer.from(blob),
        cipher = createDecipheriv('aes-256-gcm', key, b.subarray(1, 13));
      cipher.setAAD(aad(label));
      cipher.setAuthTag(b.subarray(13, 29));
      return JSON.parse(Buffer.concat([cipher.update(b.subarray(29)), cipher.final()]).toString('utf8')) as T;
    } catch {
      throw Error('SWITCH_PRIVATE_STORE_INVALID');
    }
  }
  const lookup = (label: string, value: string) =>
    createHmac('sha256', key)
      .update(aad('lookup/' + label))
      .update('\0')
      .update(value)
      .digest('hex');
  return { seal, open, lookup };
}
