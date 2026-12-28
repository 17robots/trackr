import { afterEach, describe, expect, test } from "bun:test";
import { createMemo, createRoot, flush } from "solid-js";
import {
  computeSafePngExportSize,
  downloadCanvasPng,
  edgeCurveBetween,
  MAX_PNG_EXPORT_DIM,
  MAX_PNG_EXPORT_PIXELS,
  serializeCanvasDocument,
  type CanvasDocument,
} from "../src/canvasDiagram";
import {
  cacheRelayBlobObjectUrl,
  clearLocalRelayBlobCache,
  clearRelayBlobObjectUrls,
  MAX_RELAY_OBJECT_URLS,
  peekRelayBlobObjectUrl,
  putLocalRelayBlob,
  relayBlobUrl,
  resolveRelayBlobUrl,
  uncacheRelayBlobObjectUrl,
} from "../src/app/relayLocalStore";
import { createDiagramActions } from "../src/diagram/diagramActions";
import { createDiagramPointerHandlers, trackPointer } from "../src/diagram/diagramInput";
import { createDiagramState } from "../src/diagram/diagramState";

type AnyListener = (...args: any[]) => void;

function createMockWindow() {
  const listeners = new Map<string, Set<AnyListener>>();
  const rafQueue = new Map<number, FrameRequestCallback>();
  let nextRafId = 1;

  const win = {
    addEventListener(type: string, fn: AnyListener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: AnyListener) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type: string, ev: any) {
      for (const fn of Array.from(listeners.get(type) ?? [])) {
        fn(ev);
      }
    },
    listenerCount(type: string): number {
      return listeners.get(type)?.size ?? 0;
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    requestAnimationFrame(cb: FrameRequestCallback): number {
      const id = nextRafId++;
      rafQueue.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id: number): void {
      rafQueue.delete(id);
    },
    flushRaf(): number {
      const entries = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of entries) cb(16);
      return entries.length;
    },
    pendingRafCount(): number {
      return rafQueue.size;
    },
  };
  return win;
}

