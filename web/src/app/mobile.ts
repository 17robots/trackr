// Mobile PWA helpers: viewport/touch detection, iOS keyboard viewport tracking,
// online/offline status, and an offline Quick Capture queue that flushes on reconnect.

import { createSignal, onSettled } from "solid-js";
import type { PropValue } from "../api";
import type { PageView } from "../pageView";
import { attachBottomSheetSwipeDismiss, attachMobileRowGestures } from "./mobileGestures";

export const MOBILE_BREAKPOINT_PX = 780;
export const OFFLINE_CAPTURE_STORAGE_KEY = "trackr.offlineCaptures.v1";

export interface OfflineCaptureItem {
  id: string;
  title: string;
  body_md: string;
  view: PageView | null;
  containerId: number | null;
  collectionBlockId: number | null;
  props: Record<string, PropValue>;
  models?: string[];
  templateId?: string | null;
  createdAt: number;
}

/** Pure check: touch-only devices (e.g. iPhone) shouldn't trap typing in Vim NORMAL mode. */
export function shouldSuspendVimForTouch(
  vimEnabled: boolean,
  coarsePointer: boolean,
  hasFinePointer: boolean,
): boolean {
  return vimEnabled && coarsePointer && !hasFinePointer;
}

export function isNarrowViewport(): boolean {
  if (typeof window === "undefined") return false;
  return window.innerWidth <= MOBILE_BREAKPOINT_PX;
}

export function isTouchOnlyDevice(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return (
    window.matchMedia("(pointer: coarse)").matches &&
    !window.matchMedia("(any-pointer: fine)").matches
  );
}

export function loadOfflineCaptures(): OfflineCaptureItem[] {
  try {
    const raw = localStorage.getItem(OFFLINE_CAPTURE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineCaptureItem[]) : [];
  } catch {
    return [];
  }
}

