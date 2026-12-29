import "./styles/03-calendar.css";
import { createEffect, createMemo, createSignal, For, onCleanup, onSettled, Show, type Element as SolidElement } from "solid-js";
import {
  formatDateRangeValue,
  tagColorForValue,
  parseCheckboxValue,
  parseDateRange,
  type CalendarSpan,
  type ColumnSummaryAgg,
  type TagColor,
  type PropValue,
  type TrackrNode,
} from "./api";
import { summarizeColumn } from "./collection/collectionHelpers";
import {
  hasActiveTextSelection,
  hasOpenOverlayBackdrop,
  isInsidePopover,
  isModKey,
  isTypingTarget,
} from "./shortcuts";
import { detectRecurrenceRule, expandRecurrenceInRange } from "./calendarRecurrence";
import { leaveCollectionEdge } from "./collection/viewKeys";
import {
  buildIcsCalendar,
  buildTimeBlockResizePatch,
  extractNodeTime,
  formatHourLabel,
  formatMinutesLabel,
} from "./calendarIcal";
import { createKeySelector } from "./reactive";
import { diffIsoDays, isoDate, shiftIsoDay } from "./dates";
import { IconCheckSquare, IconSquare } from "./Icons";

export interface CalendarViewProps {
  /** Changes when keyboard focus leaves the collection; the view drops its cursor. */
  resetTick?: number;
  nodes: TrackrNode[];
  persistKey?: string;
  dateField: string;
  endDateField?: string;
  dateFieldOptions?: string[];
  onChangeDateField?: (field: string) => void;
  statusField?: string;
  statusColors?: Record<string, TagColor>;
  /** Optional map of nodeId -> source collection name (for multi-source color coding & legend). */
  collectionNameByNodeId?: ReadonlyMap<number, string>;
  /** Color-coding strategy: "auto" uses source collection when 2+ collections are merged. */
  colorBy?: "auto" | "collection" | "status";
  onChangeColorBy?: (mode: "auto" | "collection" | "status") => void;
  visibleCols?: string[];
  renderPropBadge?: (node: TrackrNode, col: string) => SolidElement;
  addLabel?: string;
  keyboardActive?: boolean;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onAddNew?: (initialProps?: Record<string, PropValue>) => void;
  onQuickPropChange?: (node: TrackrNode, key: string, val: PropValue) => void;
  onQuickPropsChange?: (node: TrackrNode, patch: Record<string, PropValue>) => void;
  onQuickCreate?: (title: string, initialProps?: Record<string, PropValue>) => Promise<void>;
  onDeleteNode?: (node: TrackrNode) => void;
  onCopyNodes?: (nodes: TrackrNode[], mode?: "copy" | "cut") => void;
  onPasteNodes?: (overrideProps?: Record<string, PropValue>) => Promise<TrackrNode[]>;
  copiedItemCount?: number;
  onFocusDateChange?: (iso: string | null) => void;
  /** Persisted Month / Week / Day span for this calendar view. */
  defaultSpan?: CalendarSpan;
  onChangeSpan?: (span: CalendarSpan) => void;
  /** Right-click context menu (including accessible row automations). */
  onOpenRowContextMenu?: (node: TrackrNode, e: MouseEvent) => void;
  /** Reports deduplicated events in the currently visible Week/Month/Day window (for live labels). */
  onPeriodNodesChange?: (nodes: TrackrNode[]) => void;
  /** Bottom summary footer (e.g. weekly Hours sum). */
  summaryCol?: string;
  summaryAgg?: ColumnSummaryAgg;
  summaryFieldOptions?: string[];
  readFieldValue?: (node: TrackrNode, col: string) => string;
  onChangeSummary?: (col: string, agg: ColumnSummaryAgg) => void;
  onExitUp?: () => void;
  onExitDown?: () => void;
  /** Optional live /calendar.ics subscription URL for Apple/Google Calendar. */
  icsFeedUrl?: string;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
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

function toIsoDate(year: number, month0: number, day: number): string {
  return isoDate(new Date(year, month0, day));
}

function formatShortIso(iso: string): string {
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return iso;
  return `${SHORT_MONTHS[parts[1] - 1] ?? ""} ${parts[2]}`;
}

interface CalendarFocusMemory {
  year: number;
  month: number;
  focusedDate: string | null;
  focusedEventId: number | null;
  shouldRestoreFocus: boolean;
}

const CALENDAR_FOCUS_CACHE_MAX = 64;
const calendarFocusCache = new Map<string, CalendarFocusMemory>();

function setCalendarFocusCache(key: string, value: CalendarFocusMemory): void {
  calendarFocusCache.delete(key);
  if (calendarFocusCache.size >= CALENDAR_FOCUS_CACHE_MAX) {
    const oldest = calendarFocusCache.keys().next().value;
    if (oldest !== undefined) calendarFocusCache.delete(oldest);
  }
  calendarFocusCache.set(key, value);
}

function extractDateKey(node: TrackrNode, field: string): string | null {
  if (field === "updated_at") {
    const m = (node.updated_at || "").trim().match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : null;
  }
  return parseDateRange(node.props[field])?.start ?? null;
}

function extractDateSpan(
  node: TrackrNode,
  dateField: string,
  endField: string,
): { start: string; end: string } | null {
  if (dateField === "updated_at") {
    const start = extractDateKey(node, dateField);
    if (!start) return null;
    const end = endField ? (extractDateKey(node, endField) ?? "") : "";
    return { start, end: end > start ? end : "" };
  }
  const inline = parseDateRange(node.props[dateField]);
  if (!inline) return null;
  const end = inline.end || (endField ? (extractDateKey(node, endField) ?? "") : "");
  return { start: inline.start, end: end > inline.start ? end : "" };
}

export function CalendarView(props: CalendarViewProps) {
  const now = new Date();
  const todayIso = toIsoDate(now.getFullYear(), now.getMonth(), now.getDate());
  const cacheKey = () => props.persistKey || props.dateField;
  const initialMem = calendarFocusCache.get(cacheKey());

  const [viewYear, setViewYear] = createSignal(initialMem?.year ?? now.getFullYear());
  const [viewMonth, setViewMonth] = createSignal(initialMem?.month ?? now.getMonth());
  const [calSpan, setCalSpanSignal] = createSignal<CalendarSpan>(props.defaultSpan ?? "month");

  function setCalSpan(next: CalendarSpan) {
    setCalSpanSignal(next);
    props.onChangeSpan?.(next);
  }

  createEffect(
    () => props.defaultSpan,
    (span, prev) => {
      if (span && span !== prev && span !== calSpan()) {
        setCalSpanSignal(span);
      }
    },
  );
  const [icsCopied, setIcsCopied] = createSignal(false);
  const [draggingId, setDraggingId] = createSignal<number | null>(null);
  const [dragOverDate, setDragOverDate] = createSignal<string | null>(null);
  const [addingDate, setAddingDate] = createSignal<string | null>(null);
  const [addDraft, setAddDraft] = createSignal("");
  const [showUnscheduled, setShowUnscheduled] = createSignal(false);
  const [unscheduledFilter, setUnscheduledFilter] = createSignal("");
  const [unscheduledDraft, setUnscheduledDraft] = createSignal("");
  const [drawerDragOver, setDrawerDragOver] = createSignal(false);
  const [hiddenSources, setHiddenSources] = createSignal<Set<string>>(new Set());
  const [colorByLocal, setColorByLocal] = createSignal<"auto" | "collection" | "status">(
    props.colorBy ?? "auto",
  );
  createEffect(
    () => props.colorBy,
    (mode) => {
      if (mode) setColorByLocal(mode);
    },
  );
  const [focusedDate, setFocusedDateSignal] = createSignal<string | null>(
    initialMem?.focusedDate ?? null,
  );
  const [focusedEventId, setFocusedEventId] = createSignal<number | null>(
    initialMem?.focusedEventId ?? null,
  );

  // Escape out of the collection drops this view's cursor, as tables drop their row.
  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setFocusedEventId(null);
      setFocusedDate(null);
    },
  );
  let calRootEl: HTMLDivElement | undefined;

  function setFocusedDate(iso: string | null) {
    setFocusedDateSignal(iso);
    props.onFocusDateChange?.(iso);
  }

  function persistMemory(shouldRestoreFocus?: boolean) {
    const key = cacheKey();
    const prev = calendarFocusCache.get(key);
    setCalendarFocusCache(key, {
      year: viewYear(),
      month: viewMonth(),
      focusedDate: focusedDate(),
      focusedEventId: focusedEventId(),
      shouldRestoreFocus:
        shouldRestoreFocus !== undefined ? shouldRestoreFocus : (prev?.shouldRestoreFocus ?? false),
    });
  }

  createEffect(
    () => [viewYear(), viewMonth(), focusedDate(), focusedEventId()] as const,
    () => {
      persistMemory();
    },
  );

  function openCalendarNode(node: TrackrNode, inNewTab = false) {
    persistMemory(true);
    if (inNewTab && props.onOpenNodeNewTab) {
      props.onOpenNodeNewTab(node);
    } else {
      props.onOpenNode(node);
    }
  }

  function applyProps(node: TrackrNode, patch: Record<string, PropValue>) {
    if (Object.keys(patch).length === 0) return;
    if (props.onQuickPropsChange) {
      props.onQuickPropsChange(node, patch);
    } else if (props.onQuickPropChange) {
      for (const [k, v] of Object.entries(patch)) {
        props.onQuickPropChange(node, k, v);
      }
    }
  }

  function buildRescheduleDatePatch(node: TrackrNode, targetIso: string): Record<string, PropValue> {
    const endField =
      props.endDateField && props.endDateField !== props.dateField ? props.endDateField : "";
    const inline = parseDateRange(node.props[props.dateField]);
    const oldStart = inline?.start ?? extractDateKey(node, props.dateField);
    if (oldStart === targetIso) return {};
    const deltaDays = oldStart ? diffIsoDays(targetIso, oldStart) : 0;
    if (inline?.end) {
      const nextEnd = shiftIsoDay(inline.end, deltaDays).iso;
      return {
        [props.dateField]: formatDateRangeValue(targetIso, nextEnd, inline.startTime, inline.endTime),
      };
    }
    const patch: Record<string, PropValue> = {
      [props.dateField]: formatDateRangeValue(targetIso, "", inline?.startTime),
    };
    if (endField && deltaDays !== 0) {
      const sepEnd = extractDateKey(node, endField);
      if (sepEnd) {
        patch[endField] = shiftIsoDay(sepEnd, deltaDays).iso;
      }
    }
    return patch;
  }

  function rescheduleNodeToDate(node: TrackrNode, targetIso: string) {
    if (!canReschedule()) return;
    applyProps(node, buildRescheduleDatePatch(node, targetIso));
  }

  const [dragOverSlot, setDragOverSlot] = createSignal<string | null>(null);
  const [resizeBlock, setResizeBlock] = createSignal<{ nodeId: number; startMin: number; endMin: number } | null>(null);
  let cleanupTimeResize: (() => void) | null = null;
  onCleanup(() => {
    cleanupTimeResize?.();
    cleanupTimeResize = null;
  });

  function startTimeBlockResize(e: PointerEvent, node: TrackrNode, startMin: number, initialEndMin: number) {
    if (!canReschedule()) return;
    e.preventDefault();
    e.stopPropagation();
    cleanupTimeResize?.();
    const startY = e.clientY;
    const rowPx = 44; // 1 hour = 44px in .calendar-tg-slot
    setResizeBlock({ nodeId: node.id, startMin, endMin: initialEndMin });

    const onMove = (mv: PointerEvent) => {
      const deltaMin = Math.round(((mv.clientY - startY) / rowPx) * 60 / 15) * 15;
      const nextEnd = Math.min(24 * 60, Math.max(startMin + 15, initialEndMin + deltaMin));
      setResizeBlock({ nodeId: node.id, startMin, endMin: nextEnd });
    };
    const detach = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      cleanupTimeResize = null;
    };
    const onCancel = () => {
      detach();
      setResizeBlock(null);
    };
    const onUp = () => {
      const fin = resizeBlock();
      detach();
      setResizeBlock(null);
      if (fin && fin.endMin !== initialEndMin) {
        applyProps(node, buildTimeBlockResizePatch(node, props.dateField, startMin, fin.endMin));
      }
    };
    cleanupTimeResize = detach;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  function rescheduleNodeToSlot(node: TrackrNode, targetIso: string, targetHour: number | null) {
    if (!canReschedule()) return;
    const patch = buildRescheduleDatePatch(node, targetIso);
    if (targetHour === null) {
      // Moving to all-day clears explicit Time if present
      if (node.props.Time !== undefined && String(node.props.Time).trim() !== "") {
        patch.Time = "";
      } else if (node.props.time !== undefined && String(node.props.time).trim() !== "") {
        patch.time = "";
      }
    } else {
      const timeKey = node.props.time !== undefined && node.props.Time === undefined ? "time" : "Time";
      patch[timeKey] = formatMinutesLabel(targetHour * 60);
    }
    applyProps(node, patch);
  }

  function unscheduleNode(node: TrackrNode) {
    if (!canReschedule()) return;
    const patch: Record<string, PropValue> = { [props.dateField]: "" };
    const endField =
      props.endDateField && props.endDateField !== props.dateField ? props.endDateField : "";
    if (endField && node.props[endField] !== undefined && String(node.props[endField]).trim() !== "") {
      patch[endField] = "";
    }
    if (node.props.Time !== undefined && String(node.props.Time).trim() !== "") {
      patch.Time = "";
    } else if (node.props.time !== undefined && String(node.props.time).trim() !== "") {
      patch.time = "";
    }
    applyProps(node, patch);
  }

  const sourceCollections = createMemo(() => {
    const map = props.collectionNameByNodeId;
    if (!map || map.size === 0) return [];
    const counts = new Map<string, number>();
    for (const n of props.nodes) {
      const src = map.get(n.id)?.trim();
      if (!src) continue;
      counts.set(src, (counts.get(src) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count, color: tagColorForValue(name) }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  });

  const isMultiSource = () => sourceCollections().length > 1;
  const effectiveColorBy = () => {
    const m = colorByLocal();
    if (m === "status") return "status";
    if (m === "collection") return "collection";
    return isMultiSource() ? "collection" : "status";
  };

  function toggleSourceVisibility(name: string) {
    setHiddenSources((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  }

  function setColorByMode(mode: "auto" | "collection" | "status") {
    setColorByLocal(mode);
    props.onChangeColorBy?.(mode);
  }

  // O(1) keyed selectors so arrowing across days or dragging updates 2 cells instead of all 42
  const isDayFocusedKey = createKeySelector(focusedDate);
  const isDayDragOverKey = createKeySelector(dragOverDate);
  const isEventDraggingKey = createKeySelector(draggingId);
  const isEventFocusedKey = createKeySelector(() =>
    focusedDate() && focusedEventId() !== null ? `${focusedDate()}:${focusedEventId()}` : "",
  );

  function restoreWrapFocus() {
    const doFocus = () => {
      if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
      const wrap = calRootEl?.closest(".base-wrap");
      if (wrap instanceof HTMLElement) wrap.focus({ preventScroll: true });
    };
    doFocus();
    requestAnimationFrame(() => {
      const wrap = calRootEl?.closest(".base-wrap");
      if (wrap instanceof HTMLElement && !wrap.contains(document.activeElement)) {
        doFocus();
      }
    });
  }

  function scrollFocusedIntoView(iso: string, eventId: number | null) {
    queueMicrotask(() => {
      if (!calRootEl) return;
      const target =
        eventId !== null
          ? calRootEl.querySelector(`[data-cal-event-id="${eventId}"]`)
          : calRootEl.querySelector(`[data-cal-date="${iso}"]`);
      if (target instanceof HTMLElement) {
        target.scrollIntoView({ block: "nearest", behavior: "instant" });
      }
    });
  }

  const canReschedule = () =>
    Boolean(props.onQuickPropChange) && props.dateField !== "updated_at";

  function datePropsFor(iso: string | null, timeLabel?: string): Record<string, PropValue> | undefined {
    if (!iso || props.dateField === "updated_at") return undefined;
    const out: Record<string, PropValue> = { [props.dateField]: iso };
    if (timeLabel) out.Time = timeLabel;
    return out;
  }

  function syncMonthToIso(iso: string) {
    const [y, m] = iso.split("-").map(Number);
    if (y && m) {
      setViewYear(y);
      setViewMonth(m - 1);
    }
  }

  const activeAnchorIso = () => focusedDate() || todayIso;

  // Primitive Sunday ISO string so arrowing/clicking within the same week never
  // invalidates `weekDays`, `periodDays`, or `visibleDateRange`.
  const weekStartIso = createMemo(() => {
    const anchor = activeAnchorIso();
    const [y, m, d] = anchor.split("-").map(Number);
    const dt = y && m && d ? new Date(y, m - 1, d) : new Date();
    return shiftIsoDay(anchor, -dt.getDay()).iso;
  });

  const weekDays = createMemo(() => {
    const sunday = weekStartIso();
    return Array.from({ length: 7 }, (_, i) => {
      const iso = shiftIsoDay(sunday, i).iso;
      const parts = iso.split("-").map(Number);
      return { iso, day: parts[2] ?? 1, dow: WEEKDAYS[i] };
    });
  });

  const periodDays = createMemo(() => {
    if (calSpan() === "day") {
      const iso = activeAnchorIso();
      const [y, m, d] = iso.split("-").map(Number);
      const dt = y && m && d ? new Date(y, m - 1, d) : new Date();
      return [{ iso, day: d || 1, dow: WEEKDAYS[dt.getDay()] }];
    }
    return weekDays();
  });

  const periodHours = createMemo(() => {
    let minH = 6;
    let maxH = 22;
    const map = nodesByDate().map;
    for (const d of periodDays()) {
      for (const n of map.get(d.iso) ?? []) {
        const t = extractNodeTime(n, props.dateField);
        if (t.startMin !== null) {
          const h = Math.floor(t.startMin / 60);
          if (h < minH) minH = h;
          if (h > maxH) maxH = h;
        }
      }
    }
    const hrs: number[] = [];
    for (let h = minH; h <= maxH; h++) hrs.push(h);
    return hrs;
  });

  const headerPeriodTitle = () => {
    if (calSpan() === "month") return `${MONTHS[viewMonth()]} ${viewYear()}`;
    if (calSpan() === "day") {
      const iso = activeAnchorIso();
      const [y, m, d] = iso.split("-").map(Number);
      if (!y || !m || !d) return iso;
      return new Date(y, m - 1, d).toLocaleDateString(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    }
    const wd = weekDays();
    const first = wd[0]?.iso ?? "";
    const last = wd[6]?.iso ?? "";
    const yr = last.slice(0, 4);
    return `${formatShortIso(first)} – ${formatShortIso(last)}, ${yr}`;
  };

  function stepPeriod(delta: -1 | 1) {
    if (calSpan() === "month") {
      if (delta < 0) prevMonth();
      else nextMonth();
      return;
    }
    const days = calSpan() === "week" ? 7 * delta : delta;
    const nextIso = shiftIsoDay(activeAnchorIso(), days).iso;
    setFocusedDate(nextIso);
    setFocusedEventId(null);
    syncMonthToIso(nextIso);
  }

  function exportOrCopyIcs(e: MouseEvent) {
    if (props.icsFeedUrl && !e.shiftKey) {
      void navigator.clipboard?.writeText(props.icsFeedUrl).then(() => {
        setIcsCopied(true);
        window.setTimeout(() => setIcsCopied(false), 2200);
      });
      return;
    }
    const endField = props.endDateField && props.endDateField !== props.dateField ? props.endDateField : "";
    const ics = buildIcsCalendar(props.nodes, props.dateField, endField, props.addLabel || "Trackr Calendar");
    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "trackr-calendar.ics";
    a.click();
    URL.revokeObjectURL(url);
  }

  const cells = createMemo(() => {
    const y = viewYear();
    const m = viewMonth();
    const firstDow = new Date(y, m, 1).getDay();
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const prevMonthDays = new Date(y, m, 0).getDate();

    const list: { iso: string; day: number; month: number; inMonth: boolean }[] = [];

    const py = m === 0 ? y - 1 : y;
    const pm = m === 0 ? 11 : m - 1;
    for (let i = firstDow - 1; i >= 0; i--) {
      const d = prevMonthDays - i;
      list.push({ iso: toIsoDate(py, pm, d), day: d, month: pm, inMonth: false });
    }

    for (let d = 1; d <= daysInMonth; d++) {
      list.push({ iso: toIsoDate(y, m, d), day: d, month: m, inMonth: true });
    }

    const ny = m === 11 ? y + 1 : y;
    const nm = m === 11 ? 0 : m + 1;
    let nextDay = 1;
    while (list.length % 7 !== 0) {
      list.push({ iso: toIsoDate(ny, nm, nextDay), day: nextDay, month: nm, inMonth: false });
      nextDay += 1;
    }

    return list;
  });

  // Visible date range for recurrence expansion — decoupled from `focusedDate()`
  // so clicking days or using arrow keys within the visible month/week never
  // triggers `nodesByDate` re-indexing or recurrence re-expansion.
  const visibleDateRange = createMemo(
    (): readonly [string, string] => {
      const span = calSpan();
      const gridCells = cells();
      const gridStart = gridCells[0]?.iso ?? "";
      const gridEnd = gridCells[gridCells.length - 1]?.iso ?? "";
      if (span === "month") {
        return [gridStart, gridEnd] as const;
      }
      if (span === "week") {
        const wStart = weekStartIso();
        const wEnd = shiftIsoDay(wStart, 6).iso;
        if (gridStart && gridEnd && wStart >= gridStart && wEnd <= gridEnd) {
          return [gridStart, gridEnd] as const;
        }
        return [wStart, wEnd] as const;
      }
      const dayIso = activeAnchorIso();
      if (gridStart && gridEnd && dayIso >= gridStart && dayIso <= gridEnd) {
        return [gridStart, gridEnd] as const;
      }
      return [dayIso, dayIso] as const;
    },
    { equals: (a, b) => a[0] === b[0] && a[1] === b[1] },
  );

  const nodesByDate = createMemo(() => {
    const map = new Map<string, TrackrNode[]>();
    const spanMeta = new Map<string, "start" | "mid" | "end">();
    const recurringKeys = new Set<string>();
    const unscheduled: TrackrNode[] = [];
    const endField = props.endDateField && props.endDateField !== props.dateField ? props.endDateField : "";
    const [rangeStart, rangeEnd] = visibleDateRange();
    const hidden = hiddenSources();
    const srcMap = props.collectionNameByNodeId;
    for (const n of props.nodes) {
      if (hidden.size > 0 && srcMap) {
        const src = srcMap.get(n.id)?.trim();
        if (src && hidden.has(src)) continue;
      }
      const span = extractDateSpan(n, props.dateField, endField);
      if (!span) {
        unscheduled.push(n);
      } else {
        const key = span.start;
        const endKey = span.end || null;
        if (endKey && endKey > key) {
          // Multi-day event spanning across calendar cells (capped cleanly at 31 days)
          const p0 = key.split("-").map(Number);
          const p1 = endKey.split("-").map(Number);
          const d0 = new Date(p0[0], p0[1] - 1, p0[2]);
          const d1 = new Date(p1[0], p1[1] - 1, p1[2]);
          const diffDays = Math.min(31, Math.round((d1.getTime() - d0.getTime()) / 86400000));
          for (let off = 0; off <= diffDays; off += 1) {
            const cur = shiftIsoDay(key, off).iso;
            const list = map.get(cur) ?? [];
            list.push(n);
            map.set(cur, list);
            spanMeta.set(`${n.id}:${cur}`, off === 0 ? "start" : off === diffDays ? "end" : "mid");
          }
        } else {
          const list = map.get(key) ?? [];
          list.push(n);
          map.set(key, list);
        }

        // Project recurring occurrences within the visible calendar month
        const recRule = detectRecurrenceRule(n);
        if (recRule && rangeStart && rangeEnd) {
          const projected = expandRecurrenceInRange(key, recRule, rangeStart, rangeEnd);
          for (const occIso of projected) {
            const list = map.get(occIso) ?? [];
            if (!list.some((x) => x.id === n.id)) {
              list.push(n);
              map.set(occIso, list);
              recurringKeys.add(`${n.id}:${occIso}`);
            }
          }
        }
      }
    }
    return { map, spanMeta, recurringKeys, unscheduled };
  });

  function getSelectedEventOnDay(iso: string): TrackrNode | null {
    const evId = focusedEventId();
    if (evId === null) return null;
    const dayItems = nodesByDate().map.get(iso) ?? [];
    return dayItems.find((n) => n.id === evId) ?? null;
  }

  function focusInitialDay(): string {
    const inCurrentMonth =
      viewYear() === now.getFullYear() && viewMonth() === now.getMonth();
    const targetIso = inCurrentMonth ? todayIso : toIsoDate(viewYear(), viewMonth(), 1);
    setFocusedEventId(null);
    setFocusedDate(targetIso);
    scrollFocusedIntoView(targetIso, null);
    return targetIso;
  }

  function leaveCollection(dir: 1 | -1): boolean {
    return leaveCollectionEdge(dir, props.onExitUp, props.onExitDown, () => {
      setFocusedEventId(null);
      setFocusedDate(null);
    });
  }

  function stepFocusedDay(deltaDays: number) {
    const cur = focusedDate();
    if (!cur) {
      focusInitialDay();
      return;
    }
    const next = shiftIsoDay(cur, deltaDays);
    setFocusedEventId(null);
    setFocusedDate(next.iso);
    setViewYear(next.year);
    setViewMonth(next.month);
    scrollFocusedIntoView(next.iso, null);
  }

  function openInlineAddOnDay(iso: string) {
    setFocusedDate(iso);
    setFocusedEventId(null);
    const parts = iso.split("-").map(Number);
    if (parts.length === 3 && !parts.some(Number.isNaN)) {
      setViewYear(parts[0]);
      setViewMonth(parts[1] - 1);
    }
    if (props.onQuickCreate && props.dateField !== "updated_at") {
      setAddingDate(iso);
      setAddDraft("");
      scrollFocusedIntoView(iso, null);
      return;
    }
    props.onAddNew?.(datePropsFor(iso));
  }

  function handleCalendarKey(e: KeyboardEvent) {
    const activeInWrap = Boolean(
      calRootEl?.closest(".base-wrap")?.contains(document.activeElement),
    );
    if (!props.keyboardActive && !activeInWrap) return;
    if (isTypingTarget(e.target)) return;
    if (isInsidePopover(e.target) && e.key !== "Escape") return;
    const mod = isModKey(e);
    if (hasOpenOverlayBackdrop()) return;

    const curIso = focusedDate();
    const dayItems = curIso ? (nodesByDate().map.get(curIso) ?? []) : [];
    const selEvent = curIso ? getSelectedEventOnDay(curIso) : null;

    // Alt + Arrows on a selected event -> reschedule that event directly!
    if (e.altKey && !mod && curIso && selEvent && canReschedule()) {
      const delta =
        e.key === "ArrowLeft"
          ? -1
          : e.key === "ArrowRight"
            ? 1
            : e.key === "ArrowUp"
              ? -7
              : e.key === "ArrowDown"
                ? 7
                : 0;
      if (delta !== 0) {
        e.preventDefault();
        e.stopPropagation();
        const next = shiftIsoDay(curIso, delta);
        rescheduleNodeToDate(selEvent, next.iso);
        setFocusedDate(next.iso);
        setViewYear(next.year);
        setViewMonth(next.month);
        setFocusedEventId(selEvent.id);
        scrollFocusedIntoView(next.iso, selEvent.id);
        return;
      }
    }
    if (e.altKey) return;

    // Ctrl/⌘+Enter -> open selected event (or first event on day) in a new tab (or current tab)
    if (mod && e.key === "Enter" && !e.shiftKey) {
      const target = selEvent ?? dayItems[0] ?? null;
      if (target) {
        e.preventDefault();
        e.stopPropagation();
        openCalendarNode(target, true);
      }
      return;
    }

    // Ctrl/⌘+C / Ctrl/⌘+X / Ctrl/⌘+V -> Copy, Cut, Paste events on focused day (pre-fills focused date!)
    if (mod && !e.shiftKey) {
      const modLow = e.key.toLowerCase();
      if ((modLow === "c" || modLow === "x") && props.onCopyNodes) {
        if (!hasActiveTextSelection()) {
          const targets =
            selEvent
              ? [selEvent]
              : modLow === "c"
                ? dayItems
                : dayItems.length === 1
                  ? dayItems
                  : [];
          if (targets.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            props.onCopyNodes(targets, modLow === "x" ? "cut" : "copy");
            return;
          }
        }
      }
      if (modLow === "v" && props.onPasteNodes && (props.copiedItemCount ?? 0) > 0) {
        e.preventDefault();
        e.stopPropagation();
        void props.onPasteNodes(datePropsFor(curIso)).then((created) => {
          if (created.length > 0 && curIso) {
            setFocusedDate(curIso);
            setFocusedEventId(created[0].id);
            scrollFocusedIntoView(curIso, created[0].id);
          }
        });
        return;
      }
    }
    if (mod) return;

    const low = e.key.toLowerCase();

    // Add new item on focused day:
    // - n / a / i: inline quick-add on the focused day with `dateField` automatically set
    // - Shift+N: full New Entry modal / default template with `dateField` pre-selected to the focused day!
    if (low === "n" || low === "a" || low === "i") {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) {
        if (props.onAddNew) {
          props.onAddNew(datePropsFor(curIso));
        } else {
          openInlineAddOnDay(curIso ?? todayIso);
        }
      } else {
        openInlineAddOnDay(curIso ?? todayIso);
      }
      return;
    }

    // Month & year switching:
    // - Prev/Next month: [ / ], < / >, PageUp / PageDown, Shift+← / Shift+→, Shift+H / Shift+L
    // - Prev/Next year:  { / }, Shift+PageUp / Shift+PageDown
    if (
      (e.key === "[" && !e.shiftKey) ||
      e.key === "<" ||
      (e.key === "PageUp" && !e.shiftKey) ||
      (e.shiftKey && (e.key === "ArrowLeft" || low === "h"))
    ) {
      e.preventDefault();
      e.stopPropagation();
      prevMonth();
      return;
    }
    if (
      (e.key === "]" && !e.shiftKey) ||
      e.key === ">" ||
      (e.key === "PageDown" && !e.shiftKey) ||
      (e.shiftKey && (e.key === "ArrowRight" || low === "l"))
    ) {
      e.preventDefault();
      e.stopPropagation();
      nextMonth();
      return;
    }
    if (e.key === "{" || (e.key === "PageUp" && e.shiftKey)) {
      e.preventDefault();
      e.stopPropagation();
      shiftMonth(-12);
      return;
    }
    if (e.key === "}" || (e.key === "PageDown" && e.shiftKey)) {
      e.preventDefault();
      e.stopPropagation();
      shiftMonth(12);
      return;
    }

    // Jump to Today
    if (low === "t" && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      goToday();
      setFocusedEventId(null);
      setFocusedDate(todayIso);
      scrollFocusedIntoView(todayIso, null);
      return;
    }

    // Escape: unwind selected event -> focused day -> allow parent collection to blur
    if (e.key === "Escape") {
      if (selEvent !== null || focusedEventId() !== null) {
        e.preventDefault();
        e.stopPropagation();
        setFocusedEventId(null);
        return;
      }
      if (curIso !== null) {
        e.preventDefault();
        e.stopPropagation();
        setFocusedDate(null);
        return;
      }
      return;
    }

    // Event-level navigation when an event on the focused day is selected
    if (curIso && selEvent) {
      const idx = dayItems.findIndex((n) => n.id === selEvent.id);
      if (e.key === "ArrowDown" || low === "j" || (e.key === "Tab" && !e.shiftKey)) {
        e.preventDefault();
        e.stopPropagation();
        const nextIdx = (idx + 1) % dayItems.length;
        const nextEv = dayItems[nextIdx];
        if (nextEv) {
          setFocusedEventId(nextEv.id);
          scrollFocusedIntoView(curIso, nextEv.id);
        }
        return;
      }
      if (e.key === "ArrowUp" || low === "k" || (e.key === "Tab" && e.shiftKey)) {
        e.preventDefault();
        e.stopPropagation();
        const prevIdx = (idx - 1 + dayItems.length) % dayItems.length;
        const prevEv = dayItems[prevIdx];
        if (prevEv) {
          setFocusedEventId(prevEv.id);
          scrollFocusedIntoView(curIso, prevEv.id);
        }
        return;
      }
      if (e.key === "ArrowRight" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
        stepFocusedDay(1);
        return;
      }
      if (e.key === "ArrowLeft" || low === "h") {
        e.preventDefault();
        e.stopPropagation();
        stepFocusedDay(-1);
        return;
      }
      if ((e.key === "Enter" || e.key === " ") && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        openCalendarNode(selEvent, false);
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && props.onDeleteNode) {
        e.preventDefault();
        e.stopPropagation();
        const fallback = dayItems[idx + 1]?.id ?? dayItems[idx - 1]?.id ?? null;
        props.onDeleteNode(selEvent);
        setFocusedEventId(fallback);
        return;
      }
    }

    // Day-level grid navigation
    if (e.key === "ArrowRight" || low === "l") {
      e.preventDefault();
      e.stopPropagation();
      stepFocusedDay(1);
      return;
    }
    if (e.key === "ArrowLeft" || low === "h") {
      e.preventDefault();
      e.stopPropagation();
      stepFocusedDay(-1);
      return;
    }
    if (e.key === "ArrowDown" || low === "j") {
      e.preventDefault();
      e.stopPropagation();
      stepFocusedDay(7);
      return;
    }
    if (e.key === "ArrowUp" || low === "k") {
      e.preventDefault();
      e.stopPropagation();
      // Once unfocused (e.g. after pressing Escape), k / ArrowUp steps up to the page text & title.
      if (!curIso && leaveCollection(-1)) return;
      stepFocusedDay(-7);
      return;
    }

    // If no day is focused yet and user presses Enter, simply select the initial day so arrows work immediately
    if (!curIso) {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        focusInitialDay();
      }
      return;
    }

    // Tab on a focused day with events -> enter event selection!
    if (e.key === "Tab" && dayItems.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      const target = e.shiftKey ? dayItems[dayItems.length - 1] : dayItems[0];
      setFocusedEventId(target.id);
      scrollFocusedIntoView(curIso, target.id);
      return;
    }

    // Enter or Space on a focused day:
    // - If the day has events, focus the first event so you can arrow through & open with Enter!
    // - If the day is empty, start adding a new event on that day!
    if ((e.key === "Enter" || e.key === " ") && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (dayItems.length > 0) {
        setFocusedEventId(dayItems[0].id);
        scrollFocusedIntoView(curIso, dayItems[0].id);
      } else {
        openInlineAddOnDay(curIso);
      }
      return;
    }

    if (e.key === "Delete" && props.onDeleteNode && dayItems.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      props.onDeleteNode(dayItems[0]);
    }
  }

  function restoreFocusIfRemembered() {
    const mem = calendarFocusCache.get(cacheKey());
    if (!mem?.shouldRestoreFocus) return;
    setCalendarFocusCache(cacheKey(), { ...mem, shouldRestoreFocus: false });
    if (mem.focusedDate) {
      setFocusedDate(mem.focusedDate);
    } else if (!focusedDate()) {
      focusInitialDay();
    }
    const targetIso = mem.focusedDate ?? focusedDate();
    const targetEv = mem.focusedEventId ?? focusedEventId();
    queueMicrotask(() => {
      restoreWrapFocus();
      if (targetIso) scrollFocusedIntoView(targetIso, targetEv);
    });
    requestAnimationFrame(() => {
      restoreWrapFocus();
    });
  }

  onSettled(() => {
    const wrap = calRootEl?.closest(".base-wrap");
    const onEnterCalendar = () => {
      const cur = focusedDate();
      if (!cur) {
        focusInitialDay();
      } else {
        scrollFocusedIntoView(cur, focusedEventId());
      }
    };
    const onRestoreFocus = () => restoreFocusIfRemembered();
    const onFocusItem = (ev: Event) => {
      const nodeId = (ev as CustomEvent<{ nodeId?: number }>).detail?.nodeId;
      if (typeof nodeId === "number") {
        for (const [iso, list] of nodesByDate().map) {
          if (list.some((n) => n.id === nodeId)) {
            setFocusedDate(iso);
            setFocusedEventId(nodeId);
            syncMonthToIso(iso);
            scrollFocusedIntoView(iso, nodeId);
            break;
          }
        }
      }
      restoreWrapFocus();
    };

    window.addEventListener("keydown", handleCalendarKey);
    window.addEventListener("trackr:restore-calendar-focus", onRestoreFocus);
    wrap?.addEventListener("trackr:enter-calendar", onEnterCalendar);
    wrap?.addEventListener("trackr:collection-focus-item", onFocusItem);

    // If we just navigated Back from an opened page/item, restore focus right away!
    restoreFocusIfRemembered();

    return () => {
      window.removeEventListener("keydown", handleCalendarKey);
      window.removeEventListener("trackr:restore-calendar-focus", onRestoreFocus);
      wrap?.removeEventListener("trackr:enter-calendar", onEnterCalendar);
      wrap?.removeEventListener("trackr:collection-focus-item", onFocusItem);
      props.onFocusDateChange?.(null);
    };
  });

  function shiftMonth(deltaMonths: number) {
    const base = new Date(viewYear(), viewMonth() + deltaMonths, 1);
    const nextY = base.getFullYear();
    const nextM = base.getMonth();
    setViewYear(nextY);
    setViewMonth(nextM);
    setFocusedEventId(null);
    const cur = focusedDate();
    if (cur) {
      const parts = cur.split("-").map(Number);
      const maxDay = new Date(nextY, nextM + 1, 0).getDate();
      const clampedDay = Math.min(parts[2] || 1, maxDay);
      const nextIso = toIsoDate(nextY, nextM, clampedDay);
      setFocusedDate(nextIso);
      scrollFocusedIntoView(nextIso, null);
    }
  }

  function prevMonth() {
    shiftMonth(-1);
  }

  function nextMonth() {
    shiftMonth(1);
  }

  function goToday() {
    const d = new Date();
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  }

  function colorForNode(n: TrackrNode) {
    if (effectiveColorBy() === "collection") {
      const src = props.collectionNameByNodeId?.get(n.id)?.trim();
      if (src) return tagColorForValue(src);
    }
    const sf = props.statusField;
    if (sf && n.props[sf] !== undefined) {
      return tagColorForValue(String(n.props[sf]), props.statusColors);
    }
    if (n.props.status !== undefined) {
      return tagColorForValue(String(n.props.status), props.statusColors);
    }
    if (n.props.priority !== undefined) return tagColorForValue(String(n.props.priority));
    // "item" keeps the color rows had when they still had kinds.
    return tagColorForValue(n.models[0] ?? "item");
  }

  const filteredUnscheduled = createMemo(() => {
    const list = nodesByDate().unscheduled;
    const q = unscheduledFilter().trim().toLowerCase();
    if (!q) return list;
    return list.filter((n) => {
      const src = props.collectionNameByNodeId?.get(n.id) ?? "";
      return (
        (n.title || "").toLowerCase().includes(q) ||
        src.toLowerCase().includes(q)
      );
    });
  });

  async function submitUnscheduledAdd(ev: SubmitEvent) {
    ev.preventDefault();
    const t = unscheduledDraft().trim();
    if (!t || !props.onQuickCreate) return;
    setUnscheduledDraft("");
    await props.onQuickCreate(t, {});
  }

  function customIconForNode(n: TrackrNode): string {
    const own = n.props.icon;
    return typeof own === "string" && own.trim() ? own.trim() : "";
  }

  async function submitDayAdd(ev: SubmitEvent, iso: string) {
    ev.preventDefault();
    const t = addDraft().trim();
    if (!t || !props.onQuickCreate) return;
    setAddDraft("");
    setAddingDate(null);
    const initProps = datePropsFor(iso) ?? {};
    await props.onQuickCreate(t, initProps);
    setFocusedDate(iso);
    restoreWrapFocus();
  }

  const focusStateAttr = () => {
    const curIso = focusedDate();
    if (!curIso) return "";
    if (getSelectedEventOnDay(curIso) !== null) return "event";
    return "day";
  };

  const focusHintText = () => {
    const curIso = focusedDate();
    if (!curIso) return "";
    const label = formatShortIso(curIso);
    const sel = getSelectedEventOnDay(curIso);
    if (sel) {
      return `${label} · ↑↓ event · ↵ open${canReschedule() ? " · Alt+←→ move" : ""} · N add · Esc day`;
    }
    const count = (nodesByDate().map.get(curIso) ?? []).length;
    if (count > 0) {
      return `${label} (${count}) · ↵ select · N add · ⇧N modal · [ ] month`;
    }
    return `${label} · N add · ⇧N modal · [ ] month`;
  };

  const visiblePeriodNodes = createMemo((): TrackrNode[] => {
    const map = nodesByDate().map;
    const isos =
      calSpan() === "month"
        ? cells()
            .filter((c) => c.inMonth)
            .map((c) => c.iso)
        : periodDays().map((d) => d.iso);
    const seen = new Set<number>();
    const out: TrackrNode[] = [];
    for (const iso of isos) {
      for (const n of map.get(iso) ?? []) {
        if (!seen.has(n.id)) {
          seen.add(n.id);
          out.push(n);
        }
      }
    }
    return out;
  });

  createEffect(
    () => visiblePeriodNodes(),
    (nodes) => {
      props.onPeriodNodesChange?.(nodes);
    },
  );
  onCleanup(() => {
    props.onPeriodNodesChange?.([]);
  });

  const effectiveSummaryCol = createMemo(() => {
    if (props.summaryCol) return props.summaryCol;
    const opts = props.summaryFieldOptions ?? [];
    if (opts.length === 0) return "";
    const preferred = opts.find((c) => /(hour|hrs|duration|time|amount|total|points|cost)/i.test(c));
    return preferred ?? opts[0] ?? "";
  });

  const effectiveSummaryAgg = createMemo((): ColumnSummaryAgg => {
    if (props.summaryAgg) return props.summaryAgg;
    return effectiveSummaryCol() ? "sum" : "none";
  });

  const periodSummaryText = createMemo(() => {
    const col = effectiveSummaryCol();
    const agg = effectiveSummaryAgg();
    if (!col || agg === "none") return "";
    const rows = visiblePeriodNodes();
    const read = props.readFieldValue ?? ((n: TrackrNode, c: string) => String(n.props[c] ?? ""));
    return summarizeColumn(rows, col, agg, (n) => read(n, col));
  });

  return (
    <div ref={calRootEl} class="calendar-view" data-cal-focus={focusStateAttr()}>
      {/* Month / Week / Day Controls */}
      <div class="calendar-bar">
        <div class="row" style="gap: 8px; flex-wrap: wrap">
          <strong class="calendar-month-title">{headerPeriodTitle()}</strong>
          <div class="segmented calendar-span-toggle" role="group" aria-label="Calendar range">
            <button
              type="button"
              class={calSpan() === "month" ? "active" : ""}
              onClick={() => setCalSpan("month")}
            >
              Month
            </button>
            <button
              type="button"
              class={calSpan() === "week" ? "active" : ""}
              onClick={() => {
                if (!focusedDate()) setFocusedDate(todayIso);
                setCalSpan("week");
              }}
            >
              Week
            </button>
            <button
              type="button"
              class={calSpan() === "day" ? "active" : ""}
              onClick={() => {
                if (!focusedDate()) setFocusedDate(todayIso);
                setCalSpan("day");
              }}
            >
              Day
            </button>
          </div>
          <Show
            when={props.onChangeDateField && (props.dateFieldOptions?.length ?? 0) > 0}
            fallback={<span class="subtle-tag">by {props.dateField}</span>}
          >
            <label class="calendar-field-wrap" title="Date property used for calendar placement & new events">
              <span class="muted">by</span>
              <select
                class="calendar-field-select"
                value={props.dateField}
                onPointerDown={(e) => e.stopPropagation()}
                onChange={(e) => {
                  props.onChangeDateField?.(e.currentTarget.value);
                  restoreWrapFocus();
                }}
              >
                <For each={props.dateFieldOptions ?? []}>
                  {(c) => <option value={c}>{c}</option>}
                </For>
                <option value="updated_at">updated_at</option>
              </select>
            </label>
          </Show>
          <Show when={focusHintText()}>
            <span class="calendar-kbd-hint">{focusHintText()}</span>
          </Show>
        </div>
        <div class="row" style="gap: 4px">
          <Show when={isMultiSource()}>
            <button
              type="button"
              class={effectiveColorBy() === "collection" ? "ghost-tool active" : "ghost-tool"}
              onClick={() =>
                setColorByMode(effectiveColorBy() === "collection" ? "status" : "collection")
              }
              title="Toggle event coloring between Source Collection and Status"
            >
              Color: {effectiveColorBy() === "collection" ? "Source" : "Status"}
            </button>
          </Show>
          <Show when={nodesByDate().unscheduled.length > 0 || showUnscheduled() || canReschedule()}>
            <button
              type="button"
              class={showUnscheduled() ? "ghost-tool active" : "ghost-tool"}
              onClick={() => setShowUnscheduled(!showUnscheduled())}
              title="Toggle Unscheduled time-blocking drawer (drag items onto days or hours)"
            >
              Unscheduled ({nodesByDate().unscheduled.length})
            </button>
          </Show>
          <button
            type="button"
            class="ghost-tool"
            onClick={(e) => exportOrCopyIcs(e)}
            title={
              props.icsFeedUrl
                ? "Copy live iCal (.ics) feed URL for Apple/Google Calendar · Shift+click to download .ics file"
                : "Download iCal (.ics) file"
            }
          >
            {icsCopied() ? "✓ .ics URL" : ".ics"}
          </button>
          <button
            type="button"
            class="ghost-tool"
            onClick={() => stepPeriod(-1)}
            title="Previous ([ · PageUp · Shift+←)"
          >
            ‹
          </button>
          <button
            type="button"
            class="ghost-tool"
            onClick={() => {
              goToday();
              setFocusedEventId(null);
              setFocusedDate(todayIso);
            }}
            title="Jump to today (T)"
          >
            Today
          </button>
          <button
            type="button"
            class="ghost-tool"
            onClick={() => stepPeriod(1)}
            title="Next (] · PageDown · Shift+→)"
          >
            ›
          </button>
        </div>
      </div>

      {/* Multi-Source Collection Color Legend (merged calendars) */}
      <Show when={isMultiSource()}>
        <div class="calendar-source-legend" aria-label="Source collections">
          <For each={sourceCollections()}>
            {(src) => {
              const isHidden = () => hiddenSources().has(src.name);
              return (
                <button
                  type="button"
                  class={isHidden() ? "calendar-source-pill muted-out" : "calendar-source-pill"}
                  onClick={() => toggleSourceVisibility(src.name)}
                  title={isHidden() ? `Show ${src.name}` : `Hide ${src.name}`}
                >
                  <span class={`status-mini-dot ndot-${src.color}`} />
                  <span>{src.name}</span>
                  <span class="muted">{src.count}</span>
                </button>
              );
            }}
          </For>
        </div>
      </Show>

      {/* Main Calendar + Optional Time-Blocking Side Drawer */}
      <div class={showUnscheduled() ? "calendar-workspace has-drawer" : "calendar-workspace"}>
      <div class="calendar-main">

      {/* Week & Day Hourly Time-Slot Views */}
      <Show when={calSpan() !== "month"}>
        {(() => {
          const days = () => periodDays();
          const nowMin = () => {
            const d = new Date();
            return d.getHours() * 60 + d.getMinutes();
          };
          return (
            <div class={calSpan() === "day" ? "calendar-timegrid day-mode" : "calendar-timegrid week-mode"}>
              <div
                class="calendar-tg-head"
                style={{ "grid-template-columns": `54px repeat(${days().length}, minmax(0, 1fr))` }}
              >
                <div class="calendar-tg-gutter muted">All-day</div>
                <For each={days()}>
                  {(d) => (
                    <button
                      type="button"
                      class={d.iso === todayIso ? "calendar-tg-dayhead today" : "calendar-tg-dayhead"}
                      onClick={() => {
                        setFocusedDate(d.iso);
                        if (calSpan() === "week") setCalSpan("day");
                      }}
                    >
                      <span class="calendar-tg-dow">{d.dow}</span>
                      <span class={d.iso === todayIso ? "calendar-day-num today" : "calendar-day-num"}>
                        {d.day}
                      </span>
                    </button>
                  )}
                </For>
              </div>

              {/* All-Day Events Strip */}
              <div
                class="calendar-tg-allday"
                style={{ "grid-template-columns": `54px repeat(${days().length}, minmax(0, 1fr))` }}
              >
                <div class="calendar-tg-gutter" />
                <For each={days()}>
                  {(d) => {
                    const allDayItems = () =>
                      (nodesByDate().map.get(d.iso) ?? []).filter(
                        (n) => extractNodeTime(n, props.dateField).startMin === null,
                      );
                    const allDayKey = () => `${d.iso}:allday`;
                    return (
                      <div
                        class={
                          dragOverSlot() === allDayKey()
                            ? "calendar-tg-allday-cell drag-over"
                            : "calendar-tg-allday-cell"
                        }
                        onDragOver={(e) => {
                          if (!canReschedule() || draggingId() === null) return;
                          e.preventDefault();
                          if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                          if (dragOverSlot() !== allDayKey()) setDragOverSlot(allDayKey());
                        }}
                        onDragLeave={() => {
                          if (dragOverSlot() === allDayKey()) setDragOverSlot(null);
                        }}
                        onDrop={(e) => {
                          e.preventDefault();
                          const rawId = draggingId() ?? Number(e.dataTransfer?.getData("text/plain") || 0);
                          setDraggingId(null);
                          setDragOverSlot(null);
                          if (!rawId) return;
                          const moved = props.nodes.find((x) => x.id === rawId);
                          if (moved) {
                            rescheduleNodeToSlot(moved, d.iso, null);
                            setFocusedDate(d.iso);
                            setFocusedEventId(moved.id);
                          }
                        }}
                      >
                        <For each={allDayItems()}>
                          {(n) => {
                            const col = () => colorForNode(n);
                            const icon = () => customIconForNode(n);
                            return (
                              <button
                                type="button"
                                class={
                                  isEventDraggingKey(n.id)
                                    ? "calendar-event dragging"
                                    : "calendar-event"
                                }
                                style={{ "--cal-accent": `var(--n-${col()}-dot)` }}
                                draggable={canReschedule() ? "true" : "false"}
                                onDragStart={(e) => {
                                  if (!canReschedule()) return;
                                  setDraggingId(n.id);
                                  if (e.dataTransfer) {
                                    e.dataTransfer.effectAllowed = "move";
                                    e.dataTransfer.setData("text/plain", String(n.id));
                                  }
                                }}
                                onDragEnd={() => {
                                  setDraggingId(null);
                                  setDragOverSlot(null);
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openCalendarNode(n, e.metaKey || e.ctrlKey);
                                }}
                                onContextMenu={(e) => props.onOpenRowContextMenu?.(n, e)}
                              >
                                <div class="calendar-event-head">
                                  <Show when={icon()}>
                                    <span class="calendar-event-icon">{icon()}</span>
                                  </Show>
                                  <span class="calendar-event-title">{n.title || "Untitled"}</span>
                                </div>
                                <Show
                                  when={
                                    props.renderPropBadge &&
                                    (props.visibleCols?.length ?? 0) > 0
                                  }
                                >
                                  <div class="calendar-event-props">
                                    <For each={props.visibleCols ?? []}>
                                      {(propCol) => props.renderPropBadge!(n, propCol)}
                                    </For>
                                  </div>
                                </Show>
                              </button>
                            );
                          }}
                        </For>
                      </div>
                    );
                  }}
                </For>
              </div>

              {/* Hourly Slots Grid */}
              <div class="calendar-tg-scroll">
                <For each={periodHours()}>
                  {(hour) => (
                    <div
                      class="calendar-tg-row"
                      style={{ "grid-template-columns": `54px repeat(${days().length}, minmax(0, 1fr))` }}
                    >
                      <div class="calendar-tg-hour">{formatHourLabel(hour)}</div>
                      <For each={days()}>
                        {(d) => {
                          const slotItems = () =>
                            (nodesByDate().map.get(d.iso) ?? []).filter((n) => {
                              const t = extractNodeTime(n, props.dateField);
                              return t.startMin !== null && Math.floor(t.startMin / 60) === hour;
                            });
                          const isNowHour = () =>
                            d.iso === todayIso && Math.floor(nowMin() / 60) === hour;
                          const nowPct = () => `${Math.round(((nowMin() % 60) / 60) * 100)}%`;
                          const slotKey = () => `${d.iso}:${hour}`;
                          return (
                            <div
                              class={
                                dragOverSlot() === slotKey()
                                  ? "calendar-tg-slot drag-over"
                                  : "calendar-tg-slot"
                              }
                              onDragOver={(e) => {
                                if (!canReschedule() || draggingId() === null) return;
                                e.preventDefault();
                                if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
                                if (dragOverSlot() !== slotKey()) setDragOverSlot(slotKey());
                              }}
                              onDragLeave={() => {
                                if (dragOverSlot() === slotKey()) setDragOverSlot(null);
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                const rawId = draggingId() ?? Number(e.dataTransfer?.getData("text/plain") || 0);
                                setDraggingId(null);
                                setDragOverSlot(null);
                                if (!rawId) return;
                                const moved = props.nodes.find((x) => x.id === rawId);
                                if (moved) {
                                  rescheduleNodeToSlot(moved, d.iso, hour);
                                  setFocusedDate(d.iso);
                                  setFocusedEventId(moved.id);
                                }
                              }}
                              onClick={() => {
                                setFocusedDate(d.iso);
                                const timeStr = formatMinutesLabel(hour * 60);
                                if (props.onAddNew) {
                                  props.onAddNew(datePropsFor(d.iso, timeStr));
                                } else if (props.onQuickCreate && props.dateField !== "updated_at") {
                                  openInlineAddOnDay(d.iso);
                                }
                              }}
                            >
                              <Show when={isNowHour()}>
                                <div class="calendar-tg-nowline" style={{ top: nowPct() }} />
                              </Show>
                              <For each={slotItems()}>
                                {(n) => {
                                  const col = () => colorForNode(n);
                                  const icon = () => customIconForNode(n);
                                  const t = () => extractNodeTime(n, props.dateField);
                                  const resizing = () =>
                                    resizeBlock()?.nodeId === n.id ? resizeBlock() : null;
                                  const startM = () => t().startMin ?? hour * 60;
                                  const endM = () =>
                                    resizing()?.endMin ?? t().endMin ?? Math.min(24 * 60, startM() + 60);
                                  const durM = () => Math.max(15, endM() - startM());
                                  const heightPx = () => Math.max(24, Math.round((durM() / 60) * 44) - 4);
                                  const liveTimeLabel = () =>
                                    resizing()
                                      ? `${formatMinutesLabel(startM())} - ${formatMinutesLabel(endM())}`
                                      : t().label;
                                  return (
                                    <button
                                      type="button"
                                      class={
                                        isEventDraggingKey(n.id) || resizing()
                                          ? "calendar-event calendar-tg-event dragging"
                                          : "calendar-event calendar-tg-event"
                                      }
                                      style={{
                                        "--cal-accent": `var(--n-${col()}-dot)`,
                                        "min-height": `${heightPx()}px`,
                                      }}
                                      draggable={canReschedule() && !resizing() ? "true" : "false"}
                                      onDragStart={(e) => {
                                        if (!canReschedule()) return;
                                        setDraggingId(n.id);
                                        if (e.dataTransfer) {
                                          e.dataTransfer.effectAllowed = "move";
                                          e.dataTransfer.setData("text/plain", String(n.id));
                                        }
                                      }}
                                      onDragEnd={() => {
                                        setDraggingId(null);
                                        setDragOverSlot(null);
                                      }}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        openCalendarNode(n, e.metaKey || e.ctrlKey);
                                      }}
                                      onContextMenu={(e) => props.onOpenRowContextMenu?.(n, e)}
                                    >
                                      <div class="calendar-event-head">
                                        <Show when={icon()}>
                                          <span class="calendar-event-icon">{icon()}</span>
                                        </Show>
                                        <span class="calendar-event-title">{n.title || "Untitled"}</span>
                                      </div>
                                      <Show when={liveTimeLabel()}>
                                        <div class="calendar-tg-time">{liveTimeLabel()}</div>
                                      </Show>
                                      <Show
                                        when={
                                          props.renderPropBadge &&
                                          (props.visibleCols?.length ?? 0) > 0
                                        }
                                      >
                                        <div class="calendar-event-props">
                                          <For each={props.visibleCols ?? []}>
                                            {(propCol) => props.renderPropBadge!(n, propCol)}
                                          </For>
                                        </div>
                                      </Show>
                                      <Show when={canReschedule()}>
                                        <div
                                          class="calendar-tg-resize-handle"
                                          title="Drag to resize time block duration"
                                          onPointerDown={(e) =>
                                            startTimeBlockResize(e, n, startM(), endM())
                                          }
                                          onClick={(e) => e.stopPropagation()}
                                        />
                                      </Show>
                                    </button>
                                  );
                                }}
                              </For>
                            </div>
                          );
                        }}
                      </For>
                    </div>
                  )}
                </For>
              </div>
            </div>
          );
        })()}
      </Show>

      {/* Month View: Weekday Header + Days Grid + Mobile Selected-Day Agenda */}
      <Show when={calSpan() === "month"}>
      {/* Weekday Header */}
      <div class="calendar-weekdays">
        <For each={WEEKDAYS}>{(wd) => <div class="calendar-weekday">{wd}</div>}</For>
      </div>

      {/* Days Grid */}
      <div class="calendar-grid">
        <For each={cells()}>
          {(cell) => {
            const items = () => nodesByDate().map.get(cell.iso) ?? [];
            const isToday = () => cell.iso === todayIso;
            const isOver = () => isDayDragOverKey(cell.iso);
            const isDayFocused = () => isDayFocusedKey(cell.iso);
            const isMobileSelected = () => (focusedDate() || todayIso) === cell.iso;

            return (
              <div
                data-cal-date={cell.iso}
                class={[
                  "calendar-cell",
                  cell.inMonth ? "" : "outside",
                  isToday() ? "today" : "",
                  isOver() ? "drag-over" : "",
                  isDayFocused() ? "cell-focused" : "",
                  isMobileSelected() ? "mobile-selected" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => {
                  setFocusedDate(cell.iso);
                  setFocusedEventId(null);
                }}
                onDragOver={(e) => {
                  if (!canReschedule()) return;
                  e.preventDefault();
                  if (dragOverDate() !== cell.iso) setDragOverDate(cell.iso);
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget === e.target) setDragOverDate(null);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverDate(null);
                  const rawId =
                    e.dataTransfer?.getData("text/plain") || String(draggingId() ?? "");
                  const id = Number(rawId);
                  setDraggingId(null);
                  if (!id || !canReschedule()) return;
                  const node = props.nodes.find((x) => x.id === id);
                  if (!node) return;
                  rescheduleNodeToDate(node, cell.iso);
                }}
              >
                <div class="calendar-cell-head">
                  <Show
                    when={(props.onQuickCreate && props.dateField !== "updated_at") || props.onAddNew}
                    fallback={<span class="calendar-day-add-spacer" />}
                  >
                    <button
                      type="button"
                      class="calendar-day-add"
                      title={`Add ${props.addLabel || "page"} on ${cell.iso} (N · Shift+click for modal)`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setFocusedDate(cell.iso);
                        setFocusedEventId(null);
                        if (e.shiftKey && props.onAddNew) {
                          props.onAddNew(datePropsFor(cell.iso));
                        } else {
                          openInlineAddOnDay(cell.iso);
                        }
                      }}
                    >
                      +
                    </button>
                  </Show>
                  <span class={isToday() ? "calendar-day-num today" : "calendar-day-num"}>
                    <Show when={cell.day === 1}>
                      <span class="calendar-month-prefix">{SHORT_MONTHS[cell.month]} </span>
                    </Show>
                    {cell.day}
                  </span>
                </div>

                <Show when={items().length > 0}>
                  <div class="calendar-mobile-dots" aria-hidden="true">
                    <For each={items().slice(0, 4)}>
                      {(n) => <span class={`calendar-mobile-dot ndot-${colorForNode(n)}`} />}
                    </For>
                  </div>
                </Show>

                <div class="calendar-cell-items">
                  <For each={items()}>
                    {(n) => {
                      const col = () => colorForNode(n);
                      const icon = () => customIconForNode(n);
                      const timeInfo = () => extractNodeTime(n, props.dateField);
                      const isEvFocused = () => isEventFocusedKey(`${cell.iso}:${n.id}`);
                      const spanPos = () => nodesByDate().spanMeta.get(`${n.id}:${cell.iso}`);
                      const isRecOcc = () => nodesByDate().recurringKeys.has(`${n.id}:${cell.iso}`);
                      return (
                        <button
                          type="button"
                          data-cal-event-id={n.id}
                          class={`calendar-event${isEventDraggingKey(n.id) ? " dragging" : ""}${isEvFocused() ? " event-focused" : ""}${spanPos() ? ` span-${spanPos()}` : ""}${isRecOcc() ? " recurring-occ" : ""}`}
                          style={{ "--cal-accent": `var(--n-${col()}-dot)` }}
                          draggable={canReschedule() && !isRecOcc() ? "true" : "false"}
                          onDragStart={(e) => {
                            setDraggingId(n.id);
                            e.dataTransfer?.setData("text/plain", String(n.id));
                            if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                          }}
                          onDragEnd={() => {
                            setDraggingId(null);
                            setDragOverDate(null);
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            setFocusedDate(cell.iso);
                            setFocusedEventId(n.id);
                            openCalendarNode(n, e.metaKey || e.ctrlKey);
                          }}
                          onAuxClick={(e) => {
                            if (e.button !== 1 || !props.onOpenNodeNewTab) return;
                            e.preventDefault();
                            e.stopPropagation();
                            openCalendarNode(n, true);
                          }}
                          onContextMenu={(e) => props.onOpenRowContextMenu?.(n, e)}
                          title={`${n.title || "Untitled"}${timeInfo().label ? ` · ${timeInfo().label}` : ""} · click or ↵ to open`}
                        >
                          <div class="calendar-event-head">
                            <Show when={icon()}>
                              <span class="calendar-event-icon">{icon()}</span>
                            </Show>
                            <Show when={isRecOcc()}>
                              <span class="calendar-rec-glyph" title="Recurring occurrence">↻</span>
                            </Show>
                            <span class="calendar-event-title">{n.title || "Untitled"}</span>
                          </div>
                          <Show when={timeInfo().label}>
                            <div class="calendar-event-time">{timeInfo().label}</div>
                          </Show>
                          <Show
                            when={
                              props.renderPropBadge &&
                              (props.visibleCols?.length ?? 0) > 0
                            }
                          >
                            <div class="calendar-event-props">
                              <For each={props.visibleCols ?? []}>
                                {(propCol) => props.renderPropBadge!(n, propCol)}
                              </For>
                            </div>
                          </Show>
                        </button>
                      );
                    }}
                  </For>

                  <Show when={addingDate() === cell.iso}>
                    <form
                      onClick={(e) => e.stopPropagation()}
                      onSubmit={(e) => void submitDayAdd(e, cell.iso)}
                    >
                      <input
                        ref={(el) => {
                          queueMicrotask(() => el.focus());
                        }}
                        class="inline-cell-input"
                        value={addDraft()}
                        onInput={(e) => setAddDraft(e.currentTarget.value)}
                        onBlur={() => {
                          if (!addDraft().trim()) setAddingDate(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === "Escape") {
                            e.preventDefault();
                            e.stopPropagation();
                            setAddingDate(null);
                            setAddDraft("");
                            e.currentTarget.blur();
                            restoreWrapFocus();
                            return;
                          }
                          if (e.key === "Enter" && e.shiftKey && props.onAddNew) {
                            e.preventDefault();
                            e.stopPropagation();
                            setAddingDate(null);
                            setAddDraft("");
                            props.onAddNew(datePropsFor(cell.iso));
                          }
                        }}
                        placeholder={`New ${props.addLabel || "event"}...`}
                      />
                    </form>
                  </Show>
                </div>
              </div>
            );
          }}
        </For>
      </div>

      {/* Mobile Selected-Day Agenda (compact calendar style on narrow screens) */}
      {(() => {
        const selectedIso = () => focusedDate() || todayIso;
        const dayItems = () => nodesByDate().map.get(selectedIso()) ?? [];
        const formattedDay = () => {
          const iso = selectedIso();
          const [y, m, d] = iso.split("-").map(Number);
          if (!y || !m || !d) return iso;
          const dt = new Date(y, m - 1, d);
          return dt.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
        };
        return (
          <div class="calendar-mobile-agenda">
            <div class="calendar-mobile-agenda-head">
              <div class="calendar-mobile-agenda-title-group">
                <span class="calendar-mobile-agenda-date">{formattedDay()}</span>
                <span class="calendar-mobile-agenda-count">
                  {dayItems().length === 0
                    ? "No events"
                    : `${dayItems().length} ${dayItems().length === 1 ? "event" : "events"}`}
                </span>
              </div>
              <Show when={(props.onQuickCreate && props.dateField !== "updated_at") || props.onAddNew}>
                <div class="calendar-mobile-agenda-actions">
                  <Show when={props.onAddNew && props.onQuickCreate && props.dateField !== "updated_at"}>
                    <button
                      type="button"
                      class="btn compact"
                      title="Add with full fields for this date"
                      onClick={() => {
                        setAddingDate(null);
                        setAddDraft("");
                        props.onAddNew?.(datePropsFor(selectedIso()));
                      }}
                    >
                      + Fields
                    </button>
                  </Show>
                  <button
                    type="button"
                    class={addingDate() === selectedIso() ? "btn compact" : "btn compact primary"}
                    onClick={() => {
                      const iso = selectedIso();
                      if (addingDate() === iso) {
                        setAddingDate(null);
                        setAddDraft("");
                        return;
                      }
                      if (props.onAddNew && (!props.onQuickCreate || props.dateField === "updated_at")) {
                        props.onAddNew(datePropsFor(iso));
                      } else {
                        openInlineAddOnDay(iso);
                      }
                    }}
                  >
                    {addingDate() === selectedIso() ? "Cancel" : "+ Add"}
                  </button>
                </div>
              </Show>
            </div>
            <Show when={addingDate() === selectedIso()}>
              <form
                class="calendar-mobile-add-form"
                onSubmit={(e) => void submitDayAdd(e, selectedIso())}
              >
                <input
                  class="input compact"
                  style="flex: 1; min-width: 0"
                  value={addDraft()}
                  onInput={(e) => setAddDraft(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setAddingDate(null);
                      setAddDraft("");
                    }
                  }}
                  placeholder={`New ${props.addLabel || "event"}...`}
                  autofocus
                />
                <button type="submit" class="btn compact primary" disabled={!addDraft().trim()}>
                  Add
                </button>
                <button
                  type="button"
                  class="icon-btn"
                  aria-label="Close quick add"
                  title="Close"
                  onClick={() => {
                    setAddingDate(null);
                    setAddDraft("");
                  }}
                >
                  ×
                </button>
              </form>
            </Show>
            <Show
              when={dayItems().length > 0}
              fallback={<div class="muted calendar-mobile-agenda-empty">Tap any day with dots to view its events</div>}
            >
              <div class="calendar-mobile-agenda-list">
                <For each={dayItems()}>
                  {(n) => {
                    const col = () => colorForNode(n);
                    const isRecOcc = () => nodesByDate().recurringKeys.has(`${n.id}:${selectedIso()}`);
                    const doneKey = () => {
                      for (const k of Object.keys(n.props)) {
                        if (/^(done|completed|complete)$/i.test(k) && typeof n.props[k] === "boolean") {
                          return k;
                        }
                      }
                      return null;
                    };
                    const isDone = () => {
                      const k = doneKey();
                      return k ? parseCheckboxValue(n.props[k]) : false;
                    };
                    return (
                      <div class="calendar-mobile-agenda-item-wrap">
                        <Show when={props.onQuickPropChange && doneKey()}>
                          {(k) => (
                            <button
                              type="button"
                              class={isDone() ? "calendar-agenda-check done" : "calendar-agenda-check"}
                              aria-label={isDone() ? `Mark "${n.title}" not done` : `Mark "${n.title}" done`}
                              onClick={(e) => {
                                e.stopPropagation();
                                props.onQuickPropChange?.(n, k(), !isDone());
                              }}
                            >
                              {isDone() ? <IconCheckSquare size={14} /> : <IconSquare size={14} />}
                            </button>
                          )}
                        </Show>
                        <button
                          type="button"
                          class="calendar-mobile-agenda-item"
                          onClick={() => openCalendarNode(n)}
                        >
                          <Show when={!doneKey() || !props.onQuickPropChange}>
                            <span class={`status-mini-dot ndot-${col()}`} />
                          </Show>
                          <div class="calendar-mobile-agenda-body">
                            <div class="calendar-mobile-agenda-title-row">
                              <Show when={isRecOcc()}>
                                <span class="calendar-rec-glyph" title="Recurring occurrence">↻</span>
                              </Show>
                              <span
                                class={
                                  isDone()
                                    ? "calendar-mobile-agenda-title is-done"
                                    : "calendar-mobile-agenda-title"
                                }
                              >
                                {n.title}
                              </span>
                            </div>
                            <Show
                              when={
                                props.renderPropBadge &&
                                (props.visibleCols?.length ?? 0) > 0
                              }
                            >
                              <div class="calendar-mobile-agenda-props">
                                <For each={props.visibleCols ?? []}>
                                  {(propCol) => props.renderPropBadge!(n, propCol)}
                                </For>
                              </div>
                            </Show>
                          </div>
                          <span class="muted" style="font-size: 15px">›</span>
                        </button>
                      </div>
                    );
                  }}
                </For>
              </div>
            </Show>
          </div>
        );
      })()}
      </Show>

      {/* Calendar Period Summary Footer (e.g., weekly Hours sum!) */}
      <div class="calendar-summary-footer">
        <span class="calendar-summary-count">
          <strong>{headerPeriodTitle()}</strong>
          <span class="muted">
            {" · "}
            {visiblePeriodNodes().length}{" "}
            {visiblePeriodNodes().length === 1 ? "entry" : "entries"}
          </span>
        </span>
        <Show when={(props.summaryFieldOptions?.length ?? 0) > 0}>
          <div class="calendar-summary-controls" onPointerDown={(e) => e.stopPropagation()}>
            <Show when={periodSummaryText()}>
              <span class="calendar-summary-total">
                {effectiveSummaryCol()}: <strong>{periodSummaryText()}</strong>
              </span>
            </Show>
            <Show when={props.onChangeSummary}>
              <select
                class="input compact calendar-summary-select"
                aria-label="Summary column"
                title="Column to summarize for this period"
                value={effectiveSummaryCol()}
                onChange={(e) =>
                  props.onChangeSummary?.(
                    e.currentTarget.value,
                    effectiveSummaryAgg() === "none" ? "sum" : effectiveSummaryAgg(),
                  )
                }
              >
                <For each={props.summaryFieldOptions ?? []}>
                  {(c) => <option value={c}>{c}</option>}
                </For>
              </select>
              <select
                class="input compact calendar-summary-select"
                aria-label="Summary calculation"
                title="Summary calculation"
                value={effectiveSummaryAgg()}
                onChange={(e) =>
                  props.onChangeSummary?.(
                    effectiveSummaryCol(),
                    e.currentTarget.value as ColumnSummaryAgg,
                  )
                }
              >
                <option value="sum">Sum</option>
                <option value="avg">Avg</option>
                <option value="min">Min</option>
                <option value="max">Max</option>
                <option value="count">Count</option>
                <option value="none">Hide</option>
              </select>
            </Show>
          </div>
        </Show>
      </div>

      </div>

      {/* Time-Blocking Unscheduled Side Drawer (drag onto any day or hour slot; drop here to unschedule) */}
      <Show when={showUnscheduled()}>
        <aside
          class={
            drawerDragOver()
              ? "calendar-unscheduled-drawer drag-over"
              : "calendar-unscheduled-drawer"
          }
          onDragOver={(e) => {
            if (!canReschedule() || draggingId() === null) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
            if (!drawerDragOver()) setDrawerDragOver(true);
          }}
          onDragLeave={(e) => {
            if (e.currentTarget === e.target) setDrawerDragOver(false);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDrawerDragOver(false);
            const rawId = draggingId() ?? Number(e.dataTransfer?.getData("text/plain") || 0);
            setDraggingId(null);
            if (!rawId || !canReschedule()) return;
            const moved = props.nodes.find((x) => x.id === rawId);
            if (moved && extractDateKey(moved, props.dateField)) {
              unscheduleNode(moved);
            }
          }}
        >
          <div class="calendar-drawer-head">
            <div class="calendar-drawer-title">
              <strong>Unscheduled</strong>
              <span class="calendar-drawer-count">{nodesByDate().unscheduled.length}</span>
            </div>
            <button
              type="button"
              class="icon-btn"
              title="Close unscheduled drawer"
              aria-label="Close unscheduled drawer"
              onClick={() => setShowUnscheduled(false)}
            >
              ×
            </button>
          </div>
          <div class="muted calendar-drawer-hint">
            {canReschedule()
              ? "Drag onto a day or hour slot to time-block, or drop an event here to unschedule."
              : "Items without a date."}
          </div>
          <Show when={nodesByDate().unscheduled.length > 3}>
            <input
              type="search"
              class="input compact calendar-drawer-search"
              value={unscheduledFilter()}
              onInput={(e) => setUnscheduledFilter(e.currentTarget.value)}
              placeholder="Filter unscheduled…"
              onPointerDown={(e) => e.stopPropagation()}
            />
          </Show>
          <div class="calendar-drawer-list">
            <Show
              when={filteredUnscheduled().length > 0}
              fallback={
                <div class="muted" style="font-size: 11.5px; padding: 8px 4px">
                  {unscheduledFilter().trim()
                    ? "No matching unscheduled items."
                    : "All items are scheduled."}
                </div>
              }
            >
              <For each={filteredUnscheduled()}>
                {(n) => {
                  const col = () => colorForNode(n);
                  const srcName = () => props.collectionNameByNodeId?.get(n.id) ?? "";
                  const scheduleTargetIso = () => focusedDate() || todayIso;
                  return (
                    <div
                      class={
                        isEventDraggingKey(n.id)
                          ? "calendar-drawer-card dragging"
                          : "calendar-drawer-card"
                      }
                      style={{ "--cal-accent": `var(--n-${col()}-dot)` }}
                      draggable={canReschedule() ? "true" : "false"}
                      onDragStart={(e) => {
                        if (!canReschedule()) return;
                        setDraggingId(n.id);
                        e.dataTransfer?.setData("text/plain", String(n.id));
                        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
                      }}
                      onDragEnd={() => {
                        setDraggingId(null);
                        setDragOverDate(null);
                        setDragOverSlot(null);
                        setDrawerDragOver(false);
                      }}
                      onContextMenu={(e) => props.onOpenRowContextMenu?.(n, e)}
                    >
                      <button
                        type="button"
                        class="calendar-drawer-card-main"
                        onClick={(e) => openCalendarNode(n, e.metaKey || e.ctrlKey)}
                        title="Open item · drag onto calendar to schedule"
                      >
                        <span class="calendar-drawer-card-title">{n.title || "Untitled"}</span>
                        <Show when={isMultiSource() && srcName()}>
                          <span class="calendar-drawer-card-src">{srcName()}</span>
                        </Show>
                      </button>
                      <Show when={canReschedule()}>
                        <button
                          type="button"
                          class="calendar-drawer-quick-sched"
                          title={`Schedule for ${scheduleTargetIso() === todayIso ? "Today" : formatShortIso(scheduleTargetIso())}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            rescheduleNodeToDate(n, scheduleTargetIso());
                          }}
                        >
                          {scheduleTargetIso() === todayIso ? "Today" : formatShortIso(scheduleTargetIso())}
                        </button>
                      </Show>
                    </div>
                  );
                }}
              </For>
            </Show>
          </div>
          <Show when={props.onQuickCreate && props.dateField !== "updated_at"}>
            <form
              class="calendar-drawer-add"
              onSubmit={(e) => void submitUnscheduledAdd(e)}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <input
                type="text"
                class="input compact"
                value={unscheduledDraft()}
                onInput={(e) => setUnscheduledDraft(e.currentTarget.value)}
                placeholder={`+ Unscheduled ${props.addLabel || "item"}…`}
              />
            </form>
          </Show>
        </aside>
      </Show>
      </div>
    </div>
  );
}
