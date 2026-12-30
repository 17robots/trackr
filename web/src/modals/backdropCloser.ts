import { onSettled } from "solid-js";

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

const INTERACTIVE_SELECTOR =
  'button, a[href], input, textarea, select, [role="button"], [contenteditable="true"]';

export function isInteractiveElement(el: Element | null): boolean {
  if (!el || typeof (el as Element).closest !== "function") return false;
  return Boolean((el as Element).closest(INTERACTIVE_SELECTOR));
}

/**
 * ConfirmModal Enter-key rule: when focus is already on an interactive control
 * (e.g. Cancel, Close ×, or Confirm button), let native keyboard activation
 * handle Enter instead of blindly triggering onConfirm().
 */
export function shouldConfirmModalHandleEnter(
  target: Element | null,
  activeElement: Element | null,
): boolean {
  if (isInteractiveElement(target)) return false;
  if (isInteractiveElement(activeElement)) return false;
  return true;
}

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(", ");

export function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute("disabled")) return false;
    if (el.getAttribute("aria-hidden") === "true") return false;
    if (typeof window !== "undefined" && typeof window.getComputedStyle === "function") {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") return false;
    }
    return true;
  });
}

export function trapFocusKeydown(
  container: HTMLElement,
  e: KeyboardEvent,
  activeOverride?: HTMLElement | null,
): boolean {
  if (e.key !== "Tab") return false;
  const focusables = getFocusableElements(container);
  if (focusables.length === 0) {
    e.preventDefault();
    container.focus();
    return true;
  }
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  const active =
    activeOverride !== undefined
      ? activeOverride
      : ((typeof document !== "undefined" ? document.activeElement : null) as HTMLElement | null);
  if (e.shiftKey) {
    if (!active || active === first || !container.contains(active)) {
      e.preventDefault();
      last.focus();
      return true;
    }
  } else {
    if (!active || active === last || !container.contains(active)) {
      e.preventDefault();
      first.focus();
      return true;
    }
  }
  return false;
}

/**
 * Scroll `container` just enough to keep the matching active item visible,
 * without ever scrolling ancestor scroll containers or the window.
 */
export function scrollActiveItemIntoView(
  container: HTMLElement | null | undefined,
  selector = ".active",
) {
  if (!container) return;
  const active = container.querySelector(selector);
  if (!(active instanceof HTMLElement)) return;
  const cRect = container.getBoundingClientRect();
  const aRect = active.getBoundingClientRect();
  if (aRect.top < cRect.top) {
    container.scrollTop -= cRect.top - aRect.top + 4;
  } else if (aRect.bottom > cRect.bottom) {
    container.scrollTop += aRect.bottom - cRect.bottom + 4;
  }
}

/**
 * Accessible modal/dialog behavior:
 * - Saves the element focused before opening and restores focus on unmount.
 * - Moves initial focus into the dialog (preferred element, [autofocus], or first focusable).
 * - Traps Tab / Shift+Tab within the dialog while it is the topmost modal.
 * - Optionally closes on Escape when this dialog is the topmost modal.
 */
export function useDialogA11y(
  getDialog: () => HTMLElement | undefined,
  opts?: {
    initialFocus?: () => HTMLElement | undefined;
    restoreFocus?: boolean;
    onEscape?: () => void;
  },
) {
  onSettled(() => {
    const dialog = getDialog();
    if (!dialog) return;
    if (!dialog.hasAttribute("tabindex")) dialog.setAttribute("tabindex", "-1");
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const preferred = opts?.initialFocus?.();
    if (preferred && !preferred.hasAttribute("disabled")) {
      preferred.focus();
    } else if (!dialog.contains(document.activeElement)) {
      const auto = dialog.querySelector<HTMLElement>("[autofocus]:not([disabled])");
      if (auto) {
        auto.focus();
      } else {
        const focusables = getFocusableElements(dialog);
        (focusables[0] ?? dialog).focus();
      }
    }

    const isTopmostModal = () => {
      const modals = document.querySelectorAll('[aria-modal="true"]');
      return modals.length === 0 || modals[modals.length - 1] === dialog;
    };

    const onKeyDownCapture = (e: KeyboardEvent) => {
      if (e.key !== "Tab") return;
      if (!isTopmostModal()) return;
      trapFocusKeydown(dialog, e);
    };
    const onKeyDownBubble = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || !opts?.onEscape) return;
      if (!isTopmostModal()) return;
      e.preventDefault();
      e.stopPropagation();
      opts.onEscape();
    };
    document.addEventListener("keydown", onKeyDownCapture, true);
    if (opts?.onEscape) {
      document.addEventListener("keydown", onKeyDownBubble, false);
    }
    return () => {
      document.removeEventListener("keydown", onKeyDownCapture, true);
      if (opts?.onEscape) {
        document.removeEventListener("keydown", onKeyDownBubble, false);
      }
      if (opts?.restoreFocus !== false && previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus({ preventScroll: true });
      }
    };
  });
}
