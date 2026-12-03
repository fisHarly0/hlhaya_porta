import { randomUUID } from 'node:crypto';
import type { ChildProcess } from 'node:child_process';
import path from 'node:path';
import { z } from 'zod';

const selected = z.strictObject({
  source: z.literal('manual'),
  model: z.string().min(1).max(160),
  executable: z.string().min(1).max(4096).refine(path.isAbsolute),
  available: z.literal(true),
});
const reply = z.strictObject({
  type: z.literal('picked-engine-result'),
  id: z.uuid(),
  settings: selected.nullable(),
});

export function savePickedEngine(child: ChildProcess, model: string, executable: string) {
  if (!child.connected) return Promise.reject(Error('CORE_OFFLINE'));
  const id = randomUUID();
  return new Promise<z.infer<typeof selected>>((resolve, reject) => {
    const timer = setTimeout(() => fail('ENGINE_PICK_RECEIPT_TIMEOUT'), 15000);
    const offline = () => fail('CORE_OFFLINE');
    function cleanup() {
      clearTimeout(timer);
      child.off('disconnect', offline);
      child.off('close', offline);
      child.off('error', offline);
      child.off('message', receive);
    }
    function fail(code: string) {
      cleanup();
      reject(Error(code));
    }
    function receive(raw: unknown) {
      const response = reply.safeParse(raw);
      if (!response.success || response.data.id !== id) return;
      const value = response.data.settings;
      if (!value || value.model !== model || path.relative(value.executable, executable) !== '')
        return fail('ENGINE_PICK_REJECTED');
      cleanup();
      resolve(value);
    }
    child.once('disconnect', offline);
    child.once('close', offline);
    child.once('error', offline);
    child.on('message', receive);
    try {
      child.send({ type: 'set-picked-engine', id, model, executable }, error => {
        if (error) offline();
      });
    } catch {
      offline();
    }
  });
}
