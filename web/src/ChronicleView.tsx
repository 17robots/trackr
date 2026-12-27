import "./styles/03-collections-chronicle.css";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
  type Element as SolidElement,
} from "solid-js";
import {
  displayWikilinkLabel,
  type ChronicleOrientation,
  type ChronicleScale,
  type NotionColor,
  type TrackrNode,
} from "./api";
import { leaveCollectionEdge } from "./collection/viewKeys";
import {
  extractChronicleExcerpt,
  findNearestCluster,
  layoutChronicleViewport,
  prepareChronicleData,
  type ChronicleCluster,
  type ChronicleItem,
  type ChronicleLayout,
  type ChronicleTick,
  type PreparedChronicleData,
} from "./chronicleEngine";
import { shallowArrayEqual } from "./reactive";
import { getNodeBodyFetcher } from "./reportStudio/evaluate";
import { matchChronicleSearchItems, resolveNodeWithHydratedBody } from "./chronicleHydration";

export { matchChronicleSearchItems, resolveNodeWithHydratedBody };

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 25;
const WINDOW_OVERSCAN_PX = 480;
const WINDOW_RECENTER_THRESHOLD_PX = 180;

const ERA_PALETTE = [
  "#3b82f6",
  "#10b981",
  "#f59e0b",
  "#a855f7",
  "#ec4899",
  "#06b6d4",
  "#f97316",
  "#84cc16",
];

const NOTION_COLOR_HEX: Record<NotionColor, string> = {
  gray: "#8b929e",
  brown: "#b48361",
  orange: "#f97316",
  yellow: "#eab308",
  green: "#10b981",
  blue: "#3b82f6",
  purple: "#a855f7",
  pink: "#ec4899",
  red: "#ef4444",
};

