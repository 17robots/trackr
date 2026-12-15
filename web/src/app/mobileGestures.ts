// Interactive touch gestures for mobile PWA:
// - Global swipe-down-to-dismiss on any bottom sheet (modals, peek, palette, action sheets)
// - Pure math helpers for drawer drag progress & pull-to-refresh rubber-banding

export const MOBILE_SHEET_SELECTOR = [
  ".modal",
  ".quick-capture-card",
  ".peek-panel",
  ".cmd-palette",
  ".base-popover",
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
  const threshold = Math.min(84, Math.max(56, sheetHeight * 0.16));
  return dy >= threshold || (dy > 28 && velocityPxPerMs >= 0.35);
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
  let backdropTapTarget: HTMLElement | null = null;
  let backdropTapX = 0;
  let backdropTapY = 0;
  let backdropTapMoved = false;
  let startX = 0;
  let startY = 0;
  let lastY = 0;
  let lastTime = 0;
  let velocityY = 0;
  let peakDownVelocity = 0;
  let dragging = false;
  let lockedOut = false;
  let suppressGhostClicksUntil = 0;
  let internalDismissing = false;

  const resetStyles = (sheet: HTMLElement, backdrop: HTMLElement | null) => {
    sheet.style.transition = "";
    sheet.style.transform = "";
    sheet.style.pointerEvents = "";
    delete sheet.dataset.dismissing;
    sheet.classList.remove("sheet-dragging");
    if (backdrop) {
      backdrop.style.transition = "";
      backdrop.style.opacity = "";
      backdrop.style.pointerEvents = "";
    }
  };

  const runInternal = (fn: () => void) => {
    internalDismissing = true;
    try {
      fn();
    } finally {
      internalDismissing = false;
    }
  };

  const dismissSheet = (sheet: HTMLElement, backdrop: HTMLElement | null) => {
    // Blur any focused input inside the sheet before unmounting it so iOS Safari
    // dismisses the software keyboard and fires focusout cleanly (keeps bottom nav visible).
    const active = document.activeElement;
    if (active instanceof HTMLElement && sheet.contains(active)) {
      active.blur();
    }
    document.documentElement.classList.remove("mobile-editing-open");
    const tryFallbackClose = () => {
      if (!sheet.isConnected) return;
      runInternal(() => {
        const closeBtn = sheet.querySelector(
          ".qc-close-btn, .studio-mobile-close-btn, .modal-head .icon-btn, button[aria-label='Close'], button[title*='Close']",
        ) as HTMLElement | null;
        if (closeBtn) {
          closeBtn.click();
          return;
        }
        // Popovers without a backdrop sibling close on outside pointerdown or Escape.
        document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      // Only restore visibility if a modal intentionally stayed mounted (e.g. unsaved-changes confirm).
      window.setTimeout(() => {
        if (sheet.isConnected) resetStyles(sheet, backdrop);
      }, 120);
    };

    // Prefer clicking the backdrop (closest parent or preceding sibling) so the
    // component's exact onClose handler runs cleanly; fall back to close button / pointerdown / Escape.
    if (backdrop && backdrop.isConnected) {
      runInternal(() => backdrop.click());
      window.requestAnimationFrame(tryFallbackClose);
      return;
    }
    const prev = sheet.previousElementSibling;
    if (prev instanceof HTMLElement && prev.matches(SHEET_BACKDROP_SELECTOR)) {
      runInternal(() => prev.click());
      window.requestAnimationFrame(tryFallbackClose);
      return;
    }
    tryFallbackClose();
  };

  // Swallow stray mobile ghost clicks right after a swipe-down dismiss so lifting the
  // finger cannot accidentally re-tap the collection card underneath and reopen the peek!
  const onCaptureClick = (e: MouseEvent) => {
    if (internalDismissing) return;
    if (performance.now() < suppressGhostClicksUntil) {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
    }
  };

  const onTouchStart = (e: TouchEvent) => {
    if (!isMobile() || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (!target) return;

    // Track direct taps on any modal/sheet backdrop so iOS keyboard collapse
    // shifting the viewport mid-tap can never swallow backdrop-to-close!
    if (target.matches(SHEET_BACKDROP_SELECTOR)) {
      backdropTapTarget = target;
      backdropTapX = e.touches[0].clientX;
      backdropTapY = e.touches[0].clientY;
      backdropTapMoved = false;
      return;
    }
    backdropTapTarget = null;

    const sheet = target.closest(MOBILE_SHEET_SELECTOR) as HTMLElement | null;
    if (!sheet || sheet.classList.contains("studio-modal") || sheet.dataset.dismissing === "1") return;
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
    peakDownVelocity = 0;
    dragging = false;
    lockedOut = false;
  };

  const onTouchMove = (e: TouchEvent) => {
    if (backdropTapTarget && e.touches.length === 1) {
      const t = e.touches[0];
      if (Math.hypot(t.clientX - backdropTapX, t.clientY - backdropTapY) > 12) {
        backdropTapMoved = true;
      }
      return;
    }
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
      const instVy = (t.clientY - lastY) / dt;
      // Smooth velocity + retain recent downward flick peak so lifting the thumb
      // off the screen (0px or -1px last sample) doesn't zero out a clear downward swipe.
      velocityY = velocityY * 0.45 + instVy * 0.55;
      if (instVy > 0) {
        peakDownVelocity = Math.max(peakDownVelocity * 0.85, instVy);
      } else if (t.clientY < lastY - 4) {
        peakDownVelocity *= 0.4;
      }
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
    const vy = Math.max(velocityY, peakDownVelocity);
    activeSheet = null;
    activeBackdrop = null;
    dragging = false;
    lockedOut = false;

    if (!sheet || !wasDragging) return;
    const h = Math.max(240, sheet.getBoundingClientRect().height);

    if (!cancelled && shouldDismissSheet(dy, vy, h)) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && sheet.contains(active)) {
        active.blur();
      }
      sheet.dataset.dismissing = "1";
      sheet.style.pointerEvents = "none";
      sheet.style.transition = "transform 165ms cubic-bezier(0.32, 0.72, 0, 1)";
      sheet.style.transform = `translate3d(0, ${Math.round(h + 24)}px, 0)`;
      if (backdrop) {
        backdrop.style.pointerEvents = "none";
        backdrop.style.transition = "opacity 150ms ease-out";
        backdrop.style.opacity = "0";
      }
      // Block any ghost click on underlying cards while the sheet slides out and unmounts.
      suppressGhostClicksUntil = performance.now() + 450;
      // Keep the sheet off-screen while dismissSheet unmounts it (never resetStyles before unmount!).
      window.setTimeout(() => {
        dismissSheet(sheet, backdrop);
      }, 160);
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

  const onTouchEnd = () => {
    if (backdropTapTarget) {
      const bd = backdropTapTarget;
      const moved = backdropTapMoved;
      backdropTapTarget = null;
      backdropTapMoved = false;
      if (!moved && bd.isConnected) {
        const active = document.activeElement;
        if (active instanceof HTMLElement && bd.contains(active)) active.blur();
        document.documentElement.classList.remove("mobile-editing-open");
        // Let the native click run first; if iOS swallowed it due to keyboard reflow, close cleanly.
        window.setTimeout(() => {
          if (bd.isConnected) bd.click();
        }, 40);
      }
      return;
    }
    finishDrag(false);
  };
  const onTouchCancel = () => {
    backdropTapTarget = null;
    backdropTapMoved = false;
    finishDrag(true);
  };

  document.addEventListener("touchstart", onTouchStart, { passive: true });
  document.addEventListener("touchmove", onTouchMove, { passive: false });
  document.addEventListener("touchend", onTouchEnd, { passive: true });
  document.addEventListener("touchcancel", onTouchCancel, { passive: true });
  document.addEventListener("click", onCaptureClick, true);

  return () => {
    document.removeEventListener("touchstart", onTouchStart);
    document.removeEventListener("touchmove", onTouchMove);
    document.removeEventListener("touchend", onTouchEnd);
    document.removeEventListener("touchcancel", onTouchCancel);
    document.removeEventListener("click", onCaptureClick, true);
  };
}

const LONG_PRESS_TARGET_SELECTOR = [
  ".tree-item",
  ".list-row",
  ".base-card",
  ".board-card",
  "table.data-table tbody tr",
].join(", ");

const SWIPE_ROW_SELECTOR = ".list-row, .base-card";

/**
 * Enables native iOS-style long-press (450ms) to open the bottom action sheet on
 * sidebar pages and collection rows/cards, plus swipe-left on List/Card rows.
 */
export function attachMobileRowGestures(isMobile: () => boolean): () => void {
  if (typeof document === "undefined") return () => {};

  let timer: number | undefined;
  let targetEl: HTMLElement | null = null;
  let startX = 0;
  let startY = 0;
  let longPressFired = false;

  const clearTimer = () => {
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timer = undefined;
    }
  };

  const dispatchContextMenu = (el: HTMLElement, x: number, y: number) => {
    try {
      navigator.vibrate?.(12);
    } catch {
      // ignore
    }
    el.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        button: 2,
      }),
    );
  };

  const onTouchStart = (e: TouchEvent) => {
    clearTimer();
    longPressFired = false;
    targetEl = null;
    if (!isMobile() || e.touches.length !== 1) return;
    const raw = e.target as HTMLElement | null;
    if (!raw || raw.closest("input, textarea, select, button, .cm-editor")) return;
    const row = raw.closest(LONG_PRESS_TARGET_SELECTOR) as HTMLElement | null;
    if (!row) return;
    const t = e.touches[0];
    targetEl = row;
    startX = t.clientX;
    startY = t.clientY;
    timer = window.setTimeout(() => {
      timer = undefined;
      if (!targetEl) return;
      longPressFired = true;
      dispatchContextMenu(targetEl, startX, startY);
    }, 440);
  };

  const onTouchMove = (e: TouchEvent) => {
    if (!targetEl || e.touches.length !== 1) {
      clearTimer();
      return;
    }
    const t = e.touches[0];
    if (Math.hypot(t.clientX - startX, t.clientY - startY) > 10) {
      clearTimer();
    }
  };

  const onTouchEnd = (e: TouchEvent) => {
    clearTimer();
    const row = targetEl;
    targetEl = null;
    if (!row || longPressFired || e.changedTouches.length !== 1) return;
    if (!row.matches(SWIPE_ROW_SELECTOR)) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    if (dx < -64 && Math.abs(dy) < 28) {
      longPressFired = true;
      dispatchContextMenu(row, t.clientX, t.clientY);
    }
  };

  const onClickCapture = (e: MouseEvent) => {
    if (!longPressFired) return;
    longPressFired = false;
    e.preventDefault();
    e.stopPropagation();
  };

  document.addEventListener("touchstart", onTouchStart, { passive: true });
  document.addEventListener("touchmove", onTouchMove, { passive: true });
  document.addEventListener("touchend", onTouchEnd, { passive: true });
  document.addEventListener("touchcancel", clearTimer, { passive: true });
  document.addEventListener("click", onClickCapture, true);

  return () => {
    clearTimer();
    document.removeEventListener("touchstart", onTouchStart);
    document.removeEventListener("touchmove", onTouchMove);
    document.removeEventListener("touchend", onTouchEnd);
    document.removeEventListener("touchcancel", clearTimer);
    document.removeEventListener("click", onClickCapture, true);
  };
}
