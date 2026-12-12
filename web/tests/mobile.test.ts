import { describe, expect, test } from "bun:test";
import {
  enqueueOfflineCapture,
  loadOfflineCaptures,
  OFFLINE_CAPTURE_STORAGE_KEY,
  saveOfflineCaptures,
  shouldSuspendVimForTouch,
} from "../src/app/mobile";

describe("mobile PWA helpers", () => {
  test("Vim mode suspends only on touch-only devices without a fine pointer", () => {
    expect(shouldSuspendVimForTouch(true, true, false)).toBe(true); // iPhone / Android phone
    expect(shouldSuspendVimForTouch(true, false, true)).toBe(false); // Desktop
    expect(shouldSuspendVimForTouch(true, true, true)).toBe(false); // Tablet with trackpad / mouse
    expect(shouldSuspendVimForTouch(false, true, false)).toBe(false); // Vim already off
  });

  test("offline capture queue persists and clears cleanly", () => {
    const store = new Map<string, string>();
    const orig = globalThis.localStorage;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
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
      Object.defineProperty(globalThis, "localStorage", { configurable: true, value: orig });
    }
  });
});