function isTextInput(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

export interface ChronicleViewProps {
  nodes: TrackrNode[];
  /** Axis property name (date, number, historical year, or fantasy era string). */
  dateField?: string;
  /** Optional separate display label field (e.g. fantasy date string while sorting by numeric Year). */
  labelField?: string;
  /** Optional Era / group property name for documentary era bands & accent colors. */
  eraField?: string;
  /** Optional summary / description property name (falls back to page body_md). */
  summaryField?: string;
  /** Currently visible columns from the collection's Properties popover. */
  visibleCols: string[];
  /** Color map for eraField options if backed by a select model field. */
  eraColors?: Record<string, NotionColor>;
  /** Saved view orientation ("horizontal" | "vertical"). Mobile defaults to vertical automatically unless explicitly set. */
  orientation?: ChronicleOrientation;
  /** Saved spacing scale ("proportional" | "even"). */
  scale: ChronicleScale;
  /** Whether to show body/summary excerpt on spotlight card. */
  showExcerpt: boolean;
  /** Optional custom value accessor for computed/formula/built-in fields. */
  readField?: (node: TrackrNode, field: string) => unknown;
  /** Render a live property chip/cell inside the spotlight card. */
  renderPropCell?: (node: TrackrNode, col: string) => SolidElement;
  /** Render a compact badge for inactive preview. */
  renderPropBadge?: (node: TrackrNode, col: string) => SolidElement;
  onOpenNode: (node: TrackrNode) => void;
  onDeleteNode?: (node: TrackrNode) => void;
  onQuickCreate?: (title: string) => Promise<void>;
  onFetchNodeBodies?: (ids: readonly number[]) => Promise<Map<number, string>>;
  addLabel?: string;
  keyboardActive?: boolean;
  resetTick?: number;
  onExitUp?: () => void;
  onExitDown?: () => void;
}

export function ChronicleView(props: ChronicleViewProps) {
  let rootRef: HTMLDivElement | undefined;
  let stageRef: HTMLDivElement | undefined;
  let scrollerRef: HTMLDivElement | undefined;
  let searchInputRef: HTMLInputElement | undefined;
  let quickCreateInputRef: HTMLInputElement | undefined;

  const [viewportWidth, setViewportWidth] = createSignal(720);
  const [viewportHeight, setViewportHeight] = createSignal(480);

  // Mobile defaults cleanly to vertical unless the view explicitly sets horizontal
  const effectiveOrientation = createMemo<ChronicleOrientation>(() => {
    if (props.orientation) return props.orientation;
    return viewportWidth() <= 640 ? "vertical" : "horizontal";
  });

  const isHorizontal = () => effectiveOrientation() === "horizontal";

  // Diagram-style continuous zoom (0.15x .. 25x)
  const [zoom, setZoom] = createSignal(1);
  // Windowed scroll anchor (updates coarsely every >= 180px so virtualization stays cheap)
  const [windowAnchorPx, setWindowAnchorPx] = createSignal(0);
  // Active spotlighted single event (or currently tracked event)
  const [focusedNodeId, setFocusedNodeId] = createSignal<number | null>(null);
  // When a minimized stack is explicitly expanded/selected (by click, search, or stepping)
  const [expandedStackNodeId, setExpandedStackNodeId] = createSignal<number | null>(null);
  // Stack dropdown popover open for a cluster id
  const [openStackPickerId, setOpenStackPickerId] = createSignal<string | null>(null);
  // Inline jump-search
  const [searchQuery, setSearchQuery] = createSignal("");
  const [searchOpen, setSearchOpen] = createSignal(false);
  const [searchCursor, setSearchCursor] = createSignal(0);
  // Unscheduled drawer toggle
  const [showUnscheduled, setShowUnscheduled] = createSignal(false);
  // Pointer drag-pan state
  const [isDragging, setIsDragging] = createSignal(false);
  // Quick-create inline state
  const [quickCreateOpen, setQuickCreateOpen] = createSignal(false);
  const [quickCreateTitle, setQuickCreateTitle] = createSignal("");
  const [quickCreating, setQuickCreating] = createSignal(false);
  // Batched body hydration cache for body_omitted nodes (spotlight excerpts & jump search)
  const [hydratedBodies, setHydratedBodies] = createSignal<Map<number, string>>(new Map());
  const requestedBodyIds = new Set<number>();

  async function submitQuickCreate() {
    const title = quickCreateTitle().trim();
    if (!title || quickCreating() || !props.onQuickCreate) return;
    setQuickCreating(true);
    try {
      await props.onQuickCreate(title);
      setQuickCreateTitle("");
      setQuickCreateOpen(false);
    } finally {
      setQuickCreating(false);
    }
  }

  function fetchChronicleBodies(ids: readonly number[], wsId: number) {
    const pending = ids.filter((id) => id > 0 && !requestedBodyIds.has(id) && !hydratedBodies().has(id));
    if (pending.length === 0) return;
    const loader =
      props.onFetchNodeBodies ??
      (getNodeBodyFetcher() && wsId > 0
        ? (targetIds: readonly number[]) => getNodeBodyFetcher()!(wsId, targetIds)
        : null);
    if (!loader) return;
    for (const id of pending) requestedBodyIds.add(id);
    void loader(pending)
      .then((map) => {
        if (map.size === 0) return;
        setHydratedBodies((prev) => {
          const next = new Map(prev);
          for (const [id, body] of map) next.set(id, body);
          return next;
        });
      })
      .catch(() => {
        for (const id of pending) requestedBodyIds.delete(id);
      });
  }

  let suppressScrollSync = false;
  let suppressTimer: ReturnType<typeof setTimeout> | null = null;
  let didInitialCenter = false;

  // RAF coalescing for smooth 60–120fps scroll & diagram wheel zoom
  let scrollRafId = 0;
  let wheelRafId = 0;
  let pendingWheelFactor = 1;
  let pendingWheelX = 0;
  let pendingWheelY = 0;

  const viewportSpan = createMemo(() =>
    isHorizontal() ? viewportWidth() : viewportHeight(),
  );

  // Stage 1 (cached across zoom/scroll/resize): parses dates/fantasy eras & sorts ONCE
  const prepared = createMemo(() =>
    prepareChronicleData({
      nodes: props.nodes,
      dateField: props.dateField,
      labelField: props.labelField,
      eraField: props.eraField,
      summaryField: props.summaryField,
      scale: props.scale,
      readField: props.readField,
    }),
  );

  const visibleWinMin = () => Math.max(0, windowAnchorPx() - WINDOW_OVERSCAN_PX);
  const visibleWinMax = () => windowAnchorPx() + viewportSpan() + WINDOW_OVERSCAN_PX;

  // Stage 2 (pure arithmetic): stable geometry across scroll — depends only on
  // data, orientation, zoom, and viewportSpan (NEVER scroll position) so cluster
  // and era-band object references stay identical while scrolling.
  const layout = createMemo(() =>
    layoutChronicleViewport(prepared(), {
      orientation: effectiveOrientation(),
      zoom: zoom(),
      viewportSpan: viewportSpan(),
      eagerExcerpts: false,
    }),
  );

  // Windowed axis ticks computed independently of `layout()` so scrolling does
  // not recreate cluster/item/era-band objects or tear down visible cluster DOM.
  let prevTickLayout: ChronicleLayout | null = null;
  let prevTickByKey = new Map<string, ChronicleTick>();
  const visibleTicks = createMemo(
    () => {
      const lay = layout();
      const data = prepared();
      const minPx = visibleWinMin();
      const maxPx = visibleWinMax();
      if (data.effectiveScale === "even") {
        if (lay.ticks.length <= 48) return lay.ticks;
        return lay.ticks.filter((t) => t.px >= minPx && t.px <= maxPx);
      }
      if (data.entries.length < 2) return lay.ticks;
      const spanProxy: PreparedChronicleData = {
        ...data,
        entries: [data.entries[0], data.entries[data.entries.length - 1]],
      };
      const rawTicks = layoutChronicleViewport(spanProxy, {
        orientation: effectiveOrientation(),
        zoom: zoom(),
        viewportSpan: viewportSpan(),
        winMinPx: minPx,
        winMaxPx: maxPx,
        eagerExcerpts: false,
      }).ticks;
      if (prevTickLayout !== lay) {
        prevTickLayout = lay;
        prevTickByKey = new Map();
      }
      const nextByKey = new Map<string, ChronicleTick>();
      const out: ChronicleTick[] = [];
      for (const t of rawTicks) {
        const key = `${Math.round(t.px)}|${t.major ? 1 : 0}|${t.label}`;
        const reused = prevTickByKey.get(key) ?? t;
        nextByKey.set(key, reused);
        out.push(reused);
      }
      prevTickByKey = nextByKey;
      return out;
    },
    { equals: shallowArrayEqual },
  );

  const itemByNodeId = createMemo(() => {
    const map = new Map<number, ChronicleItem>();
    for (const it of layout().items) map.set(it.node.id, it);
    return map;
  });

  const clusterByNodeId = createMemo(() => {
    const map = new Map<number, ChronicleCluster>();
    for (const c of layout().clusters) {
      for (const it of c.items) map.set(it.node.id, c);
    }
    return map;
  });

  // Virtualized branches: slice stable cluster objects from `layout().clusters`
  // so already-visible cluster subtrees keep identical references across scroll ticks.
  const visibleClusters = createMemo(
    () => {
      const all = layout().clusters;
      if (all.length <= 24) return all;
      const minPx = visibleWinMin();
      const maxPx = visibleWinMax();
      const activeId = focusedNodeId();
      const expId = expandedStackNodeId();
      const pickerId = openStackPickerId();
      const out: ChronicleCluster[] = [];
      for (const c of all) {
        if (
          (c.px >= minPx && c.px <= maxPx) ||
          c.id === pickerId ||
          (activeId !== null && c.items.some((it) => it.node.id === activeId)) ||
          (expId !== null && c.items.some((it) => it.node.id === expId))
        ) {
          out.push(c);
        }
      }
      return out;
    },
    { equals: shallowArrayEqual },
  );

  const visibleEraBands = createMemo(
    () => {
      const all = layout().eraBands;
      if (all.length <= 16) return all;
      const minPx = visibleWinMin();
      const maxPx = visibleWinMax();
      return all.filter((b) => b.endPx >= minPx && b.startPx <= maxPx);
    },
    { equals: shallowArrayEqual },
  );

  const activeItem = createMemo<ChronicleItem | null>(() => {
    const id = focusedNodeId();
    if (id !== null) {
      const found = itemByNodeId().get(id);
      if (found) return found;
    }
    return layout().items[0] ?? null;
  });

  // Hydrate active spotlight item (+ adjacent neighbors) when body_omitted
  createEffect(
    () => {
      if (!props.showExcerpt) return { wsId: 0, ids: [] as number[] };
      const cur = activeItem();
      if (!cur) return { wsId: 0, ids: [] as number[] };
      const items = layout().items;
      const ids: number[] = [];
      for (let offset = -2; offset <= 2; offset++) {
        const it = items[cur.index + offset];
        if (it?.node.body_omitted) ids.push(it.node.id);
      }
      const expId = expandedStackNodeId();
      if (expId !== null) {
        const exp = itemByNodeId().get(expId);
        if (exp?.node.body_omitted && !ids.includes(exp.node.id)) ids.push(exp.node.id);
      }
      return { wsId: cur.node.workspace_id, ids };
    },
    ({ wsId, ids }) => {
      if (ids.length > 0) fetchChronicleBodies(ids, wsId);
    },
  );

  // Hydrate all scheduled body_omitted nodes when inline jump-search opens so body search works
  createEffect(
    () => {
      if (!searchOpen()) return { wsId: 0, ids: [] as number[] };
      const items = layout().items;
      const ids: number[] = [];
      let wsId = 0;
      for (const it of items) {
        if (it.node.body_omitted) {
          ids.push(it.node.id);
          if (!wsId && it.node.workspace_id > 0) wsId = it.node.workspace_id;
        }
      }
      return { wsId, ids };
    },
    ({ wsId, ids }) => {
      if (ids.length > 0) fetchChronicleBodies(ids, wsId);
    },
  );

  // Lazy excerpt: only strips markdown for the SINGLE currently spotlighted node!
  const excerptCache = new Map<string, string>();
  function getExcerptForNode(node: TrackrNode): string {
    if (!props.showExcerpt) return "";
    const effective = resolveNodeWithHydratedBody(node, hydratedBodies());
    const key = `${effective.id}|${effective.updated_at}|${props.summaryField ?? ""}|${effective.body_omitted ? "1" : "0"}|${effective.body_md.length}`;
    const hit = excerptCache.get(key);
    if (hit !== undefined) return hit;
    const val = extractChronicleExcerpt(effective, props.summaryField);
    if (excerptCache.size > 120) excerptCache.clear();
    excerptCache.set(key, val);
    return val;
  }

  // Columns shown inside the spotlight card (respecting Properties popover, skipping the axis/summary fields)
  const spotlightCols = createMemo(() => {
    const skip = new Set<string>();
    if (props.dateField) skip.add(props.dateField);
    if (props.labelField) skip.add(props.labelField);
    if (props.summaryField) skip.add(props.summaryField);
    return props.visibleCols.filter((c) => !skip.has(c));
  });

  // Search matches across all scheduled items (only computed while search dropdown is open)
  const searchMatches = createMemo(() => {
    if (!searchOpen()) return [];
    return matchChronicleSearchItems(layout().items, searchQuery(), props.visibleCols, hydratedBodies(), 20);
  });

  function eraAccentColor(era: string, fallbackIdx = 0): string {
    if (era && props.eraColors && props.eraColors[era]) {
      const nc = props.eraColors[era];
      return NOTION_COLOR_HEX[nc] ?? ERA_PALETTE[fallbackIdx % ERA_PALETTE.length];
    }
    if (!era) return "var(--accent)";
    let hash = fallbackIdx;
    for (let i = 0; i < era.length; i++) {
      hash = (hash * 31 + era.charCodeAt(i)) | 0;
    }
    return ERA_PALETTE[Math.abs(hash) % ERA_PALETTE.length];
  }

  function setScrollPos(pos: number, smooth = false) {
    const el = scrollerRef;
    if (!el) return;
    const clamped = Math.max(0, pos);
    if (Math.abs(clamped - windowAnchorPx()) >= WINDOW_RECENTER_THRESHOLD_PX) {
      setWindowAnchorPx(clamped);
    }
    if (isHorizontal()) {
      el.scrollTo({ left: clamped, behavior: smooth ? "smooth" : "instant" });
    } else {
      el.scrollTo({ top: clamped, behavior: smooth ? "smooth" : "instant" });
    }
  }

  function getScrollPos(): number {
    const el = scrollerRef;
    if (!el) return 0;
    return isHorizontal() ? el.scrollLeft : el.scrollTop;
  }

  function suppressSyncTemporarily(ms: number) {
    suppressScrollSync = true;
    if (suppressTimer) clearTimeout(suppressTimer);
    suppressTimer = setTimeout(() => {
      suppressScrollSync = false;
      suppressTimer = null;
    }, ms);
  }

  function centerOnPx(px: number, smooth = true) {
    const span = viewportSpan();
    suppressSyncTemporarily(smooth ? 320 : 50);
    setScrollPos(px - span / 2, smooth);
  }

  function selectAndFocusNode(nodeId: number, smooth = true, expandIfStacked = true) {
    const cluster = clusterByNodeId().get(nodeId);
    const item = itemByNodeId().get(nodeId);
    if (!item || !cluster) return;
    setFocusedNodeId(nodeId);
    if (expandIfStacked && cluster.items.length > 1) {
      setExpandedStackNodeId(nodeId);
    } else if (cluster.items.length === 1) {
      setExpandedStackNodeId(null);
    }
    setOpenStackPickerId(null);
    centerOnPx(cluster.px, smooth);
  }

  /** Diagram-style focal-point zoom: locks whatever spine coordinate is under clientX/clientY. */
  function zoomByFactor(factor: number, clientX?: number, clientY?: number) {
    const el = scrollerRef;
    const oldZ = zoom();
    const nextZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, +(oldZ * factor).toFixed(4)));
    if (Math.abs(nextZ - oldZ) < 1e-4) return;

    const lay = layout();
    const curScroll = getScrollPos();
    let localAnchor = viewportSpan() / 2;
    if (el && clientX !== undefined && clientY !== undefined) {
      const rect = el.getBoundingClientRect();
      localAnchor = isHorizontal() ? clientX - rect.left : clientY - rect.top;
    }

    const worldBefore = (curScroll + localAnchor - lay.startPad) / oldZ;
    const targetScroll = Math.max(0, lay.startPad + worldBefore * nextZ - localAnchor);
    suppressSyncTemporarily(80);
    setWindowAnchorPx(targetScroll);
    setZoom(nextZ);
    // Apply scroll synchronously in next microtask/frame after track width/height updates
    queueMicrotask(() => {
      if (!scrollerRef) return;
      if (isHorizontal()) scrollerRef.scrollLeft = targetScroll;
      else scrollerRef.scrollTop = targetScroll;
    });
  }

  function zoomToFit() {
    const lay = layout();
    if (lay.items.length < 2) {
      setZoom(1);
      if (lay.items[0]) requestAnimationFrame(() => centerOnPx(lay.items[0].px, true));
      return;
    }
    const spanPx = lay.items[lay.items.length - 1].px - lay.items[0].px;
    if (spanPx <= 1) {
      setZoom(1);
      requestAnimationFrame(() => centerOnPx(lay.items[0].px, true));
      return;
    }
    const baseSpanAt1 = spanPx / zoom();
    const targetSpan = Math.max(240, viewportSpan() - 160);
    const fitZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, +(targetSpan / baseSpanAt1).toFixed(3)));
    suppressSyncTemporarily(140);
    setZoom(fitZ);
    requestAnimationFrame(() => {
      const updated = layout();
      if (updated.items.length >= 2) {
        const mid = (updated.items[0].px + updated.items[updated.items.length - 1].px) / 2;
        centerOnPx(mid, false);
      }
    });
  }

  function stepEvent(delta: number) {
    const items = layout().items;
    if (items.length === 0) return;
    const cur = activeItem();
    const curIdx = cur ? cur.index : 0;
    const nextIdx = Math.max(0, Math.min(items.length - 1, curIdx + delta));
    selectAndFocusNode(items[nextIdx].node.id, true, true);
  }

  function cycleInsideStack(cluster: ChronicleCluster, delta: number) {
    if (cluster.items.length < 2) return;
    const curId = expandedStackNodeId() ?? focusedNodeId();
    const idx = Math.max(
      0,
      cluster.items.findIndex((it) => it.node.id === curId),
    );
    const next = cluster.items[(idx + delta + cluster.items.length) % cluster.items.length];
    setFocusedNodeId(next.node.id);
    setExpandedStackNodeId(next.node.id);
  }

  function deleteChronicleNode(node: TrackrNode) {
    if (!props.onDeleteNode) return;
    const items = layout().items;
    const idx = items.findIndex((it) => it.node.id === node.id);
    const fallback =
      idx >= 0 ? (items[idx + 1]?.node.id ?? items[idx - 1]?.node.id ?? null) : focusedNodeId();
    if (expandedStackNodeId() === node.id) {
      setExpandedStackNodeId(null);
    }
    setOpenStackPickerId(null);
    props.onDeleteNode(node);
    if (focusedNodeId() === node.id) {
      setFocusedNodeId(fallback);
    }
  }

  // Track viewport size with ResizeObserver (Solid 2.0 onSettled)
  onSettled(() => {
    const el = stageRef;
    if (!el) return;
    let roRaf = 0;
    const update = () => {
      const r = el.getBoundingClientRect();
      const w = Math.round(r.width);
      const h = Math.round(r.height);
      if (w > 0 && w !== viewportWidth()) setViewportWidth(w);
      if (h > 0 && h !== viewportHeight()) setViewportHeight(h);
    };
    update();
    const ro = new ResizeObserver(() => {
      if (roRaf) return;
      roRaf = requestAnimationFrame(() => {
        roRaf = 0;
        update();
      });
    });
    ro.observe(el);
    return () => {
      if (roRaf) cancelAnimationFrame(roRaf);
      ro.disconnect();
    };
  });

  // Initial focus on first/middle event once items & viewport are ready
  createEffect(
    () => ({ items: layout().items, curId: focusedNodeId() }),
    ({ items, curId }) => {
      if (items.length === 0) return;
      if (curId === null || !itemByNodeId().has(curId)) {
        const initial = items[Math.min(Math.floor(items.length / 2), items.length - 1)];
        setFocusedNodeId(initial.node.id);
        if (!didInitialCenter) {
          didInitialCenter = true;
          requestAnimationFrame(() => {
            const c = clusterByNodeId().get(initial.node.id);
            if (c) centerOnPx(c.px, false);
          });
        }
      }
    },
  );

  // Re-center on active item when orientation, scale, or date field changes
  let lastLayoutKey: string | undefined;
  createEffect(
    () => `${effectiveOrientation()}|${props.scale}|${props.dateField ?? ""}`,
    (key) => {
      if (lastLayoutKey !== undefined && lastLayoutKey !== key) {
        const cur = activeItem();
        if (cur) {
          requestAnimationFrame(() => {
            const c = clusterByNodeId().get(cur.node.id);
            if (c) centerOnPx(c.px, false);
          });
        }
      }
      lastLayoutKey = key;
    },
  );

  // RAF-throttled scroll sync with O(log N) binary search
  function handleScroll() {
    if (scrollRafId) return;
    scrollRafId = requestAnimationFrame(() => {
      scrollRafId = 0;
      const pos = getScrollPos();
      if (Math.abs(pos - windowAnchorPx()) >= WINDOW_RECENTER_THRESHOLD_PX) {
        setWindowAnchorPx(pos);
      }
      if (suppressScrollSync) return;
      const best = findNearestCluster(layout().clusters, pos + viewportSpan() / 2);
      if (!best) return;
      if (best.items.length === 1) {
        const nextId = best.items[0].node.id;
        if (focusedNodeId() !== nextId) {
          setFocusedNodeId(nextId);
          setExpandedStackNodeId(null);
        }
      } else {
        const expId = expandedStackNodeId();
        if (expId !== null && !best.items.some((it) => it.node.id === expId)) {
          setExpandedStackNodeId(null);
        }
        const alreadyInBest = best.items.some((it) => it.node.id === focusedNodeId());
        if (!alreadyInBest) {
          setFocusedNodeId(best.items[0].node.id);
        }
      }
    });
  }

  // Diagram-style RAF-coalesced wheel handler
  function handleWheel(e: WheelEvent) {
    if (openStackPickerId() || searchOpen()) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      pendingWheelFactor *= Math.exp(-e.deltaY * 0.0045);
      pendingWheelX = e.clientX;
      pendingWheelY = e.clientY;
      if (!wheelRafId) {
        wheelRafId = requestAnimationFrame(() => {
          wheelRafId = 0;
          const f = pendingWheelFactor;
          pendingWheelFactor = 1;
          zoomByFactor(f, pendingWheelX, pendingWheelY);
        });
      }
      return;
    }
    if (isHorizontal() && scrollerRef) {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault();
        scrollerRef.scrollLeft += e.deltaY;
      }
    }
  }

  // Two-finger touch pinch-to-zoom (matches CanvasDiagramView)
  let pinchState: { dist: number; midX: number; midY: number } | null = null;

  function handleTouchStart(e: TouchEvent) {
    if (e.touches.length === 2) {
      const [a, b] = [e.touches[0], e.touches[1]];
      pinchState = {
        dist: Math.max(1, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)),
        midX: (a.clientX + b.clientX) / 2,
        midY: (a.clientY + b.clientY) / 2,
      };
    }
  }

  function handleTouchMove(e: TouchEvent) {
    if (e.touches.length === 2 && pinchState) {
      e.preventDefault();
      const [a, b] = [e.touches[0], e.touches[1]];
      const dist = Math.max(1, Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY));
      const midX = (a.clientX + b.clientX) / 2;
      const midY = (a.clientY + b.clientY) / 2;
      const dx = midX - pinchState.midX;
      const dy = midY - pinchState.midY;
      if (scrollerRef) {
        if (isHorizontal() && dx !== 0) scrollerRef.scrollLeft -= dx;
        if (!isHorizontal() && dy !== 0) scrollerRef.scrollTop -= dy;
      }
      const factor = dist / pinchState.dist;
      if (Math.abs(factor - 1) > 0.002) {
        zoomByFactor(factor, midX, midY);
      }
      pinchState = { dist, midX, midY };
    }
  }

  function handleTouchEnd(e: TouchEvent) {
    if (e.touches.length < 2) pinchState = null;
  }

  // Click-and-drag background panning (diagram-style)
  let cleanupStageDrag: (() => void) | null = null;
  onCleanup(() => {
    cleanupStageDrag?.();
    cleanupStageDrag = null;
  });

  function handlePointerDown(e: PointerEvent) {
    if (e.button !== 0 && e.button !== 1) return;
    if (e.pointerType === "touch") return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        ".chr-card, .chr-stack-deck, .chr-stack-picker, .chr-zoom-pill, button, input, select, a",
      )
    ) {
      return;
    }
    if (openStackPickerId()) setOpenStackPickerId(null);
    if (searchOpen()) setSearchOpen(false);
    const el = scrollerRef;
    if (!el) return;
    cleanupStageDrag?.();

    const startX = e.clientX;
    const startY = e.clientY;
    const startScroll = getScrollPos();
    let moved = false;

    const onMove = (ev: PointerEvent) => {
      const delta = isHorizontal() ? ev.clientX - startX : ev.clientY - startY;
      if (!moved && Math.abs(delta) > 3) {
        moved = true;
        setIsDragging(true);
      }
      if (moved) {
        if (isHorizontal()) el.scrollLeft = Math.max(0, startScroll - delta);
        else el.scrollTop = Math.max(0, startScroll - delta);
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      cleanupStageDrag = null;
      setIsDragging(false);
    };
    cleanupStageDrag = onUp;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }

  function leaveCollection(dir: 1 | -1): boolean {
    return leaveCollectionEdge(dir, props.onExitUp, props.onExitDown);
  }

  // Keyboard navigation when collection has focus (full-page OR inline inside a page)
  onSettled(() => {
    const onKey = (e: KeyboardEvent) => {
      const activeInWrap = Boolean(
        rootRef?.closest(".base-wrap")?.contains(document.activeElement),
      );
      if (!props.keyboardActive && !activeInWrap) return;
      if (isTextInput(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
      const low = e.key.toLowerCase();
      const items = layout().items;
      const curIdx = activeItem()?.index ?? -1;

      if (e.key === "ArrowRight" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
        stepEvent(1);
      } else if (e.key === "ArrowLeft" || low === "h") {
        e.preventDefault();
        e.stopPropagation();
        stepEvent(-1);
      } else if (e.key === "ArrowDown" || low === "j") {
        e.preventDefault();
        e.stopPropagation();
        if (!isHorizontal()) {
          if (items.length === 0 || curIdx >= items.length - 1) {
            if (leaveCollection(1)) return;
          }
          stepEvent(1);
        } else if (!leaveCollection(1)) {
          stepEvent(1);
        }
      } else if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        if (!isHorizontal()) {
          if (items.length === 0 || curIdx <= 0) {
            if (leaveCollection(-1)) return;
          }
          stepEvent(-1);
        } else if (!leaveCollection(-1)) {
          stepEvent(-1);
        }
      } else if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        e.stopPropagation();
        zoomByFactor(1.25);
      } else if (e.key === "-") {
        e.preventDefault();
        e.stopPropagation();
        zoomByFactor(1 / 1.25);
      } else if (e.key === "0") {
        e.preventDefault();
        e.stopPropagation();
        zoomToFit();
      } else if (e.key === "Enter") {
        const cur = activeItem();
        if (cur) {
          e.preventDefault();
          e.stopPropagation();
          props.onOpenNode(cur.node);
        }
      } else if (e.key === "Delete" && props.onDeleteNode) {
        const cur = activeItem();
        if (cur) {
          e.preventDefault();
          e.stopPropagation();
          deleteChronicleNode(cur.node);
        }
      } else if (e.key === "/") {
        e.preventDefault();
        e.stopPropagation();
        setSearchOpen(true);
        requestAnimationFrame(() => searchInputRef?.focus());
      } else if (e.key === "Escape") {
        if (openStackPickerId()) {
          e.preventDefault();
          e.stopPropagation();
          setOpenStackPickerId(null);
        } else if (expandedStackNodeId() !== null) {
          e.preventDefault();
          e.stopPropagation();
          setExpandedStackNodeId(null);
        } else if (searchOpen()) {
          e.preventDefault();
          e.stopPropagation();
          setSearchOpen(false);
        }
      }
    };
    const wrap = rootRef?.closest(".base-wrap");
    const onFocusItem = (ev: Event) => {
      const nodeId = (ev as CustomEvent<{ nodeId?: number }>).detail?.nodeId;
      if (typeof nodeId === "number") {
        queueMicrotask(() => selectAndFocusNode(nodeId, true, true));
      }
    };
    window.addEventListener("keydown", onKey);
    wrap?.addEventListener("trackr:collection-focus-item", onFocusItem);
    return () => {
      window.removeEventListener("keydown", onKey);
      wrap?.removeEventListener("trackr:collection-focus-item", onFocusItem);
    };
  });

  // Reset open overlays on resetTick
  createEffect(
    () => props.resetTick,
    () => {
      setOpenStackPickerId(null);
      setSearchOpen(false);
    },
  );

  onCleanup(() => {
    if (suppressTimer) clearTimeout(suppressTimer);
    if (scrollRafId) cancelAnimationFrame(scrollRafId);
    if (wheelRafId) cancelAnimationFrame(wheelRafId);
  });

  const isClusterSpotlighted = (c: ChronicleCluster): boolean => {
    if (c.items.length === 1) {
      return c.items[0].node.id === focusedNodeId();
    }
    const expId = expandedStackNodeId();
    return expId !== null && c.items.some((it) => it.node.id === expId);
  };

  const spotlightItemForCluster = (c: ChronicleCluster): ChronicleItem => {
    if (c.items.length === 1) return c.items[0];
    const expId = expandedStackNodeId();
    return c.items.find((it) => it.node.id === expId) ?? c.items[0];
  };

  return (
    <div ref={rootRef} class="chr-root" data-orientation={effectiveOrientation()}>
      {/* Clean, minimal top strip — layout, spacing & axis live in the collection's View settings */}
      <div class="chr-toolbar">
        <div class="chr-tb-group chr-tb-left">
          <div class="chr-search-wrap">
            <input
              ref={searchInputRef}
              type="text"
              class="input compact chr-search-input"
              placeholder="Jump to event…"
              value={searchQuery()}
              onFocus={() => {
                setSearchOpen(true);
                setSearchCursor(0);
              }}
              onInput={(e) => {
                setSearchQuery(e.currentTarget.value);
                setSearchOpen(true);
                setSearchCursor(0);
              }}
              onKeyDown={(e) => {
                const matches = searchMatches();
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSearchCursor((c) => (matches.length ? (c + 1) % matches.length : 0));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSearchCursor((c) =>
                    matches.length ? (c - 1 + matches.length) % matches.length : 0,
                  );
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  const hit = matches[searchCursor()];
                  if (hit) {
                    selectAndFocusNode(hit.node.id, true, true);
                    setSearchOpen(false);
                    setSearchQuery("");
                    searchInputRef?.blur();
                  }
                } else if (e.key === "Escape") {
                  setSearchOpen(false);
                  searchInputRef?.blur();
                }
              }}
            />
            <Show when={searchOpen() && searchMatches().length > 0}>
              <div class="chr-search-dropdown" role="listbox">
                <For each={searchMatches()}>
                  {(hit, i) => (
                    <button
                      type="button"
                      class={`chr-search-item${i() === searchCursor() ? " active" : ""}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        selectAndFocusNode(hit.node.id, true, true);
                        setSearchOpen(false);
                        setSearchQuery("");
                      }}
                    >
                      <span class="chr-search-date">{hit.dateLabel}</span>
                      <span class="chr-search-title">{hit.node.title || "Untitled"}</span>
                      <Show when={hit.era}>
                        <span class="chr-search-era">{hit.era}</span>
                      </Show>
                    </button>
                  )}
                </For>
              </div>
            </Show>
          </div>

          <Show when={layout().unscheduled.length > 0}>
            <button
              type="button"
              class={`btn compact chr-unsched-btn${showUnscheduled() ? " active" : ""}`}
              onClick={() => setShowUnscheduled((v) => !v)}
              title="Items without a value for the current axis field"
            >
              {layout().unscheduled.length} unplaced
            </button>
          </Show>
        </div>

        <div class="chr-tb-group chr-tb-right">
          <Show when={props.onQuickCreate}>
            <Show
              when={quickCreateOpen()}
              fallback={
                <button
                  type="button"
                  class="btn compact"
                  onClick={() => {
                    setQuickCreateOpen(true);
                    requestAnimationFrame(() => quickCreateInputRef?.focus());
                  }}
                  title={`Add a new ${props.addLabel || "event"}`}
                >
                  + New {props.addLabel || "event"}
                </button>
              }
            >
              <form
                style={{ display: "inline-flex", "align-items": "center", gap: "4px" }}
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitQuickCreate();
                }}
              >
                <input
                  ref={quickCreateInputRef}
                  type="text"
                  class="input compact"
                  style={{ width: "170px" }}
                  placeholder={`New ${props.addLabel || "event"}…`}
                  value={quickCreateTitle()}
                  disabled={quickCreating()}
                  onInput={(e) => setQuickCreateTitle(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setQuickCreateOpen(false);
                      setQuickCreateTitle("");
                    }
                  }}
                />
                <button
                  type="submit"
                  class="btn compact primary"
                  disabled={quickCreating() || !quickCreateTitle().trim()}
                >
                  {quickCreating() ? "…" : "Add"}
                </button>
                <button
                  type="button"
                  class="btn compact"
                  onClick={() => {
                    setQuickCreateOpen(false);
                    setQuickCreateTitle("");
                  }}
                >
                  ×
                </button>
              </form>
            </Show>
          </Show>
          <Show when={layout().items.length > 0}>
            <div class="chr-stepper">
              <button
                type="button"
                class="btn compact chr-step-btn"
                onClick={() => stepEvent(-1)}
                title="Previous milestone (←)"
              >
                ←
              </button>
              <span class="chr-step-pos">
                {(activeItem()?.index ?? 0) + 1} / {layout().items.length}
              </span>
              <button
                type="button"
                class="btn compact chr-step-btn"
                onClick={() => stepEvent(1)}
                title="Next milestone (→)"
              >
                →
              </button>
            </div>
          </Show>
        </div>
      </div>

      {/* Optional unplaced items drawer */}
      <Show when={showUnscheduled() && layout().unscheduled.length > 0}>
        <div class="chr-unsched-drawer">
          <span class="chr-unsched-title">
            Missing "{props.dateField}" ({layout().unscheduled.length}):
          </span>
          <div class="chr-unsched-chips">
            <For each={layout().unscheduled}>
              {(n) => (
                <span class="chr-unsched-chip-group">
                  <button
                    type="button"
                    class="chr-unsched-chip"
                    onClick={() => props.onOpenNode(n)}
                  >
                    {n.title || "Untitled"}
                  </button>
                  <Show when={props.onDeleteNode}>
                    <button
                      type="button"
                      class="chr-unsched-del"
                      title={`Delete "${n.title || "Untitled"}"`}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteChronicleNode(n);
                      }}
                    >
                      ×
                    </button>
                  </Show>
                </span>
              )}
            </For>
          </div>
        </div>
      </Show>

      {/* Main documentary timeline viewport */}
      <Show
        when={layout().items.length > 0}
        fallback={
          <div class="chr-empty">
            <div class="chr-empty-icon">◈</div>
            <div class="chr-empty-title">No milestones yet</div>
            <div class="chr-empty-sub">
              Add pages with dates, years, or fantasy eras (like <code>4E 201</code>,{" "}
              <code>300 BCE</code>, or <code>Session 1</code>) to see them along the chronicle.
            </div>
            <Show when={props.onQuickCreate}>
              <button
                type="button"
                class="btn compact primary"
                style={{ "margin-top": "10px" }}
                onClick={() => {
                  setQuickCreateOpen(true);
                  requestAnimationFrame(() => quickCreateInputRef?.focus());
                }}
              >
                + New {props.addLabel || "event"}
              </button>
            </Show>
          </div>
        }
      >
        <div
          ref={stageRef}
          class={`chr-stage ${isHorizontal() ? "horiz" : "vert"}${isDragging() ? " dragging" : ""}`}
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
        >
          {/* Center spotlight reticle */}
          <div class={isHorizontal() ? "chr-reticle-h" : "chr-reticle-v"} aria-hidden="true" />

          <div
            ref={scrollerRef}
            class={isHorizontal() ? "chr-scroller-h" : "chr-scroller-v"}
            onScroll={handleScroll}
          >
            <div
              class={isHorizontal() ? "chr-track-h" : "chr-track-v"}
              style={
                isHorizontal()
                  ? { width: `${layout().trackLength}px` }
                  : { height: `${layout().trackLength}px` }
              }
            >
              {/* Central spine rule */}
              <div class={isHorizontal() ? "chr-spine-h" : "chr-spine-v"} />

              {/* Windowed Era bands */}
              <For each={visibleEraBands()}>
                {(band) => {
                  const col = eraAccentColor(band.label, band.colorIndex);
                  return (
                    <div
                      class={isHorizontal() ? "chr-era-band-h" : "chr-era-band-v"}
                      style={
                        isHorizontal()
                          ? {
                              transform: `translate3d(${Math.round(band.startPx)}px, 0, 0)`,
                              width: `${Math.max(44, Math.round(band.endPx - band.startPx))}px`,
                              "border-top-color": col,
                            }
                          : {
                              transform: `translate3d(0, ${Math.round(band.startPx)}px, 0)`,
                              height: `${Math.max(44, Math.round(band.endPx - band.startPx))}px`,
                              "border-left-color": col,
                            }
                      }
                    >
                      <span>{displayWikilinkLabel(band.label)}</span>
                    </div>
                  );
                }}
              </For>

              {/* Windowed Graduated axis ticks */}
              <For each={visibleTicks()}>
                {(tick) => (
                  <>
                    <div
                      class={`${isHorizontal() ? "chr-tick-h" : "chr-tick-v"} ${tick.major ? "major" : "minor"}`}
                      style={
                        isHorizontal()
                          ? { transform: `translate3d(${Math.round(tick.px)}px, -50%, 0)` }
                          : { transform: `translate3d(-50%, ${Math.round(tick.px)}px, 0)` }
                      }
                    />
                    <Show when={tick.major && tick.label}>
                      <div
                        class={isHorizontal() ? "chr-tick-lbl-h" : "chr-tick-lbl-v"}
                        style={
                          isHorizontal()
                            ? { transform: `translate3d(${Math.round(tick.px)}px, 0, 0) translateX(-50%)` }
                            : { transform: `translate3d(0, ${Math.round(tick.px)}px, 0) translateY(-50%)` }
                        }
                      >
                        {tick.label}
                      </div>
                    </Show>
                  </>
                )}
              </For>

              {/* Virtualized milestone branches (single events & minimized stacks) */}
              <For each={visibleClusters()}>
                {(cluster) => {
                  const isStack = () => cluster.items.length > 1;
                  const spotlight = () => isClusterSpotlighted(cluster);
                  const currentItem = () => spotlightItemForCluster(cluster);
                  const stackIndex = () => {
                    const cur = currentItem();
                    return Math.max(0, cluster.items.findIndex((it) => it.node.id === cur.node.id));
                  };
                  const sideClass = () =>
                    isHorizontal()
                      ? cluster.side === "a"
                        ? "up"
                        : "down"
                      : cluster.side === "a"
                        ? "left"
                        : "right";
                  const accent = () => eraAccentColor(currentItem().era || cluster.era);
                  const pickerOpen = () => openStackPickerId() === cluster.id;

                  return (
                    <div
                      class={`chr-branch ${isHorizontal() ? "horiz" : "vert"} ${sideClass()}${spotlight() ? " active" : ""}${isStack() && !spotlight() ? " is-stack" : ""}`}
                      style={
                        isHorizontal()
                          ? {
                              transform: `translate3d(${Math.round(cluster.px)}px, 0, 0)`,
                              "--chr-accent": accent(),
                            }
                          : {
                              transform: `translate3d(0, ${Math.round(cluster.px)}px, 0)`,
                              "--chr-accent": accent(),
                            }
                      }
                      data-cluster-id={cluster.id}
                      data-node-id={currentItem().node.id}
                    >
                      {/* Spine milestone dot */}
                      <button
                        type="button"
                        class={`chr-dot${isStack() ? " stack-dot" : ""}`}
                        onClick={() => {
                          if (isStack() && !spotlight()) {
                            setOpenStackPickerId((cur) => (cur === cluster.id ? null : cluster.id));
                            centerOnPx(cluster.px, true);
                          } else {
                            selectAndFocusNode(currentItem().node.id, true, true);
                          }
                        }}
                        title={
                          isStack()
                            ? `${cluster.items.length} stacked events (${cluster.label}) — click to inspect or zoom in`
                            : `${currentItem().dateLabel} · ${currentItem().node.title}`
                        }
                      >
                        <Show when={isStack() && !spotlight()}>
                          <span class="chr-dot-count">{cluster.items.length}</span>
                        </Show>
                      </button>

                      {/* Branch connector stem */}
                      <div class="chr-stem" aria-hidden="true" />

                      {/* Date / Axis pill */}
                      <button
                        type="button"
                        class="chr-date-pill"
                        onClick={() => {
                          if (isStack() && !spotlight()) {
                            setOpenStackPickerId((cur) => (cur === cluster.id ? null : cluster.id));
                            centerOnPx(cluster.px, true);
                          } else {
                            selectAndFocusNode(currentItem().node.id, true, true);
                          }
                        }}
                      >
                        {spotlight() ? currentItem().dateLabel : cluster.label}
                      </button>

                      {/* MINIMIZED STACK DECK vs SINGLE/SPOTLIGHT CARD */}
                      <Show
                        when={isStack() && !spotlight()}
                        fallback={
                          <div
                            class="chr-card"
                            onClick={(e) => {
                              if ((e.target as HTMLElement)?.closest("button, a, input, select")) return;
                              if (spotlight()) {
                                props.onOpenNode(currentItem().node);
                              } else {
                                selectAndFocusNode(currentItem().node.id, true, true);
                              }
                            }}
                          >
                            <Show when={isStack() && spotlight()}>
                              <div class="chr-stack-bar">
                                <span class="chr-stack-bar-label">
                                  Stack {stackIndex() + 1} / {cluster.items.length}
                                </span>
                                <div class="chr-stack-bar-actions">
                                  <button
                                    type="button"
                                    class="chr-mini-btn"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      cycleInsideStack(cluster, -1);
                                    }}
                                    title="Previous in stack"
                                  >
                                    ‹
                                  </button>
                                  <button
                                    type="button"
                                    class="chr-mini-btn"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      cycleInsideStack(cluster, 1);
                                    }}
                                    title="Next in stack"
                                  >
                                    ›
                                  </button>
                                  <button
                                    type="button"
                                    class="chr-mini-btn"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setOpenStackPickerId((cur) =>
                                        cur === cluster.id ? null : cluster.id,
                                      );
                                    }}
                                    title="List all in stack"
                                  >
                                    ▾
                                  </button>
                                  <button
                                    type="button"
                                    class="chr-mini-btn"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setExpandedStackNodeId(null);
                                      setOpenStackPickerId(null);
                                    }}
                                    title="Minimize back into stack"
                                  >
                                    ×
                                  </button>
                                </div>
                              </div>
                            </Show>

                            <Show when={currentItem().era}>
                              <div class="chr-card-era">{currentItem().era}</div>
                            </Show>

                            <div class="chr-card-title">
                              {currentItem().node.title || "Untitled"}
                            </div>

                            {/* Spotlight detail body: lazy excerpt + all selected visible properties + Open Page */}
                            <Show when={spotlight()}>
                              {(() => {
                                const ex = getExcerptForNode(currentItem().node);
                                return (
                                  <Show when={ex}>
                                    <div class="chr-card-excerpt">{ex}</div>
                                  </Show>
                                );
                              })()}

                              <Show when={spotlightCols().length > 0}>
                                <div class="chr-card-props">
                                  <For each={spotlightCols()}>
                                    {(col) => {
                                      const raw = currentItem().node.props?.[col];
                                      const hasVal =
                                        raw !== undefined &&
                                        raw !== null &&
                                        raw !== "" &&
                                        !(Array.isArray(raw) && raw.length === 0);
                                      return (
                                        <Show when={hasVal}>
                                          <div class="chr-prop-row">
                                            <span class="chr-prop-key">{col}</span>
                                            <span class="chr-prop-val">
                                              {props.renderPropCell
                                                ? props.renderPropCell(currentItem().node, col)
                                                : props.renderPropBadge?.(currentItem().node, col)}
                                            </span>
                                          </div>
                                        </Show>
                                      );
                                    }}
                                  </For>
                                </div>
                              </Show>

                              <div class="chr-card-footer">
                                <Show when={props.onDeleteNode}>
                                  <button
                                    type="button"
                                    class="chr-delete-btn"
                                    title="Move to Trash (Delete)"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      deleteChronicleNode(currentItem().node);
                                    }}
                                  >
                                    Delete
                                  </button>
                                </Show>
                                <button
                                  type="button"
                                  class="chr-open-btn"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    props.onOpenNode(currentItem().node);
                                  }}
                                >
                                  Open Page →
                                </button>
                              </div>
                            </Show>
                          </div>
                        }
                      >
                        <div
                          class="chr-stack-deck"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOpenStackPickerId((cur) =>
                              cur === cluster.id ? null : cluster.id,
                            );
                            centerOnPx(cluster.px, true);
                          }}
                          title="Minimized stack — click to pick an event, or zoom in to spread apart"
                        >
                          <div class="chr-stack-layer chr-stack-layer-2" aria-hidden="true" />
                          <div class="chr-stack-layer chr-stack-layer-1" aria-hidden="true" />
                          <div class="chr-stack-front">
                            <div class="chr-stack-head">
                              <span class="chr-stack-pill">{cluster.items.length} stacked</span>
                              <Show when={cluster.era}>
                                <span class="chr-card-era">{cluster.era}</span>
                              </Show>
                            </div>
                            <div class="chr-stack-preview-title">
                              {cluster.items[0].node.title || "Untitled"}
                            </div>
                            <div class="chr-stack-more">
                              +{cluster.items.length - 1} more · click or zoom in
                            </div>
                          </div>
                        </div>
                      </Show>

                      {/* Floating stack picker popover when a stack is clicked */}
                      <Show when={isStack() && pickerOpen()}>
                        <div
                          class="chr-stack-picker"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <div class="chr-stack-picker-head">
                            <span>{cluster.items.length} events · {cluster.label}</span>
                            <button
                              type="button"
                              class="chr-mini-btn"
                              onClick={() => {
                                setOpenStackPickerId(null);
                                zoomByFactor(2.2);
                              }}
                              title="Zoom in to unpack this stack"
                            >
                              Zoom in
                            </button>
                          </div>
                          <div class="chr-stack-picker-list">
                            <For each={cluster.items}>
                              {(it) => (
                                <div class={`chr-stack-picker-row${expandedStackNodeId() === it.node.id ? " active" : ""}`}>
                                  <button
                                    type="button"
                                    class="chr-stack-picker-item"
                                    onClick={() => selectAndFocusNode(it.node.id, true, true)}
                                  >
                                    <span class="chr-sp-date">{it.dateLabel}</span>
                                    <span class="chr-sp-title">{it.node.title || "Untitled"}</span>
                                  </button>
                                  <Show when={props.onDeleteNode}>
                                    <button
                                      type="button"
                                      class="chr-sp-delete"
                                      title={`Move "${it.node.title || "Untitled"}" to Trash`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        deleteChronicleNode(it.node);
                                      }}
                                    >
                                      ×
                                    </button>
                                  </Show>
                                </div>
                              )}
                            </For>
                          </div>
                        </div>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </div>
          </div>

          {/* Floating diagram-style bottom-right Zoom / Fit control pill */}
          <div class="chr-zoom-pill" role="group" aria-label="Zoom controls">
            <button
              type="button"
              class="chr-zoom-btn"
              onClick={() => zoomByFactor(1 / 1.25)}
              title="Zoom out (−)"
            >
              −
            </button>
            <button
              type="button"
              class="chr-zoom-readout"
              onClick={() => {
                setZoom(1);
                const cur = activeItem();
                if (cur) {
                  requestAnimationFrame(() =>
                    centerOnPx(clusterByNodeId().get(cur.node.id)?.px ?? cur.px, true),
                  );
                }
              }}
              title="Reset zoom to 100%"
            >
              {Math.round(zoom() * 100)}%
            </button>
            <button
              type="button"
              class="chr-zoom-btn"
              onClick={() => zoomByFactor(1.25)}
              title="Zoom in (+)"
            >
              +
            </button>
            <span class="chr-zoom-sep" />
            <button
              type="button"
              class="chr-zoom-fit"
              onClick={zoomToFit}
              title="Zoom to fit all milestones (0)"
            >
              Fit
            </button>
          </div>
        </div>
      </Show>

      {/* Subtle footer status & gesture hint */}
      <div class="chr-footer">
        <span class="chr-footer-hint">
          Drag or scroll to pan · ⌘/Ctrl+Scroll or pinch to zoom · Click stacks to inspect
        </span>
        <Show when={activeItem()}>
          {(cur) => (
            <span class="chr-footer-active">
              {cur().dateLabel} · {cur().node.title || "Untitled"}
            </span>
          )}
        </Show>
      </div>
    </div>
  );
}

export default ChronicleView;
