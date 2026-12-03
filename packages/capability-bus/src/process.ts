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
}
export async function runProcess(
  program: string,
  args: string[],
  cwd: string,
  signal: AbortSignal,
  limit = 65536,
  git = false,
  options: { input?: Buffer; indexFile?: string; onSpawn?: (pid: number) => void } = {},
) {
  requireOk(path.isAbsolute(program), 'UNTRUSTED_EXECUTABLE');
  signal.throwIfAborted();
  const keep = new Set(['path', 'systemroot', 'windir', 'temp', 'tmp', 'home', 'userprofile', 'lang']);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => keep.has(k.toLowerCase())));
  if (git)
    Object.assign(env, {
      GIT_OPTIONAL_LOCKS: '0',
      GIT_TERMINAL_PROMPT: '0',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null',
      LC_ALL: 'C',
    });
  if (git && options.indexFile) env.GIT_INDEX_FILE = options.indexFile;

  return new Promise<{ bytes: Buffer; code: number }>((resolve, reject) => {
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
    let size = 0,
      reason = '';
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
      timer = setTimeout(() => stop('COMMAND_TIMEOUT'), 30000);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    const collect = (b: Buffer) => {
      size += b.length;
      if (size > limit) stop('OUTPUT_LIMIT');
      else output.push(b);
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
      if (reason || code === null) reject(new CapabilityFault(reason || 'COMMAND_FAILED'));
      else resolve({ bytes: Buffer.concat(output), code });
    });
  });
}
export async function runProgram(...args: Parameters<typeof runProcess>) {
  const { bytes, code } = await runProcess(...args);
  requireOk(code === 0, 'COMMAND_FAILED');
  return bytes.toString('utf8');
}
