/**
 * Guards list/popover hover-selection against stationary-cursor mouse events
 * fired when an overlay opens, filters, or scrolls items under an unmoving
 * pointer. Requires real pointer movement (`>= thresholdPx`) after each `lock()`
 * before hover can overwrite keyboard selection.
 */
export interface PointerHoverGuard {
  /** Re-lock hover selection (call on open, query change, or keyboard nav). */
  lock: () => void;
  /** Handle an item's `onMouseMove`; invokes `apply` only once the pointer actually moved. */
  onMove: (e: Pick<MouseEvent, "clientX" | "clientY">, apply: () => void) => void;
}

export function createPointerHoverGuard(thresholdPx = 3): PointerHoverGuard {
  let unlocked = false;
  let lastX: number | null = null;
  let lastY: number | null = null;

  return {
    lock() {
      unlocked = false;
      lastX = null;
      lastY = null;
    },
    onMove(e, apply) {
      if (lastX === null || lastY === null) {
        lastX = e.clientX;
        lastY = e.clientY;
        return;
      }
      if (!unlocked) {
        if (Math.hypot(e.clientX - lastX, e.clientY - lastY) < thresholdPx) return;
        unlocked = true;
      }
      lastX = e.clientX;
      lastY = e.clientY;
      apply();
    },
  };
}
