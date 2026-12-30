import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { BottomSheet } from "../../BottomSheet";
import { IconCalendar, IconCheck, IconCheckSquare, IconChevronDown, IconChevronLeft, IconChevronRight, IconExternalLink, IconSquare, IconTrash } from "../../Icons";
import { useTheme } from "../../theme";
import { pillColorsForValue, shiftIsoDate, todayIso, type TimelineZoom, type TrackrNode } from "../../types";
import { type ExtraViewProps, TIMELINE_EMBEDDED_PAGE_SIZE, TIMELINE_UNSCHEDULED_PAGE_SIZE, isoFromDate, addDays, parseLocalIsoDayMs, extractDateRange, styles } from "./shared";

/**
 * Evenly samples timeline era ruler groups when there are many unique years so the
 * compact ruler track never mounts hundreds of overlapping native Pressable dots.
 */
export function sampleTimelineEraRulerGroups<T>(groups: readonly T[], maxDots = 60): T[] {
  if (groups.length <= maxDots) return [...groups];
  const safeMax = Math.max(2, maxDots);
  const out: T[] = [];
  const lastIdx = groups.length - 1;
  for (let i = 0; i < safeMax; i += 1) {
    const idx = Math.round((i / (safeMax - 1)) * lastIdx);
    out.push(groups[idx]);
  }
  return out;
}


/* ============================================================================
 * 2. TIMELINE VIEW (Mobile-first Gantt with zoom, pan, quick-reschedule & numeric era mode)
 * ============================================================================ */
