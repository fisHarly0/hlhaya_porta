import path from 'node:path';
import type { CapabilityBus } from './index.js';
import { isWorkspacePathAllowed } from './workspace.js';
import { requireOk } from './file-data.js';
import { runProcess } from './process.js';

export const shaObject = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
export const budget = 32 * 1024 * 1024;
export const git =
  process.platform === 'win32'
    ? path.join(process.env.ProgramFiles ?? 'C:/Program Files', 'Git/cmd/git.exe')
    : '/usr/bin/git';
export function exactPath(file: string) {
  requireOk(!file.includes('\\') && isWorkspacePathAllowed(file), 'PATH_DENIED');
}
export function command(
  bus: CapabilityBus,
  args: string[],
  signal: AbortSignal,
  limit = 1024 * 1024,
  options?: Parameters<typeof runProcess>[6],
) {
  // No hooks, replacements, fsmonitor, optional persistence, lazy fetching or user-controlled child commands.
  const prefix = [
    '--literal-pathspecs',
    '--no-pager',
    '--no-replace-objects',
    '--no-lazy-fetch',
    '-c',
    'core.hooksPath=' + (process.platform === 'win32' ? 'NUL' : '/dev/null'),
    '-c',
    'core.fsmonitor=false',
    '-c',
    'core.untrackedCache=false',
    '-c',
    'core.splitIndex=false',
    '-c',
    'gc.auto=0',
    '-c',
    'maintenance.auto=false',
  ];
  return runProcess(git, [...prefix, ...args], bus.workspace.root, signal, limit, true, options);
}
export async function gitBytes(
  bus: CapabilityBus,
  args: string[],
  signal: AbortSignal,
  limit?: number,
  options?: Parameters<typeof runProcess>[6],
) {
  const result = await command(bus, args, signal, limit, options);
  requireOk(result.code === 0, 'GIT_OPERATION_FAILED');
  return result.bytes;
}
export function utf8(bytes: Buffer) {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
export async function currentHead(bus: CapabilityBus, signal: AbortSignal) {
  await bus.workspace.verify();
  const top = utf8(await gitBytes(bus, ['rev-parse', '--show-toplevel'], signal)).trimEnd();
  requireOk(path.relative(bus.workspace.root, top) === '', 'NOT_WORKSPACE_REPO');
  const head = utf8(await gitBytes(bus, ['rev-parse', '--verify', 'HEAD^{commit}'], signal)).trim();
  requireOk(shaObject.test(head), 'INVALID_COMMIT');
  return head;
}
export async function workingBytes(bus: CapabilityBus, file: string) {
  try {
    return await bus.workspace.readBytes(file, true, 4 * 1024 * 1024);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}
export interface TreeFile {
  mode: string;
  oid: string;
}
export async function baseEntry(
  bus: CapabilityBus,
  base: string,
  file: string,
  signal: AbortSignal,
): Promise<TreeFile | null> {
  exactPath(file);
  requireOk(shaObject.test(base), 'INVALID_COMMIT');
  const record = utf8(await gitBytes(bus, ['ls-tree', '-z', base, '--', file], signal));
  if (!record) return null;
  const m = /^(100644|100755) blob ([a-f0-9]+)\t([^\0]+)\0$/.exec(record);
  requireOk(m && shaObject.test(m[2]) && m[3] === file, 'RESTRICTED_FILE');
  return { mode: m[1], oid: m[2] };
}
