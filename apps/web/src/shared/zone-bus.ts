import type { CrossZoneAction } from "@hlhaya-porta/contracts";

type ZoneActionListener = (action: CrossZoneAction) => void;

const listeners = new Set<ZoneActionListener>();

/**
 * 跨功能区类型化事件总线（严守 docs/standards.md 分区物理隔离：禁止跨区直接 import 内部模块）
 */
export function dispatchZoneAction(action: CrossZoneAction): void {
  for (const listener of listeners) {
    listener(action);
  }
}

export function subscribeZoneActions(listener: ZoneActionListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const PENDING_COMMAND_TTL_MS = 10_000;
const commandListeners = new Map<string, Set<() => void>>();
const pendingCommands = new Map<string, number>();

export function dispatchZoneCommand(name: string): void {
  const subs = commandListeners.get(name);
  if (subs && subs.size > 0) {
    pendingCommands.delete(name);
    for (const listener of [...subs]) {
      listener();
    }
    return;
  }
  pendingCommands.set(name, Date.now() + PENDING_COMMAND_TTL_MS);
}

export function subscribeZoneCommand(name: string, listener: () => void): () => void {
  let subs = commandListeners.get(name);
  if (!subs) {
    subs = new Set();
    commandListeners.set(name, subs);
  }
  subs.add(listener);

  const onDomEvent = () => listener();
  window.addEventListener(name, onDomEvent);

  const expiresAt = pendingCommands.get(name);
  if (expiresAt !== undefined) {
    pendingCommands.delete(name);
    if (expiresAt >= Date.now()) {
      listener();
    }
  }

  return () => {
    window.removeEventListener(name, onDomEvent);
    const current = commandListeners.get(name);
    if (current) {
      current.delete(listener);
      if (current.size === 0) commandListeners.delete(name);
    }
  };
}
