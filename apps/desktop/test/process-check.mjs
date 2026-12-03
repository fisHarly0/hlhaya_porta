import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
export async function verifyExited(output) {
  const ids = JSON.parse(output.match(/^PROCESS_IDS (\[.*\])$/m)?.[1] ?? '[]');
  assert.ok(ids.length >= 3, '需要真实桌面主进程、renderer 和 Core 子进程');
  function alive(pid) {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }
  for (let i = 0; i < 100 && ids.some(alive); i++) await delay(50);
  assert.deepEqual(ids.filter(alive), [], '本次桌面进程尚未退出');
  return ids;
}
