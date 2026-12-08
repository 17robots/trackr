import { createEffect, createMemo, createSignal, type Accessor } from "solid-js";
import type { SavedBaseView, TrackrNode } from "../api";
import { shallowArrayEqual } from "../reactive";
import { VIRTUAL_TABLE_MIN_ROWS, virtualRowWindow, type VirtualRowWindow } from "./collectionHelpers";

// Row virtualization for long tables: while the table view shows more than
// VIRTUAL_TABLE_MIN_ROWS rows, track how much of the table its scrolling
// ancestors show and render only that window of rows.
export function createTableVirtualization(deps: {
  activeView: Accessor<SavedBaseView>;
  displayedNodes: Accessor<TrackrNode[]>;
  focusedNodeId: Accessor<number | null>;
}) {
  const { activeView, displayedNodes, focusedNodeId } = deps;
  const [tableEl, setTableEl] = createSignal<HTMLTableElement | null>(null);
  const [tableScrollTop, setTableScrollTop] = createSignal(0);
  const [tableViewportHeight, setTableViewportHeight] = createSignal(800);

  createEffect(
    () => ({
      virtual: activeView().type === "table" && displayedNodes().length > VIRTUAL_TABLE_MIN_ROWS,
      tbl: tableEl(),
    }),
    ({ virtual, tbl }) => {
      if (!virtual || !tbl) {
        setTableScrollTop(0);
        return;
      }

      let disposed = false;
      let rafId = 0;
      let initRaf = 0;
      let ro: ResizeObserver | null = null;

      const measure = () => {
        if (disposed || !tbl.isConnected) return;
        let viewTop = 0;
        let viewBottom = window.innerHeight;
        let cur: HTMLElement | null = tbl.parentElement;
        while (cur && cur !== document.documentElement) {
          const oy = window.getComputedStyle(cur).overflowY;
          if (oy !== "visible") {
            const r = cur.getBoundingClientRect();
            viewTop = Math.max(viewTop, r.top);
            viewBottom = Math.min(viewBottom, r.bottom);
          }
          cur = cur.parentElement;
        }
        const tRect = tbl.getBoundingClientRect();
        const headH = tbl.tHead ? tbl.tHead.getBoundingClientRect().height : 36;
        const offset = Math.max(0, viewTop - (tRect.top + headH));
        const vh = Math.max(240, viewBottom - viewTop);
        setTableScrollTop(offset);
        setTableViewportHeight(vh);
      };

      const scheduleMeasure = () => {
        if (disposed || rafId) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          measure();
        });
      };

      // Capture-phase scroll listener on document catches EVERY scrollable ancestor
      // (including portals / CodeMirror widgets mounted dynamically into scroll containers)
      document.addEventListener("scroll", scheduleMeasure, { passive: true, capture: true });
      window.addEventListener("resize", scheduleMeasure, { passive: true });
      if (typeof ResizeObserver !== "undefined") {
        ro = new ResizeObserver(scheduleMeasure);
        ro.observe(tbl);
      }

      measure();
      initRaf = window.requestAnimationFrame(measure);

      return () => {
        disposed = true;
        if (rafId) window.cancelAnimationFrame(rafId);
        if (initRaf) window.cancelAnimationFrame(initRaf);
        document.removeEventListener("scroll", scheduleMeasure, { capture: true });
        window.removeEventListener("resize", scheduleMeasure);
        ro?.disconnect();
      };
    },
  );

  const virtualTableWindow = createMemo(
    (): VirtualRowWindow => {
      const rows = displayedNodes();
      if (rows.length <= VIRTUAL_TABLE_MIN_ROWS) {
        return { items: rows, topPad: 0, bottomPad: 0 };
      }
      return virtualRowWindow(rows, tableViewportHeight(), tableScrollTop(), focusedNodeId());
    },
    {
      equals: (a, b) =>
        a.topPad === b.topPad &&
        a.bottomPad === b.bottomPad &&
        shallowArrayEqual(a.items, b.items),
    },
  );

  return { setTableEl, virtualTableWindow };
}
