import type { IncomingMessage, ServerResponse } from 'node:http';
import { createHash, timingSafeEqual, randomUUID } from 'node:crypto';
import { chmod, link, mkdir, open, readFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { DaemonRuntimeHandshake } from '@hlhaya-porta/contracts';
import { ApiFault } from './store.js';

function canonicalOrigin(s: string) {
  try {
    const u = new URL(s);
    if (
      !['http:', 'https:', 'app:'].includes(u.protocol) ||
      !u.hostname ||
      u.username ||
      u.password ||
      u.search ||
      u.hash ||
      (u.pathname && u.pathname !== '/')
    )
      return;
    return u.protocol === 'app:' ? 'app://' + u.host : u.origin;
  } catch {
    return;
  }
}
const deny = () => {
  throw new ApiFault(403, 'FORBIDDEN');
};
export function guard(
  req: IncomingMessage,
  res: ServerResponse,
  pathName: string,
  token: string,
  hosts: string[],
  origins: string[],
) {
  if (!hosts.includes((req.headers.host ?? '').toLowerCase())) return deny();
  const raw = req.headers.origin;
  if (raw !== undefined) {
    const origin = canonicalOrigin(raw);
    if (!origin || !origins.some((o) => canonicalOrigin(o) === origin)) return deny();
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Origin', raw);
    res.setHeader('Access-Control-Expose-Headers', 'X-Porta-Sequence');
  }
  if (pathName === '/health' && req.method === 'GET') return;
  if (req.method === 'OPTIONS' && pathName.startsWith('/api/')) {
    if (!raw) return deny();
    res.writeHead(204, {
      'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, X-Porta-Token, Content-Type',
    });
    res.end();
    return;
  }
  const bearer = req.headers.authorization?.match(/^Bearer (.+)$/i)?.[1];
  const expected = createHash('sha256').update(token).digest();
  if (
    ![bearer, req.headers['x-porta-token']].some(
      (t) => typeof t === 'string' && timingSafeEqual(createHash('sha256').update(t).digest(), expected),
    )
  )
    return deny();
}

export async function handshake(file: string, value: DaemonRuntimeHandshake) {
  file = path.resolve(file);
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + '.' + randomUUID() + '.tmp';
  const handle = await open(temp, 'wx', 0o600);
  try {
    try {
      if (process.platform === 'win32') {
        const sys = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32');
        const identity = execFileSync(path.join(sys, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], {
          encoding: 'utf8',
          windowsHide: true,
        });
        const sid = identity.match(/S-1-\d+(?:-\d+)+/i)?.[0];
        if (!sid) throw new Error('Cannot determine Windows user SID');
        execFileSync(path.join(sys, 'icacls.exe'), [temp, '/inheritance:r', '/grant:r', '*' + sid + ':(F)'], {
          windowsHide: true,
          stdio: 'pipe',
        });
      } else await chmod(temp, 0o600);
      await handle.writeFile(JSON.stringify(value));
      await handle.sync();
    } finally {
      await handle.close();
    }
    // 已有活跃宿主的发现文件不覆盖。崩溃残留仅在 pid 已退出时替换。
    try {
      await link(temp, file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const old = JSON.parse(await readFile(file, 'utf8'));
      if (typeof old.pid !== 'number' || old.pid < 1) throw new Error('Invalid existing handshake');
      try {
        process.kill(old.pid, 0);
        throw new Error('Handshake belongs to a live process');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ESRCH') throw err;
      }
      await rename(temp, file);
    }
  } finally {
    await unlink(temp).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
    });
  }
  return async () => {
    try {
      const current = JSON.parse(await readFile(file, 'utf8'));
      if (current.pid === value.pid && current.bootToken === value.bootToken) await unlink(file);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  };
}
