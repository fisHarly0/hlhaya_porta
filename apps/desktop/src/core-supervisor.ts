import { fork, type ChildProcess } from 'node:child_process';
import { z } from 'zod';
import { CoreRestartBudget, type RollingLogger } from './rolling-log.js';
import { workspaceGrants } from './workspace-grants.js';

const requestSchema = z.strictObject({
  type: z.literal('resolve-credential'),
  id: z.uuid(),
  ref: z.string().min(1).max(256),
});
const eraseSchema = z.strictObject({
  type: z.literal('erase-managed-credential'),
  id: z.uuid(),
  ref: z.string().min(1).max(256),
});
const readySchema = z.strictObject({
  type: z.literal('ready'),
  port: z.number().int().min(1).max(65535),
});

export interface CoreSupervisorOptions {
  coreEntryPath: string;
  execPath?: string;
  execArgv?: string[];
  env: Record<string, string | undefined>;
  trustedRoots: string[];
  rollingLog: RollingLogger;
  maxRestartsInWindow?: number;
  restartWindowMs?: number;
  startupTimeoutMs?: number;
  onResolveCredential: (ref: string) => Promise<string | null>;
  onEraseManagedCredential: (ref: string) => Promise<boolean>;
  onFinalExit?: () => Promise<void> | void;
}

export interface CoreSupervisorHandle {
  readonly origin: string;
  readonly child: ChildProcess;
  readonly restartCount: number;
  readonly trustedRoots: string[];
  registerWorkspace: (rootPath: string) => Promise<{ path: string }>;
  close: () => Promise<void>;
  exited: Promise<void>;
}

/**
 * 监管受管 Core 子进程：收集脱敏 stderr 滚动日志，并在非主动停机的意外崩溃时按滑动窗口预算自愈拉起。
 */
