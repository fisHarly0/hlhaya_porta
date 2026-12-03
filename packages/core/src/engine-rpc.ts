import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { once } from 'node:events';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';

export const engineConfig = z.strictObject({
  executable: z.string().max(4096).refine(isAbsolute),
  model: z.string().min(1).max(160),
});
export type EngineConfig = z.infer<typeof engineConfig>;
type Pending = { resolve: (value: unknown) => void; reject: (e: Error) => void; timer: NodeJS.Timeout };
export type WireEvent = { method: string; params: Record<string, unknown>; id?: number | string };
const packet = z.object({
  id: z.union([z.number().int(), z.string().max(256)]).optional(),
  method: z.string().optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).optional(),
});
const allowed = new Set([
  'systemroot',
  'windir',
  'path',
  'temp',
  'tmp',
  'localappdata',
  'appdata',
  'userprofile',
  'programfiles',
  'systemdrive',
  'home',
  'lang',
  'codex_home',
  'xdg_config_home',
  'xdg_cache_home',
]);
export class EngineRpc {
  private child: ChildProcessWithoutNullStreams;
  private exit: Promise<unknown>;
  private pending = new Map<number, Pending>();
  private next = 0;
  private stopped = false;
  private tail = '';
  onEvent: (v: WireEvent) => void = () => {};
  onEnd: () => void = () => {};
  constructor(config: EngineConfig & { npmEntry?: string }, cwd: string, fixture?: string) {
    // 测试夹具只通过进程内构造器注入。HTTP 和磁盘配置均不能指定脚本参数。
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => allowed.has(key.toLowerCase())),
    );
    const viaNpm = !!config.npmEntry && !fixture;
    if (viaNpm && process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
    this.child = spawn(
      viaNpm ? process.execPath : config.executable,
      fixture
        ? [fixture]
        : [
            ...(viaNpm ? [config.npmEntry!] : []),
            'app-server',
            '--listen',
            'stdio://',
            '--disable',
            'hooks',
            '--disable',
            'plugins',
            '--disable',
            'apps',
            '--disable',
            'multi_agent',
            '-c',
            'mcp_servers={}',
          ],
      {
        cwd,
        env,
        shell: false,
        windowsHide: true,
        detached: viaNpm && process.platform !== 'win32',
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    this.exit = once(this.child, 'close').catch(() => {});
    if (viaNpm) this.stopWrapper = () => {
      // 官方 JS 再派生原生进程；先传 EOF，迟迟不退才回收本次子树。
      const child = this.child;
      child.stdin.end();
      const timer = setTimeout(() => {
        if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
        if (process.platform === 'win32') {
          const killer = spawn(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/taskkill.exe'),
            ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', shell: false });
          killer.once('error', () => child.kill());
        } else {
          try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill(); }
        }
      }, 800);
      void this.exit.then(() => clearTimeout(timer));
    };
    this.child.stderr.resume();
    this.child.stdin.on('error', () => this.stop());
    this.child.on('error', () => this.stop());
    this.child.once('close', () => this.stop());
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', (chunk: string) => {
      this.tail += chunk;
      let i;
      while ((i = this.tail.indexOf('\n')) >= 0 && !this.stopped) {
        if (i > 2_000_000) {
          this.stop();
          return;
        }
        const line = this.tail.slice(0, i).trim();
        this.tail = this.tail.slice(i + 1);
        if (!line) continue;
        try {
          this.receive(packet.parse(JSON.parse(line)));
        } catch {
          this.stop();
        }
      }
      if (this.tail.length > 2_000_000) this.stop();
    });
  }
  private receive(v: z.infer<typeof packet>) {
    if (v.method) {
      this.onEvent({ id: v.id, method: v.method, params: v.params ?? {} });
      return;
    }
    const p = typeof v.id === 'number' && this.pending.get(v.id);
    if (!p || typeof v.id !== 'number') return;
    this.pending.delete(v.id);
    clearTimeout(p.timer);
    if (v.error) {
      const definitive =
        /^(?:no active turn(?:\b.*)?|(?:thread .+ )?has no active turn(?:\b.*)?|turn (?:is )?already completed)$/i.test(
          v.error.message,
        );
      p.reject(new Error(definitive ? 'ENGINE_NO_ACTIVE_TURN' : 'ENGINE_RPC_REJECTED'));
    } else p.resolve(v.result);
  }
  private write(data: object) {
    if (this.stopped || this.child.stdin.destroyed) throw Error('ENGINE_CLOSED');
    this.child.stdin.write(JSON.stringify(data) + '\n');
  }
  notify(method: string, params: object = {}) {
    this.write({ method, params });
  }
  reply(id: number | string, result: object) {
    this.write({ id, result });
  }
  reject(id: number | string) {
    this.write({ id, error: { code: -32601, message: 'Unsupported operation' } });
  }
  request(method: string, params: object, timeout = 12000): Promise<unknown> {
    const id = ++this.next;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.stop();
        reject(Error('ENGINE_RPC_TIMEOUT'));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.write({ id, method, params });
      } catch (e) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(e);
      }
    });
  }
  private stopWrapper?: () => void;
  private stop() {
    if (this.stopped) return;
    this.stopped = true;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(Error('ENGINE_CLOSED'));
    }
    this.pending.clear();
    if (this.stopWrapper) this.stopWrapper();
    else { this.child.stdin.destroy(); this.child.kill(); }
    this.onEnd();
  }
  async close() {
    this.stop();
    await this.exit;
  }
}
