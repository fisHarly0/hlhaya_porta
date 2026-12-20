import { spawn } from 'node:child_process';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { redactSecrets, type CheckDiagnosticLocation, type CheckRunStatus } from '@hlhaya-porta/contracts';
import { CapabilityFault, isWorkspacePathAllowed, requireOk } from './workspace.js';

const ANSI_AND_OSC =
  // eslint-disable-next-line no-control-regex
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-Z\\-_]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

const NON_SGR_AND_CONTROL =
  // eslint-disable-next-line no-control-regex
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[([0-?]*[ -/]*[@-~])|\x1b[@-Z\\-_]|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g;

const SGR_SEQUENCE_RE = /\x1b\[[0-9;]{0,32}m/g;

function extractSgrMarkers(line: string): {
  plain: string;
  markers: Array<{ pos: number; code: string }>;
} {
  const markers: Array<{ pos: number; code: string }> = [];
  let plain = '';
  let lastIdx = 0;
  SGR_SEQUENCE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SGR_SEQUENCE_RE.exec(line)) !== null) {
    plain += line.slice(lastIdx, m.index);
    markers.push({ pos: plain.length, code: m[0] });
    lastIdx = m.index + m[0].length;
  }
  plain += line.slice(lastIdx);
  return { plain, markers };
}

function redactLinePreservingSgr(
  rawLine: string,
): { text: string; redacted: boolean } {
  const { plain, markers } = extractSgrMarkers(rawLine);
  const res = redactSecrets(plain);
  if (res.redactionCount === 0) {
    return { text: rawLine, redacted: false };
  }
  const target = res.text;
  const maxPrefix = Math.min(plain.length, target.length);
  let pLen = 0;
  while (pLen < maxPrefix && plain.charCodeAt(pLen) === target.charCodeAt(pLen)) {
    pLen++;
  }
  const maxSuffix = Math.min(plain.length - pLen, target.length - pLen);
  let sLen = 0;
  while (
    sLen < maxSuffix &&
    plain.charCodeAt(plain.length - 1 - sLen) === target.charCodeAt(target.length - 1 - sLen)
  ) {
    sLen++;
  }

  let out = '';
  let mIdx = 0;
  for (let i = 0; i <= pLen; i++) {
    while (mIdx < markers.length && markers[mIdx]!.pos === i) {
      out += markers[mIdx]!.code;
      mIdx++;
    }
    if (i < pLen) out += target[i];
  }

  out += target.slice(pLen, target.length - sLen);

  const suffixStartOrig = plain.length - sLen;
  let droppedMarker = false;
  while (mIdx < markers.length && markers[mIdx]!.pos < suffixStartOrig) {
    droppedMarker = true;
    mIdx++;
  }
  if (droppedMarker) out += '\x1b[0m';

  const suffixStartTarget = target.length - sLen;
  for (let offset = 0; offset <= sLen; offset++) {
    const origPos = suffixStartOrig + offset;
    while (mIdx < markers.length && markers[mIdx]!.pos === origPos) {
      out += markers[mIdx]!.code;
      mIdx++;
    }
    if (offset < sLen) out += target[suffixStartTarget + offset];
  }

  return { text: out, redacted: true };
}

export function stripTerminalControlSequences(raw: string): string {
  return raw.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(ANSI_AND_OSC, '');
}

