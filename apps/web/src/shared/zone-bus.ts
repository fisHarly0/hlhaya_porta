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
