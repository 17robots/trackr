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

function collectScrollAncestors(el: HTMLElement): HTMLElement[] {
  const out: HTMLElement[] = [];
  let cur: HTMLElement | null = el.parentElement;
  while (cur && cur !== document.documentElement) {
    const oy = window.getComputedStyle(cur).overflowY;
    if (oy !== "visible") out.push(cur);
    cur = cur.parentElement;
  }
  return out;
}

function scrollEventAffects(ev: Event, el: HTMLElement): boolean {
  const target = ev.target;
  if (!target || target === document || target === window || target === document.documentElement) {
    return true;
  }
  return target instanceof Node && target.contains(el);
}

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

  const groupedItems = createMemo<GroupedTableItem[]>((prev) => {
    const groups = activeRowGroups?.() ?? null;
    if (!groups) return [];
    const next = flattenGroupedTableItems(groups, collapsedGroups?.() ?? {});
    if (!prev || prev.length === 0) return next;
    const prevGroups = new Map<string, Extract<GroupedTableItem, { kind: "group" }>>();
    const prevRows = new Map<number, Extract<GroupedTableItem, { kind: "row" }>>();
    for (let i = 0; i < prev.length; i++) {
      const it = prev[i];
      if (it.kind === "group") prevGroups.set(it.groupLabel, it);
      else prevRows.set(it.node.id, it);
    }
    for (let i = 0; i < next.length; i++) {
      const it = next[i];
      if (it.kind === "group") {
        const old = prevGroups.get(it.groupLabel);
        if (old && old.count === it.count && old.firstNode === it.firstNode) {
          next[i] = old;
        }
      } else {
        const old = prevRows.get(it.node.id);
        if (old && old.node === it.node) {
          next[i] = old;
        }
      }
    }
    return next;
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
      let scrollAncestors = collectScrollAncestors(tbl);
      let lastOffset = -1;
      let lastVh = -1;

      const measure = () => {
        if (disposed || !tbl.isConnected) return;
        let viewTop = 0;
        let viewBottom = window.innerHeight;
        for (let i = 0; i < scrollAncestors.length; i++) {
          const r = scrollAncestors[i].getBoundingClientRect();
          viewTop = Math.max(viewTop, r.top);
          viewBottom = Math.min(viewBottom, r.bottom);
        }
        const tRect = tbl.getBoundingClientRect();
        const headH = tbl.tHead ? tbl.tHead.getBoundingClientRect().height : 36;
        const offset = Math.max(0, Math.round(viewTop - (tRect.top + headH)));
        const vh = Math.max(240, Math.round(viewBottom - viewTop));
        if (offset !== lastOffset) {
          lastOffset = offset;
          setTableScrollTop(offset);
        }
        if (vh !== lastVh) {
          lastVh = vh;
          setTableViewportHeight(vh);
        }
      };

      const scheduleMeasure = () => {
        if (disposed || rafId) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          measure();
        });
      };

      const onScroll = (ev: Event) => {
        if (!scrollEventAffects(ev, tbl)) return;
        scheduleMeasure();
      };

      const onResize = () => {
        if (disposed || !tbl.isConnected) return;
        scrollAncestors = collectScrollAncestors(tbl);
        scheduleMeasure();
      };

      // Capture-phase scroll listener on document catches EVERY scrollable ancestor
      // (including portals / CodeMirror widgets mounted dynamically into scroll containers)
      document.addEventListener("scroll", onScroll, { passive: true, capture: true });
      window.addEventListener("resize", onResize, { passive: true });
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
        document.removeEventListener("scroll", onScroll, { capture: true });
        window.removeEventListener("resize", onResize);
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
      let scrollAncestors = collectScrollAncestors(target);
      let lastOffset = -1;
      let lastVh = -1;
      let lastW = -1;

      const measure = () => {
        if (disposed || !target.isConnected) return;
        let viewTop = 0;
        let viewBottom = window.innerHeight;
        for (let i = 0; i < scrollAncestors.length; i++) {
          const r = scrollAncestors[i].getBoundingClientRect();
          viewTop = Math.max(viewTop, r.top);
          viewBottom = Math.min(viewBottom, r.bottom);
        }
        const rect = target.getBoundingClientRect();
        const headH = deps.headerOffset ? deps.headerOffset(target) : 0;
        const offset = Math.max(0, Math.round(viewTop - (rect.top + headH)));
        const vh = Math.max(240, Math.round(viewBottom - viewTop));
        const w = Math.round(rect.width);
        if (offset !== lastOffset) {
          lastOffset = offset;
          setScrollTop(offset);
        }
        if (vh !== lastVh) {
          lastVh = vh;
          setViewportHeight(vh);
        }
        if (w > 0 && w !== lastW) {
          lastW = w;
          setContainerWidth(w);
        }
      };

      const scheduleMeasure = () => {
        if (disposed || rafId) return;
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          measure();
        });
      };

      const onScroll = (ev: Event) => {
        if (!scrollEventAffects(ev, target)) return;
        scheduleMeasure();
      };

      const onResize = () => {
        if (disposed || !target.isConnected) return;
        scrollAncestors = collectScrollAncestors(target);
        scheduleMeasure();
      };

      document.addEventListener("scroll", onScroll, { passive: true, capture: true });
      window.addEventListener("resize", onResize, { passive: true });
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
        document.removeEventListener("scroll", onScroll, { capture: true });
        window.removeEventListener("resize", onResize);
        ro?.disconnect();
      };
    },
  );

  return { setEl, scrollTop, viewportHeight, containerWidth };
}
