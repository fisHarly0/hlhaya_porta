import { spawn } from 'node:child_process';
import path from 'node:path';
import { requireOk, CapabilityFault } from './workspace.js';
export interface CheckProfile {
  id: string;
  label: string;
  program: string;
  args: string[];
}
export interface CommandProposal {
  kind: 'shell-exec';
  root: string;
  profile: CheckProfile;
  adHoc?: true;
  relativeCwd?: string;
  commandText?: string;
  reason?: string;
  riskHints?: string[];
  timeoutMs?: number;
}
export interface RunProcessOptions {
  input?: Buffer;
  indexFile?: string;
  onSpawn?: (pid: number) => void;
  timeoutMs?: number;
  truncate?: boolean;
  headBytes?: number;
  tailBytes?: number;
}

export function resolveAdHocShell(command: string): { program: string; args: string[] } {
  if (process.platform === 'win32') {
    const shell = path.win32.join(
      process.env.SystemRoot ?? 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    return { program: shell, args: ['-NoProfile', '-NonInteractive', '-Command', command] };
  }
  return { program: '/bin/sh', args: ['-c', command] };
}
export async function runProcess(
  program: string,
  args: string[],
  cwd: string,
  signal: AbortSignal,
  limit = 65536,
  git = false,
  options: RunProcessOptions = {},
) {
  requireOk(path.isAbsolute(program), 'UNTRUSTED_EXECUTABLE');
  signal.throwIfAborted();
  const keep = new Set([
    'path',
    'pathext',
    'comspec',
    'systemroot',
    'windir',
    'temp',
    'tmp',
    'home',
    'userprofile',
    'lang',
  ]);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => keep.has(k.toLowerCase())));
  if (process.platform === 'win32') {
    if (!Object.keys(env).some((k) => k.toLowerCase() === 'pathext')) {
      env.PATHEXT = '.COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC';
    }
    if (!Object.keys(env).some((k) => k.toLowerCase() === 'comspec')) {
      env.COMSPEC = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe');
    }
  }
  if (git)
    Object.assign(env, {
      GIT_OPTIONAL_LOCKS: '0',
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      LC_ALL: 'C',
    });
  if (git && options.indexFile) env.GIT_INDEX_FILE = options.indexFile;

  const timeoutMs = Math.min(180_000, Math.max(500, Math.trunc(options.timeoutMs ?? 30_000)));
  const useRolling = Boolean(options.truncate);
  const headCap = Math.max(1024, options.headBytes ?? 16 * 1024);
  const tailCap = Math.max(1024, options.tailBytes ?? 48 * 1024);

  return new Promise<{ bytes: Buffer; code: number; truncated?: boolean; totalBytes?: number }>(
    (resolve, reject) => {
      const child = spawn(program, args, {
        cwd,
        env,
        shell: false,
        windowsHide: true,
        detached: process.platform !== 'win32',
        stdio: [options.input ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      });
      if (child.pid) options.onSpawn?.(child.pid);
      if (options.input) {
        child.stdin?.on('error', () => {});
        child.stdin?.end(options.input);
      }

      const output: Buffer[] = [];
      const headChunks: Buffer[] = [];
      let headLen = 0;
      const tailChunks: Buffer[] = [];
      let tailLen = 0;
      let totalBytes = 0;
      let size = 0;
      let reason = '';

      function stop(code: string) {
        if (reason) return;
        reason = code;
        if (!child.pid) return;
        if (child.exitCode !== null || child.signalCode !== null) {
          child.stdout?.destroy();
          child.stderr?.destroy();
          return;
        }
        if (process.platform === 'win32') {
          const k = spawn(
            path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/taskkill.exe'),
            ['/pid', String(child.pid), '/t', '/f'],
            { windowsHide: true, stdio: 'ignore' },
          );
          k.on('error', () => child.kill());
        } else {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            child.kill();
          }
        }
      }

      const abort = () => stop('CANCELLED'),
        timer = setTimeout(() => stop('COMMAND_TIMEOUT'), timeoutMs);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();

      const collect = (b: Buffer) => {
        totalBytes += b.length;
        if (!useRolling) {
          size += b.length;
          if (size > limit) stop('OUTPUT_LIMIT');
          else output.push(b);
          return;
        }
        if (headLen < headCap) {
          const take = b.subarray(0, headCap - headLen);
          headChunks.push(take);
          headLen += take.length;
          if (take.length < b.length) {
            const rest = b.subarray(take.length);
            tailChunks.push(rest);
            tailLen += rest.length;
          }
        } else {
          tailChunks.push(b);
          tailLen += b.length;
        }
        while (tailLen > tailCap && tailChunks.length > 0) {
          const first = tailChunks[0]!;
          if (tailLen - first.length >= tailCap) {
            tailChunks.shift();
            tailLen -= first.length;
          } else {
            const trimCount = tailLen - tailCap;
            tailChunks[0] = first.subarray(trimCount);
            tailLen -= trimCount;
            break;
          }
        }
      };

      child.stdout!.on('data', collect);
      child.stderr!.on('data', (b) => {
        if (!git) collect(b);
      });
      child.on('error', () => {
        reason = 'COMMAND_START_FAILED';
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        if (reason || code === null) {
          reject(new CapabilityFault(reason || 'COMMAND_FAILED'));
          return;
        }
        if (!useRolling) {
          resolve({ bytes: Buffer.concat(output), code });
          return;
        }
        const headBuf = Buffer.concat(headChunks);
        const tailBuf = Buffer.concat(tailChunks);
        const dropped = totalBytes - headBuf.length - tailBuf.length;
        if (dropped > 0) {
          const marker = Buffer.from(
            `\n\n[... 已截断 ${dropped} 字节中间输出，保留首部 ${headBuf.length}B 与尾部 ${tailBuf.length}B ...]\n\n`,
            'utf8',
          );
          resolve({
            bytes: Buffer.concat([headBuf, marker, tailBuf]),
            code,
            truncated: true,
            totalBytes,
          });
        } else {
          resolve({
            bytes: Buffer.concat([headBuf, tailBuf]),
            code,
            truncated: false,
            totalBytes,
          });
        }
      });
    },
  );
}
export async function runProgram(...args: Parameters<typeof runProcess>) {
  const { bytes, code } = await runProcess(...args);
  requireOk(code === 0, 'COMMAND_FAILED');
  return bytes.toString('utf8');
}
