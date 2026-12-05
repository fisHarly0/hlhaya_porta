import { useCallback, useEffect, useRef, useState } from "react";
import type { DragEvent } from "react";
import type { DragEntityPayload, ZoneId } from "@hlhaya-porta/contracts";

export const PORTA_DRAG_MIME = "application/x-porta-entity";
export const DEFAULT_SPRING_RAIL_DELAY_MS = 380;

let liveDragPayload: DragEntityPayload | null = null;
let pendingStudioDropPayload: DragEntityPayload | null = null;
const dropSubscribers = new Set<(payload: DragEntityPayload) => void>();

export function writePortaDragData(
  dt: DataTransfer | null | undefined,
  payload: DragEntityPayload,
): void {
  liveDragPayload = payload;
  if (!dt) return;
  try {
    dt.effectAllowed = "copyMove";
    dt.setData(PORTA_DRAG_MIME, JSON.stringify(payload));
    const plain = payload.kind === "persona-card" ? payload.name : (payload.label ?? payload.kind);
    dt.setData("text/plain", plain);
  } catch {
    // 兼容部分合成事件受限 DataTransfer 实现
  }
}

export function clearPortaDragData(): void {
  liveDragPayload = null;
}

export function readPortaDragData(
  dt: DataTransfer | null | undefined,
): DragEntityPayload | null {
  if (dt) {
    try {
      const raw = dt.getData(PORTA_DRAG_MIME);
      if (raw) {
        const parsed = JSON.parse(raw) as DragEntityPayload;
        if (parsed && typeof parsed === "object" && typeof parsed.kind === "string") {
          return parsed;
        }
      }
    } catch {
      // 回退至内存拖拽会话缓存
    }
  }
  return liveDragPayload;
}

export function hasPortaDragPayload(dt: DataTransfer | null | undefined): boolean {
  if (liveDragPayload !== null) return true;
  if (!dt?.types) return false;
  const types = Array.from(dt.types);
  return types.includes(PORTA_DRAG_MIME) || types.includes("Files");
}

export function publishStudioEntityDrop(payload: DragEntityPayload): void {
  if (dropSubscribers.size > 0) {
    for (const fn of [...dropSubscribers]) {
      fn(payload);
    }
  } else {
    pendingStudioDropPayload = payload;
  }
}

export function subscribeStudioEntityDrops(
  handler: (payload: DragEntityPayload) => void,
): () => void {
  dropSubscribers.add(handler);
  if (pendingStudioDropPayload) {
    const queued = pendingStudioDropPayload;
    pendingStudioDropPayload = null;
    queueMicrotask(() => handler(queued));
  }
  return () => {
    dropSubscribers.delete(handler);
  };
}

export function useSpringLoadedRail(
  onSwitchZone: (id: ZoneId) => void,
  delayMs = DEFAULT_SPRING_RAIL_DELAY_MS,
) {
  const [primingZoneId, setPrimingZoneId] = useState<ZoneId | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeTargetRef = useRef<ZoneId | null>(null);

  const cancelTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    activeTargetRef.current = null;
    setPrimingZoneId(null);
  }, []);

  useEffect(() => {
    const onGlobalDragEnd = () => {
      clearPortaDragData();
      cancelTimer();
    };
    window.addEventListener("dragend", onGlobalDragEnd);
    window.addEventListener("drop", onGlobalDragEnd);
    return () => {
      cancelTimer();
      window.removeEventListener("dragend", onGlobalDragEnd);
      window.removeEventListener("drop", onGlobalDragEnd);
    };
  }, [cancelTimer]);

  const bindRailItem = useCallback(
    (zoneId: ZoneId) => ({
      onDragEnter: (e: DragEvent<HTMLElement>) => {
        if (!hasPortaDragPayload(e.dataTransfer)) return;
        e.preventDefault();
        if (activeTargetRef.current === zoneId) return;
        cancelTimer();
        activeTargetRef.current = zoneId;
        setPrimingZoneId(zoneId);
        timerRef.current = setTimeout(() => {
          timerRef.current = null;
          activeTargetRef.current = null;
          setPrimingZoneId(null);
          onSwitchZone(zoneId);
        }, delayMs);
      },
      onDragOver: (e: DragEvent<HTMLElement>) => {
        if (!hasPortaDragPayload(e.dataTransfer)) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      },
      onDragLeave: (e: DragEvent<HTMLElement>) => {
        const next = e.relatedTarget as Node | null;
        if (next && e.currentTarget.contains(next)) return;
        if (activeTargetRef.current === zoneId) {
          cancelTimer();
        }
      },
      onDrop: (e: DragEvent<HTMLElement>) => {
        if (!hasPortaDragPayload(e.dataTransfer)) return;
        e.preventDefault();
        const payload = readPortaDragData(e.dataTransfer);
        cancelTimer();
        onSwitchZone(zoneId);
        if (payload && zoneId === "studio") {
          publishStudioEntityDrop(payload);
        }
        clearPortaDragData();
      },
    }),
    [cancelTimer, delayMs, onSwitchZone],
  );

  return { primingZoneId, bindRailItem, cancelSpringRail: cancelTimer };
}
