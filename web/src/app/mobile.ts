// Mobile PWA helpers: viewport/touch detection, iOS keyboard viewport tracking,
// online/offline status, and an offline Quick Capture queue that flushes on reconnect.

import { createSignal, onSettled } from "solid-js";
import type { PropValue } from "../api";
import type { PageView } from "../pageView";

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

    // Track iOS/Android software keyboard height so touch toolbars dock cleanly above it.
    const vv = window.visualViewport;
    const syncKeyboardInset = () => {
      if (!vv) return;
      const kb = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      document.documentElement.style.setProperty("--kb-inset", `${kb}px`);
      document.documentElement.classList.toggle("mobile-kb-open", kb > 100);
    };
    vv?.addEventListener("resize", syncKeyboardInset);
    vv?.addEventListener("scroll", syncKeyboardInset);

    return () => {
      mqNarrow.removeEventListener("change", syncMedia);
      mqCoarse.removeEventListener("change", syncMedia);
      mqFine.removeEventListener("change", syncMedia);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      vv?.removeEventListener("resize", syncKeyboardInset);
      vv?.removeEventListener("scroll", syncKeyboardInset);
      document.documentElement.style.removeProperty("--kb-inset");
      document.documentElement.classList.remove("mobile-kb-open");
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