export function saveOfflineCaptures(items: OfflineCaptureItem[]) {
  try {
    if (items.length === 0) localStorage.removeItem(OFFLINE_CAPTURE_STORAGE_KEY);
    else localStorage.setItem(OFFLINE_CAPTURE_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore quota errors
  }
}

export function enqueueOfflineCapture(
  item: Omit<OfflineCaptureItem, "id" | "createdAt">,
): OfflineCaptureItem[] {
  const next: OfflineCaptureItem = {
    ...item,
    id: `oc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: Date.now(),
  };
  const updated = [...loadOfflineCaptures(), next];
  saveOfflineCaptures(updated);
  return updated;
}

export function createMobileEnv() {
  const [isMobile, setIsMobile] = createSignal(isNarrowViewport());
  const [touchOnly, setTouchOnly] = createSignal(isTouchOnlyDevice());
  const [isOnline, setIsOnline] = createSignal(
    typeof navigator === "undefined" ? true : navigator.onLine,
  );
  const [offlineQueue, setOfflineQueue] = createSignal<OfflineCaptureItem[]>(loadOfflineCaptures());

  function pushOfflineCapture(item: Omit<OfflineCaptureItem, "id" | "createdAt">) {
    setOfflineQueue(enqueueOfflineCapture(item));
  }

  function replaceOfflineQueue(items: OfflineCaptureItem[]) {
    saveOfflineCaptures(items);
    setOfflineQueue(items);
  }

  onSettled(() => {
    if (typeof window === "undefined") return;

    const mqNarrow = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT_PX}px)`);
    const mqCoarse = window.matchMedia("(pointer: coarse)");
    const mqFine = window.matchMedia("(any-pointer: fine)");

    const syncMedia = () => {
      setIsMobile(mqNarrow.matches);
      setTouchOnly(mqCoarse.matches && !mqFine.matches);
    };
    syncMedia();

    mqNarrow.addEventListener("change", syncMedia);
    mqCoarse.addEventListener("change", syncMedia);
    mqFine.addEventListener("change", syncMedia);

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);

    // Track software keyboard & text-editing focus on mobile so the bottom nav
    // hides cleanly (avoiding iOS Safari's fixed-bottom mid-screen float bug).
    const isEditableTarget = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement) || !el.isConnected) return false;
      if (el.isContentEditable || el.closest(".cm-editor, [contenteditable='true']")) return true;
      const tag = el.tagName;
      if (tag === "TEXTAREA") return true;
      if (tag === "INPUT") {
        const t = ((el as HTMLInputElement).type || "text").toLowerCase();
        return t !== "checkbox" && t !== "radio" && t !== "button" && t !== "submit" && t !== "range";
      }
      return false;
    };
    const syncEditingClass = () => {
      if (
        document.documentElement.classList.contains("mobile-editing-open") &&
        !isEditableTarget(document.activeElement)
      ) {
        document.documentElement.classList.remove("mobile-editing-open");
      }
    };
    let blurTimer: number | undefined;
    const vv = window.visualViewport;
    let vvRaf = 0;
    let lastTop = -1;
    let lastBottom = -1;
    let lastHeight = -1;
    let lastKb = -1;
    let lastKbOpen: boolean | null = null;
    const writeViewportVars = () => {
      vvRaf = 0;
      const h = Math.round(vv ? vv.height : window.innerHeight);
      const top = Math.round(vv ? vv.offsetTop : 0);
      const bottom = top + h;
      const kb = Math.max(0, Math.round(window.innerHeight - h));
      const kbOpen = kb > 120;
      const rootStyle = document.documentElement.style;
      // Only touch root CSS variables when values actually change so scroll/typing
      // never triggers redundant style recalculations or CodeMirror cursor re-measures.
      if (top !== lastTop) {
        lastTop = top;
        rootStyle.setProperty("--vv-top", `${top}px`);
      }
      if (bottom !== lastBottom) {
        lastBottom = bottom;
        rootStyle.setProperty("--vv-bottom", `${bottom}px`);
      }
      if (h !== lastHeight) {
        lastHeight = h;
        rootStyle.setProperty("--vv-height", `${h}px`);
      }
      if (kb !== lastKb) {
        lastKb = kb;
        rootStyle.setProperty("--kb-height", `${kb}px`);
      }
      if (kbOpen !== lastKbOpen) {
        lastKbOpen = kbOpen;
        document.documentElement.classList.toggle("mobile-kb-open", kbOpen);
      }
      // Removing a focused input from the DOM (e.g. swiping down Quick Capture or closing a modal)
      // does not fire focusout in WebKit/iOS Safari; always reconcile against activeElement.
      syncEditingClass();
    };
    const scheduleViewportSync = () => {
      if (vvRaf) return;
      vvRaf = window.requestAnimationFrame(writeViewportVars);
    };
    writeViewportVars();

    let focusSyncTimer: number | undefined;
    let focusSettleTimer: number | undefined;
    let blurSettleTimer: number | undefined;
    const clearFocusTimers = () => {
      if (focusSyncTimer !== undefined) {
        window.clearTimeout(focusSyncTimer);
        focusSyncTimer = undefined;
      }
      if (focusSettleTimer !== undefined) {
        window.clearTimeout(focusSettleTimer);
        focusSettleTimer = undefined;
      }
    };
    const clearBlurTimers = () => {
      if (blurTimer !== undefined) {
        window.clearTimeout(blurTimer);
        blurTimer = undefined;
      }
      if (blurSettleTimer !== undefined) {
        window.clearTimeout(blurSettleTimer);
        blurSettleTimer = undefined;
      }
    };
    const onFocusIn = (e: FocusEvent) => {
      clearBlurTimers();
      if (isEditableTarget(e.target)) {
        document.documentElement.classList.add("mobile-editing-open");
        scheduleViewportSync();
        clearFocusTimers();
        focusSyncTimer = window.setTimeout(writeViewportVars, 120);
        focusSettleTimer = window.setTimeout(writeViewportVars, 360);
      }
    };
    const onFocusOut = () => {
      clearFocusTimers();
      clearBlurTimers();
      blurTimer = window.setTimeout(() => {
        blurTimer = undefined;
        if (!isEditableTarget(document.activeElement)) {
          document.documentElement.classList.remove("mobile-editing-open");
          writeViewportVars();
        }
      }, 120);
      // iOS Safari's keyboard-dismiss animation finishes ~300ms after blur; re-read once settled.
      blurSettleTimer = window.setTimeout(() => {
        blurSettleTimer = undefined;
        writeViewportVars();
      }, 360);
    };
    // Reconcile after any click/touch/Escape that may unmount a modal containing a focused input
    // without firing focusout (prevents mobile-editing-open from staying stuck and hiding the bottom bar).
    const onPossibleUnmount = () => {
      if (!document.documentElement.classList.contains("mobile-editing-open")) return;
      window.requestAnimationFrame(() => {
        syncEditingClass();
        writeViewportVars();
      });
    };
    const onEscapeUnmount = (e: KeyboardEvent) => {
      if (e.key === "Escape") onPossibleUnmount();
    };
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    document.addEventListener("click", onPossibleUnmount, true);
    document.addEventListener("touchend", onPossibleUnmount, { capture: true, passive: true });
    document.addEventListener("keydown", onEscapeUnmount, true);
    vv?.addEventListener("resize", scheduleViewportSync);
    vv?.addEventListener("scroll", scheduleViewportSync);
    window.addEventListener("resize", scheduleViewportSync, { passive: true });
    const detachSheetSwipe = attachBottomSheetSwipeDismiss(isMobile);
    const detachRowGestures = attachMobileRowGestures(isMobile);

    return () => {
      detachSheetSwipe();
      detachRowGestures();
      mqNarrow.removeEventListener("change", syncMedia);
      mqCoarse.removeEventListener("change", syncMedia);
      mqFine.removeEventListener("change", syncMedia);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("focusin", onFocusIn, true);
      document.removeEventListener("focusout", onFocusOut, true);
      document.removeEventListener("click", onPossibleUnmount, true);
      document.removeEventListener("touchend", onPossibleUnmount, true);
      document.removeEventListener("keydown", onEscapeUnmount, true);
      clearBlurTimers();
      clearFocusTimers();
      if (vvRaf) window.cancelAnimationFrame(vvRaf);
      vv?.removeEventListener("resize", scheduleViewportSync);
      vv?.removeEventListener("scroll", scheduleViewportSync);
      window.removeEventListener("resize", scheduleViewportSync);
      document.documentElement.style.removeProperty("--vv-top");
      document.documentElement.style.removeProperty("--vv-bottom");
      document.documentElement.style.removeProperty("--vv-height");
      document.documentElement.style.removeProperty("--kb-height");
      document.documentElement.classList.remove("mobile-kb-open");
      document.documentElement.classList.remove("mobile-editing-open");
    };
  });

  return {
    isMobile,
    touchOnly,
    isOnline,
    offlineQueue,
    pushOfflineCapture,
    replaceOfflineQueue,
  };
}
