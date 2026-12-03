import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { CapabilityFault, digest } from './file-data.js';

// 锁名随规范绝对路径确定，同进程多个 Workspace 和不同 daemon 使用同一个内核锁。
export async function withFileLock<T>(target: string, work: () => Promise<T>): Promise<T> {
  const name = 'porta-file-' + digest(process.platform === 'win32' ? target.toLowerCase() : target);
  const address =
    process.platform === 'win32'
      ? '\\\\.\\pipe\\' + name
      : process.platform === 'linux'
        ? '\0' + name
        : path.join(os.tmpdir(), name);
  const server = createServer((socket) => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    server.once('error', (error: NodeJS.ErrnoException) => {
      reject(['EADDRINUSE', 'EACCES'].includes(error.code ?? '') ? new CapabilityFault('WRITE_BUSY') : error);
    });
    server.listen(address, resolve);
  });
  try {
    return await work();
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
}

// On Windows even a normal Node read handle can prevent atomic replacement of its destination.
// Queue publication behind reads which already hold the file, and hold later reads behind publication.
type Gate = { writer: Promise<void>; reads: Set<Promise<void>>; users: number };
const gates = new Map<string, Gate>();
export async function withFileAccess<T>(target: string, kind: 'read' | 'publish', work: () => Promise<T>) {
  if (process.platform !== 'win32') return work();
  const key = path.resolve(target).toLowerCase();
  const gate = gates.get(key) ?? { writer: Promise.resolve(), reads: new Set<Promise<void>>(), users: 0 };
  gates.set(key, gate);
  gate.users++;
  const ready = kind === 'read' ? gate.writer : Promise.all([gate.writer, ...gate.reads]);
  const task = ready.then(work),
    completed = task.then(
      () => {},
      () => {},
    );
  if (kind === 'read') gate.reads.add(completed);
  else gate.writer = completed;
  try {
    return await task;
  } finally {
    gate.reads.delete(completed);
    if (--gate.users === 0) gates.delete(key);
  }
}
