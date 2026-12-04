import { spawn } from 'node:child_process';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { redactSecrets, type CheckDiagnosticLocation, type CheckRunStatus } from '@hlhaya-porta/contracts';
import { CapabilityFault, isWorkspacePathAllowed, requireOk } from './workspace.js';

const ANSI_AND_OSC =
  // eslint-disable-next-line no-control-regex
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

export function stripTerminalControlSequences(raw: string): string {
  return raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(ANSI_AND_OSC, '');
}

function toWorkspaceRelative(candidate: string, workspaceRoot: string): string | null {
  const trimmed = candidate.trim().replace(/^['"`(]+|[)'"`,:;]+$/g, '');
  if (!trimmed) return null;
  let rel: string;
  if (path.isAbsolute(trimmed)) {
    const normRoot =
      process.platform === 'win32'
        ? path.win32.resolve(workspaceRoot).replace(/^[a-z]:/, (d) => d.toUpperCase())
        : path.resolve(workspaceRoot);
    const normTarget =
      process.platform === 'win32'
        ? path.win32.resolve(trimmed).replace(/^[a-z]:/, (d) => d.toUpperCase())
        : path.resolve(trimmed);
    const computed =
      process.platform === 'win32'
        ? path.win32.relative(normRoot, normTarget)
        : path.relative(normRoot, normTarget);
    if (!computed || computed.startsWith('..') || path.isAbsolute(computed)) return null;
    rel = computed;
  } else {
    rel = trimmed.replace(/^(?:\.[\\/])+/, '');
  }
  const posixRel = rel.replaceAll('\\', '/');
  const parts = posixRel.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..')) return null;
  if (!isWorkspacePathAllowed(posixRel)) return null;
  return posixRel;
}

export function parseDiagnosticLocations(
  output: string,
  workspaceRoot: string,
  maxItems = 24,
): CheckDiagnosticLocation[] {
  const clean = stripTerminalControlSequences(output);
  const lines = clean.split('\n');
  const seen = new Map<string, CheckDiagnosticLocation>();

  const pushMatch = (
    rawPath: string,
    rawLine: string,
    rawCol: string | undefined,
    rawMsg: string | undefined,
  ) => {
    if (seen.size >= maxItems) return;
    const relativePath = toWorkspaceRelative(rawPath, workspaceRoot);
    if (!relativePath) return;
    const line = Number(rawLine);
    if (!Number.isSafeInteger(line) || line < 1 || line > 1_000_000) return;
    const col = rawCol ? Number(rawCol) : undefined;
    const column = col && Number.isSafeInteger(col) && col >= 1 ? col : undefined;
    const key = `${relativePath}:${line}`;
    if (seen.has(key)) return;
    const msg = rawMsg?.trim().slice(0, 180);
    seen.set(key, {
      relativePath,
      line,
      ...(column ? { column } : {}),
      label: `${relativePath}:${line}`,
      ...(msg ? { message: msg } : {}),
    });
  };

  const tscParenRe =
    /(?:^|\s)((?:[A-Za-z]:[\\/])?[\w./\\@-]+\.[A-Za-z0-9]{1,10})\((\d+),(\d+)\)\s*:\s*(.+)$/;
  const pyFileRe = /File\s+"([^"]+\.py)",\s+line\s+(\d+)(?:,\s+in\s+([^\s]+))?/;
  const colonLocRe =
    /(?:-->\s*|at\s+(?:[^\n(]+\()?|^\s*|\s)((?:[A-Za-z]:[\\/])?[\w./\\@-]+\.[A-Za-z0-9]{1,10}):(\d+)(?::(\d+))?\)?(?:\s*[-:]\s*(.+))?/;

  for (let i = 0; i < lines.length && seen.size < maxItems; i++) {
    const row = lines[i]!;
    if (!row.trim()) continue;

    const mParen = tscParenRe.exec(row);
    if (mParen) {
      pushMatch(mParen[1]!, mParen[2]!, mParen[3], mParen[4]);
      continue;
    }

    const mPy = pyFileRe.exec(row);
    if (mPy) {
      const nextHint = lines[i + 1]?.trim() || mPy[3];
      pushMatch(mPy[1]!, mPy[2]!, undefined, nextHint);
      continue;
    }

    const mColon = colonLocRe.exec(row);
    if (mColon) {
      pushMatch(mColon[1]!, mColon[2]!, mColon[3], mColon[4]);
    }
  }

  return [...seen.values()];
}

export interface ControlledCheckHandle {
  pid?: number;
  cancel: () => Promise<void>;
  done: Promise<{
    status: Exclude<CheckRunStatus, 'running'>;
    exitCode: number | null;
    output: string;
    truncated: boolean;
    durationMs: number;
  }>;
}

async function killProcessTree(pid: number, fallbackKill: () => void): Promise<void> {
  if (process.platform === 'win32') {
    const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe');
    await new Promise<void>((resolve) => {
      const k = spawn(taskkill, ['/pid', String(pid), '/t', '/f'], {
        windowsHide: true,
        stdio: 'ignore',
        shell: false,
      });
      k.once('error', () => {
        fallbackKill();
        resolve();
      });
      k.once('close', () => resolve());
    });
  } else {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      fallbackKill();
    }
  }
}

