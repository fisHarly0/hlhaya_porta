import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import type { CapabilityBus } from '@hlhaya-porta/capability-bus';
import type { Attempt } from './native-ledger.js';
import { workspaceId } from './file-ledger.js';

/** 旧父进程的私有 IPC 无法重新绑定。PID 与创建时间只能用作取证。 */
export function recoveryEvidence(a: Attempt, bus?: CapabilityBus) {
  const owner = a.owner;
  const rootMatches = !!bus && workspaceId(bus) === a.workspaceKey;
  const recordedOwnerMatches =
    !!owner &&
    !!bus &&
    rootMatches &&
    owner.instanceId === a.instanceId &&
    owner.attemptId === a.id &&
    owner.workspaceIdentity === bus.workspace.identity &&
    owner.root === bus.workspace.root &&
    Number.isSafeInteger(owner.parentPid) &&
    typeof owner.startedAt === 'string' &&
    Number.isFinite(Date.parse(owner.startedAt));
  const pid = Number(owner?.pid);
  let observedStart: string | undefined;
  let pidStatus = 'unrecorded';
  if (Number.isSafeInteger(pid) && pid > 0) {
    try {
      process.kill(pid, 0);
      pidStatus = 'alive_identity_unknown';
      if (process.platform === 'win32') {
        const command =
          '(Get-Process -Id ' + pid + ' -ErrorAction Stop).StartTime.ToUniversalTime().ToString("o")';
        const ps = join(
          process.env.SystemRoot ?? 'C:/Windows',
          'System32/WindowsPowerShell/v1.0/powershell.exe',
        );
        observedStart = execFileSync(ps, ['-NoProfile', '-NonInteractive', '-Command', command], {
          windowsHide: true,
          timeout: 2500,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
        if (recordedOwnerMatches)
          pidStatus =
            Math.abs(Date.parse(observedStart) - Date.parse(String(owner?.startedAt))) < 2000
              ? 'start_time_matches'
              : 'pid_reused';
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ESRCH') pidStatus = 'absent';
    }
  }
  return {
    owner: owner ?? null,
    rootMatches,
    recordedOwnerMatches,
    pidStatus,
    observedStart,
    idempotencyKey: a.idempotencyKey,
    remoteTaskId: a.remoteTaskId ?? null,
    workspace: a.workspaceKey,
    instance: a.instanceId,
    parentReconnected: false,
  };
}
