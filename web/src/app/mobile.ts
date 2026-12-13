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
      if (!(el instanceof HTMLElement)) return false;
      if (el.isContentEditable || el.closest(".cm-editor, [contenteditable='true']")) return true;
      const tag = el.tagName;
      if (tag === "TEXTAREA") return true;
      if (tag === "INPUT") {
        const t = ((el as HTMLInputElement).type || "text").toLowerCase();
        return t !== "checkbox" && t !== "radio" && t !== "button" && t !== "submit" && t !== "range";
      }
      return false;
    };
    let blurTimer: number | undefined;
    const vv = window.visualViewport;
    let vvRaf = 0;
    const writeViewportVars = () => {
      vvRaf = 0;
      const h = vv ? vv.height : window.innerHeight;
      const top = vv ? vv.offsetTop : 0;
      const bottom = Math.round(top + h);
      const kb = Math.max(0, Math.round(window.innerHeight - h));
      document.documentElement.style.setProperty("--vv-top", `${Math.round(top)}px`);
      document.documentElement.style.setProperty("--vv-bottom", `${bottom}px`);
      document.documentElement.style.setProperty("--vv-height", `${Math.round(h)}px`);
      document.documentElement.style.setProperty("--kb-height", `${kb}px`);
      document.documentElement.classList.toggle("mobile-kb-open", kb > 120);
    };
    const scheduleViewportSync = () => {
      if (vvRaf) return;
      vvRaf = window.requestAnimationFrame(writeViewportVars);
    };
    writeViewportVars();

    let focusSyncT1: number | undefined;
    let focusSyncT2: number | undefined;
    const onFocusIn = (e: FocusEvent) => {
      if (blurTimer !== undefined) {
        window.clearTimeout(blurTimer);
        blurTimer = undefined;
      }
      if (isEditableTarget(e.target)) {
        document.documentElement.classList.add("mobile-editing-open");
        scheduleViewportSync();
        if (focusSyncT1 !== undefined) window.clearTimeout(focusSyncT1);
        if (focusSyncT2 !== undefined) window.clearTimeout(focusSyncT2);
        focusSyncT1 = window.setTimeout(writeViewportVars, 150);
        focusSyncT2 = window.setTimeout(writeViewportVars, 350);
      }
    };
    const onFocusOut = () => {
      if (blurTimer !== undefined) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        blurTimer = undefined;
        if (!isEditableTarget(document.activeElement)) {
          document.documentElement.classList.remove("mobile-editing-open");
          writeViewportVars();
        }
      }, 80);
    };
    document.addEventListener("focusin", onFocusIn, true);
    document.addEventListener("focusout", onFocusOut, true);
    vv?.addEventListener("resize", scheduleViewportSync);
    vv?.addEventListener("scroll", scheduleViewportSync);
    window.addEventListener("scroll", scheduleViewportSync, { passive: true });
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
      if (blurTimer !== undefined) window.clearTimeout(blurTimer);
      if (focusSyncT1 !== undefined) window.clearTimeout(focusSyncT1);
      if (focusSyncT2 !== undefined) window.clearTimeout(focusSyncT2);
      if (vvRaf) window.cancelAnimationFrame(vvRaf);
      vv?.removeEventListener("resize", scheduleViewportSync);
      vv?.removeEventListener("scroll", scheduleViewportSync);
      window.removeEventListener("scroll", scheduleViewportSync);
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
