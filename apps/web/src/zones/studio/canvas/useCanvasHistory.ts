import { useCallback, useEffect, useRef, useState } from "react";
import type { CanvasOp } from "@hlhaya-porta/contracts";

export interface CanvasHistoryEntry {
  forwardOps: CanvasOp[];
  inverseOps: CanvasOp[];
}

const MAX_HISTORY = 100;

function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  const tag = el.tagName.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export function useCanvasHistory(onDispatchHistoryOps: (ops: CanvasOp[]) => Promise<void> | void) {
  const [undoStack, setUndoStack] = useState<CanvasHistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<CanvasHistoryEntry[]>([]);
  const undoRef = useRef<CanvasHistoryEntry[]>([]);
  const redoRef = useRef<CanvasHistoryEntry[]>([]);

  const recordTransaction = useCallback((forwardOps: CanvasOp[], inverseOps: CanvasOp[]) => {
    if (forwardOps.length === 0 || inverseOps.length === 0) return;
    const nextUndo = [...undoRef.current.slice(-(MAX_HISTORY - 1)), { forwardOps, inverseOps }];
    undoRef.current = nextUndo;
    redoRef.current = [];
    setUndoStack(nextUndo);
    setRedoStack([]);
  }, []);

  const clearHistory = useCallback(() => {
    undoRef.current = [];
    redoRef.current = [];
    setUndoStack([]);
    setRedoStack([]);
  }, []);

  const undo = useCallback(() => {
    const curUndo = undoRef.current;
    if (curUndo.length === 0) return;
    const last = curUndo[curUndo.length - 1]!;
    const nextUndo = curUndo.slice(0, -1);
    const nextRedo = [...redoRef.current.slice(-(MAX_HISTORY - 1)), last];
    undoRef.current = nextUndo;
    redoRef.current = nextRedo;
    setUndoStack(nextUndo);
    setRedoStack(nextRedo);
    void onDispatchHistoryOps(last.inverseOps);
  }, [onDispatchHistoryOps]);

  const redo = useCallback(() => {
    const curRedo = redoRef.current;
    if (curRedo.length === 0) return;
    const last = curRedo[curRedo.length - 1]!;
    const nextRedo = curRedo.slice(0, -1);
    const nextUndo = [...undoRef.current.slice(-(MAX_HISTORY - 1)), last];
    redoRef.current = nextRedo;
    undoRef.current = nextUndo;
    setRedoStack(nextRedo);
    setUndoStack(nextUndo);
    void onDispatchHistoryOps(last.forwardOps);
  }, [onDispatchHistoryOps]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [redo, undo]);

  return {
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
    recordTransaction,
    clearHistory,
    undo,
    redo,
  };
}
