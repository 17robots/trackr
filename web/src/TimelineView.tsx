import "./styles/03-timeline.css";
import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show, type Element as SolidElement } from "solid-js";
import {
  formatDateRangeValue,
  tagColorForValue,
  parseDateRange,
  type TagColor,
  type PropValue,
  type TimelineZoom,
  type TrackrNode,
} from "./api";
import { leaveCollectionEdge } from "./collection/viewKeys";
import { virtualSliceWindow, type ExtendedTimelineZoom } from "./collection/collectionHelpers";
import { createElementScrollWindow } from "./collection/tableVirtualization";
import { isTypingTarget } from "./shortcuts";
import { addDays, diffDays, isoDate, parseIsoDay } from "./dates";
import { createKeySelector, shallowArrayEqual } from "./reactive";
import {
  computeDependencyCascadeShifts,
  computeTimelineDependencies,
} from "./timelineDeps";

export interface TimelineViewProps {
  /** Changes when keyboard focus leaves the collection; the view drops its cursor. */
  resetTick?: number;
  /** j past the last row / k past the first leaves the collection, as in tables. */
  onExitUp?: () => void;
  onExitDown?: () => void;
  nodes: TrackrNode[];
  startDateField: string;
  endDateField: string;
  zoom: TimelineZoom | ExtendedTimelineZoom;
  onChangeZoom: (z: ExtendedTimelineZoom) => void;
  statusField?: string;
  statusColors?: Record<string, TagColor>;
  visibleCols?: string[];
  renderPropBadge?: (node: TrackrNode, col: string) => SolidElement;
  keyboardActive?: boolean;
  onOpenNode: (node: TrackrNode) => void;
  onQuickPropChange?: (node: TrackrNode, key: string, val: PropValue) => void;
  onQuickPropsChange?: (node: TrackrNode, patch: Record<string, PropValue>) => void;
  onDeleteNode?: (node: TrackrNode) => void;
  /** Optional relation field name representing blockers ("Depends on", "Blocked by"). */
  dependencyField?: string;
  dependencyFieldOptions?: string[];
  onChangeDependencyField?: (field: string) => void;
  autoShiftDeps?: boolean;
  onChangeAutoShiftDeps?: (enabled: boolean) => void;
}

export function formatChronoYearLabel(start: number, end?: number | null): string {
  return end !== undefined && end !== null ? `${start}–${end}` : String(start);
}

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function nodeDate(node: TrackrNode, field: string): Date | null {
  if (!field) return null;
  if (field === "updated_at") return parseIsoDay(node.updated_at);
  const v = node.props[field];
  return v !== undefined ? parseIsoDay(String(v)) : null;
}

