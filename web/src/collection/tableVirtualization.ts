import { createEffect, createMemo, createSignal, type Accessor } from "solid-js";
import type { SavedBaseView, TrackrNode } from "../api";
import { shallowArrayEqual } from "../reactive";
import {
  flattenGroupedTableItems,
  VIRTUAL_TABLE_MIN_ROWS,
  virtualRowWindow,
  virtualSliceWindow,
  type GroupedTableItem,
  type VirtualRowWindow,
  type VirtualSliceWindow,
} from "./collectionHelpers";

// Row virtualization for long tables (both flat and grouped): while the table view
// shows >= VIRTUAL_TABLE_MIN_ROWS rows, track how much of the table its scrolling
// ancestors show and render only that window of rows.
export function createTableVirtualization(deps: {
  activeView: Accessor<SavedBaseView>;
  displayedNodes: Accessor<TrackrNode[]>;
  focusedNodeId: Accessor<number | null>;
  activeRowGroups?: Accessor<[string, TrackrNode[]][] | null>;
  collapsedGroups?: Accessor<Record<string, boolean>>;
}) {
  const { activeView, displayedNodes, focusedNodeId, activeRowGroups, collapsedGroups } = deps;
  const [tableEl, setTableEl] = createSignal<HTMLTableElement | null>(null);
  const [tableScrollTop, setTableScrollTop] = createSignal(0);
  const [tableViewportHeight, setTableViewportHeight] = createSignal(800);

  const groupedItems = createMemo((): GroupedTableItem[] => {
    const groups = activeRowGroups?.() ?? null;
    if (!groups) return [];
    return flattenGroupedTableItems(groups, collapsedGroups?.() ?? {});
  });

  createEffect(
    () => {
      const isTable = activeView().type === "table";
      const hasGroups = Boolean(activeRowGroups?.());
      const virtual =
        isTable &&
        (hasGroups
          ? groupedItems().length >= VIRTUAL_TABLE_MIN_ROWS
          : displayedNodes().length > VIRTUAL_TABLE_MIN_ROWS);
      return { virtual, tbl: tableEl() };
    },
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

  const virtualGroupedTableWindow = createMemo(
    (): VirtualSliceWindow<GroupedTableItem> => {
      const items = groupedItems();
      if (items.length < VIRTUAL_TABLE_MIN_ROWS) {
        return { items, topPad: 0, bottomPad: 0 };
      }
      const fid = focusedNodeId();
      const focusIdx =
        fid !== null ? items.findIndex((it) => it.kind === "row" && it.node.id === fid) : -1;
      return virtualSliceWindow(
        items,
        tableViewportHeight(),
        tableScrollTop(),
        focusIdx,
        VIRTUAL_TABLE_MIN_ROWS,
      );
    },
    {
      equals: (a, b) =>
        a.topPad === b.topPad &&
        a.bottomPad === b.bottomPad &&
        shallowArrayEqual(a.items, b.items),
    },
  );

  return { setTableEl, virtualTableWindow, virtualGroupedTableWindow };
}

/**
 * Reusable scroll/viewport window tracker for any scrollable container
 * (ListView, CardsView, TreeView, long BoardView columns).
 */
export function createElementScrollWindow(deps: {
  enabled: Accessor<boolean>;
  headerOffset?: (el: HTMLElement) => number;
}) {
  const [el, setEl] = createSignal<HTMLElement | null>(null);
  const [scrollTop, setScrollTop] = createSignal(0);
  const [viewportHeight, setViewportHeight] = createSignal(800);
  const [containerWidth, setContainerWidth] = createSignal(960);

  createEffect(
    () => ({ active: deps.enabled(), target: el() }),
    ({ active, target }) => {
      if (!active || !target) {
        setScrollTop(0);
        return;
      }

      let disposed = false;
      let rafId = 0;
      let initRaf = 0;
      let ro: ResizeObserver | null = null;

      const measure = () => {
        if (disposed || !target.isConnected) return;
        let viewTop = 0;
        let viewBottom = window.innerHeight;
        let cur: HTMLElement | null = target.parentElement;
        while (cur && cur !== document.documentElement) {
          const oy = window.getComputedStyle(cur).overflowY;
          if (oy !== "visible") {
            const r = cur.getBoundingClientRect();
            viewTop = Math.max(viewTop, r.top);
            viewBottom = Math.min(viewBottom, r.bottom);
          }
          cur = cur.parentElement;
        }
        const rect = target.getBoundingClientRect();
        const headH = deps.headerOffset ? deps.headerOffset(target) : 0;
        const offset = Math.max(0, viewTop - (rect.top + headH));
        const vh = Math.max(240, viewBottom - viewTop);
        setScrollTop(offset);
        setViewportHeight(vh);
        if (rect.width > 0) setContainerWidth(rect.width);
      };

      const scheduleMeasure = () => {
        if (disposed || rafId) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          measure();
        });
      };

      document.addEventListener("scroll", scheduleMeasure, { passive: true, capture: true });
      window.addEventListener("resize", scheduleMeasure, { passive: true });
      if (typeof ResizeObserver !== "undefined") {
        ro = new ResizeObserver(scheduleMeasure);
        ro.observe(target);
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

  return { setEl, scrollTop, viewportHeight, containerWidth };
}