export async function startCoreSupervisor(opts: CoreSupervisorOptions): Promise<CoreSupervisorHandle> {
  const budget = new CoreRestartBudget(opts.maxRestartsInWindow ?? 3, opts.restartWindowMs ?? 60_000);
  const startupTimeoutMs = opts.startupTimeoutMs ?? 30_000;
  const dynamicRoots = new Set<string>();
  let closingPromise: Promise<void> | undefined;
  let intentionalStop = false;
  let activeChild!: ChildProcess;
  let spawningChild: ChildProcess | undefined;
  let activeOrigin = '';
  let activeGrants!: ReturnType<typeof workspaceGrants>;
  let restartCount = 0;

  let resolveExited!: () => void;
  const exited = new Promise<void>((resolve) => {
    resolveExited = resolve;
  });

  const spawnAndWaitReady = async (): Promise<{ child: ChildProcess; port: number; grants: ReturnType<typeof workspaceGrants> }> => {
    const child = fork(opts.coreEntryPath, [], {
      execPath: opts.execPath ?? process.execPath,
      execArgv: opts.execArgv ?? [],
      silent: true,
      env: opts.env,
    });
    spawningChild = child;
    const grants = workspaceGrants(child, opts.trustedRoots);

    let stderrBuf = '';
    child.stdout?.resume();
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      const lines = stderrBuf.split(/\r?\n/);
      stderrBuf = lines.pop() ?? '';
      for (const line of lines) {
        if (line.trim()) opts.rollingLog.write('WARN', `core stderr: ${line}`);
      }
      if (stderrBuf.length > 65_536) {
        opts.rollingLog.write('WARN', `core stderr: ${stderrBuf.slice(0, 65_536)}`);
        stderrBuf = '';
      }
    });
    child.stderr?.once('end', () => {
      if (stderrBuf.trim()) opts.rollingLog.write('WARN', `core stderr: ${stderrBuf}`);
      stderrBuf = '';
    });

    child.on('message', async (raw) => {
      const removing = eraseSchema.safeParse(raw);
      if (removing.success) {
        const ok = await opts.onEraseManagedCredential(removing.data.ref).catch(() => false);
        if (child.connected) {
          child.send({ type: 'erase-managed-credential-result', id: removing.data.id, ok }, () => {});
        }
        return;
      }
      const parsed = requestSchema.safeParse(raw);
      if (!parsed.success) return;
      const value = await opts.onResolveCredential(parsed.data.ref).catch(() => null);
      if (child.connected) {
        child.send({ type: 'credential-result', id: parsed.data.id, value }, () => {});
      }
    });

    const port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('Core startup timed out')), startupTimeoutMs);
      const fail = () => finish(new Error('Core exited before ready'));
      function finish(error?: Error, value?: number) {
        clearTimeout(timer);
        child.off('close', fail);
        child.off('error', fail);
        child.off('message', receive);
        if (error) reject(error);
        else resolve(value!);
      }
      function receive(m: unknown) {
        const r = readySchema.safeParse(m);
        if (r.success) finish(undefined, r.data.port);
      }
      child.once('close', fail);
      child.once('error', fail);
      child.on('message', receive);
    }).catch((err) => {
      child.kill();
      throw err;
    });

    return { child, port, grants };
  };

  const attachLifecycle = (child: ChildProcess) => {
    child.once('close', async (code, signal) => {
      if (intentionalStop || closingPromise || code === 0) {
        opts.rollingLog.write('INFO', `core exited cleanly (code=${String(code)}, signal=${String(signal)})`);
        await opts.onFinalExit?.();
        opts.rollingLog.close();
        resolveExited();
        return;
      }

      const nextBudget = budget.record(Date.now());
      if (!nextBudget.allowed) {
        opts.rollingLog.write(
          'ERROR',
          `core crashed (code=${String(code)}, signal=${String(signal)}); restart budget exhausted`,
        );
        await opts.onFinalExit?.();
        opts.rollingLog.close();
        resolveExited();
        return;
      }

      opts.rollingLog.write(
        'WARN',
        `core exited unexpectedly (code=${String(code)}, signal=${String(signal)}), restarting (attempt ${nextBudget.recentCount})`,
      );
      try {
        const respawned = await spawnAndWaitReady();
        if (intentionalStop || closingPromise) {
          respawned.child.kill();
          await opts.onFinalExit?.();
          opts.rollingLog.close();
          resolveExited();
          return;
        }
        activeChild = respawned.child;
        spawningChild = undefined;
        activeOrigin = `http://127.0.0.1:${respawned.port}`;
        activeGrants = respawned.grants;
        restartCount++;
        // 先绑定生命周期监听器，再重放动态工作区授权，防止重放期间进程退出漏掉 Vault 清理与 exited 解析
        attachLifecycle(activeChild);
        for (const root of dynamicRoots) {
          if (intentionalStop || closingPromise) break;
          await activeGrants.register(root).catch(() => {});
        }
        if (!intentionalStop && !closingPromise) {
          opts.rollingLog.write('INFO', `core recovered at ${activeOrigin} (restarts=${restartCount})`);
        }
      } catch (e) {
        spawningChild = undefined;
        opts.rollingLog.write('ERROR', `core restart failed: ${e instanceof Error ? e.message : String(e)}`);
        await opts.onFinalExit?.();
        opts.rollingLog.close();
        resolveExited();
      }
    });
  };

  try {
    const initial = await spawnAndWaitReady();
    spawningChild = undefined;
    activeChild = initial.child;
    activeOrigin = `http://127.0.0.1:${initial.port}`;
    activeGrants = initial.grants;
    opts.rollingLog.write('INFO', `core ready at ${activeOrigin}`);
    attachLifecycle(activeChild);
  } catch (err) {
    opts.rollingLog.write('ERROR', `core initial startup failed: ${err instanceof Error ? err.message : String(err)}`);
    await opts.onFinalExit?.();
    opts.rollingLog.close();
    throw err;
  }

  function close(): Promise<void> {
    return (closingPromise ??= (async () => {
      intentionalStop = true;
      const inFlight = spawningChild;
      if (inFlight && inFlight !== activeChild) {
        try {
          inFlight.kill();
        } catch {}
      }
      const target = activeChild;
      if (target?.connected) target.send('shutdown', () => {});
      const timeout = setTimeout(() => {
        try {
          activeChild?.kill();
          spawningChild?.kill();
        } catch {}
      }, 5000);
      try {
        await exited;
      } finally {
        clearTimeout(timeout);
      }
    })());
  }

  return {
    get origin() {
      return activeOrigin;
    },
    get child() {
      return activeChild;
    },
    get restartCount() {
      return restartCount;
    },
    get trustedRoots() {
      return [...new Set([...activeGrants.roots, ...dynamicRoots])];
    },
    registerWorkspace: async (rootPath: string) => {
      const granted = await activeGrants.register(rootPath);
      dynamicRoots.add(granted.path);
      return granted;
    },
    close,
    exited,
  };
}
