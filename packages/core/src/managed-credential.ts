import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const response = z.strictObject({
  type: z.literal('erase-managed-credential-result'),
  id: z.uuid(),
  ok: z.boolean(),
});

export function parentManagedEraser() {
  const pending = new Map<string, (ok: boolean) => void>();
  process.on('message', (raw) => {
    const message = response.safeParse(raw);
    if (message.success) pending.get(message.data.id)?.(message.data.ok);
  });
  process.on('disconnect', () => {
    for (const finish of pending.values()) finish(false);
  });
  return (ref: string) =>
    new Promise<void>((resolve, reject) => {
      if (!process.connected || !process.send || !/^switchboard\/[a-z0-9][a-z0-9_-]{0,63}$/.test(ref))
        return reject(new Error('CREDENTIAL_ERASE_UNAVAILABLE'));
      const id = randomUUID();
      const timer = setTimeout(() => finish(false), 4000);
      function finish(ok: boolean) {
        clearTimeout(timer);
        pending.delete(id);
        if (ok) resolve();
        else reject(new Error('CREDENTIAL_ERASE_UNAVAILABLE'));
      }
      pending.set(id, finish);
      try {
        process.send({ type: 'erase-managed-credential', id, ref }, undefined, {}, (e) => {
          if (e) finish(false);
        });
      } catch {
        finish(false);
      }
    });
}
