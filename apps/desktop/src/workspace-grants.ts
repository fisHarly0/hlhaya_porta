import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { isAbsolute } from 'node:path';
import { z } from 'zod';

const registered = z.strictObject({
  type: z.literal('workspace-result'),
  id: z.uuid(),
  path: z.string().min(1).max(4096).refine(isAbsolute).nullable(),
});
export function workspaceGrants(child: ChildProcess, configured: string[]) {
  const roots = new Set(configured);
  const waiting = new Map<string, (root: string | null) => void>();
  child.on('message', (raw) => {
    const message = registered.safeParse(raw);
    if (message.success) waiting.get(message.data.id)?.(message.data.path);
  });
  child.once('disconnect', () => {
    for (const receive of waiting.values()) receive(null);
  });
  // 只在用户关闭原生选择器并确认后进入，renderer 不能提交要授权的路径。
  function register(path: string): Promise<{ path: string }> {
    if (!child.connected) return Promise.reject(new Error('CORE_OFFLINE'));
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const finish = (root: string | null) => {
        if (!waiting.delete(id)) return;
        if (root) {
          roots.add(root);
          resolve({ path: root });
        } else reject(new Error('WORKSPACE_REGISTRATION_FAILED'));
      };
      // 网络盘规范化可能很慢。只有 Core 答复或 IPC 断开才能判定本次授权结果。
      waiting.set(id, finish);
      try {
        child.send({ type: 'register-workspace', id, path }, (e) => {
          if (e) finish(null);
        });
      } catch {
        finish(null);
      }
    });
  }
  return { roots, register };
}
