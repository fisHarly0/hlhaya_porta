import type { MemoryCommand } from '@hlhaya-porta/contracts';

type Create = Extract<MemoryCommand, { action: 'create' }>;
type Pending = { fingerprint: string; operationId: string };
const pending = new Map<string, Pending>();
const storageKey = (id: string) => 'porta.pending-memory.' + id;

function current(id: string): Pending | undefined {
  const inTab = pending.get(id);
  if (inTab) return inTab;
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey(id)) || 'null');
    if (value && /^[a-f0-9]{64}$/.test(value.fingerprint) && /^[a-f0-9-]{36}$/.test(value.operationId))
      return value;
  } catch {
    /* Storage can be disabled by the browser. */
  }
}

export async function prepareCreate(id: string, command: Create): Promise<Create & { operationId: string }> {
  // Only a digest and an operation ID survive a tab reload. Memory text stays out of browser storage.
  const bytes = new TextEncoder().encode(
    JSON.stringify([id, command.scope, command.category, command.content]),
  );
  const hashed = await crypto.subtle.digest('SHA-256', bytes);
  const fingerprint = Array.from(new Uint8Array(hashed), (b) => b.toString(16).padStart(2, '0')).join('');
  const previous = current(id);
  const intent =
    previous?.fingerprint === fingerprint ? previous : { fingerprint, operationId: crypto.randomUUID() };
  pending.set(id, intent);
  try {
    sessionStorage.setItem(storageKey(id), JSON.stringify(intent));
  } catch {
    /* Retain the in-memory intent. */
  }
  return { ...command, operationId: intent.operationId };
}

export function finishCreate(id: string, operationId: string) {
  if (current(id)?.operationId !== operationId) return;
  pending.delete(id);
  try {
    sessionStorage.removeItem(storageKey(id));
  } catch {
    /* No persistent entry when storage is disabled. */
  }
}