const TIMELINE_SHORT_MONTHS = [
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
const TIMELINE_SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export const TIMELINE_ZOOM_CONFIG: Record<
  TimelineZoom,
  { dayW: number; windowDays: number; shiftDays: number; label: string }
> = {
  week: { dayW: 52, windowDays: 14, shiftDays: 7, label: "Week" },
  month: { dayW: 44, windowDays: 31, shiftDays: 14, label: "Month" },
  quarter: { dayW: 44, windowDays: 63, shiftDays: 28, label: "Quarter" },
};

function formatFriendlyTimelineDate(iso: string): string {
  const d = parseIsoDateLocal(iso);
  if (!d) return iso;
  return `${TIMELINE_SHORT_DAYS[d.getDay()]}, ${TIMELINE_SHORT_MONTHS[d.getMonth()]} ${d.getDate()}`;
}

function parseIsoDateLocal(iso: string | null): Date | null {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return null;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (
    d.getFullYear() !== parts[0] ||
    d.getMonth() !== parts[1] - 1 ||
    d.getDate() !== parts[2]
  ) {
    return null;
  }
  return d;
}

function diffDaysLocal(aMs: number, bMs: number): number {
  return Math.round((aMs - bMs) / 86_400_000);
}

export function TimelineCollectionView({
  rows,
  activeSavedView,
  primaryDateField,
  primarySelectField,
  onOpenRow,
  onUpdateRowProps,
  onPatchActiveView,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
  primaryScroll = false,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const handleRowTap = (node: TrackrNode) => {
    if (selectMode && onToggleSelectRow) {
      void Haptics.selectionAsync();
      onToggleSelectRow(node.id);
    } else {
      onOpenRow(node);
    }
  };
  const startField = activeSavedView?.startDateField || primaryDateField;
  const endField = activeSavedView?.endDateField;
  const canSchedule = startField !== "updated_at";
  const today = todayIso();
  const todayDate = useMemo(() => parseIsoDateLocal(today) ?? new Date(), [today]);
  const todayMs = todayDate.getTime();

  const [zoom, setZoom] = useState<TimelineZoom>(activeSavedView?.timelineZoom ?? "week");
  const [displayMode, setDisplayMode] = useState<"agenda" | "bars">("agenda");
  useEffect(() => {
    if (activeSavedView?.timelineZoom) {
      setZoom(activeSavedView.timelineZoom);
    }
  }, [activeSavedView?.timelineZoom]);

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const [editingNodeId, setEditingNodeId] = useState<number | null>(null);
  const [draftStart, setDraftStart] = useState("");
  const [draftEnd, setDraftEnd] = useState("");
  const [unschedLimit, setUnschedLimit] = useState(12);
  const [embeddedChronoLimit, setEmbeddedChronoLimit] = useState(TIMELINE_EMBEDDED_PAGE_SIZE);
  const [embeddedGanttLimit, setEmbeddedGanttLimit] = useState(TIMELINE_EMBEDDED_PAGE_SIZE);

  // Partition ISO-dated items
  const { scheduled, unscheduled } = useMemo(() => {
    const sched: Array<{
      node: TrackrNode;
      startIso: string;
      endIso: string;
      sMs: number;
      eMs: number;
    }> = [];
    const unsched: TrackrNode[] = [];
    for (const r of rows) {
      const { start, end } = extractDateRange(r, startField, endField);
      const sMs = parseLocalIsoDayMs(start);
      if (sMs === null || !start) {
        unsched.push(r);
        continue;
      }
      const rawEMs = parseLocalIsoDayMs(end);
      const eMs = rawEMs !== null && rawEMs >= sMs ? rawEMs : sMs;
      sched.push({
        node: r,
        startIso: start,
        endIso: rawEMs !== null && rawEMs >= sMs && end ? end : start,
        sMs,
        eMs,
      });
    }
    sched.sort((a, b) => a.sMs - b.sMs || (a.node.title || "").localeCompare(b.node.title || ""));
    return { scheduled: sched, unscheduled: unsched };
  }, [rows, startField, endField]);

  // Numeric / era year mode detection (matches desktop TimelineView)
  const numericAxisField = useMemo(() => {
    if (startField && startField !== "updated_at") {
      const hasNumeric = rows.some((n) => {
        const v = n.props?.[startField];
        if (v === undefined || v === null || v === "" || typeof v === "boolean") return false;
        const s = String(v).trim();
        return !/^\d{4}-\d{2}-\d{2}/.test(s) && Number.isFinite(Number(s));
      });
      if (hasNumeric) return startField;
    }
    for (const candidate of ["year", "wy", "era_year", "age", "order"]) {
      const hasNumeric = rows.some((n) => {
        const v = n.props?.[candidate];
        return (
          v !== undefined &&
          v !== null &&
          v !== "" &&
          typeof v !== "boolean" &&
          Number.isFinite(Number(v))
        );
      });
      if (hasNumeric) return candidate;
    }
    return null;
  }, [rows, startField]);

  const numericData = useMemo(() => {
    if (!numericAxisField) {
      return {
        field: "",
        entries: [] as Array<{ node: TrackrNode; start: number; end: number | null }>,
        unscheduled: rows,
        min: 0,
        max: 1,
        groups: [] as Array<[number, Array<{ node: TrackrNode; start: number; end: number | null }>]>,
      };
    }
    const entries: Array<{ node: TrackrNode; start: number; end: number | null }> = [];
    const unsched: TrackrNode[] = [];
    for (const n of rows) {
      const raw = n.props?.[numericAxisField];
      if (raw === undefined || raw === null || raw === "" || typeof raw === "boolean") {
        unsched.push(n);
        continue;
      }
      const num = Number(raw);
      if (!Number.isFinite(num)) {
        unsched.push(n);
        continue;
      }
      const rawEnd = n.props?.["end-year"] ?? n.props?.end_year;
      const endNum =
        rawEnd !== undefined && rawEnd !== null && rawEnd !== "" && typeof rawEnd !== "boolean"
          ? Number(rawEnd)
          : NaN;
      entries.push({ node: n, start: num, end: Number.isFinite(endNum) ? endNum : null });
    }
    entries.sort((a, b) => a.start - b.start || (a.node.title || "").localeCompare(b.node.title || ""));
    const min = entries.length > 0 ? entries[0].start : 0;
    const max = entries.length > 0 ? entries[entries.length - 1].start : 1;
    const byYear = new Map<number, Array<{ node: TrackrNode; start: number; end: number | null }>>();
    for (const e of entries) {
      if (!byYear.has(e.start)) byYear.set(e.start, []);
      byYear.get(e.start)!.push(e);
    }
    return {
      field: numericAxisField,
      entries,
      unscheduled: unsched,
      min,
      max,
      groups: Array.from(byYear.entries()),
    };
  }, [rows, numericAxisField]);

  const isNumericMode = useMemo(() => {
    if (numericData.entries.length === 0) return false;
    if (startField === numericData.field) return true;
    return scheduled.length === 0;
  }, [numericData, startField, scheduled.length]);

  const [chronoTypeFilter, setChronoTypeFilter] = useState<string>("all");
  const [selectedEraYear, setSelectedEraYear] = useState<number | null>(null);
  const [showUnscheduled, setShowUnscheduled] = useState(
    () => scheduled.length === 0 || unscheduled.length <= 5,
  );

  const chronoTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const e of numericData.entries) {
      const t = String(e.node.props?.type ?? "").trim().toLowerCase() || "other";
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [numericData.entries]);

  const filteredChronoGroups = useMemo(() => {
    let groups = numericData.groups;
    if (chronoTypeFilter !== "all") {
      groups = groups
        .map(
          ([yr, list]) =>
            [
              yr,
              list.filter(
                (e) =>
                  (String(e.node.props?.type ?? "").trim().toLowerCase() || "other") ===
                  chronoTypeFilter,
              ),
            ] as [number, typeof list],
        )
        .filter(([, list]) => list.length > 0);
    }
    if (selectedEraYear !== null) {
      const exact = groups.filter(([yr]) => yr === selectedEraYear);
      if (exact.length > 0) return exact;
    }
    return groups;
  }, [numericData.groups, chronoTypeFilter, selectedEraYear]);

  type FlatChronoRow =
    | { kind: "year"; year: number }
    | { kind: "item"; item: { node: TrackrNode; start: number; end: number | null } };

  const flatChronoRows = useMemo<FlatChronoRow[]>(() => {
    const out: FlatChronoRow[] = [];
    for (const [yr, list] of filteredChronoGroups) {
      out.push({ kind: "year", year: yr });
      for (const item of list) {
        out.push({ kind: "item", item });
      }
    }
    return out;
  }, [filteredChronoGroups]);

  const sampledRulerGroups = useMemo(
    () => sampleTimelineEraRulerGroups(numericData.groups, 60),
    [numericData.groups],
  );

  // Smart initial anchor date: center near today if items overlap near today, else jump to earliest scheduled item
  const computeSmartAnchor = () => {
    const defaultStart = isoFromDate(addDays(todayDate, -2));
    if (scheduled.length === 0) return defaultStart;
    const nearMin = addDays(todayDate, -14).getTime();
    const nearMax = addDays(todayDate, 35).getTime();
    const hasNearToday = scheduled.some((s) => s.eMs >= nearMin && s.sMs <= nearMax);
    if (hasNearToday) return defaultStart;
    const earliest = parseIsoDateLocal(scheduled[0].startIso);
    return earliest ? isoFromDate(addDays(earliest, -2)) : defaultStart;
  };

  const [anchorIso, setAnchorIso] = useState<string>(() => computeSmartAnchor());
  const anchorDate = useMemo(() => parseIsoDateLocal(anchorIso) ?? todayDate, [anchorIso, todayDate]);
  const anchorMs = anchorDate.getTime();

  const zoomCfg = TIMELINE_ZOOM_CONFIG[zoom];
  const dayW = zoomCfg.dayW;
  const windowDays = zoomCfg.windowDays;
  const trackWidth = Math.max(320, windowDays * dayW);
  const windowEndDate = useMemo(() => addDays(anchorDate, windowDays - 1), [anchorDate, windowDays]);
  const windowEndMs = windowEndDate.getTime();

  const days = useMemo(() => {
    const out: Array<{
      iso: string;
      dayNum: number;
      weekday: number;
      monthIdx: number;
      isToday: boolean;
      isWeekend: boolean;
      isMonthStart: boolean;
      label: string;
    }> = [];
    for (let i = 0; i < windowDays; i++) {
      const d = addDays(anchorDate, i);
      const iso = isoFromDate(d);
      const dow = d.getDay();
      const dayNum = d.getDate();
      const isMonthStart = dayNum === 1 || i === 0;
      const label =
        zoom === "week"
          ? `${TIMELINE_SHORT_DAYS[dow]} ${dayNum}`
          : zoom === "month"
            ? isMonthStart
              ? `${TIMELINE_SHORT_MONTHS[d.getMonth()]} ${dayNum}`
              : String(dayNum)
            : `${d.getMonth() + 1}/${dayNum}`;
      out.push({
        iso,
        dayNum,
        weekday: dow,
        monthIdx: d.getMonth(),
        isToday: iso === today,
        isWeekend: dow === 0 || dow === 6,
        isMonthStart,
        label,
      });
    }
    return out;
  }, [anchorDate, windowDays, zoom, today]);

  const visibleScheduled = useMemo(
    () => scheduled.filter((item) => item.eMs >= anchorMs && item.sMs <= windowEndMs),
    [scheduled, anchorMs, windowEndMs],
  );
  const outsideCount = scheduled.length - visibleScheduled.length;

  const rangeTitle = useMemo(() => {
    const s = anchorDate;
    const e = windowEndDate;
    if (s.getMonth() === e.getMonth() && s.getFullYear() === e.getFullYear()) {
      return `${TIMELINE_SHORT_MONTHS[s.getMonth()]} ${s.getFullYear()}`;
    }
    if (s.getFullYear() === e.getFullYear()) {
      return `${TIMELINE_SHORT_MONTHS[s.getMonth()]} – ${TIMELINE_SHORT_MONTHS[e.getMonth()]} ${e.getFullYear()}`;
    }
    return `${TIMELINE_SHORT_MONTHS[s.getMonth()]} ${s.getFullYear()} – ${TIMELINE_SHORT_MONTHS[e.getMonth()]} ${e.getFullYear()}`;
  }, [anchorDate, windowEndDate]);

  const todayOffsetDays = diffDaysLocal(todayMs, anchorMs);
  const todayOffsetPx =
    todayOffsetDays >= 0 && todayOffsetDays < windowDays
      ? Math.round((todayOffsetDays + 0.5) * dayW)
      : null;

  const handleChangeZoom = (next: TimelineZoom) => {
    if (next === zoom) return;
    void Haptics.selectionAsync();
    setZoom(next);
    onPatchActiveView?.({ timelineZoom: next });
  };

  const shiftWindow = (dir: -1 | 1) => {
    void Haptics.selectionAsync();
    setAnchorIso((cur) => shiftIsoDate(cur, dir * zoomCfg.shiftDays));
  };

  const jumpToday = () => {
    void Haptics.selectionAsync();
    setAnchorIso(isoFromDate(addDays(todayDate, -2)));
    scrollRef.current?.scrollTo({ x: 0, animated: true });
  };

  const jumpToEarliest = () => {
    if (scheduled.length === 0) return;
    void Haptics.selectionAsync();
    setAnchorIso(shiftIsoDate(scheduled[0].startIso, -2));
    scrollRef.current?.scrollTo({ x: 0, animated: true });
  };

  // Write dates back using either separate endDateField or single-field inline range (YYYY-MM-DD..YYYY-MM-DD)
  const commitDateRange = (node: TrackrNode, startIso: string, endIso: string) => {
    if (!canSchedule) return;
    const sMs = parseLocalIsoDayMs(startIso);
    const eMs = parseLocalIsoDayMs(endIso);
    if (sMs === null) return;
    const safeEnd = eMs !== null && eMs >= sMs ? endIso : startIso;
    if (endField && endField !== startField) {
      onUpdateRowProps(node, { [startField]: startIso, [endField]: safeEnd });
    } else {
      onUpdateRowProps(node, {
        [startField]: safeEnd === startIso ? startIso : `${startIso}..${safeEnd}`,
      });
    }
  };

  const clearDateRange = (node: TrackrNode) => {
    if (!canSchedule) return;
    if (endField && endField !== startField) {
      onUpdateRowProps(node, { [startField]: null, [endField]: null });
    } else {
      onUpdateRowProps(node, { [startField]: null });
    }
  };

  const openQuickSchedule = (node: TrackrNode) => {
    if (!canSchedule) {
      onOpenRow(node);
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    const { start, end } = extractDateRange(node, startField, endField);
    setEditingNodeId(node.id);
    setDraftStart(start ?? today);
    setDraftEnd(end ?? start ?? today);
  };

  const editingNode = useMemo(
    () => (editingNodeId !== null ? rows.find((r) => r.id === editingNodeId) ?? null : null),
    [editingNodeId, rows],
  );

  const nudgeEditingRange = (deltaStart: number, deltaEnd: number) => {
    if (!editingNode) return;
    const curS = parseIsoDateLocal(draftStart) ? draftStart : today;
    const curE = parseIsoDateLocal(draftEnd) ? draftEnd : curS;
    const nextS = shiftIsoDate(curS, deltaStart);
    let nextE = shiftIsoDate(curE, deltaEnd);
    const nsMs = parseLocalIsoDayMs(nextS) ?? todayMs;
    const neMs = parseLocalIsoDayMs(nextE) ?? nsMs;
    if (neMs < nsMs) nextE = nextS;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setDraftStart(nextS);
    setDraftEnd(nextE);
    commitDateRange(editingNode, nextS, nextE);
  };

  const moveEditingToToday = () => {
    if (!editingNode) return;
    const sMs = parseLocalIsoDayMs(draftStart);
    const eMs = parseLocalIsoDayMs(draftEnd);
    const dur = sMs !== null && eMs !== null && eMs >= sMs ? diffDaysLocal(eMs, sMs) : 0;
    const nextS = today;
    const nextE = shiftIsoDate(today, dur);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setDraftStart(nextS);
    setDraftEnd(nextE);
    commitDateRange(editingNode, nextS, nextE);
  };

  const editingDurationDays = useMemo(() => {
    const sMs = parseLocalIsoDayMs(draftStart);
    const eMs = parseLocalIsoDayMs(draftEnd);
    if (sMs === null) return 0;
    if (eMs === null || eMs < sMs) return 1;
    return diffDaysLocal(eMs, sMs) + 1;
  }, [draftStart, draftEnd]);

  // Numeric / Era Year Timeline Mode (matching desktop TimelineView)
  if (isNumericMode) {
    const span = Math.max(1, numericData.max - numericData.min);
    const yearPrefix =
      numericData.field === "wy" || numericData.field === "year" ? "WY" : numericData.field;

    const chronoHeader = (
      <View style={{ gap: 10 }}>
        <View style={styles.viewInfoRow}>
          <Text style={[styles.timelineRangeTitle, { color: theme.text }]} numberOfLines={1}>
            {yearPrefix} {numericData.min} → {numericData.max}
          </Text>
          <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
            {numericData.entries.length} milestones · {numericData.field}
          </Text>
        </View>

        {/* Type filter pills */}
        {chronoTypes.length > 1 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipRow}
          >
            <Pressable
              style={[
                styles.timelinePill,
                {
                  backgroundColor: chronoTypeFilter === "all" ? theme.accentBg : theme.bgCard,
                  borderColor: chronoTypeFilter === "all" ? theme.accent : theme.border,
                },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setChronoTypeFilter("all");
                setSelectedEraYear(null);
                setEmbeddedChronoLimit(TIMELINE_EMBEDDED_PAGE_SIZE);
              }}
            >
              <Text
                style={[
                  styles.timelinePillTxt,
                  { color: chronoTypeFilter === "all" ? theme.accent : theme.text },
                ]}
              >
                All ({numericData.entries.length})
              </Text>
            </Pressable>
            {chronoTypes.map(([tName, cnt]) => {
              const active = chronoTypeFilter === tName;
              return (
                <Pressable
                  key={tName}
                  style={[
                    styles.timelinePill,
                    {
                      backgroundColor: active ? theme.accentBg : theme.bgCard,
                      borderColor: active ? theme.accent : theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setChronoTypeFilter(tName);
                    setSelectedEraYear(null);
                    setEmbeddedChronoLimit(TIMELINE_EMBEDDED_PAGE_SIZE);
                  }}
                >
                  <Text
                    style={[
                      styles.timelinePillTxt,
                      { color: active ? theme.accent : theme.text },
                    ]}
                  >
                    {tName} ({cnt})
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        )}

        {/* Interactive Proportional Era Ruler */}
        <View
          style={[
            styles.eraRulerCard,
            { backgroundColor: theme.bgCard, borderColor: theme.border },
          ]}
        >
          <View style={[styles.eraRulerTrack, { backgroundColor: theme.border }]}>
            {sampledRulerGroups.map(([yr, items]) => {
              const pct = Math.max(2, Math.min(98, ((yr - numericData.min) / span) * 100));
              const active = selectedEraYear === yr;
              const statusVal = primarySelectField
                ? String(items[0]?.node.props?.[primarySelectField.name] ?? "")
                : "";
              const c = statusVal
                ? pillColorsForValue(statusVal, theme.mode)
                : { bg: theme.accent, fg: theme.accent, border: theme.accent };
              return (
                <Pressable
                  key={yr}
                  hitSlop={14}
                  style={[
                    styles.eraRulerDot,
                    {
                      left: `${pct}%`,
                      backgroundColor: active ? theme.accent : c.fg,
                      borderColor: theme.bgCard,
                      transform: [{ translateX: -7 }, { scale: active ? 1.25 : 1 }],
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setSelectedEraYear((prev) => (prev === yr ? null : yr));
                  }}
                />
              );
            })}
          </View>
          <View style={styles.eraRulerLabels}>
            <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
              {yearPrefix} {numericData.min}
            </Text>
            {selectedEraYear !== null ? (
              <Pressable onPress={() => setSelectedEraYear(null)}>
                <Text style={[styles.metaTxt, { color: theme.accent, fontWeight: "700" }]}>
                  Showing {yearPrefix} {selectedEraYear} · Show all
                </Text>
              </Pressable>
            ) : (
              <Text style={[styles.metaTxt, { color: theme.textDim }]}>
                Tap a dot to focus year
              </Text>
            )}
            <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
              {yearPrefix} {numericData.max}
            </Text>
          </View>
        </View>
      </View>
    );

    const renderChronoRow = (entry: FlatChronoRow) => {
      if (entry.kind === "year") {
        return (
          <View key={`yr-${entry.year}`} style={[styles.eraYearHeader, { marginTop: 4 }]}>
            <View
              style={[
                styles.eraYearBadge,
                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
              ]}
            >
              <Text style={[styles.eraYearBadgeTxt, { color: theme.accent }]}>
                {yearPrefix} {entry.year}
              </Text>
            </View>
            <View style={[styles.eraYearLine, { backgroundColor: theme.border }]} />
          </View>
        );
      }
      const { item } = entry;
      const statusVal = primarySelectField
        ? String(item.node.props?.[primarySelectField.name] ?? "")
        : "";
      const c = statusVal
        ? pillColorsForValue(statusVal, theme.mode)
        : { bg: theme.accentBg, fg: theme.accent, border: theme.accentBorder };
      const typeTag = item.node.props?.type ? String(item.node.props.type) : "";
      const subTag = item.node.props?.subtype ? String(item.node.props.subtype) : "";
      const creators = item.node.props?.creators
        ? String(item.node.props.creators).replace(/\[\[|\]\]/g, "")
        : "";
      const isSel = Boolean(selectMode && selectedRowIds?.has(item.node.id));
      return (
        <Pressable
          key={`it-${item.node.id}`}
          style={[
            styles.eraItemCard,
            {
              backgroundColor: isSel ? theme.accentBg : theme.bgCard,
              borderColor: isSel ? theme.accent : theme.border,
            },
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            handleRowTap(item.node);
          }}
        >
          {selectMode ? (
            isSel ? (
              <IconCheckSquare size={16} color={theme.accent} />
            ) : (
              <IconSquare size={16} color={theme.textDim} />
            )
          ) : (
            <View style={[styles.eraItemDot, { backgroundColor: c.fg }]} />
          )}
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={2}>
              {item.node.title || "Untitled"}
            </Text>
            {(item.end !== null || typeTag || subTag || creators) && (
              <View style={styles.eraTagRow}>
                {item.end !== null && (
                  <Text
                    style={[
                      styles.eraSubTag,
                      { backgroundColor: theme.bgElevated, color: theme.textMuted },
                    ]}
                  >
                    {yearPrefix} {item.start}–{item.end}
                  </Text>
                )}
                {typeTag ? (
                  <Text
                    style={[
                      styles.eraSubTag,
                      { backgroundColor: c.bg, color: c.fg },
                    ]}
                  >
                    {typeTag}
                  </Text>
                ) : null}
                {subTag ? (
                  <Text style={[styles.metaTxt, { color: theme.textDim }]}>{subTag}</Text>
                ) : null}
                {creators ? (
                  <Text
                    style={[styles.metaTxt, { color: theme.textDim }]}
                    numberOfLines={1}
                  >
                    {creators}
                  </Text>
                ) : null}
              </View>
            )}
          </View>
          <IconChevronRight size={14} color={theme.textDim} />
        </Pressable>
      );
    };

    const undatedCard = numericData.unscheduled.length > 0 ? (
      <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border, marginTop: 4 }]}>
        <Pressable
          style={styles.subCardHeadRow}
          onPress={() => setShowUnscheduled((v) => !v)}
        >
          <Text style={[styles.subCardHead, { color: theme.textMuted, paddingHorizontal: 0, paddingVertical: 0 }]}>
            Undated ({numericData.unscheduled.length})
          </Text>
          {showUnscheduled ? (
            <IconChevronDown size={14} color={theme.textMuted} />
          ) : (
            <IconChevronRight size={14} color={theme.textMuted} />
          )}
        </Pressable>
        {showUnscheduled && (
          <>
            {numericData.unscheduled.slice(0, unschedLimit).map((n) => {
              const isSel = Boolean(selectMode && selectedRowIds?.has(n.id));
              return (
                <Pressable
                  key={n.id}
                  style={[
                    styles.unschedRow,
                    {
                      borderTopColor: theme.rowSep,
                      backgroundColor: isSel ? theme.accentBg : "transparent",
                    },
                  ]}
                  onPress={() => handleRowTap(n)}
                >
                  {selectMode &&
                    (isSel ? (
                      <IconCheckSquare size={15} color={theme.accent} />
                    ) : (
                      <IconSquare size={15} color={theme.textDim} />
                    ))}
                  <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                    {n.title || "Untitled"}
                  </Text>
                  <IconChevronRight size={14} color={theme.textDim} />
                </Pressable>
              );
            })}
            {numericData.unscheduled.length > unschedLimit && (
              <Pressable
                style={[styles.unschedRow, { borderTopColor: theme.rowSep, justifyContent: "center" }]}
                onPress={() => setUnschedLimit((prev) => prev + TIMELINE_UNSCHEDULED_PAGE_SIZE)}
              >
                <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
                  Show {Math.min(TIMELINE_UNSCHEDULED_PAGE_SIZE, numericData.unscheduled.length - unschedLimit)} more undated ({unschedLimit} of {numericData.unscheduled.length})
                </Text>
              </Pressable>
            )}
          </>
        )}
      </View>
    ) : null;

    if (primaryScroll) {
      return (
        <FlatList
          data={flatChronoRows}
          keyExtractor={(entry) =>
            entry.kind === "year" ? `yr-${entry.year}` : `it-${entry.item.node.id}`
          }
          renderItem={({ item }) => renderChronoRow(item)}
          ListHeaderComponent={chronoHeader}
          ListFooterComponent={undatedCard ?? undefined}
          windowSize={7}
          initialNumToRender={16}
          maxToRenderPerBatch={12}
          removeClippedSubviews
          style={{ flex: 1 }}
          contentContainerStyle={{ gap: 6, paddingBottom: 28 }}
          keyboardShouldPersistTaps="handled"
        />
      );
    }

    const visibleChronoRows = flatChronoRows.slice(0, embeddedChronoLimit);
    return (
      <View style={{ gap: 10 }}>
        {chronoHeader}
        <View style={{ gap: 6 }}>
          {visibleChronoRows.map((entry) => renderChronoRow(entry))}
        </View>
        {flatChronoRows.length > visibleChronoRows.length && (
          <Pressable
            style={[
              styles.showMoreBtn,
              { borderColor: theme.border, backgroundColor: theme.bgCard },
            ]}
            onPress={() => setEmbeddedChronoLimit((prev) => prev + TIMELINE_EMBEDDED_PAGE_SIZE)}
          >
            <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
              Show {Math.min(TIMELINE_EMBEDDED_PAGE_SIZE, flatChronoRows.length - visibleChronoRows.length)} more ({visibleChronoRows.length} of {flatChronoRows.length})
            </Text>
          </Pressable>
        )}
        {undatedCard}
      </View>
    );
  }

  const renderGanttRow = (item: (typeof visibleScheduled)[number]) => {
    const startOffsetDays = diffDaysLocal(item.sMs, anchorMs);
    const endOffsetDays = diffDaysLocal(item.eMs, anchorMs);
    const startsBefore = startOffsetDays < 0;
    const endsAfter = endOffsetDays >= windowDays;
    const clampedStart = Math.max(0, startOffsetDays);
    const clampedEnd = Math.min(windowDays - 1, endOffsetDays);
    const leftPx = Math.max(2, Math.round(clampedStart * dayW) + 2);
    const rawWidth = Math.round((clampedEnd - clampedStart + 1) * dayW) - 4;
    const barWidth = Math.max(18, Math.min(trackWidth - leftPx - 4, rawWidth));
    const showInsideLabel = barWidth >= 92;

    const statusVal = primarySelectField
      ? String(item.node.props?.[primarySelectField.name] ?? "")
      : "";
    const colors = statusVal
      ? pillColorsForValue(statusVal, theme.mode)
      : { bg: theme.accentBg, fg: theme.accent, border: theme.accentBorder };
    const dateLabel =
      item.startIso === item.endIso
        ? item.startIso.slice(5)
        : `${item.startIso.slice(5)}–${item.endIso.slice(5)}`;

    const isSel = Boolean(selectMode && selectedRowIds?.has(item.node.id));
    return (
      <View key={item.node.id} style={styles.timelineRow}>
        <Pressable
          style={[styles.timelineRowTouch, { paddingLeft: leftPx }]}
          onPress={() => {
            void Haptics.selectionAsync();
            handleRowTap(item.node);
          }}
          onLongPress={() => {
            if (selectMode) return;
            openQuickSchedule(item.node);
          }}
          delayLongPress={280}
        >
          {selectMode && (
            <View style={{ marginRight: 6 }}>
              {isSel ? (
                <IconCheckSquare size={15} color={theme.accent} />
              ) : (
                <IconSquare size={15} color={theme.textDim} />
              )}
            </View>
          )}
          <View
            style={[
              styles.timelineBar,
              {
                width: barWidth,
                minHeight: showInsideLabel ? 36 : 26,
                backgroundColor: isSel ? theme.accentBg : colors.bg,
                borderColor: isSel ? theme.accent : colors.border,
                borderWidth: isSel ? 1.5 : 1,
                borderLeftWidth: startsBefore ? 3 : 1,
                borderRightWidth: endsAfter ? 3 : 1,
                borderTopLeftRadius: startsBefore ? 2 : 7,
                borderBottomLeftRadius: startsBefore ? 2 : 7,
                borderTopRightRadius: endsAfter ? 2 : 7,
                borderBottomRightRadius: endsAfter ? 2 : 7,
              },
            ]}
          >
            {showInsideLabel ? (
              <>
                <Text
                  style={[styles.timelineBarTitle, { color: colors.fg }]}
                  numberOfLines={1}
                >
                  {item.node.title || "Untitled"}
                </Text>
                <Text
                  style={[styles.timelineBarDates, { color: theme.textMuted }]}
                  numberOfLines={1}
                >
                  {dateLabel}
                </Text>
              </>
            ) : (
              <View style={[styles.timelineMiniBarDot, { backgroundColor: colors.fg }]} />
            )}
          </View>
          {!showInsideLabel && (
            <View style={styles.timelineOutsideLabel}>
              <Text
                style={[styles.timelineBarTitle, { color: theme.text }]}
                numberOfLines={1}
              >
                {item.node.title || "Untitled"}
              </Text>
              <Text
                style={[styles.timelineBarDates, { color: theme.textMuted }]}
                numberOfLines={1}
              >
                {dateLabel}
              </Text>
            </View>
          )}
        </Pressable>
      </View>
    );
  };

  const renderAgendaRow = (item: (typeof scheduled)[number]) => {
    const statusVal = primarySelectField
      ? String(item.node.props?.[primarySelectField.name] ?? "")
      : "";
    const colors = statusVal
      ? pillColorsForValue(statusVal, theme.mode)
      : { bg: theme.accentBg, fg: theme.accent, border: theme.accentBorder };
    const durDays = Math.max(1, diffDaysLocal(item.eMs, item.sMs) + 1);
    const isTodayRange = item.startIso <= today && item.endIso >= today;
    const isSel = Boolean(selectMode && selectedRowIds?.has(item.node.id));
    return (
      <View
        key={item.node.id}
        style={[
          styles.eraItemCard,
          {
            backgroundColor: isSel ? theme.accentBg : theme.bgCard,
            borderColor: isSel ? theme.accent : isTodayRange ? theme.accentBorder : theme.border,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${item.node.title || "Untitled"}`}
          style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 10, minHeight: 44 }}
          onPress={() => {
            void Haptics.selectionAsync();
            handleRowTap(item.node);
          }}
        >
          {selectMode ? (
            isSel ? (
              <IconCheckSquare size={16} color={theme.accent} />
            ) : (
              <IconSquare size={16} color={theme.textDim} />
            )
          ) : (
            <View style={[styles.eraItemDot, { backgroundColor: colors.fg }]} />
          )}
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={2}>
              {item.node.title || "Untitled"}
            </Text>
            <View style={styles.eraTagRow}>
              <Text
                style={[
                  styles.eraSubTag,
                  {
                    backgroundColor: isTodayRange ? theme.accentBg : theme.bgElevated,
                    color: isTodayRange ? theme.accent : theme.textSoft,
                  },
                ]}
              >
                {item.startIso === item.endIso
                  ? formatFriendlyTimelineDate(item.startIso)
                  : `${formatFriendlyTimelineDate(item.startIso)} → ${formatFriendlyTimelineDate(item.endIso)} (${durDays}d)`}
              </Text>
              {statusVal ? (
                <Text
                  style={[
                    styles.eraSubTag,
                    { backgroundColor: colors.bg, color: colors.fg },
                  ]}
                >
                  {statusVal}
                </Text>
              ) : null}
            </View>
          </View>
        </Pressable>
        {canSchedule && !selectMode ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Reschedule ${item.node.title || "Untitled"}`}
            hitSlop={6}
            style={[
              styles.timelineNavBtn,
              { backgroundColor: theme.bgElevated, borderColor: theme.border },
            ]}
            onPress={() => openQuickSchedule(item.node)}
          >
            <IconCalendar size={15} color={theme.accent} />
          </Pressable>
        ) : (
          <IconChevronRight size={15} color={theme.textDim} />
        )}
      </View>
    );
  };

  const embeddedVisibleScheduled = primaryScroll
    ? visibleScheduled
    : visibleScheduled.slice(0, embeddedGanttLimit);

  const agendaRows = visibleScheduled.length > 0 ? visibleScheduled : scheduled;
  const embeddedAgendaRows = primaryScroll
    ? agendaRows
    : agendaRows.slice(0, embeddedGanttLimit);

  return (
    <View style={[{ gap: 10 }, primaryScroll && { flex: 1 }]}>
      {/* Top Info Row: Range title + Agenda / Timeline Mode Toggle */}
      <View style={styles.viewInfoRow}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.timelineRangeTitle, { color: theme.text }]} numberOfLines={1}>
            {rangeTitle}
          </Text>
          <Text style={[styles.metaTxt, { color: theme.textMuted }]} numberOfLines={1}>
            {startField}
            {endField && endField !== startField ? ` → ${endField}` : ""} · {scheduled.length} scheduled
          </Text>
        </View>
        <View
          style={[
            styles.timelineSegmentWrap,
            { backgroundColor: theme.bgElevated, borderColor: theme.border },
          ]}
        >
          {(
            [
              { id: "agenda", label: "Agenda" },
              { id: "bars", label: "Timeline" },
            ] as const
          ).map((m) => {
            const active = displayMode === m.id;
            return (
              <Pressable
                key={m.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[
                  styles.timelineSegmentBtn,
                  active && {
                    backgroundColor: theme.bgCard,
                    borderColor: theme.borderStrong,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setDisplayMode(m.id);
                }}
              >
                <Text
                  style={[
                    styles.timelineSegmentTxt,
                    { color: active ? theme.text : theme.textMuted },
                  ]}
                >
                  {m.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {/* Mobile Controls Bar: Zoom segmented switcher + Pan/Today controls */}
      <View style={styles.timelineControlsRow}>
        <View
          style={[
            styles.timelineSegmentWrap,
            { backgroundColor: theme.bgElevated, borderColor: theme.border },
          ]}
        >
          {(["week", "month", "quarter"] as TimelineZoom[]).map((z) => {
            const active = zoom === z;
            return (
              <Pressable
                key={z}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[
                  styles.timelineSegmentBtn,
                  active && {
                    backgroundColor: theme.bgCard,
                    borderColor: theme.borderStrong,
                  },
                ]}
                onPress={() => handleChangeZoom(z)}
              >
                <Text
                  style={[
                    styles.timelineSegmentTxt,
                    { color: active ? theme.text : theme.textMuted },
                  ]}
                >
                  {TIMELINE_ZOOM_CONFIG[z].label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={styles.timelineNavGroup}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Previous period"
            style={[
              styles.timelineNavBtn,
              { backgroundColor: theme.bgCard, borderColor: theme.border },
            ]}
            onPress={() => shiftWindow(-1)}
            hitSlop={4}
          >
            <IconChevronLeft size={15} color={theme.text} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Jump to today"
            style={[
              styles.timelineTodayBtn,
              { backgroundColor: theme.bgCard, borderColor: theme.border },
            ]}
            onPress={jumpToday}
          >
            <Text style={[styles.timelineTodayTxt, { color: theme.accent }]}>Today</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Next period"
            style={[
              styles.timelineNavBtn,
              { backgroundColor: theme.bgCard, borderColor: theme.border },
            ]}
            onPress={() => shiftWindow(1)}
            hitSlop={4}
          >
            <IconChevronRight size={15} color={theme.text} />
          </Pressable>
        </View>
      </View>

      {/* Off-screen items helper bar */}
      {outsideCount > 0 && visibleScheduled.length > 0 && (
        <View style={styles.timelineHintRow}>
          <Text style={[styles.metaTxt, { color: theme.textDim }]}>
            {visibleScheduled.length} in range · {outsideCount} outside
          </Text>
          {canSchedule && displayMode === "bars" && (
            <Text style={[styles.metaTxt, { color: theme.textDim }]}>
              Hold bar to reschedule
            </Text>
          )}
        </View>
      )}
      {outsideCount === 0 && visibleScheduled.length > 0 && canSchedule && displayMode === "bars" && (
        <Text style={[styles.metaTxt, { color: theme.textDim }]}>
          Tap to open · Hold a bar to shift or resize dates
        </Text>
      )}

      {/* Default Mobile Agenda List vs Horizontally Scrollable Gantt Bars */}
      {displayMode === "agenda" ? (
        agendaRows.length > 0 ? (
          <>
            {visibleScheduled.length === 0 && scheduled.length > 0 && (
              <View style={styles.timelineHintRow}>
                <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
                  Showing all {scheduled.length} scheduled items (none in {rangeTitle})
                </Text>
                <Pressable onPress={jumpToEarliest} hitSlop={8}>
                  <Text style={[styles.metaTxt, { color: theme.accent, fontWeight: "700" }]}>
                    Jump to first
                  </Text>
                </Pressable>
              </View>
            )}
            {primaryScroll ? (
              <FlatList
                data={agendaRows}
                keyExtractor={(item) => String(item.node.id)}
                renderItem={({ item }) => renderAgendaRow(item)}
                windowSize={7}
                initialNumToRender={16}
                maxToRenderPerBatch={12}
                removeClippedSubviews
                style={{ flex: 1 }}
                contentContainerStyle={{ gap: 8, paddingBottom: 20 }}
                keyboardShouldPersistTaps="handled"
              />
            ) : (
              <View style={{ gap: 8 }}>
                {embeddedAgendaRows.map((item) => renderAgendaRow(item))}
                {agendaRows.length > embeddedAgendaRows.length && (
                  <Pressable
                    style={[
                      styles.showMoreBtn,
                      { borderColor: theme.border, backgroundColor: theme.bgCard },
                    ]}
                    onPress={() => setEmbeddedGanttLimit((prev) => prev + TIMELINE_EMBEDDED_PAGE_SIZE)}
                  >
                    <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
                      Show {Math.min(TIMELINE_EMBEDDED_PAGE_SIZE, agendaRows.length - embeddedAgendaRows.length)} more ({embeddedAgendaRows.length} of {agendaRows.length})
                    </Text>
                  </Pressable>
                )}
              </View>
            )}
          </>
        ) : (
          <View style={[styles.emptyCard, { borderColor: theme.border, gap: 8 }]}>
            <Text style={[styles.emptySmall, { color: theme.textMuted, textAlign: "center" }]}>
              No items have dates in &ldquo;{startField}&rdquo;.
            </Text>
          </View>
        )
      ) : visibleScheduled.length > 0 ? (
        <>
          <ScrollView
            ref={scrollRef}
            horizontal
            nestedScrollEnabled
            showsHorizontalScrollIndicator
            style={[
              styles.timelineScroll,
              { borderColor: theme.border, backgroundColor: theme.bgCard },
              primaryScroll && { flex: 1 },
            ]}
            contentContainerStyle={primaryScroll ? { flexGrow: 1 } : undefined}
          >
            <View
              style={[
                { width: trackWidth, paddingBottom: 12, position: "relative" },
                primaryScroll && { flex: 1 },
              ]}
            >
              {/* Subtle weekend shading & gridlines behind bars */}
              <View
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, { top: 30, flexDirection: "row" }]}
              >
                {days.map((d, idx) => (
                  <View
                    key={d.iso}
                    style={{
                      width: dayW,
                      height: "100%",
                      backgroundColor: d.isWeekend
                        ? theme.mode === "dark"
                          ? "rgba(255,255,255,0.025)"
                          : "rgba(0,0,0,0.025)"
                        : "transparent",
                      borderLeftWidth:
                        d.isMonthStart
                          ? 1
                          : zoom === "week" || (zoom === "month" && idx % 7 === 0) || (zoom === "quarter" && idx % 7 === 0)
                            ? StyleSheet.hairlineWidth
                            : 0,
                      borderLeftColor: d.isMonthStart ? theme.borderStrong : theme.rowSep,
                    }}
                  />
                ))}
              </View>

              {/* Date Header */}
              <View
                style={[
                  styles.timelineHeader,
                  { borderBottomColor: theme.border, backgroundColor: theme.bgElevated },
                ]}
              >
                {days.map((d, idx) => {
                  const showTick =
                    zoom === "week" ||
                    (zoom === "month" && (d.isMonthStart || idx % 2 === 0)) ||
                    (zoom === "quarter" && (d.isMonthStart || idx % 7 === 0));
                  return (
                    <View
                      key={d.iso}
                      style={[
                        styles.timelineDayCell,
                        {
                          width: dayW,
                          borderLeftWidth: d.isMonthStart ? 1 : 0,
                          borderLeftColor: theme.borderStrong,
                        },
                      ]}
                    >
                      {showTick && (
                        <Text
                          style={[
                            styles.timelineDayTxt,
                            {
                              color: d.isToday
                                ? theme.err
                                : d.isMonthStart
                                  ? theme.text
                                  : theme.textMuted,
                              fontWeight: d.isToday || d.isMonthStart ? "700" : "500",
                            },
                          ]}
                          numberOfLines={1}
                        >
                          {d.label}
                        </Text>
                      )}
                    </View>
                  );
                })}
              </View>

              {/* Today vertical indicator */}
              {todayOffsetPx !== null && (
                <View
                  pointerEvents="none"
                  style={[styles.todayLineWrap, { left: todayOffsetPx }]}
                >
                  <View style={[styles.todayDot, { backgroundColor: theme.err }]} />
                  <View style={[styles.todayLineBar, { backgroundColor: theme.err }]} />
                </View>
              )}

              {/* Scheduled Bars (FlatList when primaryScroll, paginated when embedded) */}
              {primaryScroll ? (
                <FlatList
                  data={visibleScheduled}
                  keyExtractor={(item) => String(item.node.id)}
                  renderItem={({ item }) => renderGanttRow(item)}
                  windowSize={7}
                  initialNumToRender={16}
                  maxToRenderPerBatch={12}
                  removeClippedSubviews
                  style={{ flex: 1 }}
                  contentContainerStyle={{ paddingTop: 10, paddingBottom: 16, gap: 7 }}
                  keyboardShouldPersistTaps="handled"
                />
              ) : (
                <View style={{ paddingTop: 10, gap: 7 }}>
                  {embeddedVisibleScheduled.map((item) => renderGanttRow(item))}
                </View>
              )}
            </View>
          </ScrollView>
          {!primaryScroll && visibleScheduled.length > embeddedVisibleScheduled.length && (
            <Pressable
              style={[
                styles.showMoreBtn,
                { borderColor: theme.border, backgroundColor: theme.bgCard },
              ]}
              onPress={() => setEmbeddedGanttLimit((prev) => prev + TIMELINE_EMBEDDED_PAGE_SIZE)}
            >
              <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
                Show {Math.min(TIMELINE_EMBEDDED_PAGE_SIZE, visibleScheduled.length - embeddedVisibleScheduled.length)} more ({embeddedVisibleScheduled.length} of {visibleScheduled.length})
              </Text>
            </Pressable>
          )}
        </>
      ) : (
        <View style={[styles.emptyCard, { borderColor: theme.border, gap: 8 }]}>
          <Text style={[styles.emptySmall, { color: theme.textMuted, textAlign: "center" }]}>
            {scheduled.length > 0
              ? `No items scheduled in ${rangeTitle} (${scheduled.length} in other dates).`
              : `No items have dates in "${startField}".`}
          </Text>
          {scheduled.length > 0 && (
            <Pressable
              style={[
                styles.tinyBtn,
                { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
              ]}
              onPress={jumpToEarliest}
            >
              <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
                Jump to {scheduled[0].startIso}
              </Text>
            </Pressable>
          )}
        </View>
      )}

      {/* Collapsible Unscheduled Section */}
      {unscheduled.length > 0 && (
        <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
          <Pressable
            style={styles.subCardHeadRow}
            onPress={() => {
              void Haptics.selectionAsync();
              setShowUnscheduled((v) => !v);
            }}
          >
            <Text
              style={[
                styles.subCardHead,
                { color: theme.textMuted, paddingHorizontal: 0, paddingVertical: 0 },
              ]}
            >
              Unscheduled ({unscheduled.length})
            </Text>
            {showUnscheduled ? (
              <IconChevronDown size={14} color={theme.textMuted} />
            ) : (
              <IconChevronRight size={14} color={theme.textMuted} />
            )}
          </Pressable>
          {showUnscheduled && (
            <ScrollView
              style={primaryScroll && visibleScheduled.length > 0 ? { maxHeight: 190 } : undefined}
              nestedScrollEnabled
            >
              {unscheduled.slice(0, unschedLimit).map((n) => {
                const isSel = Boolean(selectMode && selectedRowIds?.has(n.id));
                return (
                  <View
                    key={n.id}
                    style={[
                      styles.unschedRow,
                      {
                        borderTopColor: theme.rowSep,
                        backgroundColor: isSel ? theme.accentBg : "transparent",
                      },
                    ]}
                  >
                    <Pressable
                      style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}
                      onPress={() => handleRowTap(n)}
                    >
                      {selectMode &&
                        (isSel ? (
                          <IconCheckSquare size={15} color={theme.accent} />
                        ) : (
                          <IconSquare size={15} color={theme.textDim} />
                        ))}
                      <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                        {n.title || "Untitled"}
                      </Text>
                    </Pressable>
                  {canSchedule && (
                    <View style={{ flexDirection: "row", gap: 6 }}>
                      <Pressable
                        style={[
                          styles.tinyBtn,
                          { borderColor: theme.border, backgroundColor: theme.bgElevated },
                        ]}
                        onPress={() => {
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          commitDateRange(n, today, today);
                        }}
                      >
                        <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>Today</Text>
                      </Pressable>
                      <Pressable
                        style={[
                          styles.tinyBtn,
                          { borderColor: theme.border, backgroundColor: theme.bgElevated },
                        ]}
                        onPress={() => openQuickSchedule(n)}
                      >
                        <IconCalendar size={13} color={theme.textMuted} />
                      </Pressable>
                    </View>
                  )}
                </View>
                );
              })}
              {unscheduled.length > unschedLimit && (
                <Pressable
                  style={[styles.unschedRow, { borderTopColor: theme.rowSep, justifyContent: "center" }]}
                  onPress={() => setUnschedLimit((prev) => prev + TIMELINE_UNSCHEDULED_PAGE_SIZE)}
                >
                  <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
                    Show {Math.min(TIMELINE_UNSCHEDULED_PAGE_SIZE, unscheduled.length - unschedLimit)} more unscheduled ({unschedLimit} of {unscheduled.length})
                  </Text>
                </Pressable>
              )}
            </ScrollView>
          )}
        </View>
      )}

      {/* Mobile Quick Schedule Bottom Sheet (conditionally mounted only when open) */}
      {editingNode !== null && (
        <BottomSheet
          visible
          onClose={() => setEditingNodeId(null)}
          title={editingNode.title || "Schedule item"}
          maxHeightFraction={0.72}
        >
        {editingNode && (
          <View style={styles.schedSheetBody}>
            <View style={styles.schedSummaryRow}>
              <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
                Field: {startField}
                {endField && endField !== startField ? ` → ${endField}` : ""}
              </Text>
              <View
                style={[
                  styles.eraYearBadge,
                  { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                ]}
              >
                <Text style={[styles.eraYearBadgeTxt, { color: theme.accent }]}>
                  {editingDurationDays} {editingDurationDays === 1 ? "day" : "days"}
                </Text>
              </View>
            </View>

            {/* Move whole bar */}
            <View style={{ gap: 6 }}>
              <Text style={[styles.schedLabel, { color: theme.textMuted }]}>Shift dates</Text>
              <View style={styles.schedPillRow}>
                {[
                  { label: "-7d", delta: -7 },
                  { label: "-1d", delta: -1 },
                  { label: "Today", delta: 0 },
                  { label: "+1d", delta: 1 },
                  { label: "+7d", delta: 7 },
                ].map((opt) => (
                  <Pressable
                    key={opt.label}
                    style={[
                      styles.schedQuickBtn,
                      {
                        backgroundColor: opt.delta === 0 ? theme.accentBg : theme.bgElevated,
                        borderColor: opt.delta === 0 ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() =>
                      opt.delta === 0
                        ? moveEditingToToday()
                        : nudgeEditingRange(opt.delta, opt.delta)
                    }
                  >
                    <Text
                      style={[
                        styles.schedQuickTxt,
                        { color: opt.delta === 0 ? theme.accent : theme.text },
                      ]}
                    >
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            {/* Adjust duration / end date */}
            <View style={{ gap: 6 }}>
              <Text style={[styles.schedLabel, { color: theme.textMuted }]}>Duration (end date)</Text>
              <View style={styles.schedPillRow}>
                {[
                  { label: "-1d", delta: -1 },
                  { label: "+1d", delta: 1 },
                  { label: "+3d", delta: 3 },
                  { label: "+7d", delta: 7 },
                ].map((opt) => (
                  <Pressable
                    key={opt.label}
                    style={[
                      styles.schedQuickBtn,
                      { backgroundColor: theme.bgElevated, borderColor: theme.border },
                    ]}
                    onPress={() => nudgeEditingRange(0, opt.delta)}
                  >
                    <Text style={[styles.schedQuickTxt, { color: theme.text }]}>{opt.label}</Text>
                  </Pressable>
                ))}
              </View>
            </View>

            {/* Direct YYYY-MM-DD Inputs */}
            <View style={styles.schedInputRow}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={[styles.schedLabel, { color: theme.textMuted }]}>Start (YYYY-MM-DD)</Text>
                <TextInput
                  value={draftStart}
                  onChangeText={setDraftStart}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardAppearance={theme.mode}
                  style={[
                    styles.schedInput,
                    {
                      color: theme.text,
                      backgroundColor: theme.bgElevated,
                      borderColor: parseIsoDateLocal(draftStart) ? theme.border : theme.err,
                    },
                  ]}
                />
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={[styles.schedLabel, { color: theme.textMuted }]}>End (YYYY-MM-DD)</Text>
                <TextInput
                  value={draftEnd}
                  onChangeText={setDraftEnd}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardAppearance={theme.mode}
                  style={[
                    styles.schedInput,
                    {
                      color: theme.text,
                      backgroundColor: theme.bgElevated,
                      borderColor: parseIsoDateLocal(draftEnd) ? theme.border : theme.err,
                    },
                  ]}
                />
              </View>
            </View>

            {/* Sheet Footer Actions */}
            <View style={styles.schedFooterRow}>
              <Pressable
                style={[
                  styles.schedActionBtn,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
                onPress={() => {
                  const target = editingNode;
                  setEditingNodeId(null);
                  onOpenRow(target);
                }}
              >
                <IconExternalLink size={14} color={theme.text} />
                <Text style={[styles.schedActionTxt, { color: theme.text }]}>Open</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.schedActionBtn,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  clearDateRange(editingNode);
                  setEditingNodeId(null);
                }}
              >
                <IconTrash size={14} color={theme.err} />
                <Text style={[styles.schedActionTxt, { color: theme.err }]}>Clear</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.schedActionBtn,
                  {
                    flex: 1,
                    backgroundColor: theme.accent,
                    borderColor: theme.accent,
                    opacity: parseIsoDateLocal(draftStart) ? 1 : 0.45,
                  },
                ]}
                disabled={!parseIsoDateLocal(draftStart)}
                onPress={() => {
                  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                  commitDateRange(
                    editingNode,
                    draftStart.trim(),
                    parseIsoDateLocal(draftEnd.trim()) ? draftEnd.trim() : draftStart.trim(),
                  );
                  setEditingNodeId(null);
                }}
              >
                <IconCheck size={14} color={theme.accentText} />
                <Text style={[styles.schedActionTxt, { color: theme.accentText }]}>Apply</Text>
              </Pressable>
            </View>
          </View>
        )}
      </BottomSheet>
      )}
    </View>
  );
}

