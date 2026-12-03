import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CapabilityBus } from './index.js';
import { CapabilityFault, requireOk } from './file-data.js';
import type { Workspace } from './workspace.js';

export interface ExecutorOwner {
  instanceId: string;
  attemptId: string;
  pid: number;
  startedAt: string;
  root: string;
  workspaceIdentity: string;
  parentPid: number;
}
interface Ticket<T> {
  instanceId: string;
  attemptId: string;
  workspace: Workspace;
  signal: AbortSignal;
  onReady: (owner: ExecutorOwner) => Promise<void>;
  authorize: (owner: ExecutorOwner, signal: AbortSignal) => Promise<T>;
}
function start(root: string) {
  const keep = new Set(['systemroot', 'windir', 'temp', 'tmp', 'path', 'lang', 'home', 'userprofile']);
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => keep.has(k.toLowerCase())));
  if (process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
  return spawn(process.execPath, [fileURLToPath(new URL('./executor-worker.js', import.meta.url))], {
    cwd: root,
    env,
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    windowsHide: true,
  });
}
function send(child: ChildProcess, m: object) {
  return new Promise<void>((resolve, reject) => child.send(m, (e) => (e ? reject(e) : resolve())));
}
function exchange(child: ChildProcess, signal: AbortSignal) {
  return (type: string, request: object) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      function clear() {
        child.off('message', message);
        child.off('exit', exit);
        child.off('error', fail);
        signal.removeEventListener('abort', aborted);
      }
      function fail(e: unknown) {
        clear();
        reject(e);
      }
      function exit() {
        fail(new CapabilityFault('EXECUTOR_LOST'));
      }
      function aborted() {
        fail(new CapabilityFault('CANCELLED'));
      }
      function message(raw: unknown) {
        const reply = raw as Record<string, unknown>;
        if (
          !reply ||
          reply.type !== type ||
          reply.instanceId !== (request as { instanceId?: string }).instanceId
        ) {
          fail(new CapabilityFault(reply?.type === 'error' ? 'CHECK_FAILED' : 'EXECUTOR_PROTOCOL'));
          return;
        }
        clear();
        resolve(reply);
      }
      child.on('message', message);
      child.once('error', fail);
      child.once('exit', exit);
      signal.addEventListener('abort', aborted, { once: true });
      if (signal.aborted) {
        aborted();
        return;
      }
      void send(child, request).catch(fail);
    });
}
async function stopChild(child: ChildProcess, closed: Promise<void>) {
  if (child.connected) await send(child, { type: 'stop' }).catch(() => {});
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  }, 5000);
  timer.unref();
  try {
    await closed;
  } finally {
    clearTimeout(timer);
  }
}
function withinLifetime<T>(work: Promise<T>, signal: AbortSignal) {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new CapabilityFault('CANCELLED'));
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    void work.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
interface Active {
  owner?: ExecutorOwner;
  cancel: AbortController;
  finished: Promise<void>;
}
const childChecks = new WeakMap<AbortSignal, Set<Promise<unknown>>>();
export class ManagedExecutors {
  private active = new Map<string, Active>();
  private closing = false;
  owns(owner: ExecutorOwner) {
    const current = this.active.get(owner.instanceId)?.owner;
    return Boolean(
      current && (Object.keys(current) as (keyof ExecutorOwner)[]).every((k) => current[k] === owner[k]),
    );
  }
  async run<T>(ticket: Ticket<T>): Promise<T> {
    return this.dispatch(ticket, (owner) =>
      ticket.authorize(owner, this.active.get(ticket.instanceId)!.cancel.signal),
    );
  }
  async check(bus: CapabilityBus, profileId: string, signal: AbortSignal, authorize?: () => void) {
    const registered = await bus.execute('propose_check', { profileId }, '', new Set(), signal);
    requireOk('proposal' in registered && registered.proposal.kind === 'shell-exec', 'UNKNOWN_PROFILE');
    const profile = registered.proposal.profile,
      workspace = bus.workspace;
    const ticket: Ticket<never> = {
      workspace,
      instanceId: randomUUID(),
      attemptId: randomUUID(),
      signal,
      onReady: async () => {},
      authorize: async () => {
        throw new CapabilityFault('INVALID_CHECK');
      },
    };
    return this.dispatch(ticket, async (_owner, child, signal) => {
      authorize?.();
      signal.throwIfAborted();
      const reply = await exchange(child, signal)('checked', {
        type: 'profile',
        instanceId: ticket.instanceId,
        profile,
      });
      const value = reply.result as { exitCode: number; summary: string; pid: number };
      requireOk(
        value && Number.isInteger(value.exitCode) && typeof value.summary === 'string' && value.pid > 0,
        'EXECUTOR_PROTOCOL',
      );
      return value;
    });
  }
  private async dispatch<T>(
    ticket: Omit<Ticket<unknown>, 'authorize'>,
    perform: (owner: ExecutorOwner, child: ChildProcess, signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const { instanceId, attemptId, workspace } = ticket;
    requireOk(!this.closing && !this.active.has(instanceId), 'EXECUTOR_OCCUPIED');
    const controller = new AbortController();
    let finish!: () => void;
    const active: Active = {
      cancel: controller,
      finished: new Promise((r) => {
        finish = r;
      }),
    };
    this.active.set(instanceId, active);
    const abort = () => controller.abort();
    ticket.signal.addEventListener('abort', abort, { once: true });
    let child: ChildProcess | undefined, closed: Promise<void> | undefined;
    try {
      await workspace.verify();
      if (ticket.signal.aborted) abort();
      controller.signal.throwIfAborted();
      child = start(workspace.root);
      closed = new Promise<void>((r) =>
        child!.once('close', () => {
          abort();
          r();
        }),
      );
      child.on('error', abort);
      const next = exchange(child, controller.signal);
      const info = await next('ready', { type: 'hello', instanceId });
      requireOk(
        info.pid === child.pid &&
          info.parentPid === process.pid &&
          typeof info.startedAt === 'string' &&
          Number.isFinite(Date.parse(info.startedAt)) &&
          typeof info.root === 'string' &&
          path.relative(workspace.root, info.root) === '',
        'EXECUTOR_IDENTITY_MISMATCH',
      );
      const owner: ExecutorOwner = {
        instanceId,
        attemptId,
        pid: child.pid!,
        root: workspace.root,
        workspaceIdentity: workspace.identity,
        startedAt: info.startedAt,
        parentPid: process.pid,
      };
      active.owner = { ...owner };
      await withinLifetime(ticket.onReady({ ...owner }), controller.signal);
      await next('execute', { type: 'ask', instanceId });
      await workspace.verify();
      controller.signal.throwIfAborted();
      const result = await withinLifetime(perform(owner, child, controller.signal), controller.signal);
      controller.signal.throwIfAborted();
      return result;
    } finally {
      controller.abort();
      if (child && closed) await stopChild(child, closed);
      await Promise.allSettled(childChecks.get(controller.signal) ?? []);
      this.active.delete(instanceId);
      ticket.signal.removeEventListener('abort', abort);
      finish();
    }
  }
  async close() {
    this.closing = true;
    const entries = [...this.active.values()];
    for (const item of entries) item.cancel.abort();
    await Promise.all(entries.map((item) => item.finished));
  }
}
export async function runCheck(
  bus: CapabilityBus,
  profileId: string,
  signal: AbortSignal,
  authorize?: () => void,
) {
  const pool = new ManagedExecutors();
  const checks = childChecks.get(signal) ?? new Set<Promise<unknown>>();
  childChecks.set(signal, checks);
  const pending = pool.check(bus, profileId, signal, authorize).finally(() => pool.close());
  checks.add(pending);
  try {
    return await pending;
  } finally {
    checks.delete(pending);
  }
}