describe("Diagram, Canvas Export & Relay Local Store Perf / Leak Fixes", () => {
  const savedDescriptors = new Map<string, PropertyDescriptor | undefined>();
  const origCreateObjectURL = URL.createObjectURL;
  const origRevokeObjectURL = URL.revokeObjectURL;

  function stubGlobal(key: string, value: unknown) {
    if (!savedDescriptors.has(key)) {
      savedDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    }
    Object.defineProperty(globalThis, key, {
      value,
      writable: true,
      configurable: true,
    });
  }

  afterEach(() => {
    clearLocalRelayBlobCache();
    for (const [key, desc] of savedDescriptors.entries()) {
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        delete (globalThis as any)[key];
      }
    }
    savedDescriptors.clear();
    URL.createObjectURL = origCreateObjectURL;
    URL.revokeObjectURL = origRevokeObjectURL;
  });

  describe("relayLocalStore blob URL lifecycle & revocation", () => {
    test("revokes store-owned blob URLs on overwrite, LRU eviction, uncache, and clear without revoking active, shared, or externally-owned URLs", async () => {
      const revoked: string[] = [];
      let seq = 0;
      URL.createObjectURL = (() => `blob:https://app/resolved-${++seq}`) as typeof URL.createObjectURL;
      URL.revokeObjectURL = ((url: string) => {
        revoked.push(url);
      }) as typeof URL.revokeObjectURL;

      clearRelayBlobObjectUrls();
      revoked.length = 0;

      // 0. Real resolveRelayBlobUrl creates a store-owned blob URL and revokes it on uncache
      await putLocalRelayBlob("v0", "blob-hash", new Uint8Array([1, 2, 3, 4]));
      const resolvedUrl = await resolveRelayBlobUrl(relayBlobUrl("v0", "blob-hash"), "image/png");
      expect(resolvedUrl).toBe("blob:https://app/resolved-1");
      expect(revoked).toEqual([]);
      uncacheRelayBlobObjectUrl("v0", "blob-hash");
      expect(revoked).toEqual(["blob:https://app/resolved-1"]);

      // 1. Overwriting with the exact same URL refreshes LRU without revoking
      revoked.length = 0;
      cacheRelayBlobObjectUrl("v1", "h1", "blob:https://app/1", true);
      cacheRelayBlobObjectUrl("v1", "h1", "blob:https://app/1", true);
      expect(revoked).toEqual([]);

      // 2. Overwriting with a different URL revokes the replaced owned blob: URL
      cacheRelayBlobObjectUrl("v1", "h1", "blob:https://app/2", true);
      expect(revoked).toEqual(["blob:https://app/1"]);
      expect(peekRelayBlobObjectUrl(relayBlobUrl("v1", "h1"))).toBe("blob:https://app/2");

      // 3. Shared URL across two keys is NOT revoked until the last reference is removed
      revoked.length = 0;
      cacheRelayBlobObjectUrl("v1", "h2", "blob:https://app/shared", true);
      cacheRelayBlobObjectUrl("v2", "h2", "blob:https://app/shared", true);
      uncacheRelayBlobObjectUrl("v1", "h2");
      expect(revoked).toEqual([]);
      uncacheRelayBlobObjectUrl("v2", "h2");
      expect(revoked).toEqual(["blob:https://app/shared"]);

      // 4. Non-blob URLs and externally-owned URLs (owned=false) are never revoked by the store
      revoked.length = 0;
      cacheRelayBlobObjectUrl("v1", "http-entry", "https://example.com/a.png", true);
      cacheRelayBlobObjectUrl("v1", "ext-entry", "blob:https://app/external", false);
      uncacheRelayBlobObjectUrl("v1", "http-entry");
      uncacheRelayBlobObjectUrl("v1", "ext-entry");
      expect(revoked).toEqual([]);

      // 5. Vault-wide uncache revokes only that vault's owned blob URLs
      revoked.length = 0;
      cacheRelayBlobObjectUrl("vA", "a1", "blob:https://app/a1", true);
      cacheRelayBlobObjectUrl("vA", "a2", "blob:https://app/a2", true);
      cacheRelayBlobObjectUrl("vB", "b1", "blob:https://app/b1", true);
      uncacheRelayBlobObjectUrl("vA");
      expect(revoked.sort()).toEqual(["blob:https://app/a1", "blob:https://app/a2"]);
      expect(peekRelayBlobObjectUrl(relayBlobUrl("vB", "b1"))).toBe("blob:https://app/b1");

      // 6. Clear revokes all remaining owned entries
      revoked.length = 0;
      clearLocalRelayBlobCache();
      expect(revoked).toContain("blob:https://app/b1");
      expect(revoked).toContain("blob:https://app/2");

      // 7. LRU eviction past MAX_RELAY_OBJECT_URLS revokes oldest evicted owned blob URLs
      revoked.length = 0;
      for (let i = 0; i < MAX_RELAY_OBJECT_URLS + 5; i++) {
        cacheRelayBlobObjectUrl("vLru", `h${i}`, `blob:https://app/lru-${i}`, true);
      }
      expect(revoked).toEqual([
        "blob:https://app/lru-0",
        "blob:https://app/lru-1",
        "blob:https://app/lru-2",
        "blob:https://app/lru-3",
        "blob:https://app/lru-4",
      ]);
    });
  });

  describe("canvasDiagram PNG export cap & bitmap release", () => {
    test("computeSafePngExportSize preserves 2x for normal diagrams and clamps huge diagrams", () => {
      const normal = computeSafePngExportSize(1200, 800, 2);
      expect(normal.width).toBe(2400);
      expect(normal.height).toBe(1600);
      expect(normal.scale).toBe(2);

      const huge = computeSafePngExportSize(8000, 6000, 2);
      expect(huge.width).toBe(MAX_PNG_EXPORT_DIM);
      expect(huge.height).toBe(3072);
      expect(huge.width * huge.height).toBeLessThanOrEqual(MAX_PNG_EXPORT_PIXELS);

      const ultraSquare = computeSafePngExportSize(10000, 10000, 2);
      expect(ultraSquare.width).toBeLessThanOrEqual(MAX_PNG_EXPORT_DIM);
      expect(ultraSquare.height).toBeLessThanOrEqual(MAX_PNG_EXPORT_DIM);
      expect(ultraSquare.width * ultraSquare.height).toBeLessThanOrEqual(MAX_PNG_EXPORT_PIXELS);
    });

    test("downloadCanvasPng caps offscreen canvas size and zeroes width/height after toBlob", () => {
      const createdCanvases: Array<{
        width: number;
        height: number;
        peakWidth: number;
        peakHeight: number;
        drawArgs: any[];
      }> = [];
      const revokedUrls: string[] = [];
      let blobCounter = 0;
      let pendingToBlobCb: ((b: Blob | null) => void) | null = null;

      URL.createObjectURL = (() => `blob:test/${++blobCounter}`) as typeof URL.createObjectURL;
      URL.revokeObjectURL = ((u: string) => {
        revokedUrls.push(u);
      }) as typeof URL.revokeObjectURL;

      stubGlobal("document", {
        body: { appendChild() {} },
        createElement(tag: string) {
          if (tag === "canvas") {
            let w = 0;
            let h = 0;
            const rec = { width: 0, height: 0, peakWidth: 0, peakHeight: 0, drawArgs: [] as any[] };
            createdCanvases.push(rec);
            return {
              get width() {
                return w;
              },
              set width(val: number) {
                w = val;
                rec.width = val;
                if (val > rec.peakWidth) rec.peakWidth = val;
              },
              get height() {
                return h;
              },
              set height(val: number) {
                h = val;
                rec.height = val;
                if (val > rec.peakHeight) rec.peakHeight = val;
              },
              getContext() {
                return {
                  drawImage(...args: any[]) {
                    rec.drawArgs = args;
                  },
                };
              },
              toBlob(cb: (b: Blob | null) => void) {
                pendingToBlobCb = cb;
              },
            };
          }
          return {
            href: "",
            download: "",
            click() {},
            remove() {},
          };
        },
      });

      let lastImg: any = null;
      stubGlobal(
        "Image",
        class MockImage {
          width = 9000;
          height = 4500;
          naturalWidth = 9000;
          naturalHeight = 4500;
          onload: (() => void) | null = null;
          onerror: (() => void) | null = null;
          set src(_v: string) {
            lastImg = this;
          }
        },
      );

      const doc: CanvasDocument = {
        nodes: [{ id: "n1", type: "text", text: "Hello", x: 0, y: 0, width: 200, height: 100 }],
        edges: [],
      };
      downloadCanvasPng("Giant Diagram", doc, "light");
      expect(lastImg).not.toBeNull();
      lastImg.onload();

      expect(createdCanvases.length).toBe(1);
      // Capped to 4096x2048 instead of 18000x9000
      expect(createdCanvases[0].peakWidth).toBe(MAX_PNG_EXPORT_DIM);
      expect(createdCanvases[0].peakHeight).toBe(2048);
      // Still non-zero until toBlob finishes encoding
      expect(createdCanvases[0].width).toBe(MAX_PNG_EXPORT_DIM);
      expect(pendingToBlobCb).not.toBeNull();

      // Complete toBlob -> canvas bitmap is zeroed and SVG object URL is revoked
      pendingToBlobCb!(new Blob(["png"], { type: "image/png" }));
      expect(createdCanvases[0].width).toBe(0);
      expect(createdCanvases[0].height).toBe(0);
      expect(revokedUrls).toContain("blob:test/1");
    });
  });

  describe("diagramInput trackPointer rAF coalescing, flush on pointerup, and unmount cleanup", () => {
    test("coalesces multiple pointermoves per animation frame and flushes final coordinates on pointerup", () => {
      const mockWin = createMockWindow();
      stubGlobal("window", mockWin);
      stubGlobal("requestAnimationFrame", mockWin.requestAnimationFrame);
      stubGlobal("cancelAnimationFrame", mockWin.cancelAnimationFrame);

      const moves: Array<[number, number]> = [];
      let ups = 0;
      const registry = new Set<() => void>();

      trackPointer(
        (ev) => moves.push([ev.clientX, ev.clientY]),
        () => {
          ups += 1;
        },
        1,
        registry,
      );

      expect(registry.size).toBe(1);
      expect(mockWin.listenerCount("pointermove")).toBe(1);
      expect(mockWin.listenerCount("pointerup")).toBe(1);
      expect(mockWin.listenerCount("pointercancel")).toBe(1);

      // 3 pointermoves in the same frame -> only 1 rAF scheduled, 0 calls yet
      mockWin.dispatch("pointermove", { pointerId: 1, clientX: 10, clientY: 20 });
      mockWin.dispatch("pointermove", { pointerId: 1, clientX: 30, clientY: 40 });
      mockWin.dispatch("pointermove", { pointerId: 1, clientX: 50, clientY: 60 });
      expect(moves).toEqual([]);
      expect(mockWin.pendingRafCount()).toBe(1);

      // Flush frame -> receives ONLY the latest coordinates
      mockWin.flushRaf();
      expect(moves).toEqual([[50, 60]]);

      // Another move immediately followed by pointerup BEFORE next rAF -> flushes exact coordinates before onUp
      mockWin.dispatch("pointermove", { pointerId: 1, clientX: 77, clientY: 88 });
      expect(moves).toEqual([[50, 60]]);
      mockWin.dispatch("pointerup", { pointerId: 1, clientX: 77, clientY: 88 });
      expect(moves).toEqual([
        [50, 60],
        [77, 88],
      ]);
      expect(ups).toBe(1);
      expect(registry.size).toBe(0);
      expect(mockWin.pendingRafCount()).toBe(0);
      expect(mockWin.listenerCount("pointermove")).toBe(0);
      expect(mockWin.listenerCount("pointerup")).toBe(0);
      expect(mockWin.listenerCount("pointercancel")).toBe(0);
    });

    test("disposing pointer handlers mid-drag removes window listeners and cancels pending rAF", () => {
      const mockWin = createMockWindow();
      stubGlobal("window", mockWin);
      stubGlobal("requestAnimationFrame", mockWin.requestAnimationFrame);
      stubGlobal("cancelAnimationFrame", mockWin.cancelAnimationFrame);

      const doc: CanvasDocument = {
        nodes: [{ id: "n1", type: "text", text: "Card", x: 100, y: 100, width: 200, height: 100 }],
        edges: [],
      };

      let rectReads = 0;
      let disposeRoot!: () => void;
      createRoot((dispose) => {
        disposeRoot = dispose;
        const state = createDiagramState({
          nodeId: () => 1,
          bodyMd: () => serializeCanvasDocument(doc),
          allNodes: () => [],
          onSaveBody: () => {},
        });
        const actions = createDiagramActions(state);
        const pointer = createDiagramPointerHandlers(state, actions);

        const fakeEl = {
          isConnected: true,
          focus() {},
          getBoundingClientRect() {
            rectReads += 1;
            return { left: 0, top: 0, width: 1000, height: 800, right: 1000, bottom: 800 } as DOMRect;
          },
        } as unknown as HTMLDivElement;

        state.attachViewport(fakeEl);
        rectReads = 0;

        pointer.handleNodePointerDown(doc.nodes[0], {
          button: 0,
          pointerId: 7,
          clientX: 120,
          clientY: 120,
          shiftKey: false,
          altKey: true,
          stopPropagation() {},
          preventDefault() {},
        } as unknown as PointerEvent);

        // One getBoundingClientRect on pointerdown
        expect(rectReads).toBe(1);
        expect(mockWin.listenerCount("pointermove")).toBe(1);

        // Multiple pointermoves reuse cached rect (0 extra getBoundingClientRect calls)
        mockWin.dispatch("pointermove", { pointerId: 7, clientX: 140, clientY: 150, altKey: true });
        mockWin.flushRaf();
        mockWin.dispatch("pointermove", { pointerId: 7, clientX: 160, clientY: 180, altKey: true });
        mockWin.flushRaf();
        expect(rectReads).toBe(1);

        // Queue another move and unmount mid-drag!
        mockWin.dispatch("pointermove", { pointerId: 7, clientX: 200, clientY: 220, altKey: true });
        expect(mockWin.pendingRafCount()).toBe(1);
      });

      disposeRoot();
      expect(mockWin.listenerCount("pointermove")).toBe(0);
      expect(mockWin.listenerCount("pointerup")).toBe(0);
      expect(mockWin.listenerCount("pointercancel")).toBe(0);
      expect(mockWin.pendingRafCount()).toBe(0);
    });
  });

  describe("diagramState attachViewport cleanup & scoped drag/resize reactivity", () => {
    test("attachViewport disconnects ResizeObserver and removes resize/scroll listeners on cleanup", () => {
      const mockWin = createMockWindow();
      stubGlobal("window", mockWin);

      let observedCount = 0;
      let disconnectedCount = 0;
      stubGlobal(
        "ResizeObserver",
        class MockResizeObserver {
          observe() {
            observedCount += 1;
          }
          disconnect() {
            disconnectedCount += 1;
          }
        },
      );

      let rectReads = 0;
      let disposeRoot!: () => void;
      createRoot((dispose) => {
        disposeRoot = dispose;
        const state = createDiagramState({
          nodeId: () => 1,
          bodyMd: () => serializeCanvasDocument({ nodes: [], edges: [] }),
          allNodes: () => [],
          onSaveBody: () => {},
        });
        const fakeEl = {
          isConnected: true,
          getBoundingClientRect() {
            rectReads += 1;
            return { left: 10, top: 20, width: 900, height: 600 } as DOMRect;
          },
        } as unknown as HTMLDivElement;

        state.attachViewport(fakeEl);
        expect(observedCount).toBe(1);
        expect(disconnectedCount).toBe(0);
        expect(mockWin.listenerCount("resize")).toBe(1);
        expect(mockWin.listenerCount("scroll")).toBe(1);

        // Subsequent screenToWorld uses cached rect
        const readsAfterAttach = rectReads;
        state.screenToWorld(100, 100);
        state.screenToWorld(200, 200);
        expect(rectReads).toBe(readsAfterAttach);

        // Scroll invalidates cached rect -> next screenToWorld refreshes once
        mockWin.dispatch("scroll", {});
        state.screenToWorld(300, 300);
        expect(rectReads).toBe(readsAfterAttach + 1);
      });

      disposeRoot();
      expect(disconnectedCount).toBe(1);
      expect(mockWin.listenerCount("resize")).toBe(0);
      expect(mockWin.listenerCount("scroll")).toBe(0);
    });

    test("dragging or resizing 1 card only triggers reactivity for that card and its incident edges", () => {
      const doc: CanvasDocument = {
        nodes: [
          { id: "n1", type: "text", text: "A", x: 0, y: 0, width: 160, height: 80 },
          { id: "n2", type: "text", text: "B", x: 300, y: 0, width: 160, height: 80 },
          { id: "n3", type: "text", text: "C", x: 0, y: 300, width: 160, height: 80 },
          { id: "n4", type: "text", text: "D", x: 300, y: 300, width: 160, height: 80 },
        ],
        edges: [
          { id: "e1", fromNode: "n1", fromSide: "right", toNode: "n2", toSide: "left" },
          { id: "e2", fromNode: "n3", fromSide: "right", toNode: "n4", toSide: "left" },
        ],
      };

      const cardRuns: Record<string, number> = { n1: 0, n2: 0, n3: 0, n4: 0 };
      const edgeRuns: Record<string, number> = { e1: 0, e2: 0 };

      const dispose = createRoot((d) => {
        const state = createDiagramState({
          nodeId: () => 1,
          bodyMd: () => serializeCanvasDocument(doc),
          allNodes: () => [],
          onSaveBody: () => {},
        });

        const cardMemos = doc.nodes.map((n) =>
          createMemo(() => {
            cardRuns[n.id] += 1;
            return { drag: state.nodeDragOffset(n.id), resize: state.nodeResizeBox(n.id) };
          }),
        );
        const edgeMemos = doc.edges.map((e) =>
          createMemo(() => {
            edgeRuns[e.id] += 1;
            const fn = state.liveNodeBox(state.nodeById().get(e.fromNode)!);
            const tn = state.liveNodeBox(state.nodeById().get(e.toNode)!);
            return edgeCurveBetween(e, fn, tn);
          }),
        );

        // Initial evaluation
        for (const m of cardMemos) m();
        for (const m of edgeMemos) m();
        expect(cardRuns).toEqual({ n1: 1, n2: 1, n3: 1, n4: 1 });
        expect(edgeRuns).toEqual({ e1: 1, e2: 1 });

        // Drag ONLY n1 for 3 animation frames
        for (let step = 1; step <= 3; step++) {
          state.setDragPreview({ offsets: new Map([["n1", { dx: step * 10, dy: step * 5 }]]) });
          flush();
          for (const m of cardMemos) m();
          for (const m of edgeMemos) m();
        }

        // Only n1 and incident edge e1 recomputed; untouched cards and e2 stayed at 1!
        expect(cardRuns).toEqual({ n1: 4, n2: 1, n3: 1, n4: 1 });
        expect(edgeRuns).toEqual({ e1: 4, e2: 1 });

        // End drag -> only n1 and e1 clear
        state.setDragPreview(null);
        flush();
        for (const m of cardMemos) m();
        for (const m of edgeMemos) m();
        expect(cardRuns).toEqual({ n1: 5, n2: 1, n3: 1, n4: 1 });
        expect(edgeRuns).toEqual({ e1: 5, e2: 1 });

        // Resize ONLY n3 -> only n3 and e2 recompute; n1/n2/n4 and e1 stay unchanged
        state.setResizePreview({ nodeId: "n3", x: 0, y: 300, width: 220, height: 110 });
        flush();
        for (const m of cardMemos) m();
        for (const m of edgeMemos) m();
        expect(cardRuns).toEqual({ n1: 5, n2: 1, n3: 2, n4: 1 });
        expect(edgeRuns).toEqual({ e1: 5, e2: 2 });

        return d;
      });
      dispose();
    });
  });
});