export function sanitizeAnsiSgrOnly(raw: string): string {
  const safe = raw
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(NON_SGR_AND_CONTROL, (match, csiBody?: string) =>
      csiBody !== undefined && /^[0-9;]{0,32}m$/.test(csiBody) ? match : '',
    );
  const { plain: fullPlain } = extractSgrMarkers(safe);
  const whole = redactSecrets(fullPlain);
  if (whole.redactionCount === 0) return safe;

  let anyLineRedacted = false;
  const lines = safe.split('\n').map((line) => {
    const item = redactLinePreservingSgr(line);
    if (item.redacted) anyLineRedacted = true;
    return item.text;
  });
  return anyLineRedacted ? lines.join('\n') : whole.text;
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

  const nodeParenRe = /\bat\s+[^\r\n(]+\(([^()\r\n]+?\.[A-Za-z0-9]{1,10}):(\d+)(?::(\d+))?\)/;
  const tscParenRe =
    /(?:^|\s)((?:[A-Za-z]:[\\/][^()\r\n"]+?|[\w./\\@-]+)\.[A-Za-z0-9]{1,10})\((\d+),(\d+)\)\s*:\s*(.+)$/;
  const pyFileRe = /File\s+"([^"]+\.py)",\s+line\s+(\d+)(?:,\s+in\s+([^\s]+))?/;
  const colonLocRe =
    /(?:-->\s*|at\s+|^\s*|\s)((?:[A-Za-z]:[\\/][^\r\n:()"]+?|[\w./\\@-]+)\.[A-Za-z0-9]{1,10}):(\d+)(?::(\d+))?\)?(?:\s*[-:]\s*(.+))?/;

  for (let i = 0; i < lines.length && seen.size < maxItems; i++) {
    const row = lines[i]!;
    if (!row.trim()) continue;

    const mNodeParen = nodeParenRe.exec(row);
    if (mNodeParen) {
      pushMatch(mNodeParen[1]!, mNodeParen[2]!, mNodeParen[3], undefined);
      continue;
    }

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

class RollingTextWindow {
  private head = '';
  private headBytes = 0;
  private tailChunks: Array<{ text: string; bytes: number }> = [];
  private tailBytes = 0;
  private readonly headCap: number;
  private readonly tailCap: number;
  truncated = false;
  droppedBytes = 0;

  constructor(private readonly maxBytes: number) {
    this.headCap = Math.max(1024, Math.floor(maxBytes / 4));
    this.tailCap = Math.max(1024, maxBytes - this.headCap);
  }

  append(text: string): void {
    if (!text) return;
    const chunkBytes = Buffer.byteLength(text, 'utf8');
    if (!this.truncated) {
      if (this.headBytes + chunkBytes <= this.maxBytes) {
        this.head += text;
        this.headBytes += chunkBytes;
        return;
      }
      this.truncated = true;
      if (this.headBytes > this.headCap) {
        const overflow = this.head.slice(Math.floor(this.head.length * (this.headCap / this.headBytes)));
        this.head = this.head.slice(0, this.head.length - overflow.length);
        this.headBytes = Buffer.byteLength(this.head, 'utf8');
        this.pushTail(overflow);
      }
    }
    this.pushTail(text);
  }

  private pushTail(text: string): void {
    if (!text) return;
    let chunk = text;
    let chunkBytes = Buffer.byteLength(chunk, 'utf8');
    if (chunkBytes > this.tailCap) {
      const approxKeep = Math.max(256, Math.floor(chunk.length * (this.tailCap / chunkBytes)));
      const dropped = chunk.length - approxKeep;
      this.droppedBytes += Buffer.byteLength(chunk.slice(0, dropped), 'utf8');
      chunk = chunk.slice(dropped);
      chunkBytes = Buffer.byteLength(chunk, 'utf8');
    }
    this.tailChunks.push({ text: chunk, bytes: chunkBytes });
    this.tailBytes += chunkBytes;
    while (this.tailBytes > this.tailCap && this.tailChunks.length > 0) {
      const first = this.tailChunks.shift()!;
      this.tailBytes -= first.bytes;
      this.droppedBytes += first.bytes;
    }
  }

  render(): string {
    if (!this.truncated) return this.head;
    const tail = this.tailChunks.map((c) => c.text).join('');
    return `${this.head}\n\n[... 已滚动省略 ${this.droppedBytes} 字节中间输出，保留首部与尾部最新日志 ...]\n\n${tail}`;
  }
}

export interface ControlledCheckStreamChunk {
  stream: 'stdout' | 'stderr' | 'stdin';
  text: string;
  ansi: string;
  snapshotOutput: string;
  snapshotAnsi: string;
  truncated: boolean;
}

export interface ControlledCheckHandle {
  pid?: number;
  writeStdin: (data: string) => void;
  closeStdin: () => void;
  isStdinOpen: () => boolean;
  cancel: () => Promise<void>;
  done: Promise<{
    status: Exclude<CheckRunStatus, 'running'>;
    exitCode: number | null;
    output: string;
    ansiOutput: string;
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
  interactive?: boolean;
  preserveAnsiColors?: boolean;
  onChunk?: (snapshotOutput: string, truncated: boolean) => void;
  onStreamChunk?: (chunk: ControlledCheckStreamChunk) => void;
  onSpawn?: (pid: number) => void;
}): Promise<ControlledCheckHandle> {
  requireOk(path.isAbsolute(options.program), 'UNTRUSTED_EXECUTABLE');
  const st = await fs.stat(options.program).catch(() => null);
  requireOk(Boolean(st?.isFile()), 'EXECUTABLE_NOT_FOUND');

  const timeoutMs = Math.min(180_000, Math.max(500, Math.trunc(options.timeoutMs ?? 45_000)));
  const maxBytes = options.maxOutputBytes ?? 256 * 1024;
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
  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => keep.has(k.toLowerCase()))),
    CI: '1',
    ...(options.preserveAnsiColors ? {} : { NO_COLOR: '1', FORCE_COLOR: '0' }),
  };
  if (process.platform === 'win32') {
    if (!Object.keys(env).some((k) => k.toLowerCase() === 'pathext')) {
      env.PATHEXT = '.COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC';
    }
    if (!Object.keys(env).some((k) => k.toLowerCase() === 'comspec')) {
      env.COMSPEC = path.win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe');
    }
  }

  const startedAtMs = Date.now();
  const interactive = Boolean(options.interactive);
  const child = spawn(options.program, options.args, {
    cwd: options.cwd,
    env,
    shell: false,
    windowsHide: true,
    detached: process.platform !== 'win32',
    stdio: [interactive ? 'pipe' : 'ignore', 'pipe', 'pipe'],
  });

  if (child.pid) options.onSpawn?.(child.pid);
  if (interactive) {
    child.stdin?.on('error', () => {});
  }

  const outDecoder = new StringDecoder('utf8');
  const errDecoder = new StringDecoder('utf8');
  const plainWindow = new RollingTextWindow(maxBytes);
  const ansiWindow = new RollingTextWindow(maxBytes);
  let stopKind: 'cancelled' | 'timed_out' | null = null;
  let killPromise: Promise<void> | undefined;
  let stdinClosed = !interactive;

  const appendRaw = (stream: 'stdout' | 'stderr', rawText: string) => {
    if (!rawText) return;
    const stripped = redactSecrets(stripTerminalControlSequences(rawText)).text;
    const ansi = sanitizeAnsiSgrOnly(rawText);
    if (!stripped && !ansi) return;
    plainWindow.append(stripped);
    ansiWindow.append(ansi);
    const snapshotOutput = plainWindow.render();
    const snapshotAnsi = ansiWindow.render();
    const truncated = plainWindow.truncated || ansiWindow.truncated;
    options.onChunk?.(snapshotOutput, truncated);
    options.onStreamChunk?.({
      stream,
      text: stripped,
      ansi,
      snapshotOutput,
      snapshotAnsi,
      truncated,
    });
  };

  const terminate = (kind: 'cancelled' | 'timed_out'): Promise<void> => {
    if (!stopKind) stopKind = kind;
    stdinClosed = true;
    if (killPromise) return killPromise;
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) {
      child.stdout?.destroy();
      child.stderr?.destroy();
      child.stdin?.destroy();
      return Promise.resolve();
    }
    killPromise = killProcessTree(child.pid, () => child.kill());
    return killPromise;
  };

  const timer = setTimeout(() => {
    void terminate('timed_out');
  }, timeoutMs);

  child.stdout?.on('data', (b: Buffer) => appendRaw('stdout', outDecoder.write(b)));
  child.stderr?.on('data', (b: Buffer) => appendRaw('stderr', errDecoder.write(b)));
  child.stdin?.on('close', () => {
    stdinClosed = true;
  });

  const done = new Promise<{
    status: Exclude<CheckRunStatus, 'running'>;
    exitCode: number | null;
    output: string;
    ansiOutput: string;
    truncated: boolean;
    durationMs: number;
  }>((resolve, reject) => {
    child.once('error', (err) => {
      clearTimeout(timer);
      stdinClosed = true;
      reject(new CapabilityFault('COMMAND_START_FAILED: ' + err.message));
    });
    child.once('close', async (code) => {
      clearTimeout(timer);
      stdinClosed = true;
      appendRaw('stdout', outDecoder.end());
      appendRaw('stderr', errDecoder.end());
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
        output: plainWindow.render(),
        ansiOutput: ansiWindow.render(),
        truncated: plainWindow.truncated || ansiWindow.truncated,
        durationMs,
      });
    });
  });

  return {
    pid: child.pid,
    isStdinOpen: () => interactive && !stdinClosed && Boolean(child.stdin?.writable),
    writeStdin: (data: string) => {
      requireOk(interactive && !stdinClosed && Boolean(child.stdin?.writable), 'STDIN_CLOSED');
      requireOk(Buffer.byteLength(data, 'utf8') <= 16 * 1024, 'STDIN_TOO_LARGE');
      if (data === '\x03') {
        void terminate('cancelled');
        return;
      }
      // eslint-disable-next-line no-control-regex
      const cleanRaw = data.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
      child.stdin!.write(cleanRaw);
      const echoed = redactSecrets(cleanRaw.replace(/\r\n?/g, '\n')).text;
      if (echoed) {
        const display = echoed.endsWith('\n') ? `> ${echoed}` : `> ${echoed}\n`;
        plainWindow.append(display);
        ansiWindow.append(display);
        const snapshotOutput = plainWindow.render();
        const snapshotAnsi = ansiWindow.render();
        const truncated = plainWindow.truncated || ansiWindow.truncated;
        options.onChunk?.(snapshotOutput, truncated);
        options.onStreamChunk?.({
          stream: 'stdin',
          text: display,
          ansi: display,
          snapshotOutput,
          snapshotAnsi,
          truncated,
        });
      }
    },
    closeStdin: () => {
      stdinClosed = true;
      if (interactive && child.stdin && !child.stdin.destroyed) {
        child.stdin.end();
      }
    },
    cancel: async () => {
      await terminate('cancelled');
      await done.catch(() => {});
    },
    done,
  };
}