export function TimelineView(props: TimelineViewProps) {
  const today = new Date();
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  // Anchor is the leftmost visible day
  const [anchorDate, setAnchorDate] = createSignal<Date>(addDays(todayMidnight, -3));
  const [showUnscheduled, setShowUnscheduled] = createSignal(false);
  const [focusedNodeId, setFocusedNodeId] = createSignal<number | null>(null);
  let justDraggedBar = false;

  // Hand j/k past the ends to the page around the collection, as tables do.
  function leaveCollection(dir: 1 | -1): boolean {
    return leaveCollectionEdge(dir, props.onExitUp, props.onExitDown, () => setFocusedNodeId(null));
  }

  // Escape out of the collection drops this view's cursor, as tables drop their row.
  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setFocusedNodeId(null);
    },
  );
  let tlRootEl: HTMLDivElement | undefined;
  let pendingChronoG = 0;
  const [draggingBarId, setDraggingBarId] = createSignal<number | null>(null);
  const [dragDelta, setDragDelta] = createSignal<{
    deltaStart: number;
    deltaEnd: number;
  } | null>(null);
  const isBarDragging = createKeySelector(draggingBarId);
  const isRowFocused = createKeySelector(focusedNodeId);

  function handleTimelineKey(e: KeyboardEvent) {
    const activeInWrap = Boolean(
      tlRootEl?.closest(".base-wrap")?.contains(document.activeElement),
    );
    if (!props.keyboardActive && !activeInWrap) return;
    const t = e.target as HTMLElement | null;
    if (isTypingTarget(t)) {
      return;
    }
    const mod = e.metaKey || e.ctrlKey;
    if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;

    if (isNumericMode()) {
      const entries = numericData().entries;
      const low = e.key.toLowerCase();
      const curId = focusedNodeId();
      const curIdx = curId !== null ? entries.findIndex((x) => x.node.id === curId) : -1;
      const curItem = curIdx >= 0 ? entries[curIdx] : null;
      const focusChrono = (nodeId: number) => {
        setFocusedNodeId(nodeId);
        queueMicrotask(() => {
          tlRootEl
            ?.querySelector(`[data-chrono-id="${nodeId}"]`)
            ?.scrollIntoView({ block: "nearest" });
        });
      };
      if (!mod && !e.altKey && e.key === "g" && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        if (Date.now() - pendingChronoG < 600) {
          pendingChronoG = 0;
          if (entries[0]) focusChrono(entries[0].node.id);
        } else {
          pendingChronoG = Date.now();
        }
        return;
      }
      pendingChronoG = 0;
      if (!mod && !e.altKey && e.key === "G" && e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        const last = entries[entries.length - 1];
        if (last) focusChrono(last.node.id);
        return;
      }
      if (!mod && !e.altKey && (e.key === "ArrowDown" || low === "j")) {
        e.preventDefault();
        e.stopPropagation();
        if ((entries.length === 0 || curIdx >= entries.length - 1) && leaveCollection(1)) return;
        const next = entries[curIdx < 0 ? 0 : Math.min(curIdx + 1, entries.length - 1)];
        if (next) focusChrono(next.node.id);
        return;
      }
      if (!mod && !e.altKey && (e.key === "ArrowUp" || low === "k")) {
        e.preventDefault();
        e.stopPropagation();
        if ((entries.length === 0 || curIdx <= 0) && leaveCollection(-1)) return;
        const prev = entries[curIdx <= 0 ? 0 : curIdx - 1];
        if (prev) focusChrono(prev.node.id);
        return;
      }
      if (e.key === "Enter" && curItem) {
        e.preventDefault();
        e.stopPropagation();
        props.onOpenNode(curItem.node);
        return;
      }
      return;
    }

    const list = partitioned().scheduled;
    const low = e.key.toLowerCase();
    const curId = focusedNodeId();
    const curIdx = curId !== null ? list.findIndex((x) => x.node.id === curId) : -1;
    const curItem = curIdx >= 0 ? list[curIdx] : null;

    if (mod && e.key === "Enter" && !e.shiftKey && !e.altKey) {
      if (curItem) {
        e.preventDefault();
        e.stopPropagation();
        props.onOpenNode(curItem.node);
      }
      return;
    }
    if (mod) return;

    if (e.altKey && curItem && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      if (canEditStart()) {
        e.preventDefault();
        e.stopPropagation();
        const delta = e.key === "ArrowLeft" ? -1 : 1;
        const newStart = isoDate(addDays(curItem.start, delta));
        const finalEnd = addDays(curItem.end, delta);
        const inlineRange = parseDateRange(curItem.node.props[props.startDateField]);
        if (inlineRange?.end) {
          const newEnd = isoDate(finalEnd);
          applyProps(curItem.node, {
            [props.startDateField]: formatDateRangeValue(
              newStart,
              newEnd,
              inlineRange.startTime,
              inlineRange.endTime,
            ),
          });
        } else {
          const patch: Record<string, PropValue> = {
            [props.startDateField]: formatDateRangeValue(newStart, "", inlineRange?.startTime),
          };
          if (hasSeparateEndField() && nodeDate(curItem.node, props.endDateField)) {
            patch[props.endDateField] = isoDate(finalEnd);
          }
          applyProps(curItem.node, patch);
        }
        if (autoShiftOn() && activeDepField() && delta > 0) {
          applyCascadeShifts(curItem.node.id, finalEnd);
        }
      }
      return;
    }
    if (e.altKey) return;

    if (e.key === "ArrowDown" || low === "j") {
      e.preventDefault();
      e.stopPropagation();
      if ((list.length === 0 || curIdx >= list.length - 1) && leaveCollection(1)) return;
      const next = list[curIdx < 0 ? 0 : Math.min(curIdx + 1, list.length - 1)];
      if (next) setFocusedNodeId(next.node.id);
      return;
    }
    if (e.key === "ArrowUp" || low === "k") {
      e.preventDefault();
      e.stopPropagation();
      if ((list.length === 0 || curIdx <= 0) && leaveCollection(-1)) return;
      const prev = list[curIdx <= 0 ? 0 : curIdx - 1];
      if (prev) setFocusedNodeId(prev.node.id);
      return;
    }
    if (e.key === "ArrowLeft" || low === "h") {
      e.preventDefault();
      e.stopPropagation();
      shiftRange(-1);
      return;
    }
    if (e.key === "ArrowRight" || low === "l") {
      e.preventDefault();
      e.stopPropagation();
      shiftRange(1);
      return;
    }
    if (low === "t") {
      e.preventDefault();
      e.stopPropagation();
      setAnchorDate(addDays(todayMidnight, -3));
      return;
    }
    if (e.key === "Escape" && curId !== null) {
      setFocusedNodeId(null);
      return;
    }
    if (curItem && (e.key === "Enter" || e.key === " ") && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      props.onOpenNode(curItem.node);
      return;
    }
    if (curItem && e.key === "Delete" && props.onDeleteNode) {
      e.preventDefault();
      e.stopPropagation();
      const fallback = list[curIdx + 1]?.node.id ?? list[curIdx - 1]?.node.id ?? null;
      props.onDeleteNode(curItem.node);
      setFocusedNodeId(fallback);
    }
  }
  onSettled(() => {
    window.addEventListener("keydown", handleTimelineKey);
    return () => window.removeEventListener("keydown", handleTimelineKey);
  });

  const totalDays = () => {
    const z = props.zoom as ExtendedTimelineZoom;
    if (z === "day") return 7;
    if (z === "week") return 14;
    if (z === "quarter") return 84;
    if (z === "year") return 365;
    return 35;
  };
  const colPx = () => {
    const z = props.zoom as ExtendedTimelineZoom;
    if (z === "day") return 112;
    if (z === "week") return 68;
    if (z === "quarter") return 16;
    if (z === "year") return 5;
    return 36;
  };

  const canEditStart = () =>
    Boolean(props.onQuickPropChange) &&
    Boolean(props.startDateField) &&
    props.startDateField !== "updated_at";
  const hasSeparateEndField = () =>
    Boolean(props.onQuickPropChange) &&
    Boolean(props.endDateField) &&
    props.endDateField !== "updated_at" &&
    props.endDateField !== props.startDateField;
  const canEditEnd = () => hasSeparateEndField() || canEditStart();

  const days = () => {
    const start = anchorDate();
    const count = totalDays();
    const out: { date: Date; iso: string; day: number; label: string; isMonthStart: boolean; isWeekend: boolean; isToday: boolean }[] = [];
    for (let i = 0; i < count; i++) {
      const d = addDays(start, i);
      const dow = d.getDay();
      out.push({
        date: d,
        iso: isoDate(d),
        day: d.getDate(),
        label:
          d.getDate() === 1 || i === 0
            ? `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`
            : String(d.getDate()),
        isMonthStart: d.getDate() === 1,
        isWeekend: dow === 0 || dow === 6,
        isToday: diffDays(d, todayMidnight) === 0,
      });
    }
    return out;
  };

  const todayOffsetPx = () => {
    const off = diffDays(todayMidnight, anchorDate());
    if (off < 0 || off >= totalDays()) return null;
    return off * colPx() + Math.round(colPx() / 2);
  };

  const TIMELINE_VIRTUAL_MIN_ROWS = 60;
  const TIMELINE_ROW_H = 44;

  const partitioned = createMemo(() => {
    const scheduled: { node: TrackrNode; start: Date; end: Date }[] = [];
    const unscheduled: TrackrNode[] = [];

    for (const n of props.nodes) {
      const inlineRange =
        props.startDateField !== "updated_at"
          ? parseDateRange(n.props[props.startDateField])
          : null;
      const s = inlineRange ? parseIsoDay(inlineRange.start) : nodeDate(n, props.startDateField);
      const inlineEnd = inlineRange?.end ? parseIsoDay(inlineRange.end) : null;
      const sepEnd = props.endDateField ? nodeDate(n, props.endDateField) : null;
      const e = inlineEnd ?? sepEnd;
      if (!s && !e) {
        unscheduled.push(n);
        continue;
      }
      const start = s ?? e!;
      const end = e && diffDays(e, start) >= 0 ? e : addDays(start, 2);
      scheduled.push({ node: n, start, end });
    }

    scheduled.sort((a, b) => diffDays(a.start, b.start));
    const scheduledNodes: TrackrNode[] = new Array(scheduled.length);
    const scheduledById = new Map<number, { node: TrackrNode; start: Date; end: Date }>();
    for (let i = 0; i < scheduled.length; i++) {
      const item = scheduled[i];
      scheduledNodes[i] = item.node;
      scheduledById.set(item.node.id, item);
    }
    return { scheduled, scheduledNodes, scheduledById, unscheduled };
  });

  const timelineScroll = createElementScrollWindow({
    enabled: () => partitioned().scheduledNodes.length >= TIMELINE_VIRTUAL_MIN_ROWS,
  });

  const virtualScheduledWindow = createMemo(
    () => {
      const nodes = partitioned().scheduledNodes;
      if (nodes.length < TIMELINE_VIRTUAL_MIN_ROWS) {
        return { items: nodes, topPad: 0, bottomPad: 0 };
      }
      const fid = focusedNodeId();
      const focusIdx = fid !== null ? nodes.findIndex((n) => n.id === fid) : -1;
      return virtualSliceWindow(
        nodes,
        timelineScroll.viewportHeight(),
        timelineScroll.scrollTop(),
        focusIdx,
        TIMELINE_VIRTUAL_MIN_ROWS,
        TIMELINE_ROW_H,
      );
    },
    {
      equals: (a, b) =>
        a.topPad === b.topPad &&
        a.bottomPad === b.bottomPad &&
        shallowArrayEqual(a.items, b.items),
    },
  );

  function colorForNode(n: TrackrNode): TagColor {
    const sf = props.statusField;
    if (sf && n.props[sf] !== undefined) {
      return tagColorForValue(String(n.props[sf]), props.statusColors);
    }
    if (n.props.status !== undefined) {
      return tagColorForValue(String(n.props.status), props.statusColors);
    }
    return tagColorForValue(n.models[0] ?? n.kind);
  }

  function shiftRange(step: -1 | 1) {
    const z = props.zoom as ExtendedTimelineZoom;
    const delta = z === "day" ? 3 : z === "week" ? 7 : z === "quarter" ? 28 : z === "year" ? 90 : 14;
    setAnchorDate(addDays(anchorDate(), delta * step));
  }

  let cleanupBarDrag: (() => void) | null = null;
  onCleanup(() => {
    cleanupBarDrag?.();
    cleanupBarDrag = null;
  });

  const applyProps = (node: TrackrNode, patch: Record<string, PropValue>) => {
    if (props.onQuickPropsChange) {
      props.onQuickPropsChange(node, patch);
    } else {
      for (const [k, v] of Object.entries(patch)) {
        props.onQuickPropChange?.(node, k, v);
      }
    }
  };

  function startBarDrag(
    ev: PointerEvent,
    item: { node: TrackrNode; start: Date; end: Date },
    mode: "move" | "resize-start" | "resize-end",
  ) {
    if ((mode === "move" || mode === "resize-start") && !canEditStart()) return;
    if (mode === "resize-end" && !canEditEnd()) return;
    ev.preventDefault();
    ev.stopPropagation();
    cleanupBarDrag?.();

    const startX = ev.clientX;
    const stepPx = colPx();
    const initialSpanDays = diffDays(item.end, item.start);
    let moved = false;
    let pendingClientX = startX;
    let latestDelta = { deltaStart: 0, deltaEnd: 0 };
    let rafId = 0;

    const computeDelta = (clientX: number): { deltaStart: number; deltaEnd: number } => {
      const deltaDays = Math.round((clientX - startX) / stepPx);
      if (mode === "move") {
        return { deltaStart: deltaDays, deltaEnd: deltaDays };
      }
      if (mode === "resize-start") {
        return { deltaStart: Math.min(initialSpanDays, deltaDays), deltaEnd: 0 };
      }
      return { deltaStart: 0, deltaEnd: Math.max(-initialSpanDays, deltaDays) };
    };

    setDragDelta(latestDelta);
    setDraggingBarId(item.node.id);

    const onMove = (e: PointerEvent) => {
      if (Math.abs(e.clientX - startX) > 3) moved = true;
      pendingClientX = e.clientX;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const next = computeDelta(pendingClientX);
        if (next.deltaStart === latestDelta.deltaStart && next.deltaEnd === latestDelta.deltaEnd) {
          return;
        }
        latestDelta = next;
        setDragDelta(next);
      });
    };

    const detach = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      cleanupBarDrag = null;
    };

    const onCancel = () => {
      detach();
      setDraggingBarId(null);
      setDragDelta(null);
    };

    const onUp = (e: PointerEvent) => {
      detach();
      const final = moved ? computeDelta(e.clientX) : latestDelta;
      setDraggingBarId(null);
      setDragDelta(null);
      if (moved || final.deltaStart !== 0 || final.deltaEnd !== 0) {
        justDraggedBar = true;
        window.setTimeout(() => {
          justDraggedBar = false;
        }, 0);
      }

      if (mode === "move" && final.deltaStart !== 0) {
        const newStart = isoDate(addDays(item.start, final.deltaStart));
        const finalEnd = addDays(item.end, final.deltaEnd);
        const inlineRange = parseDateRange(item.node.props[props.startDateField]);
        if (inlineRange?.end) {
          const newEnd = isoDate(finalEnd);
          applyProps(item.node, {
            [props.startDateField]: formatDateRangeValue(newStart, newEnd, inlineRange.startTime, inlineRange.endTime),
          });
        } else {
          const patch: Record<string, PropValue> = {
            [props.startDateField]: formatDateRangeValue(newStart, "", inlineRange?.startTime),
          };
          if (hasSeparateEndField() && nodeDate(item.node, props.endDateField)) {
            patch[props.endDateField] = isoDate(finalEnd);
          }
          applyProps(item.node, patch);
        }
        if (autoShiftOn() && activeDepField() && final.deltaEnd > 0) {
          applyCascadeShifts(item.node.id, finalEnd);
        }
      } else if (mode === "resize-start" && final.deltaStart !== 0) {
        const newStart = isoDate(addDays(item.start, final.deltaStart));
        const inlineRange = parseDateRange(item.node.props[props.startDateField]);
        if (hasSeparateEndField() && !inlineRange?.end) {
          props.onQuickPropChange?.(
            item.node,
            props.startDateField,
            formatDateRangeValue(newStart, "", inlineRange?.startTime),
          );
        } else {
          props.onQuickPropChange?.(
            item.node,
            props.startDateField,
            formatDateRangeValue(newStart, isoDate(item.end), inlineRange?.startTime, inlineRange?.endTime),
          );
        }
      } else if (mode === "resize-end" && final.deltaEnd !== 0) {
        const finalEnd = addDays(item.end, final.deltaEnd);
        const newEnd = isoDate(finalEnd);
        const inlineRange = parseDateRange(item.node.props[props.startDateField]);
        if (hasSeparateEndField() && !inlineRange?.end) {
          props.onQuickPropChange?.(item.node, props.endDateField, newEnd);
        } else {
          props.onQuickPropChange?.(
            item.node,
            props.startDateField,
            formatDateRangeValue(isoDate(item.start), newEnd, inlineRange?.startTime, inlineRange?.endTime),
          );
        }
        if (autoShiftOn() && activeDepField() && final.deltaEnd > 0) {
          applyCascadeShifts(item.node.id, finalEnd);
        }
      }
    };

    cleanupBarDrag = detach;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  const activeDepField = createMemo(() => {
    if (props.dependencyField !== undefined) return props.dependencyField.trim();
    const opts = props.dependencyFieldOptions ?? [];
    return opts.find((f) => /depend|block|prereq|after/i.test(f)) ?? "";
  });
  const autoShiftOn = () => Boolean(props.autoShiftDeps);

  const depGraph = createMemo(() =>
    computeTimelineDependencies(partitioned().scheduled, activeDepField()),
  );

  function applyCascadeShifts(movedId: number, newEnd: Date) {
    const field = activeDepField();
    if (!field) return;
    const shifts = computeDependencyCascadeShifts(partitioned().scheduled, movedId, newEnd, field);
    for (const s of shifts) {
      const inlineRange = parseDateRange(s.node.props[props.startDateField]);
      const ns = isoDate(s.nextStart);
      const ne = isoDate(s.nextEnd);
      if (inlineRange?.end) {
        applyProps(s.node, {
          [props.startDateField]: formatDateRangeValue(ns, ne, inlineRange.startTime, inlineRange.endTime),
        });
      } else {
        const patch: Record<string, PropValue> = {
          [props.startDateField]: formatDateRangeValue(ns, "", inlineRange?.startTime),
        };
        if (hasSeparateEndField() && nodeDate(s.node, props.endDateField)) {
          patch[props.endDateField] = ne;
        }
        applyProps(s.node, patch);
      }
    }
  }

  const numericAxisField = createMemo(() => {
    const sf = props.startDateField;
    if (sf && sf !== "updated_at") {
      const hasNumeric = props.nodes.some((n) => {
        const v = n.props[sf];
        if (v === undefined || v === null || v === "" || typeof v === "boolean") return false;
        const s = String(v).trim();
        return !/^\d{4}-\d{2}-\d{2}/.test(s) && Number.isFinite(Number(s));
      });
      if (hasNumeric) return sf;
    }
    for (const candidate of ["year", "wy", "era_year", "age", "order"]) {
      const hasNumeric = props.nodes.some((n) => {
        const v = n.props[candidate];
        return v !== undefined && v !== null && v !== "" && typeof v !== "boolean" && Number.isFinite(Number(v));
      });
      if (hasNumeric) return candidate;
    }
    return null;
  });

  const numericData = createMemo(() => {
    const field = numericAxisField();
    if (!field) {
      return {
        field: "",
        entries: [] as { node: TrackrNode; start: number; end: number | null }[],
        unscheduled: props.nodes,
        min: 0,
        max: 1,
        groups: [] as [number, { node: TrackrNode; start: number; end: number | null }[]][],
      };
    }
    const entries: { node: TrackrNode; start: number; end: number | null }[] = [];
    const unscheduled: TrackrNode[] = [];
    for (const n of props.nodes) {
      const raw = n.props[field];
      if (raw === undefined || raw === null || raw === "" || typeof raw === "boolean") {
        unscheduled.push(n);
        continue;
      }
      const num = Number(raw);
      if (!Number.isFinite(num)) {
        unscheduled.push(n);
        continue;
      }
      const rawEnd = n.props["end-year"] ?? n.props.end_year;
      const endNum =
        rawEnd !== undefined && rawEnd !== null && rawEnd !== "" && typeof rawEnd !== "boolean"
          ? Number(rawEnd)
          : NaN;
      entries.push({ node: n, start: num, end: Number.isFinite(endNum) ? endNum : null });
    }
    entries.sort((a, b) => a.start - b.start || a.node.title.localeCompare(b.node.title));
    const min = entries.length > 0 ? entries[0].start : 0;
    const max = entries.length > 0 ? entries[entries.length - 1].start : 1;
    const byYear = new Map<number, { node: TrackrNode; start: number; end: number | null }[]>();
    for (const e of entries) {
      if (!byYear.has(e.start)) byYear.set(e.start, []);
      byYear.get(e.start)!.push(e);
    }
    return {
      field,
      entries,
      unscheduled,
      min,
      max,
      groups: Array.from(byYear.entries()),
    };
  });

  const isNumericMode = createMemo(() => {
    const nd = numericData();
    if (nd.entries.length === 0) return false;
    if (props.startDateField === nd.field) return true;
    return partitioned().scheduled.length === 0;
  });

  const [chronoTypeFilter, setChronoTypeFilter] = createSignal<string>("all");

  const chronoTypes = createMemo(() => {
    const counts = new Map<string, number>();
    for (const e of numericData().entries) {
      const t = String(e.node.props.type ?? "").trim().toLowerCase() || "other";
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  });

  const filteredChronoGroups = createMemo(() => {
    const tf = chronoTypeFilter();
    if (tf === "all") return numericData().groups;
    return numericData()
      .groups.map(
        ([yr, list]) =>
          [
            yr,
            list.filter(
              (e) => (String(e.node.props.type ?? "").trim().toLowerCase() || "other") === tf,
            ),
          ] as [number, typeof list],
      )
      .filter(([, list]) => list.length > 0);
  });

  const rangeTitle = () => {
    const s = anchorDate();
    const e = addDays(s, totalDays() - 1);
    if (s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear()) {
      return `${SHORT_MONTHS[s.getMonth()]} ${s.getFullYear()}`;
    }
    return `${SHORT_MONTHS[s.getMonth()]} – ${SHORT_MONTHS[e.getMonth()]} ${e.getFullYear()}`;
  };

  return (
    <div ref={tlRootEl} class="timeline-view">
      <Show
        when={!isNumericMode()}
        fallback={
          <div class="chrono-view">
            <div class="calendar-bar">
              <div class="row" style="gap: 8px; flex-wrap: wrap">
                <strong class="calendar-month-title">
                  Year {numericData().min} → Year {numericData().max}
                </strong>
                <span class="subtle-tag">
                  {numericData().entries.length} milestones · {numericData().field}
                </span>
              </div>
              <div class="row" style="gap: 4px; flex-wrap: wrap">
                <button
                  type="button"
                  class={chronoTypeFilter() === "all" ? "chrono-filter-pill active" : "chrono-filter-pill"}
                  onClick={() => setChronoTypeFilter("all")}
                >
                  All ({numericData().entries.length})
                </button>
                <For each={chronoTypes()}>
                  {([tName, cnt]) => (
                    <button
                      type="button"
                      class={chronoTypeFilter() === tName ? "chrono-filter-pill active" : "chrono-filter-pill"}
                      onClick={() => setChronoTypeFilter(tName)}
                    >
                      {tName} ({cnt})
                    </button>
                  )}
                </For>
              </div>
            </div>

            {/* Interactive Proportional Era Ruler */}
            <div class="chrono-ruler">
              <div class="chrono-ruler-track">
                <For each={filteredChronoGroups()}>
                  {([yr, items]) => {
                    const span = Math.max(1, numericData().max - numericData().min);
                    const pct = ((yr - numericData().min) / span) * 100;
                    const c = colorForNode(items[0].node);
                    return (
                      <button
                        type="button"
                        class={`chrono-ruler-dot tl-bar-${c}`}
                        style={`left: ${Math.max(1, Math.min(99, pct))}%`}
                        title={`Year ${yr}: ${items.map((x) => x.node.title).join(", ")}`}
                        onClick={() => {
                          const target = tlRootEl?.querySelector(`[data-chrono-year="${yr}"]`);
                          if (target instanceof HTMLElement) {
                            target.scrollIntoView({ behavior: "smooth", block: "nearest" });
                          }
                          setFocusedNodeId(items[0].node.id);
                        }}
                      />
                    );
                  }}
                </For>
              </div>
              <div class="chrono-ruler-labels">
                <span>Year {numericData().min}</span>
                <span>Year {Math.round((numericData().min + numericData().max) / 2)}</span>
                <span>Year {numericData().max}</span>
              </div>
            </div>

            {/* Chronological Milestone Stream */}
            <div class="chrono-stream">
              <For each={filteredChronoGroups()}>
                {([yr, items]) => (
                  <div class="chrono-year-group" data-chrono-year={yr}>
                    <div class="chrono-year-marker">
                      <span class="chrono-year-badge">{formatChronoYearLabel(yr)}</span>
                      <span class="chrono-year-line" />
                    </div>
                    <div class="chrono-year-cards">
                      <For each={items}>
                        {(item) => {
                          const c = () => colorForNode(item.node);
                          const isFocused = () => isRowFocused(item.node.id);
                          return (
                            <button
                              type="button"
                              data-chrono-id={item.node.id}
                              class={isFocused() ? "chrono-card row-focused" : "chrono-card"}
                              onClick={() => {
                                setFocusedNodeId(item.node.id);
                                props.onOpenNode(item.node);
                              }}
                            >
                              <span class={`chrono-card-dot ndot-${c()}`} />
                              <span class="chrono-card-title">{item.node.title}</span>
                              <Show when={item.end !== null}>
                                <span class="subtle-tag">
                                  {formatChronoYearLabel(item.start, item.end)}
                                </span>
                              </Show>
                              <Show when={item.node.props.type}>
                                <span class="subtle-tag">{String(item.node.props.type)}</span>
                              </Show>
                              <Show when={item.node.props.subtype}>
                                <span class="muted" style="font-size: 11px">
                                  {String(item.node.props.subtype)}
                                </span>
                              </Show>
                              <Show when={item.node.props.creators}>
                                <span class="muted chrono-card-extra">
                                  {String(item.node.props.creators).replace(/\[\[|\]\]/g, "")}
                                </span>
                              </Show>
                            </button>
                          );
                        }}
                      </For>
                    </div>
                  </div>
                )}
              </For>
            </div>

            <Show when={numericData().unscheduled.length > 0}>
              <div class="calendar-unscheduled">
                <button
                  type="button"
                  class="backlinks-toggle"
                  onClick={() => setShowUnscheduled(!showUnscheduled())}
                >
                  <span>{showUnscheduled() ? "▾" : "▸"}</span>
                  <span>Undated ({numericData().unscheduled.length})</span>
                </button>
                <Show when={showUnscheduled()}>
                  <div class="backlinks-list">
                    <For each={numericData().unscheduled.slice(0, 60)}>
                      {(n) => (
                        <button
                          type="button"
                          class="backlink-chip"
                          onClick={() => props.onOpenNode(n)}
                        >
                          {n.title}
                        </button>
                      )}
                    </For>
                  </div>
                </Show>
              </div>
            </Show>
          </div>
        }
      >
      {/* Timeline Controls */}
      <div class="calendar-bar">
        <div class="row" style="gap: 8px">
          <strong class="calendar-month-title">{rangeTitle()}</strong>
          <span class="subtle-tag">
            {props.startDateField}
            {props.endDateField && props.endDateField !== props.startDateField
              ? ` → ${props.endDateField}`
              : ""}
          </span>
        </div>

        <div class="row" style="gap: 8px; flex-wrap: wrap">
          <Show when={(props.dependencyFieldOptions?.length ?? 0) > 0 && props.onChangeDependencyField}>
            <label class="calendar-field-wrap" title="Relation field for finish-to-start dependency arrows">
              <span class="muted">Deps</span>
              <select
                class="calendar-field-select"
                value={activeDepField()}
                onChange={(e) => props.onChangeDependencyField?.(e.currentTarget.value)}
              >
                <option value="">Off</option>
                <For each={props.dependencyFieldOptions ?? []}>
                  {(f) => <option value={f}>{f}</option>}
                </For>
              </select>
            </label>
          </Show>
          <Show when={activeDepField() && props.onChangeAutoShiftDeps}>
            <button
              type="button"
              class={autoShiftOn() ? "ghost-tool active" : "ghost-tool"}
              title="Automatically shift overlapping downstream dependents when dragging a blocker later"
              onClick={() => props.onChangeAutoShiftDeps?.(!autoShiftOn())}
            >
              Auto-shift
            </button>
          </Show>
          <Show when={depGraph().conflictNodeIds.size > 0}>
            <span class="timeline-conflict-pill" title="Dependent starts before its blocker finishes">
              ⚠ {depGraph().conflictNodeIds.size} conflict{depGraph().conflictNodeIds.size === 1 ? "" : "s"}
            </span>
          </Show>
          <div class="segmented">
            <button
              type="button"
              class={(props.zoom as ExtendedTimelineZoom) === "day" ? "active" : ""}
              onClick={() => props.onChangeZoom("day")}
            >
              Day
            </button>
            <button
              type="button"
              class={props.zoom === "week" ? "active" : ""}
              onClick={() => props.onChangeZoom("week")}
            >
              Week
            </button>
            <button
              type="button"
              class={props.zoom === "month" ? "active" : ""}
              onClick={() => props.onChangeZoom("month")}
            >
              Month
            </button>
            <button
              type="button"
              class={props.zoom === "quarter" ? "active" : ""}
              onClick={() => props.onChangeZoom("quarter")}
            >
              Quarter
            </button>
            <button
              type="button"
              class={(props.zoom as ExtendedTimelineZoom) === "year" ? "active" : ""}
              onClick={() => props.onChangeZoom("year")}
            >
              Year
            </button>
          </div>
          <div class="row" style="gap: 2px">
            <button type="button" class="ghost-tool" onClick={() => shiftRange(-1)}>
              ‹
            </button>
            <button
              type="button"
              class="ghost-tool"
              onClick={() => setAnchorDate(addDays(todayMidnight, -3))}
            >
              Today
            </button>
            <button type="button" class="ghost-tool" onClick={() => shiftRange(1)}>
              ›
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable Gantt Grid */}
      <div class="timeline-scroll">
        <div
          class="timeline-canvas"
          style={{ "--tl-days": String(totalDays()), "--tl-col": `${colPx()}px` }}
        >
          {/* Header Row */}
          <div class="timeline-row timeline-header-row">
            <div class="timeline-label-col">Item</div>
            <div class="timeline-track-col">
              <For each={days()}>
                {(d, idx) => (
                  <div
                    class={[
                      "timeline-day-cell",
                      d.isWeekend ? "weekend" : "",
                      d.isToday ? "today" : "",
                      d.isMonthStart ? "month-start" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <Show
                      when={
                        (props.zoom as ExtendedTimelineZoom) === "year"
                          ? d.isMonthStart || idx() === 0
                          : props.zoom !== "quarter" || d.isMonthStart || idx() % 7 === 0
                      }
                    >
                      <span>
                        {(props.zoom as ExtendedTimelineZoom) === "year"
                          ? SHORT_MONTHS[d.date.getMonth()]
                          : d.label}
                      </span>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </div>

          {/* Item Rows */}
          <Show
            when={partitioned().scheduled.length > 0}
            fallback={
              <div class="base-empty" style="padding: 28px 12px">
                No scheduled pages yet. Add a date to pages or schedule them below.
              </div>
            }
          >
            <div class="timeline-rows-wrap" ref={(el) => timelineScroll.setEl(el)}>
              <Show when={depGraph().edges.length > 0}>
                {(() => {
                  const rowH = 44;
                  const svgHeight = () => Math.max(rowH, partitioned().scheduled.length * rowH);
                  const svgWidth = () => 210 + totalDays() * colPx();
                  return (
                    <svg
                      class="timeline-dep-svg"
                      width={svgWidth()}
                      height={svgHeight()}
                      aria-hidden="true"
                    >
                      <defs>
                        <marker id="tl-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                          <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--muted)" />
                        </marker>
                        <marker id="tl-arrow-conflict" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
                          <path d="M 0 1 L 7 4 L 0 7 z" fill="var(--danger, #e03e3e)" />
                        </marker>
                      </defs>
                      <For each={depGraph().edges}>
                        {(edge) => {
                          const fromItem = () => partitioned().scheduled[edge.fromIdx];
                          const toItem = () => partitioned().scheduled[edge.toIdx];
                          const coords = () => {
                            const f = fromItem();
                            const t = toItem();
                            if (!f || !t) return null;
                            const x1 = 210 + (diffDays(f.end, anchorDate()) + 1) * colPx() - 2;
                            const y1 = edge.fromIdx * rowH + rowH / 2;
                            const x2 = 210 + diffDays(t.start, anchorDate()) * colPx() + 2;
                            const y2 = edge.toIdx * rowH + rowH / 2;
                            const midX = x2 > x1 + 14 ? (x1 + x2) / 2 : x1 + 12;
                            return x2 > x1 + 14
                              ? `M ${x1} ${y1} L ${midX} ${y1} L ${midX} ${y2} L ${x2} ${y2}`
                              : `M ${x1} ${y1} L ${x1 + 12} ${y1} L ${x1 + 12} ${(y1 + y2) / 2} L ${x2 - 12} ${(y1 + y2) / 2} L ${x2 - 12} ${y2} L ${x2} ${y2}`;
                          };
                          return (
                            <Show when={coords()}>
                              {(d) => (
                                <path
                                  d={d()}
                                  fill="none"
                                  stroke={edge.conflict ? "var(--danger, #e03e3e)" : "var(--muted)"}
                                  stroke-width={edge.conflict ? "1.8" : "1.25"}
                                  stroke-dasharray={edge.conflict ? "4 2" : undefined}
                                  opacity={edge.conflict ? "0.95" : "0.6"}
                                  marker-end={edge.conflict ? "url(#tl-arrow-conflict)" : "url(#tl-arrow)"}
                                />
                              )}
                            </Show>
                          );
                        }}
                      </For>
                    </svg>
                  );
                })()}
              </Show>
              <Show when={todayOffsetPx() !== null}>
                <div
                  class="timeline-today-line"
                  style={{ left: `calc(210px + ${todayOffsetPx()!}px)` }}
                />
              </Show>

              <Show when={virtualScheduledWindow().topPad > 0}>
                <div aria-hidden="true" style={{ height: `${virtualScheduledWindow().topPad}px` }} />
              </Show>
              <For each={virtualScheduledWindow().items}>
                {(node) => {
                  const item = () => partitioned().scheduledById.get(node.id)!;
                  const preview = () =>
                    isBarDragging(node.id) ? dragDelta() : null;
                  const effStart = () => {
                    const it = item();
                    const p = preview();
                    return p ? addDays(it.start, p.deltaStart) : it.start;
                  };
                  const effEnd = () => {
                    const it = item();
                    const p = preview();
                    return p ? addDays(it.end, p.deltaEnd) : it.end;
                  };

                  const leftPx = () => diffDays(effStart(), anchorDate()) * colPx();
                  const spanDays = () => Math.max(1, diffDays(effEnd(), effStart()) + 1);
                  const widthPx = () => Math.max(colPx() - 4, spanDays() * colPx() - 4);
                  const color = () => colorForNode(node);

                  return (
                    <div
                      class={
                        isRowFocused(node.id)
                          ? "timeline-row row-focused"
                          : "timeline-row"
                      }
                      onClick={() => setFocusedNodeId(node.id)}
                    >
                      <button
                        type="button"
                        class="timeline-label-col timeline-item-btn"
                        onClick={() => props.onOpenNode(node)}
                        title={node.title}
                      >
                        <div class="timeline-label-head">
                          <span class={`status-mini-dot ndot-${color()}`} />
                          <span class="editable-title-text">{node.title}</span>
                        </div>
                        <Show
                          when={
                            props.renderPropBadge &&
                            (props.visibleCols?.length ?? 0) > 0
                          }
                        >
                          <div class="timeline-label-props">
                            <For each={props.visibleCols ?? []}>
                              {(propCol) => props.renderPropBadge!(node, propCol)}
                            </For>
                          </div>
                        </Show>
                      </button>

                      <div class="timeline-track-col">
                        <div
                          class={`timeline-bar npill-${color()} ${preview() ? "dragging" : ""} ${depGraph().conflictNodeIds.has(node.id) ? "dep-conflict" : ""}`}
                          style={{
                            left: `${leftPx() + 2}px`,
                            width: `${widthPx()}px`,
                          }}
                          title={`${node.title} (${isoDate(effStart())} → ${isoDate(effEnd())})`}
                          onPointerDown={(e) => {
                            if (canEditStart()) startBarDrag(e, item(), "move");
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (!justDraggedBar && !preview()) props.onOpenNode(node);
                          }}
                        >
                          <Show when={canEditStart()}>
                            <div
                              class="timeline-bar-handle timeline-bar-handle-start"
                              title="Drag to resize start date"
                              onPointerDown={(e) => startBarDrag(e, item(), "resize-start")}
                            />
                          </Show>
                          <span class="timeline-bar-label">{node.title}</span>
                          <Show when={canEditEnd()}>
                            <div
                              class="timeline-bar-handle"
                              title="Drag to resize end date"
                              onPointerDown={(e) => startBarDrag(e, item(), "resize-end")}
                            />
                          </Show>
                        </div>
                      </div>
                    </div>
                  );
                }}
              </For>
              <Show when={virtualScheduledWindow().bottomPad > 0}>
                <div aria-hidden="true" style={{ height: `${virtualScheduledWindow().bottomPad}px` }} />
              </Show>
            </div>
          </Show>
        </div>
      </div>

      {/* Unscheduled Drawer */}
      <Show when={partitioned().unscheduled.length > 0}>
        <div class="calendar-unscheduled">
          <button
            type="button"
            class="backlinks-toggle"
            onClick={() => setShowUnscheduled(!showUnscheduled())}
          >
            <span>{showUnscheduled() ? "▾" : "▸"}</span>
            <span>Unscheduled ({partitioned().unscheduled.length})</span>
          </button>
          <Show when={showUnscheduled()}>
            <div class="backlinks-list">
              <For each={partitioned().unscheduled}>
                {(n) => (
                  <div class="unscheduled-chip">
                    <button
                      type="button"
                      class="popover-ghost"
                      onClick={() => props.onOpenNode(n)}
                    >
                      {n.title}
                    </button>
                    <Show when={canEditStart()}>
                      <button
                        type="button"
                        class="base-add-btn"
                        style="height: 24px; padding: 0 8px; font-size: 11px"
                        onClick={() =>
                          props.onQuickPropChange?.(n, props.startDateField, isoDate(todayMidnight))
                        }
                      >
                        + Today
                      </button>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>
      </Show>
      </Show>
    </div>
  );
}
