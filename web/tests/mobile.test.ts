import { describe, expect, test } from "bun:test";
import {
  enqueueOfflineCapture,
  loadOfflineCaptures,
  OFFLINE_CAPTURE_STORAGE_KEY,
  saveOfflineCaptures,
  shouldSuspendVimForTouch,
} from "../src/app/mobile";
import {
  computeRubberBandPull,
  shouldDismissSheet,
  shouldSettleDrawerOpen,
} from "../src/app/mobileGestures";
import { snapshotKeyFor } from "../src/app/vaultSnapshotCache";

describe("mobile PWA helpers", () => {
  test("Vim mode suspends only on touch-only devices without a fine pointer", () => {
    expect(shouldSuspendVimForTouch(true, true, false)).toBe(true); // iPhone / Android phone
    expect(shouldSuspendVimForTouch(true, false, true)).toBe(false); // Desktop
    expect(shouldSuspendVimForTouch(true, true, true)).toBe(false); // Tablet with trackpad / mouse
    expect(shouldSuspendVimForTouch(false, true, false)).toBe(false); // Vim already off
  });

  test("offline capture queue persists and clears cleanly", () => {
    const store = new Map<string, string>();
    const origDesc = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      writable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
      },
    });
    try {
      expect(loadOfflineCaptures()).toEqual([]);
      const q1 = enqueueOfflineCapture({
        title: "Subway thought",
        body_md: "Remember milk",
        view: "text",
        containerId: null,
        collectionBlockId: null,
        props: {},
      });
      expect(q1.length).toBe(1);
      expect(q1[0].title).toBe("Subway thought");
      expect(loadOfflineCaptures().length).toBe(1);
      saveOfflineCaptures([]);
      expect(store.has(OFFLINE_CAPTURE_STORAGE_KEY)).toBe(false);
    } finally {
      if (origDesc) Object.defineProperty(globalThis, "localStorage", origDesc);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  test("mobile gesture physics: rubber-band pull, sheet dismiss, and drawer settle", () => {
    expect(computeRubberBandPull(0)).toBe(0);
    expect(computeRubberBandPull(120)).toBeGreaterThan(45);
    expect(computeRubberBandPull(120)).toBeLessThan(112);

    expect(shouldDismissSheet(120, 0.1, 400)).toBe(true); // past distance threshold
    expect(shouldDismissSheet(45, 0.7, 400)).toBe(true); // quick downward flick
    expect(shouldDismissSheet(30, 0.1, 400)).toBe(false); // short gentle drag springs back

    expect(shouldSettleDrawerOpen(false, 100, 0.1, 280)).toBe(true); // dragged > 30% open
    expect(shouldSettleDrawerOpen(false, 40, 0.6, 280)).toBe(true); // quick flick open
    expect(shouldSettleDrawerOpen(false, 30, 0.05, 280)).toBe(false); // spring shut
    expect(shouldSettleDrawerOpen(true, -100, -0.1, 280)).toBe(false); // dragged closed
    expect(shouldSettleDrawerOpen(true, -20, -0.05, 280)).toBe(true); // stays open

    expect(snapshotKeyFor("https://example.ts.net", 1)).toBe("https://example.ts.net::1");
    expect(snapshotKeyFor("https://example.ts.net")).toBe("https://example.ts.net::default");
  });
});