export async function startControlledCheckProcess(options: {
  program: string;
  args: string[];
  cwd: string;
  timeoutMs?: number;
  maxOutputBytes?: number;
  onChunk?: (snapshotOutput: string, truncated: boolean) => void;
  onSpawn?: (pid: number) => void;
}): Promise<ControlledCheckHandle> {
  requireOk(path.isAbsolute(options.program), 'UNTRUSTED_EXECUTABLE');
  const st = await fs.stat(options.program).catch(() => null);
  requireOk(Boolean(st?.isFile()), 'EXECUTABLE_NOT_FOUND');

  const timeoutMs = Math.min(120_000, Math.max(500, Math.trunc(options.timeoutMs ?? 45_000)));
  const maxBytes = options.maxOutputBytes ?? 256 * 1024;
  const keep = new Set(['path', 'systemroot', 'windir', 'temp', 'tmp', 'home', 'userprofile', 'lang']);
  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => keep.has(k.toLowerCase()))),
    CI: '1',
    NO_COLOR: '1',
    FORCE_COLOR: '0',
  };

  const startedAtMs = Date.now();
  const child = spawn(options.program, options.args, {
    cwd: options.cwd,
    env,
    shell: false,
    windowsHide: true,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  if (child.pid) options.onSpawn?.(child.pid);

  const outDecoder = new StringDecoder('utf8');
  const errDecoder = new StringDecoder('utf8');
  let accumulated = '';
  let byteLen = 0;
  let truncated = false;
  let stopKind: 'cancelled' | 'timed_out' | null = null;
  let killPromise: Promise<void> | undefined;

  const appendRaw = (rawText: string) => {
    if (!rawText || truncated) return;
    const stripped = redactSecrets(stripTerminalControlSequences(rawText)).text;
    if (!stripped) return;
    const chunkBytes = Buffer.byteLength(stripped, 'utf8');
    if (byteLen + chunkBytes > maxBytes) {
      const remain = Math.max(0, maxBytes - byteLen);
      accumulated += stripped.slice(0, remain) + '\n…[检查输出已达 256 KiB 安全上限，后续已截断]\n';
      byteLen = maxBytes;
      truncated = true;
    } else {
      accumulated += stripped;
      byteLen += chunkBytes;
    }
    options.onChunk?.(accumulated, truncated);
  };

  const terminate = (kind: 'cancelled' | 'timed_out'): Promise<void> => {
    if (!stopKind) stopKind = kind;
    if (killPromise) return killPromise;
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) {
      child.stdout?.destroy();
      child.stderr?.destroy();
      return Promise.resolve();
    }
    killPromise = killProcessTree(child.pid, () => child.kill());
    return killPromise;
  };

  const timer = setTimeout(() => {
    void terminate('timed_out');
  }, timeoutMs);

  child.stdout?.on('data', (b: Buffer) => appendRaw(outDecoder.write(b)));
  child.stderr?.on('data', (b: Buffer) => appendRaw(errDecoder.write(b)));

  const done = new Promise<{
    status: Exclude<CheckRunStatus, 'running'>;
    exitCode: number | null;
    output: string;
    truncated: boolean;
    durationMs: number;
  }>((resolve, reject) => {
    child.once('error', (err) => {
      clearTimeout(timer);
      reject(new CapabilityFault('COMMAND_START_FAILED: ' + err.message));
    });
    child.once('close', async (code) => {
      clearTimeout(timer);
      appendRaw(outDecoder.end() + errDecoder.end());
      if (killPromise) await killPromise.catch(() => {});
      const durationMs = Math.max(1, Date.now() - startedAtMs);
      const status: Exclude<CheckRunStatus, 'running'> =
        stopKind === 'cancelled'
          ? 'cancelled'
          : stopKind === 'timed_out'
            ? 'timed_out'
            : code === 0
              ? 'passed'
              : 'failed';
      resolve({
        status,
        exitCode: typeof code === 'number' ? code : null,
        output: accumulated,
        truncated,
        durationMs,
      });
    });
  });

  return {
    pid: child.pid,
    cancel: async () => {
      await terminate('cancelled');
      await done.catch(() => {});
    },
    done,
  };
}
