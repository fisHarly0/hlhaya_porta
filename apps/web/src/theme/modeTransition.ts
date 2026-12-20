/**
 * DPI-immune button-centered circular ViewTransition for Porta Desktop theme switching.
 * Uses viewport percentage coordinates so Windows display scaling (125% / 150%)
 * never shifts the clip-path origin away from the clicked button center.
 */

interface ViewTransitionLike {
  finished: Promise<void>;
}

type ViewTransitionDoc = Document & {
  startViewTransition?: (cb: () => void) => ViewTransitionLike;
};

let activeTransition = false;

export function runModeTransition(
  originX: number | undefined,
  originY: number | undefined,
  apply: () => void,
): void {
  if (typeof window === "undefined" || typeof document === "undefined") {
    apply();
    return;
  }

  const reduced =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const doc = document as ViewTransitionDoc;

  if (reduced || activeTransition || typeof doc.startViewTransition !== "function") {
    apply();
    return;
  }

  const vw = Math.max(1, window.innerWidth || 1);
  const vh = Math.max(1, window.innerHeight || 1);
  const cx = typeof originX === "number" && Number.isFinite(originX) ? Math.max(0, Math.min(vw, originX)) : vw * 0.08;
  const cy = typeof originY === "number" && Number.isFinite(originY) ? Math.max(0, Math.min(vh, originY)) : vh * 0.88;

  const dx = Math.max(cx, vw - cx);
  const dy = Math.max(cy, vh - cy);
  const radiusPx = Math.hypot(dx, dy);
  const norm = Math.hypot(vw, vh) / Math.SQRT2;
  const radiusPct = Math.ceil((radiusPx / Math.max(1, norm)) * 1000) / 10;

  const html = document.documentElement;
  html.style.setProperty("--porta-vt-x", `${((cx / vw) * 100).toFixed(2)}%`);
  html.style.setProperty("--porta-vt-y", `${((cy / vh) * 100).toFixed(2)}%`);
  html.style.setProperty("--porta-vt-r", `${radiusPct}%`);
  html.classList.add("porta-vt-active");
  activeTransition = true;

  try {
    const transition = doc.startViewTransition(() => {
      apply();
    });
    void transition.finished.finally(() => {
      html.classList.remove("porta-vt-active");
      activeTransition = false;
    });
  } catch {
    html.classList.remove("porta-vt-active");
    activeTransition = false;
    apply();
  }
}

export function eventButtonCenter(
  event?: { currentTarget?: unknown; clientX?: number; clientY?: number },
): { x?: number; y?: number } {
  const target = event?.currentTarget as { getBoundingClientRect?: () => DOMRect } | undefined;
  if (target && typeof target.getBoundingClientRect === "function") {
    const box = target.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) {
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    }
  }
  if (typeof event?.clientX === "number" && typeof event?.clientY === "number") {
    return { x: event.clientX, y: event.clientY };
  }
  return {};
}
