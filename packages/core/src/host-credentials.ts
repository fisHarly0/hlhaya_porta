import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { CredentialResolver } from '@hlhaya-porta/relay-gateway';
const reply = z.strictObject({
  type: z.literal('credential-result'),
  id: z.uuid(),
  value: z.string().max(16384).nullable(),
});
export function parentCredentials(allowed: Set<string>): CredentialResolver {
  if (!process.send) throw new Error('Parent IPC required');
  const pending = new Map<string, (value: string | null) => void>();
  process.on('message', (m) => {
    const parsed = reply.safeParse(m);
    if (parsed.success) pending.get(parsed.data.id)?.(parsed.data.value);
  });
  process.on('disconnect', () => {
    for (const wake of pending.values()) wake(null);
  });
  return async (ref) => {
    if ((!allowed.has(ref) && !/^(?:switchboard\/[a-z0-9][a-z0-9_-]{0,63}|remote-bridge\/bot)$/.test(ref)) || !process.connected) return null;
    return new Promise((resolve) => {
      const id = randomUUID(),
        timer = setTimeout(() => finish(null), 3000);
      function finish(value: string | null) {
        clearTimeout(timer);
        pending.delete(id);
        resolve(value);
      }
      pending.set(id, finish);
      try {
        process.send!({ type: 'resolve-credential', id, ref }, undefined, {}, (err) => {
          if (err) finish(null);
        });
      } catch {
        finish(null);
      }
    });
  };
}
