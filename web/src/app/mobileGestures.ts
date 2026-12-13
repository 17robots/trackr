// Interactive touch gestures for mobile PWA:
// - Global swipe-down-to-dismiss on any bottom sheet (modals, peek, palette, action sheets)
// - Pure math helpers for drawer drag progress & pull-to-refresh rubber-banding

export const MOBILE_SHEET_SELECTOR = [
  ".modal",
  ".quick-capture-card",
  ".peek-panel",
  ".cmd-palette",
  ".vault-popover",
  ".page-menu-popover",
  ".row-context-menu",
  ".block-context-menu",
  ".tab-switcher-sheet",
].join(", ");

const SHEET_BACKDROP_SELECTOR = [
  ".modal-backdrop",
  ".quick-capture-backdrop",
  ".peek-backdrop",
  ".cmd-backdrop",
  ".mobile-sheet-backdrop",
  ".tab-switcher-backdrop",
].join(", ");

/** Dampened iOS-style rubber-band pull distance for pull-to-refresh. */
export function computeRubberBandPull(rawDy: number, maxPull = 112): number {
  if (rawDy <= 0) return 0;
  return Math.round((maxPull * rawDy) / (rawDy + maxPull * 1.15));
}

/** Decide whether a sheet drag should dismiss based on distance or flick velocity. */
export function shouldDismissSheet(dy: number, velocityPxPerMs: number, sheetHeight: number): boolean {
  if (dy <= 0) return false;
  const threshold = Math.min(110, Math.max(68, sheetHeight * 0.24));
  return dy >= threshold || (dy > 32 && velocityPxPerMs >= 0.52);
}

/** Decide whether a sidebar drawer drag should settle open or closed. */
export function shouldSettleDrawerOpen(
  wasOpen: boolean,
  dx: number,
  velocityPxPerMs: number,
  drawerWidth: number,
): boolean {
  const w = Math.max(220, drawerWidth);
  if (!wasOpen) {
    return dx > w * 0.3 || (dx > 28 && velocityPxPerMs > 0.42);
  }
  return !(dx < -w * 0.28 || (dx < -28 && velocityPxPerMs < -0.42));
}

/**
 * Installs a single lightweight document-level touch listener that enables
 * 1:1 finger-tracked swipe-down-to-dismiss on all mobile bottom sheets.
 */
