/**
 * Backdrop handlers that close only on a click/tap that starts and ends on the
 * backdrop, so a text selection dragged out of the dialog does not close it —
 * while still supporting touch taps and programmatic swipe-dismiss clicks.
 */
export function backdropCloser(close: () => void) {
  let sawDown = false;
  let downOnBackdrop = false;
  return {
    onPointerDown: (e: PointerEvent) => {
      sawDown = true;
      downOnBackdrop = e.target === e.currentTarget;
    },
    onMouseDown: (e: MouseEvent) => {
      sawDown = true;
      downOnBackdrop = e.target === e.currentTarget;
    },
    onClick: (e: MouseEvent) => {
      const ok = (sawDown ? downOnBackdrop : true) && e.target === e.currentTarget;
      sawDown = false;
      downOnBackdrop = false;
      if (ok) close();
    },
  };
}

export function isEditableElement(el: Element | null): el is HTMLElement {
  return el instanceof HTMLElement && (el.matches("input, textarea, select") || el.isContentEditable);
}
