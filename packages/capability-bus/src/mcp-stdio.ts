import { spawn, type ChildProcessByStdio } from 'node:child_process';
import path from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { CapabilityFault, requireOk } from './file-data.js';
import { maxMessageBytes, type McpTransport, type RpcFrame, type McpServerConfig } from './mcp-config.js';

type Waiter = { resolve(value: unknown): void; reject(err: unknown): void };
type Child = ChildProcessByStdio<Writable, Readable, null>;
export function extensionEnvironment(): NodeJS.ProcessEnv {
  // 绝对程序路径直接启动。禁用父机 PATH、NODE_OPTIONS、代理、宿主令牌以及凭据环境。
  const allowed = new Set(['systemroot', 'windir', 'temp', 'tmp', 'tmpdir', 'lang']);
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => allowed.has(name.toLowerCase())));
}
export class StdioMcp implements McpTransport {
  private child: Child;
  private exited: Promise<void>;
  private pending = new Map<number, Waiter>();
  private partial = Buffer.alloc(0);
  closed = false;
  private shutdown?: Promise<void>;
  constructor(config: Extract<McpServerConfig, { transport: 'stdio' }>, cwd: string) {
    const child = (this.child = spawn(config.program, config.args, {
      cwd,
      env: extensionEnvironment(),
      windowsHide: true,
      shell: false,
      detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'ignore'],
    }));
    this.exited = new Promise((done) =>
      child.once('close', () => {
        this.fail();
        done();
      }),
    );
    child.on('error', () => this.fail());
    child.stdin.on('error', () => this.fail());
    child.stdout.on('data', (chunk: Buffer) => {
      try {
        // 残帧上限不影响同一块到达的多条合规回复。
        const bytes = Buffer.concat([this.partial, chunk]);
        let start = 0,
          end = 0;
        while ((end = bytes.indexOf(10, start)) !== -1) {
          requireOk(end - start <= maxMessageBytes, 'MCP_OUTPUT_LIMIT');
          const line = bytes.subarray(start, end).toString('utf8').trim();
          start = end + 1;
          if (!line) continue;
          const frames: unknown = JSON.parse(line);
          for (const frame of Array.isArray(frames) ? frames : [frames]) this.reply(frame);
        }
        requireOk(bytes.length - start <= maxMessageBytes, 'MCP_OUTPUT_LIMIT');
        this.partial = Buffer.from(bytes.subarray(start));
      } catch {
        void this.close();
      }
    });
  }
  private reply(frame: unknown) {
    requireOk(
      frame && typeof frame === 'object' && 'jsonrpc' in frame && frame.jsonrpc === '2.0',
      'MCP_PROTOCOL',
    );
    if ('method' in frame || !('id' in frame) || typeof frame.id !== 'number') return;
    const wait = this.pending.get(frame.id);
    if (!wait) return;
    if ('result' in frame && !('error' in frame)) wait.resolve(frame.result);
    else wait.reject(new CapabilityFault('MCP_CALL_FAILED'));
  }
  private fail() {
    this.closed = true;
    for (const p of this.pending.values()) p.reject(new CapabilityFault('MCP_CLOSED'));
  }
  async exchange(frame: RpcFrame, signal: AbortSignal) {
    signal.throwIfAborted();
    requireOk(!this.closed && this.pending.size < 16, 'MCP_UNAVAILABLE');
    const line = JSON.stringify(frame) + '\n';
    requireOk(Buffer.byteLength(line) <= maxMessageBytes, 'MCP_INPUT_LIMIT');
    const id = frame.id;
    if (id === undefined)
      return new Promise<void>((ok, no) => this.child.stdin.write(line, (e) => (e ? no(e) : ok())));
    let wake!: Waiter;
    const answer = new Promise<unknown>((resolve, reject) => {
      wake = { resolve, reject };
    });
    const abort = () => wake.reject(new CapabilityFault('MCP_CANCELLED'));
    this.pending.set(id, wake);
    signal.addEventListener('abort', abort, { once: true });
    try {
      this.child.stdin.write(line, (e) => {
        if (e) wake.reject(new CapabilityFault('MCP_CLOSED'));
      });
      return await answer;
    } finally {
      this.pending.delete(id);
      signal.removeEventListener('abort', abort);
    }
  }
  close(): Promise<void> {
    if (this.shutdown) return this.shutdown;
    this.fail();
    const child = this.child;
    this.shutdown = (async () => {
      const force = () => {
        if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
        if (process.platform === 'win32') {
          const terminator = spawn(
            path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32/taskkill.exe'),
            ['/pid', String(child.pid), '/t', '/f'],
            { shell: false, windowsHide: true, stdio: 'ignore' },
          );
          terminator.on('error', () => child.kill());
        } else {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            child.kill();
          }
        }
      };
      const timer = setTimeout(force, 250);
      try {
        child.stdin.end();
        await this.exited;
      } finally {
        clearTimeout(timer);
      }
    })();
    return this.shutdown;
  }
}