export function attachBottomSheetSwipeDismiss(isMobile: () => boolean): () => void {
  if (typeof document === "undefined") return () => {};

  let activeSheet: HTMLElement | null = null;
  let activeBackdrop: HTMLElement | null = null;
  let startX = 0;
  let startY = 0;
  let lastY = 0;
  let lastTime = 0;
  let velocityY = 0;
  let dragging = false;
  let lockedOut = false;

  const resetStyles = (sheet: HTMLElement, backdrop: HTMLElement | null) => {
    sheet.style.transition = "";
    sheet.style.transform = "";
    sheet.classList.remove("sheet-dragging");
    if (backdrop) {
      backdrop.style.transition = "";
      backdrop.style.opacity = "";
    }
  };

  const dismissSheet = (sheet: HTMLElement, backdrop: HTMLElement | null) => {
    // Prefer clicking the backdrop (closest parent or preceding sibling) so the
    // component's exact onClose handler runs cleanly; fall back to Escape key.
    if (backdrop && backdrop.isConnected) {
      backdrop.click();
      return;
    }
    const prev = sheet.previousElementSibling;
    if (prev instanceof HTMLElement && prev.matches(SHEET_BACKDROP_SELECTOR)) {
      prev.click();
      return;
    }
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  };

  const onTouchStart = (e: TouchEvent) => {
    if (!isMobile() || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const sheet = target.closest(MOBILE_SHEET_SELECTOR) as HTMLElement | null;
    if (!sheet || sheet.classList.contains("studio-modal")) return;
    // Don't hijack drag gestures inside inputs/sliders or code editors
    if (target.closest('input[type="range"], .cm-content')) return;

    const t = e.touches[0];
    const rect = sheet.getBoundingClientRect();
    const inGrabZone = t.clientY - rect.top <= 48;
    const atTop = sheet.scrollTop <= 1;
    // Also make sure no inner scrollable ancestor between target and sheet is scrolled down
    let innerScrolled = false;
    if (!inGrabZone) {
      let cur: HTMLElement | null = target;
      while (cur && cur !== sheet) {
        if (cur.scrollTop > 1) {
          innerScrolled = true;
          break;
        }
        cur = cur.parentElement;
      }
    }
    if (!inGrabZone && (!atTop || innerScrolled)) return;

    activeSheet = sheet;
    const parentBackdrop = sheet.parentElement?.matches(SHEET_BACKDROP_SELECTOR)
      ? sheet.parentElement
      : sheet.previousElementSibling instanceof HTMLElement &&
          sheet.previousElementSibling.matches(SHEET_BACKDROP_SELECTOR)
        ? sheet.previousElementSibling
        : null;
    activeBackdrop = parentBackdrop;
    startX = t.clientX;
    startY = t.clientY;
    lastY = t.clientY;
    lastTime = performance.now();
    velocityY = 0;
    dragging = false;
    lockedOut = false;
  };

  const onTouchMove = (e: TouchEvent) => {
    if (!activeSheet || lockedOut || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;

    if (!dragging) {
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
        lockedOut = true;
        return;
      }
      if (dy < -8) {
        lockedOut = true;
        return;
      }
      if (dy > 10 && dy > Math.abs(dx) * 1.15) {
        dragging = true;
        activeSheet.classList.add("sheet-dragging");
        activeSheet.style.transition = "none";
        if (activeBackdrop) activeBackdrop.style.transition = "none";
      } else {
        return;
      }
    }

    if (dragging) {
      e.preventDefault();
      const now = performance.now();
      const dt = Math.max(1, now - lastTime);
      velocityY = (t.clientY - lastY) / dt;
      lastY = t.clientY;
      lastTime = now;

      const clampedDy = Math.max(0, dy);
      activeSheet.style.transform = `translate3d(0, ${Math.round(clampedDy)}px, 0)`;
      if (activeBackdrop) {
        const h = Math.max(240, activeSheet.getBoundingClientRect().height);
        const fade = Math.max(0.08, 1 - (clampedDy / h) * 0.85);
        activeBackdrop.style.opacity = fade.toFixed(3);
      }
    }
  };

  const finishDrag = (cancelled: boolean) => {
    const sheet = activeSheet;
    const backdrop = activeBackdrop;
    const wasDragging = dragging;
    const dy = Math.max(0, lastY - startY);
    const vy = velocityY;
    activeSheet = null;
    activeBackdrop = null;
    dragging = false;
    lockedOut = false;

    if (!sheet || !wasDragging) return;
    const h = Math.max(240, sheet.getBoundingClientRect().height);

    if (!cancelled && shouldDismissSheet(dy, vy, h)) {
      sheet.style.transition = "transform 180ms cubic-bezier(0.32, 0.72, 0, 1)";
      sheet.style.transform = `translate3d(0, ${Math.round(h + 24)}px, 0)`;
      if (backdrop) {
        backdrop.style.transition = "opacity 160ms ease-out";
        backdrop.style.opacity = "0";
      }
      window.setTimeout(() => {
        resetStyles(sheet, backdrop);
        dismissSheet(sheet, backdrop);
      }, 170);
    } else {
      sheet.style.transition = "transform 220ms cubic-bezier(0.32, 0.72, 0, 1)";
      sheet.style.transform = "translate3d(0, 0, 0)";
      if (backdrop) {
        backdrop.style.transition = "opacity 180ms ease-out";
        backdrop.style.opacity = "1";
      }
      window.setTimeout(() => resetStyles(sheet, backdrop), 230);
    }
  };

  const onTouchEnd = () => finishDrag(false);
  const onTouchCancel = () => finishDrag(true);

  document.addEventListener("touchstart", onTouchStart, { passive: true });
  document.addEventListener("touchmove", onTouchMove, { passive: false });
  document.addEventListener("touchend", onTouchEnd, { passive: true });
  document.addEventListener("touchcancel", onTouchCancel, { passive: true });

  return () => {
    document.removeEventListener("touchstart", onTouchStart);
    document.removeEventListener("touchmove", onTouchMove);
    document.removeEventListener("touchend", onTouchEnd);
    document.removeEventListener("touchcancel", onTouchCancel);
  };
}
