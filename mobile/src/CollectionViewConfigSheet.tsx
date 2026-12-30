import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { openSafeExternalUrl, trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import { parseIsoParts, shiftIsoDay, toIsoDate } from "./calendarSpan";
import { AMOUNT_OPS, NO_VALUE_OPS } from "./filterEval";
import {
  compileFilterScript,
  filtersToScript,
  HIGHLIGHT_COLOR_META,
  type ColumnSummaryAgg,
  type ViewHighlightColor,
  type ViewHighlightRule,
} from "./formulas";
import {
  IconArrowUpDown,
  IconCalendar,
  IconChart,
  IconCheck,
  IconCheckSquare,
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconChronicle,
  IconColumns,
  IconCopy,
  IconEdit,
  IconExternalLink,
  IconEye,
  IconFeed,
  IconFileText,
  IconFilter,
  IconGraph,
  IconHeatmap,
  IconImage,
  IconLayoutGrid,
  IconLink,
  IconList,
  IconLock,
  IconMapPin,
  IconMatrix,
  IconPlus,
  IconSearch,
  IconSplit,
  IconSquare,
  IconStar,
  IconTable,
  IconTag,
  IconTimeline,
  IconTracker,
  IconTrash,
  IconTree,
  IconX,
} from "./Icons";
import { MONO_FONT_FAMILY, useTheme } from "./theme";
import {
  effectiveDateGroupBucket,
  isBackingList,
  isTemplateNode,
  isTrashedNode,
  parseCheckboxValue,
  parseCsvIds,
  todayIso,
  type BaseFilter,
  type BaseFilterOp,
  type BaseSortRule,
  type BaseViewStyle,
  type ChartKind,
  type ChartMetric,
  type CollectionFieldSpec,
  type CollectionFieldType,
  type ModelForm,
  type PropValue,
  type SavedBaseView,
  type SavedServer,
  type TrackrNode,
} from "./types";

const VIEW_PRESETS: { id: string; label: string; type: BaseViewStyle; description: string }[] = [
  { id: "habit-heatmap", label: "Habit Heatmap", type: "heatmap", description: "52-week contribution heatmap" },
  { id: "knowledge-graph", label: "Knowledge Graph", type: "graph", description: "Wikilink & relation graph" },
  { id: "media-gallery", label: "Media Gallery", type: "lightbox", description: "Visual lightbox gallery" },
  { id: "pivot-matrix", label: "Pivot Matrix", type: "matrix", description: "2D cross-tab pivot table" },
  { id: "project-board", label: "Project Board", type: "board", description: "Kanban columns grouped by status" },
  { id: "task-tracker", label: "Task Tracker", type: "tracker", description: "Daily check-in streak grid" },
  { id: "wiki-atlas", label: "Wiki Atlas", type: "atlas", description: "Interactive map pins (X/Y)" },
  { id: "world-chronicle", label: "World Timeline", type: "chronicle", description: "Chronicle with eras & dates" },
];

function buildMobilePresetView(
  presetId: string,
  allCols: string[],
  numericCols: string[],
): { name: string; type: BaseViewStyle; patch: Partial<SavedBaseView> } | null {
  const usable = allCols.filter((c) => c !== "page");
  const pick = (patterns: RegExp[], fallback = "") => {
    for (const re of patterns) {
      const hit = usable.find((c) => re.test(c));
      if (hit) return hit;
    }
    return fallback;
  };
  switch (presetId) {
    case "project-board": {
      const groupBy = pick([/^status$/i, /^stage$/i, /^state$/i, /^priority$/i], usable[0] || "status");
      return { name: "Project Board", type: "board", patch: { groupBy } };
    }
    case "world-chronicle": {
      const axis = pick([/^year$/i, /^date$/i, /^when$/i, /^start/i], "");
      const era = pick([/^era$/i, /^age$/i, /^epoch$/i, /^arc$/i, /^region$/i]);
      return {
        name: "World Timeline",
        type: "chronicle",
        patch: {
          chronicleOrientation: "horizontal",
          chronicleScale: "proportional",
          ...(axis ? { chronicleDateField: axis } : {}),
          ...(era ? { chronicleEraField: era } : {}),
          showExcerpt: true,
        },
      };
    }
    case "habit-heatmap": {
      const dateField = pick([/^completed_dates$/i, /^date$/i, /^logged$/i, /^due/i], "updated_at");
      const valField = numericCols.find((c) => /count|score|minutes|hours|amount|value/i.test(c));
      return {
        name: "Habit Heatmap",
        type: "heatmap",
        patch: {
          heatmapDateField: dateField,
          heatmapMetric: valField ? "sum" : "count",
          ...(valField ? { heatmapValueField: valField } : {}),
        },
      };
    }
    case "wiki-atlas":
      return {
        name: "Wiki Atlas",
        type: "atlas",
        patch: {
          atlasXField: pick([/^map_x$/i, /^x$/i, /^lng$/i], "map_x"),
          atlasYField: pick([/^map_y$/i, /^y$/i, /^lat$/i], "map_y"),
          atlasColorField: pick([/^region$/i, /^faction$/i, /^type$/i, /^status$/i]) || undefined,
        },
      };
    case "knowledge-graph":
      return {
        name: "Knowledge Graph",
        type: "graph",
        patch: {
          graphLayout: "force",
          graphColorField: pick([/^category$/i, /^type$/i, /^status$/i]) || undefined,
        },
      };
    case "media-gallery":
      return {
        name: "Media Gallery",
        type: "lightbox",
        patch: {
          lightboxImageField: pick([/^image$/i, /^cover$/i, /^photo$/i, /^thumbnail$/i]) || undefined,
        },
      };
    case "pivot-matrix": {
      const rowField = pick([/^status$/i, /^category$/i, /^owner$/i, /^type$/i], usable[0] || "status");
      const colField =
        usable.find((c) => c !== rowField && /^priority$|^quarter$|^stage$|^team$/i.test(c)) ||
        usable.find((c) => c !== rowField) ||
        "priority";
      return {
        name: "Pivot Matrix",
        type: "matrix",
        patch: {
          matrixMode: "pivot",
          matrixRowField: rowField,
          matrixColField: colField,
          matrixMetric: numericCols[0] ? "sum" : "count",
          ...(numericCols[0] ? { matrixValueField: numericCols[0] } : {}),
        },
      };
    }
    case "task-tracker":
      return { name: "Task Tracker", type: "tracker", patch: {} };
    default:
      return null;
  }
}

interface MobileRecommendedView {
  id: string;
  name: string;
  type: BaseViewStyle;
  reason: string;
  patch: Partial<SavedBaseView>;
}

function recommendMobileViews(
  allCols: string[],
  numericCols: string[],
  fieldSpecs: CollectionFieldSpec[] | undefined,
  existingTypes: BaseViewStyle[],
): MobileRecommendedView[] {
  const usable = allCols.filter((c) => c !== "page" && c !== "collection" && c !== "view");
  const specMap = new Map((fieldSpecs ?? []).map((s) => [s.name, s.type]));
  const existing = new Set<BaseViewStyle>(existingTypes);

  const dateCols = usable.filter(
    (c) => specMap.get(c) === "date" || /\b(date|due|start|end|deadline|target)\b/i.test(c),
  );
  const selectCols = usable.filter(
    (c) =>
      specMap.get(c) === "select" ||
      /^(status|stage|state|phase|priority|category|type|region|faction)$/i.test(c),
  );
  const relCols = usable.filter((c) => specMap.get(c) === "relation");

  const out: Array<{ score: number; rec: MobileRecommendedView }> = [];
  const add = (score: number, rec: MobileRecommendedView) => {
    out.push({ score: existing.has(rec.type) ? score - 40 : score, rec });
  };

  const mapX = usable.find((c) => /^(map_x|x|lng|lon)$/i.test(c));
  const mapY = usable.find((c) => /^(map_y|y|lat)$/i.test(c));
  if (mapX && mapY && mapX !== mapY) {
    add(96, {
      id: "mrec-atlas",
      name: "Atlas",
      type: "atlas",
      reason: `Pin map using ${mapX} & ${mapY}`,
      patch: { atlasXField: mapX, atlasYField: mapY, atlasLodEnabled: true },
    });
  }
  if (dateCols.length >= 2) {
    add(90, {
      id: "mrec-timeline",
      name: "Timeline",
      type: "timeline",
      reason: `Schedule bars ${dateCols[0]} → ${dateCols[1]}`,
      patch: { startDateField: dateCols[0], endDateField: dateCols[1] },
    });
  }
  if (selectCols.length > 0) {
    add(88, {
      id: "mrec-board",
      name: `${selectCols[0]} Board`,
      type: "board",
      reason: `Kanban columns by ${selectCols[0]}`,
      patch: { groupBy: selectCols[0] },
    });
  }
  if (dateCols.length > 0) {
    add(85, {
      id: "mrec-calendar",
      name: "Calendar",
      type: "calendar",
      reason: `Schedule on ${dateCols[0]}`,
      patch: { dateField: dateCols[0] },
    });
  }
  if (numericCols.length > 0 && selectCols.length > 0) {
    add(82, {
      id: "mrec-chart",
      name: `${numericCols[0]} by ${selectCols[0]}`,
      type: "chart",
      reason: `Sum ${numericCols[0]} by ${selectCols[0]}`,
      patch: { chartKind: "bar", chartGroupBy: selectCols[0], chartMetric: "sum", chartValueField: numericCols[0] },
    });
  }
  if (relCols.length > 0) {
    add(80, {
      id: "mrec-graph",
      name: "Link Graph",
      type: "graph",
      reason: `Connections via ${relCols[0]}`,
      patch: { graphLayout: "force", graphEdgeField: relCols[0] },
    });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, 3).map((x) => x.rec);
}

export type { ColumnSummaryAgg, ViewHighlightColor, ViewHighlightRule };

export interface ExtendedSavedBaseView extends SavedBaseView {
  colSummaries?: Record<string, ColumnSummaryAgg>;
  highlightRules?: ViewHighlightRule[];
  cardSize?: "md" | "lg";
  showExcerpt?: boolean;
  chronicleOrientation?: "horizontal" | "vertical";
  chronicleScale?: "proportional" | "even";
  chartSplitBy?: string;
  chartStackMode?: "stacked" | "grouped";
}

export type ConfigTabId = "filters" | "sort" | "columns" | "highlights";

export const TOP_MOBILE_VIEW_TYPE_DEFS: Array<{
  type: BaseViewStyle;
  label: string;
  description: string;
  Icon: React.ComponentType<{ size?: number; color?: string }>;
}> = [
  { type: "table", label: "Table", description: "Spreadsheet-style rows & columns with inline editing and column totals.", Icon: IconTable },
  { type: "list", label: "List", description: "Compact, scannable single-line index with property chips.", Icon: IconList },
  { type: "board", label: "Board", description: "Kanban columns grouped by status, stage, or any property.", Icon: IconColumns },
  { type: "cards", label: "Cards", description: "Visual card gallery with covers, excerpts, and key fields.", Icon: IconLayoutGrid },
  { type: "calendar", label: "Calendar", description: "Month, week, or day schedule with drag-to-reschedule.", Icon: IconCalendar },
];

export const MORE_VIEW_TYPE_DEFS: Array<{
  type: BaseViewStyle;
  label: string;
  description: string;
  Icon: React.ComponentType<{ size?: number; color?: string }>;
}> = [
  { type: "atlas", label: "Atlas", description: "Pin pages on a custom map image or X/Y coordinate grid.", Icon: IconMapPin },
  { type: "chart", label: "Chart", description: "Bar, horizontal bar, line, or donut summaries of your data.", Icon: IconChart },
  { type: "chronicle", label: "Chronicle", description: "Zoomable historical or story timeline with eras & proportional spacing.", Icon: IconChronicle },
  { type: "feed", label: "Feed", description: "Scrollable journal or reading stream with inline Markdown bodies.", Icon: IconFeed },
  { type: "graph", label: "Graph", description: "Force-directed or hierarchy map of wikilinks and relations.", Icon: IconGraph },
  { type: "heatmap", label: "Heatmap", description: "52-week contribution & activity grid by date.", Icon: IconHeatmap },
  { type: "lightbox", label: "Lightbox", description: "Full-bleed image stage with filmstrip for photos & visual media.", Icon: IconImage },
  { type: "matrix", label: "Matrix", description: "2D row × column grid — drag cards across cells or view as a pivot table.", Icon: IconMatrix },
  { type: "split", label: "Split", description: "Master-detail inbox: item list paired with live note preview & edit.", Icon: IconSplit },
  { type: "timeline", label: "Timeline", description: "Schedule agenda and timeline bars spanning start and end dates.", Icon: IconTimeline },
  { type: "tracker", label: "Tracker", description: "7-day daily check-in grid with streaks for habits & routines.", Icon: IconTracker },
  { type: "tree", label: "Tree", description: "Nested parent-child hierarchy outline for structured pages.", Icon: IconTree },
];

const VIEW_TYPE_DEFS = [...TOP_MOBILE_VIEW_TYPE_DEFS, ...MORE_VIEW_TYPE_DEFS];

const FRIENDLY_SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/** Formats raw filter tokens like {{user}}, {{self}}, me(), or YYYY-MM-DD into plain-English labels. */
export function formatFriendlyFilterValue(raw: string): string {
  const t = (raw || "").trim();
  if (!t) return "";
  const low = t.toLowerCase();
  if (low === "{{user}}" || low === "me()") return "Me";
  if (low === "{{self}}") return "This page";
  if (low === "today") return "Today";
  if (low === "true") return "Checked";
  if (low === "false") return "Unchecked";
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]) - 1;
    const d = Number(isoMatch[3]);
    if (m >= 0 && m < 12 && d >= 1 && d <= 31) {
      return `${FRIENDLY_SHORT_MONTHS[m]} ${d}, ${y}`;
    }
  }
  return t;
}

type ExtendedFilterOp = BaseFilterOp | "does_not_contain" | ">=" | "<=";

const FILTER_OP_DEFS: Array<{ op: ExtendedFilterOp; label: string; shortLabel: string }> = [
  { op: "is", label: "is", shortLabel: "=" },
  { op: "is_not", label: "is not", shortLabel: "!=" },
  { op: "is_any_of", label: "is any of", shortLabel: "in" },
  { op: "is_none_of", label: "is none of", shortLabel: "not in" },
  { op: "contains", label: "contains", shortLabel: "has" },
  { op: "does_not_contain", label: "does not contain", shortLabel: "!has" },
  { op: "gt", label: "greater than", shortLabel: ">" },
  { op: ">=", label: "greater or equal", shortLabel: ">=" },
  { op: "lt", label: "less than", shortLabel: "<" },
  { op: "<=", label: "less or equal", shortLabel: "<=" },
  { op: "is_today", label: "is today", shortLabel: "today" },
  { op: "is_overdue", label: "is overdue", shortLabel: "overdue" },
  { op: "is_today_or_overdue", label: "today or overdue", shortLabel: "<= today" },
  { op: "this_week", label: "this week", shortLabel: "7d" },
  { op: "this_month", label: "this month", shortLabel: "month" },
  { op: "last_week", label: "last week", shortLabel: "last wk" },
  { op: "last_month", label: "last month", shortLabel: "last mo" },
  { op: "is_empty", label: "is empty", shortLabel: "empty" },
  { op: "is_not_empty", label: "is not empty", shortLabel: "filled" },
  { op: "ago_more", label: "more than X ago", shortLabel: "ago >" },
  { op: "within_last", label: "within last X", shortLabel: "last X" },
  { op: "within_next", label: "within next X", shortLabel: "next X" },
  { op: "unchanged_for", label: "unchanged for X", shortLabel: "stale X" },
  { op: "before", label: "before date", shortLabel: "before" },
  { op: "after", label: "after date", shortLabel: "after" },
];

const SUMMARY_AGG_DEFS: Array<{ agg: ColumnSummaryAgg; label: string }> = [
  { agg: "none", label: "None" },
  { agg: "count", label: "Count" },
  { agg: "filled", label: "Filled" },
  { agg: "empty", label: "Empty" },
  { agg: "pct_filled", label: "% Filled" },
  { agg: "unique", label: "Unique" },
  { agg: "sum", label: "Sum" },
  { agg: "avg", label: "Avg" },
  { agg: "min", label: "Min" },
  { agg: "max", label: "Max" },
  { agg: "checked", label: "Checked" },
  { agg: "pct_checked", label: "% Checked" },
];

const HIGHLIGHT_COLORS: ViewHighlightColor[] = ["red", "amber", "green", "blue", "purple", "gray"];

const CHART_KIND_DEFS: Array<{ kind: ChartKind; label: string }> = [
  { kind: "bar", label: "Bar" },
  { kind: "hbar", label: "H-Bar" },
  { kind: "line", label: "Line" },
  { kind: "donut", label: "Donut" },
];

const CHART_METRIC_DEFS: Array<{ metric: ChartMetric; label: string }> = [
  { metric: "count", label: "Count" },
  { metric: "sum", label: "Sum" },
  { metric: "avg", label: "Avg" },
  { metric: "min", label: "Min" },
  { metric: "max", label: "Max" },
];

const PAGE_LIMIT_PRESETS = [0, 5, 10, 25, 50, 100];

export function buildSubItemOptions(
  fieldSpecs: CollectionFieldSpec[] | undefined,
  currentValue: string | undefined,
  modelForm?: ModelForm | null,
): OptionItem[] {
  const out: OptionItem[] = [
    { value: "", label: "Off (flat rows)" },
    { value: "_parent", label: "Nested pages (sub-pages)" },
  ];
  const seen = new Set<string>(["", "_parent"]);
  for (const fs of fieldSpecs ?? []) {
    if (fs.type === "relation" && fs.name && !seen.has(fs.name)) {
      seen.add(fs.name);
      out.push({ value: fs.name, label: `Relation: ${fs.name}` });
    }
  }
  for (const mf of modelForm?.fields ?? []) {
    const isRel =
      mf.widget === "relation" ||
      Boolean(mf.relation_model) ||
      /@relation\b/i.test(mf.doc || "");
    if (isRel && mf.name && !seen.has(mf.name)) {
      seen.add(mf.name);
      out.push({ value: mf.name, label: `Relation: ${mf.name}` });
    }
  }
  const cur = (currentValue || "").trim();
  if (cur && !seen.has(cur)) {
    out.push({ value: cur, label: `Field: ${cur}` });
  }
  return out;
}

function formatSubItemValueLabel(val: string | undefined): string {
  const cur = (val || "").trim();
  if (!cur) return "Off";
  if (cur === "_parent") return "Nested pages";
  return cur;
}

function makeId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function viewIconOf(type: string): React.ComponentType<{ size?: number; color?: string }> {
  const hit = VIEW_TYPE_DEFS.find((d) => d.type === type);
  return hit ? hit.Icon : IconTable;
}

function cloneView(v: SavedBaseView): ExtendedSavedBaseView {
  const ext = v as ExtendedSavedBaseView;
  return {
    ...ext,
    filters: Array.isArray(ext.filters) ? ext.filters.map((f) => ({ ...f })) : [],
    sorts: Array.isArray(ext.sorts) ? ext.sorts.map((s) => ({ ...s })) : undefined,
    hiddenCols: Array.isArray(ext.hiddenCols) ? [...ext.hiddenCols] : undefined,
    colOrder: Array.isArray(ext.colOrder) ? [...ext.colOrder] : undefined,
    colSummaries: ext.colSummaries ? { ...ext.colSummaries } : undefined,
    highlightRules: Array.isArray(ext.highlightRules)
      ? ext.highlightRules.map((r) => ({ ...r }))
      : undefined,
  };
}

function normalizeSorts(view: ExtendedSavedBaseView): BaseSortRule[] {
  if (Array.isArray(view.sorts) && view.sorts.length > 0) {
    return view.sorts.map((s) => ({
      field: s.field || "title",
      dir: s.dir === "desc" ? "desc" : "asc",
    }));
  }
  if (view.sortField && view.sortField !== "manual") {
    return [{ field: view.sortField, dir: view.sortDir === "desc" ? "desc" : "asc" }];
  }
  return [];
}

/**
 * Shift an ISO date string (or date+time string) by `deltaDays` relative to its parsed
 * YYYY-MM-DD start date (never relative to today unless `baseStr` has no valid date).
 */
export function shiftIsoDateFromBase(
  baseStr: string,
  deltaDays: number,
  fallbackToday?: string,
): string {
  const match = (baseStr || "").trim().match(/^(\d{4}-\d{2}-\d{2})/);
  const anchor = match && parseIsoParts(match[1]) ? match[1] : fallbackToday || todayIso();
  return shiftIsoDay(anchor, deltaDays);
}

/**
 * Toggle a date field value between a single date and a `start -> end` range.
 * When adding an end date, computes `endDay = start + 1 day` relative to the parsed
 * start date rather than today, avoiding inverted ranges on future or past dates.
 */
export function buildToggledDateRangeValue(
  currentVal: string,
  fallbackToday?: string,
): string {
  const trimmed = (currentVal || "").trim();
  const base = trimmed || fallbackToday || todayIso();
  const hasRange = /\s*(?:->|\.\.)\s*/.test(base);
  if (hasRange) {
    return base.split(/\s*(?:->|\.\.)\s*/)[0].trim();
  }
  const hasTime = /T\d{2}:\d{2}/.test(base);
  const endDay = shiftIsoDateFromBase(base, 1, fallbackToday);
  return `${base} -> ${endDay}${hasTime ? "T17:00" : ""}`;
}

export function normalizeRelationTargetModel(relationModel?: string): string {
  const trimmed = (relationModel || "").trim();
  if (!trimmed || trimmed.toLowerCase() === "any") return "";
  return trimmed;
}

export function formatRelationPickerTitle(title: string, relationModel?: string): string {
  const cleanModel = normalizeRelationTargetModel(relationModel);
  return cleanModel ? `${title} (${cleanModel})` : title;
}

/* ---------------- Compact Inline Picker Helper ---------------- */

interface OptionItem {
  value: string;
  label: string;
}

function OptionPickerModal({
  visible,
  title,
  options,
  selectedValue,
  onSelect,
  onClose,
  inline = false,
}: {
  visible: boolean;
  title: string;
  options: OptionItem[];
  selectedValue: string;
  onSelect: (value: string) => void;
  onClose: () => void;
  inline?: boolean;
}) {
  const { theme } = useTheme();
  const listEl = (
    <ScrollView
      contentContainerStyle={styles.pickerList}
      keyboardShouldPersistTaps="handled"
      nestedScrollEnabled
    >
      {options.map((opt) => {
        const active = opt.value === selectedValue;
        return (
          <Pressable
            key={`${opt.value}::${opt.label}`}
            style={({ pressed }) => [
              styles.pickerRow,
              {
                backgroundColor: active ? theme.accentBg : pressed ? theme.surfaceHover : "transparent",
                borderColor: active ? theme.accentBorder : theme.border,
              },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              onSelect(opt.value);
              onClose();
            }}
          >
            <Text
              style={[
                styles.pickerRowLabel,
                { color: active ? theme.accent : theme.text, fontWeight: active ? "600" : "400" },
              ]}
              numberOfLines={1}
            >
              {opt.label}
            </Text>
            {active && <IconCheck size={15} color={theme.accent} strokeWidth={2.4} />}
          </Pressable>
        );
      })}
    </ScrollView>
  );

  if (inline) {
    if (!visible) return null;
    return (
      <View style={[StyleSheet.absoluteFill, styles.inlineOverlayRoot]}>
        <Pressable
          style={[StyleSheet.absoluteFill, { backgroundColor: theme.backdrop }]}
          onPress={onClose}
        />
        <View
          style={[
            styles.inlineOverlaySheet,
            { backgroundColor: theme.surface, borderTopColor: theme.borderStrong },
          ]}
        >
          <View style={[styles.inlineOverlayHeader, { borderBottomColor: theme.border }]}>
            <Text style={[styles.inlineOverlayTitle, { color: theme.text }]} numberOfLines={1}>
              {title}
            </Text>
            <Pressable style={styles.iconCloseBtn} onPress={onClose} hitSlop={8}>
              <IconX size={18} color={theme.textMuted} />
            </Pressable>
          </View>
          {listEl}
        </View>
      </View>
    );
  }

  return (
    <BottomSheet visible={visible} onClose={onClose} title={title} maxHeightFraction={0.68}>
      {listEl}
    </BottomSheet>
  );
}

/* ============================================================================
   0a. Shared LayoutSubSettingsPanel (per-layout sub-settings for all 17 views)
   ============================================================================ */

interface LayoutSubSettingsPanelProps {
  view: ExtendedSavedBaseView;
  allColumns: string[];
  numericColumns?: string[];
  fieldSpecs?: CollectionFieldSpec[];
  modelForm?: ModelForm | null;
  defaultChronicleAxis?: string;
  showLoadLimit?: boolean;
  onPatch: (patch: Partial<ExtendedSavedBaseView>) => void;
  openPicker: (
    title: string,
    options: OptionItem[],
    selectedValue: string,
    onSelect: (value: string) => void,
  ) => void;
}

function LayoutSubSettingsPanel({
  view,
  allColumns,
  numericColumns,
  fieldSpecs,
  modelForm,
  defaultChronicleAxis,
  showLoadLimit = true,
  onPatch,
  openPicker,
}: LayoutSubSettingsPanelProps) {
  const { theme } = useTheme();

  const nonPageCols = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const c of allColumns) {
      const t = c.trim();
      if (t && t !== "page" && !seen.has(t)) {
        seen.add(t);
        out.push(t);
      }
    }
    if (fieldSpecs) {
      for (const fs of fieldSpecs) {
        const t = fs.name?.trim();
        if (t && t !== "page" && !seen.has(t)) {
          seen.add(t);
          out.push(t);
        }
      }
    }
    return out;
  }, [allColumns, fieldSpecs]);

  const derivedNumericCols = useMemo(() => {
    if (numericColumns && numericColumns.length > 0) return numericColumns;
    if (fieldSpecs) {
      const nums = fieldSpecs
        .filter(
          (f) =>
            f.type === "number" ||
            f.type === "currency" ||
            f.type === "rating" ||
            f.type === "progress",
        )
        .map((f) => f.name);
      if (nums.length > 0) return nums;
    }
    return nonPageCols;
  }, [numericColumns, fieldSpecs, nonPageCols]);

  const fieldOptsWithEmpty = (emptyLabel: string, extra?: string[]): OptionItem[] => {
    const out: OptionItem[] = [{ value: "", label: emptyLabel }];
    const seen = new Set<string>([""]);
    for (const c of nonPageCols) {
      if (!seen.has(c)) {
        seen.add(c);
        out.push({ value: c, label: c });
      }
    }
    if (extra) {
      for (const e of extra) {
        if (!seen.has(e)) {
          seen.add(e);
          out.push({ value: e, label: e });
        }
      }
    }
    return out;
  };

  const renderSelectButton = (
    label: string,
    valueLabel: string,
    onPress: () => void,
  ) => (
    <View style={styles.fieldGroup}>
      {label ? <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>{label}</Text> : null}
      <Pressable
        style={({ pressed }) => [
          styles.selectTrigger,
          {
            backgroundColor: theme.bgInput,
            borderColor: theme.borderStrong,
            opacity: pressed ? 0.78 : 1,
          },
        ]}
        onPress={onPress}
      >
        <Text style={[styles.selectTriggerText, { color: theme.text }]} numberOfLines={1}>
          {valueLabel}
        </Text>
        <IconChevronDown size={14} color={theme.textMuted} />
      </Pressable>
    </View>
  );

  const renderSegmented = <T extends string>(
    label: string,
    options: Array<{ value: T; label: string }>,
    current: T,
    onChange: (v: T) => void,
  ) => (
    <View style={styles.fieldGroup}>
      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>{label}</Text>
      <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
        {options.map((opt) => {
          const active = opt.value === current;
          return (
            <Pressable
              key={opt.value}
              style={[
                styles.segBtn,
                active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                onChange(opt.value);
              }}
            >
              <Text
                style={[
                  styles.segBtnText,
                  { color: active ? theme.accent : theme.textSoft, fontWeight: active ? "600" : "500" },
                ]}
              >
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  const supportsLimit =
    showLoadLimit &&
    (view.type === "table" ||
      view.type === "list" ||
      view.type === "cards" ||
      view.type === "board");

  return (
    <View style={{ gap: 2 }}>
      {/* Board */}
      {view.type === "board" &&
        renderSelectButton(
          "Group Columns By",
          view.groupBy || "Auto (status / stage)",
          () =>
            openPicker(
              "Board Group Field",
              fieldOptsWithEmpty("Auto", ["page", "view"]),
              view.groupBy || "",
              (val) => onPatch({ groupBy: val || undefined }),
            ),
        )}

      {/* Calendar */}
      {view.type === "calendar" && (
        <>
          {renderSelectButton(
            "Date Field",
            view.dateField || "Auto (due / date)",
            () =>
              openPicker(
                "Calendar Date Field",
                fieldOptsWithEmpty("Auto", ["updated_at"]),
                view.dateField || "",
                (val) => onPatch({ dateField: val || undefined }),
              ),
          )}
          {renderSelectButton(
            "End Date Field",
            view.endDateField || "Auto (end / inline range)",
            () =>
              openPicker(
                "Calendar End Date Field",
                fieldOptsWithEmpty("Auto (end / inline range)"),
                view.endDateField || "",
                (val) => onPatch({ endDateField: val || undefined }),
              ),
          )}
          {renderSegmented(
            "Default Range",
            [
              { value: "month", label: "Month" },
              { value: "week", label: "Week" },
              { value: "day", label: "Day" },
            ],
            view.calendarSpan ?? "month",
            (val) => onPatch({ calendarSpan: val as "month" | "week" | "day" }),
          )}
          {renderSelectButton(
            "Period Summary Column",
            view.calendarSummaryCol || "Auto (numeric)",
            () =>
              openPicker(
                "Calendar Summary Column",
                fieldOptsWithEmpty("Auto (numeric)"),
                view.calendarSummaryCol || "",
                (val) => onPatch({ calendarSummaryCol: val || undefined }),
              ),
          )}
        </>
      )}

      {/* Timeline */}
      {view.type === "timeline" && (
        <>
          {renderSegmented(
            "Zoom",
            [
              { value: "week", label: "Week" },
              { value: "month", label: "Month" },
              { value: "quarter", label: "Quarter" },
            ],
            view.timelineZoom ?? "month",
            (val) => onPatch({ timelineZoom: val }),
          )}
          {renderSelectButton(
            "Start Date Field",
            view.startDateField || "Auto",
            () =>
              openPicker(
                "Timeline Start Date",
                fieldOptsWithEmpty("Auto", ["updated_at"]),
                view.startDateField || "",
                (val) => onPatch({ startDateField: val || undefined }),
              ),
          )}
          {renderSelectButton(
            "End Date Field",
            view.endDateField || "None (1-day / inline range)",
            () =>
              openPicker(
                "Timeline End Date",
                fieldOptsWithEmpty("None (1-day / inline range)"),
                view.endDateField || "",
                (val) => onPatch({ endDateField: val || undefined }),
              ),
          )}
        </>
      )}

      {/* Chronicle */}
      {view.type === "chronicle" && (
        <>
          {renderSegmented(
            "Layout Orientation",
            [
              { value: "horizontal", label: "Horizontal" },
              { value: "vertical", label: "Vertical" },
            ],
            view.chronicleOrientation ?? "horizontal",
            (val) => onPatch({ chronicleOrientation: val }),
          )}
          {renderSegmented(
            "Spacing",
            [
              { value: "proportional", label: "Proportional" },
              { value: "even", label: "Even" },
            ],
            view.chronicleScale ?? "proportional",
            (val) => onPatch({ chronicleScale: val }),
          )}
          {(() => {
            const resolvedAxis =
              view.chronicleDateField !== undefined
                ? view.chronicleDateField
                : (defaultChronicleAxis ?? "");
            return renderSelectButton(
              "Axis / Date Field",
              resolvedAxis || "Collection order",
              () =>
                openPicker(
                  "Chronicle Axis Field",
                  fieldOptsWithEmpty("Collection order", ["updated_at"]),
                  resolvedAxis,
                  (val) => onPatch({ chronicleDateField: val }),
                ),
            );
          })()}
          {renderSelectButton(
            "Label Field",
            view.chronicleLabelField || "Same as axis",
            () =>
              openPicker(
                "Chronicle Label Field",
                fieldOptsWithEmpty("Same as axis"),
                view.chronicleLabelField || "",
                (val) => onPatch({ chronicleLabelField: val || undefined }),
              ),
          )}
          {renderSelectButton(
            "Era Field",
            view.chronicleEraField || "Auto / None",
            () =>
              openPicker(
                "Chronicle Era Field",
                fieldOptsWithEmpty("Auto / None"),
                view.chronicleEraField || "",
                (val) => onPatch({ chronicleEraField: val || undefined }),
              ),
          )}
          {renderSelectButton(
            "Summary Field",
            view.chronicleSummaryField || "Page excerpt",
            () =>
              openPicker(
                "Chronicle Summary Field",
                fieldOptsWithEmpty("Page excerpt"),
                view.chronicleSummaryField || "",
                (val) => onPatch({ chronicleSummaryField: val || undefined }),
              ),
          )}
          <View style={styles.switchRow}>
            <Text style={[styles.switchLabel, { color: theme.text }]}>
              Show description excerpt
            </Text>
            <Switch
              value={view.showExcerpt !== false}
              onValueChange={(val) => onPatch({ showExcerpt: val })}
              trackColor={{ false: theme.borderStrong, true: theme.accent }}
            />
          </View>
        </>
      )}

      {/* Chart */}
      {view.type === "chart" && (
        <>
          {renderSegmented(
            "Chart Style",
            CHART_KIND_DEFS.map((k) => ({ value: k.kind, label: k.label })),
            view.chartKind ?? "bar",
            (val) => onPatch({ chartKind: val }),
          )}
          {renderSelectButton(
            "Group By (X-Axis / Slices)",
            view.chartGroupBy === "_source" ? "Source (_source)" : view.chartGroupBy || "Auto",
            () =>
              openPicker(
                "Chart Group By",
                fieldOptsWithEmpty("Auto", ["_source", "collection", "page", "view"]),
                view.chartGroupBy || "",
                (val) => onPatch({ chartGroupBy: val || undefined }),
              ),
          )}
          {renderSelectButton(
            "Split By (Series)",
            view.chartSplitBy === "_source"
              ? "Source (_source)"
              : view.chartSplitBy || "None (single series)",
            () =>
              openPicker(
                "Chart Split By",
                fieldOptsWithEmpty("None (single series)", ["_source", "collection", "page", "view"]),
                view.chartSplitBy || "",
                (val) => onPatch({ chartSplitBy: val || undefined }),
              ),
          )}
          {Boolean(view.chartSplitBy) &&
            ((view.chartKind ?? "bar") === "bar" || view.chartKind === "hbar") &&
            renderSegmented(
              "Bar Stack Mode",
              [
                { value: "stacked", label: "Stacked" },
                { value: "grouped", label: "Grouped" },
              ],
              view.chartStackMode ?? "stacked",
              (val) => onPatch({ chartStackMode: val }),
            )}
          {renderSegmented(
            "Metric",
            CHART_METRIC_DEFS.map((m) => ({ value: m.metric, label: m.label })),
            view.chartMetric ?? "count",
            (val) => {
              const patch: Partial<ExtendedSavedBaseView> = { chartMetric: val };
              if (val !== "count" && !view.chartValueField) {
                const fallback = derivedNumericCols[0] || nonPageCols[0];
                if (fallback) patch.chartValueField = fallback;
              }
              onPatch(patch);
            },
          )}
          {(view.chartMetric ?? "count") !== "count" &&
            renderSelectButton(
              "Value Field",
              view.chartValueField || derivedNumericCols[0] || "Select field",
              () =>
                openPicker(
                  "Chart Value Field",
                  (derivedNumericCols.length > 0 ? derivedNumericCols : nonPageCols).map((c) => ({
                    value: c,
                    label: c,
                  })),
                  view.chartValueField || "",
                  (val) => onPatch({ chartValueField: val }),
                ),
            )}
        </>
      )}

      {/* Matrix */}
      {view.type === "matrix" && (
        <>
          {renderSegmented(
            "Display Mode",
            [
              { value: "cards", label: "Cards" },
              { value: "pivot", label: "Pivot" },
            ],
            view.matrixMode ?? "cards",
            (val) => onPatch({ matrixMode: val }),
          )}
          {renderSelectButton(
            "Row Field",
            view.matrixRowField || "Auto",
            () =>
              openPicker(
                "Matrix Row Field",
                fieldOptsWithEmpty("Auto", ["view"]),
                view.matrixRowField || "",
                (val) => onPatch({ matrixRowField: val || undefined }),
              ),
          )}
          {renderSelectButton(
            "Column Field",
            view.matrixColField || "Auto",
            () =>
              openPicker(
                "Matrix Column Field",
                fieldOptsWithEmpty("Auto", ["view"]),
                view.matrixColField || "",
                (val) => onPatch({ matrixColField: val || undefined }),
              ),
          )}
          {view.matrixMode === "pivot" && (
            <>
              {renderSegmented(
                "Pivot Metric",
                CHART_METRIC_DEFS.map((m) => ({ value: m.metric, label: m.label })),
                view.matrixMetric ?? "count",
                (val) => onPatch({ matrixMetric: val }),
              )}
              {(view.matrixMetric ?? "count") !== "count" &&
                renderSelectButton(
                  "Pivot Value Field",
                  view.matrixValueField || derivedNumericCols[0] || "Select field",
                  () =>
                    openPicker(
                      "Matrix Value Field",
                      (derivedNumericCols.length > 0 ? derivedNumericCols : nonPageCols).map(
                        (c) => ({ value: c, label: c }),
                      ),
                      view.matrixValueField || "",
                      (val) => onPatch({ matrixValueField: val }),
                    ),
                )}
            </>
          )}
        </>
      )}

      {/* Atlas */}
      {view.type === "atlas" && (
        <>
          <View style={styles.fieldGroup}>
            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Map Image URL</Text>
            <TextInput
              style={[
                styles.textInput,
                { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text },
              ]}
              value={view.atlasMapUrl || ""}
              onChangeText={(txt) => onPatch({ atlasMapUrl: txt.trim() || undefined })}
              placeholder="https://... or /attachments/..."
              placeholderTextColor={theme.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardAppearance={theme.mode}
            />
          </View>
          <View style={styles.twoColRow}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>X Field</Text>
              <TextInput
                style={[
                  styles.textInput,
                  { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text },
                ]}
                value={view.atlasXField ?? ""}
                onChangeText={(txt) => onPatch({ atlasXField: txt.trim() || undefined })}
                placeholder="map_x"
                placeholderTextColor={theme.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardAppearance={theme.mode}
              />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Y Field</Text>
              <TextInput
                style={[
                  styles.textInput,
                  { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text },
                ]}
                value={view.atlasYField ?? ""}
                onChangeText={(txt) => onPatch({ atlasYField: txt.trim() || undefined })}
                placeholder="map_y"
                placeholderTextColor={theme.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardAppearance={theme.mode}
              />
            </View>
          </View>
          {renderSelectButton(
            "Pin Color Field",
            view.atlasColorField || "Auto",
            () =>
              openPicker(
                "Atlas Pin Color Field",
                fieldOptsWithEmpty("Auto"),
                view.atlasColorField || "",
                (val) => onPatch({ atlasColorField: val || undefined }),
              ),
          )}
          {renderSelectButton(
            "Detail Level (LOD)",
            view.atlasLodField || "Auto (map_lod / tier)",
            () =>
              openPicker(
                "Atlas Detail Level (LOD) Field",
                fieldOptsWithEmpty("Auto (map_lod / tier / zoom)"),
                view.atlasLodField || "",
                (val) => onPatch({ atlasLodField: val || undefined }),
              ),
          )}
          <View style={styles.switchRow}>
            <Text style={[styles.switchLabel, { color: theme.text }]}>Zoom Level of Detail</Text>
            <Switch
              value={view.atlasLodEnabled !== false}
              onValueChange={(v) => onPatch({ atlasLodEnabled: v })}
              trackColor={{ false: theme.borderStrong, true: theme.accent }}
            />
          </View>
        </>
      )}

      {/* Tree */}
      {view.type === "tree" &&
        renderSelectButton(
          "Parent / Nesting Field",
          view.treeParentField || "Parent page (hierarchy)",
          () =>
            openPicker(
              "Tree Parent Field",
              fieldOptsWithEmpty("Parent page (hierarchy)"),
              view.treeParentField || "",
              (val) => onPatch({ treeParentField: val || undefined }),
            ),
        )}

      {/* Graph */}
      {view.type === "graph" && (
        <>
          {renderSegmented(
            "Graph Layout",
            [
              { value: "force", label: "Force" },
              { value: "hierarchy", label: "Hierarchy" },
            ],
            view.graphLayout ?? "force",
            (val) => onPatch({ graphLayout: val }),
          )}
          {renderSelectButton(
            "Edge Relation Field",
            view.graphEdgeField || "Relations + [[wikilinks]]",
            () =>
              openPicker(
                "Graph Edge Field",
                fieldOptsWithEmpty("Relations + [[wikilinks]]"),
                view.graphEdgeField || "",
                (val) => onPatch({ graphEdgeField: val || undefined }),
              ),
          )}
          {renderSelectButton(
            "Node Color Field",
            view.graphColorField || "Auto",
            () =>
              openPicker(
                "Graph Color Field",
                fieldOptsWithEmpty("Auto"),
                view.graphColorField || "",
                (val) => onPatch({ graphColorField: val || undefined }),
              ),
          )}
        </>
      )}

      {/* Heatmap */}
      {view.type === "heatmap" && (
        <>
          {renderSelectButton(
            "Heatmap Date Field",
            view.heatmapDateField || "Auto",
            () =>
              openPicker(
                "Heatmap Date Field",
                fieldOptsWithEmpty("Auto", ["completed_dates", "updated_at"]),
                view.heatmapDateField || "",
                (val) => onPatch({ heatmapDateField: val || undefined }),
              ),
          )}
          {renderSegmented(
            "Intensity Metric",
            [
              { value: "count", label: "Count" },
              { value: "sum", label: "Sum Field" },
            ],
            view.heatmapMetric ?? "count",
            (val) => onPatch({ heatmapMetric: val }),
          )}
          {view.heatmapMetric === "sum" &&
            renderSelectButton(
              "Heatmap Value Field",
              view.heatmapValueField || derivedNumericCols[0] || "Select field",
              () =>
                openPicker(
                  "Heatmap Value Field",
                  (derivedNumericCols.length > 0 ? derivedNumericCols : nonPageCols).map((c) => ({
                    value: c,
                    label: c,
                  })),
                  view.heatmapValueField || "",
                  (val) => onPatch({ heatmapValueField: val }),
                ),
            )}
        </>
      )}

      {/* Lightbox */}
      {view.type === "lightbox" &&
        renderSelectButton(
          "Image Field",
          view.lightboxImageField || "Auto (cover / first image)",
          () =>
            openPicker(
              "Lightbox Image Field",
              fieldOptsWithEmpty("Auto (cover / first image)"),
              view.lightboxImageField || "",
              (val) => onPatch({ lightboxImageField: val || undefined }),
            ),
        )}

      {/* Cards */}
      {view.type === "cards" && (
        <>
          {renderSegmented(
            "Card Size",
            [
              { value: "md", label: "Medium" },
              { value: "lg", label: "Large" },
            ],
            view.cardSize ?? "md",
            (val) => onPatch({ cardSize: val }),
          )}
          <View style={styles.switchRow}>
            <Text style={[styles.switchLabel, { color: theme.text }]}>Show notes excerpt</Text>
            <Switch
              value={view.showExcerpt !== false}
              onValueChange={(val) => onPatch({ showExcerpt: val })}
              trackColor={{ false: theme.borderStrong, true: theme.accent }}
            />
          </View>
        </>
      )}

      {/* Feed */}
      {view.type === "feed" && (
        <View style={styles.switchRow}>
          <Text style={[styles.switchLabel, { color: theme.text }]}>Expand full page bodies</Text>
          <Switch
            value={Boolean(view.feedShowFull)}
            onValueChange={(val) => onPatch({ feedShowFull: val })}
            trackColor={{ false: theme.borderStrong, true: theme.accent }}
          />
        </View>
      )}

      {/* Table / List / Split / Tracker */}
      {![
        "board",
        "calendar",
        "timeline",
        "chronicle",
        "chart",
        "matrix",
        "atlas",
        "tree",
        "graph",
        "heatmap",
        "lightbox",
        "cards",
        "feed",
      ].includes(view.type) &&
        renderSelectButton(
          "Group Rows By",
          view.groupBy || "None",
          () =>
            openPicker(
              "Group By Field",
              fieldOptsWithEmpty("None", ["page", "view"]),
              view.groupBy || "",
              (val) => onPatch({ groupBy: val || undefined }),
            ),
        )}

      {/* Sub-items (Table & List) */}
      {(view.type === "table" || view.type === "list") &&
        renderSelectButton(
          "Sub-items",
          formatSubItemValueLabel(view.tableSubItemField),
          () =>
            openPicker(
              "Sub-items Hierarchy",
              buildSubItemOptions(fieldSpecs, view.tableSubItemField, modelForm),
              view.tableSubItemField || "",
              (val) => onPatch({ tableSubItemField: val || undefined }),
            ),
        )}

      {/* Load Limit (Table, List, Cards, Board) */}
      {supportsLimit && (
        <View style={styles.fieldGroup}>
          <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Load Limit</Text>
          <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
            {PAGE_LIMIT_PRESETS.map((lim) => {
              const active = (view.pageLimit ?? 0) === lim;
              return (
                <Pressable
                  key={lim}
                  style={[
                    styles.segBtn,
                    active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onPatch({ pageLimit: lim > 0 ? lim : undefined });
                  }}
                >
                  <Text
                    style={[
                      styles.segBtnText,
                      {
                        color: active ? theme.accent : theme.textSoft,
                        fontWeight: active ? "600" : "500",
                      },
                    ]}
                  >
                    {lim === 0 ? "All" : String(lim)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}
    </View>
  );
}

/* ============================================================================
   0b. CollectionViewsSheet (Left View Switcher & Manager — matches desktop ViewsPopover)
   ============================================================================ */

export interface CollectionViewsSheetProps {
  visible: boolean;
  views: SavedBaseView[];
  activeViewId: string;
  activeViewMode: BaseViewStyle;
  allColumns: string[];
  numericColumns?: string[];
  fieldSpecs?: CollectionFieldSpec[];
  modelForm?: ModelForm | null;
  defaultChronicleAxis?: string;
  canManageViews: boolean;
  onClose: () => void;
  onSelectLayout?: (mode: BaseViewStyle) => void;
  onPatchActiveView?: (patch: Partial<SavedBaseView>) => void;
  onSaveViews: (nextViews: SavedBaseView[], nextActiveId: string) => void;
  server?: SavedServer | null;
  workspaceId?: number | null;
}

export function CollectionViewsSheet({
  visible,
  views,
  activeViewId,
  activeViewMode,
  allColumns,
  numericColumns,
  fieldSpecs,
  modelForm,
  defaultChronicleAxis,
  canManageViews,
  onClose,
  onSelectLayout,
  onPatchActiveView,
  onSaveViews,
  server,
  workspaceId,
}: CollectionViewsSheetProps) {
  const { theme } = useTheme();
  const [creatingNew, setCreatingNew] = useState(false);
  const [newViewName, setNewViewName] = useState("");
  const [newViewType, setNewViewType] = useState<BaseViewStyle>("table");
  const [newViewDraft, setNewViewDraft] = useState<Partial<ExtendedSavedBaseView>>({});
  const [editingView, setEditingView] = useState<ExtendedSavedBaseView | null>(null);
  const [editLayoutGridOpen, setEditLayoutGridOpen] = useState(false);
  const [moreViewsOpen, setMoreViewsOpen] = useState(false);
  const [pickerState, setPickerState] = useState<{
    title: string;
    options: OptionItem[];
    selectedValue: string;
    onSelect: (value: string) => void;
  } | null>(null);
  const editingViewRef = useRef<ExtendedSavedBaseView | null>(null);
  editingViewRef.current = editingView;
  const editSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wasViewsVisibleRef = useRef(false);
  const flushPendingEditSaveRef = useRef<() => void>(() => {});

  useEffect(() => {
    const justOpened = visible && !wasViewsVisibleRef.current;
    const justClosed = !visible && wasViewsVisibleRef.current;
    wasViewsVisibleRef.current = visible;
    if (justClosed) {
      flushPendingEditSaveRef.current();
      setPickerState(null);
      return;
    }
    if (!justOpened) return;
    flushPendingEditSaveRef.current();
    setCreatingNew(false);
    setEditingView(null);
    setEditLayoutGridOpen(false);
    setMoreViewsOpen(false);
    setPickerState(null);
    setNewViewName("");
    setNewViewType("table");
    setNewViewDraft({});
  }, [visible]);

  useEffect(() => {
    return () => {
      flushPendingEditSaveRef.current();
    };
  }, []);

  const effectiveViews = useMemo<ExtendedSavedBaseView[]>(() => {
    if (views.length > 0) return views.map(cloneView);
    return [
      {
        id: "default",
        name: VIEW_TYPE_DEFS.find((d) => d.type === activeViewMode)?.label ?? "Table",
        type: activeViewMode,
        filters: [],
        sortField: "title",
        sortDir: "asc",
      },
    ];
  }, [views, activeViewMode]);

  const currentId = effectiveViews.some((v) => v.id === activeViewId)
    ? activeViewId
    : effectiveViews[0].id;

  const activeViewObj = useMemo<ExtendedSavedBaseView>(
    () => effectiveViews.find((v) => v.id === currentId) ?? effectiveViews[0],
    [effectiveViews, currentId],
  );

  const openPicker = (
    title: string,
    options: OptionItem[],
    selectedValue: string,
    onSelect: (value: string) => void,
  ) => {
    setPickerState({ title, options, selectedValue, onSelect });
  };

  const handleSelectSavedView = (viewId: string) => {
    void Haptics.selectionAsync();
    onSaveViews(effectiveViews, viewId);
    onClose();
  };

  const handlePatchActiveInline = (patch: Partial<ExtendedSavedBaseView>) => {
    if (!canManageViews) {
      onPatchActiveView?.(patch);
      return;
    }
    const next = effectiveViews.map((v) =>
      v.id === activeViewObj.id ? { ...v, ...patch } : v,
    );
    onSaveViews(next, currentId);
  };

  const effectiveViewsRef = useRef(effectiveViews);
  effectiveViewsRef.current = effectiveViews;
  const currentIdRef = useRef(currentId);
  currentIdRef.current = currentId;

  const commitEditedView = useCallback(
    (target: ExtendedSavedBaseView) => {
      if (!canManageViews) {
        const { id: _id, ...rest } = target;
        onPatchActiveView?.(rest);
        return;
      }
      const typeMeta = VIEW_TYPE_DEFS.find((d) => d.type === target.type);
      const cleaned: ExtendedSavedBaseView = {
        ...target,
        name: target.name.trim() || typeMeta?.label || "View",
      };
      const next = effectiveViewsRef.current.map((v) => (v.id === cleaned.id ? cleaned : v));
      effectiveViewsRef.current = next;
      onSaveViews(next, currentIdRef.current);
    },
    [canManageViews, onPatchActiveView, onSaveViews],
  );

  const flushPendingEditSave = useCallback(() => {
    if (editSaveTimerRef.current) {
      clearTimeout(editSaveTimerRef.current);
      editSaveTimerRef.current = null;
      if (editingViewRef.current) {
        commitEditedView(editingViewRef.current);
      }
    }
  }, [commitEditedView]);
  flushPendingEditSaveRef.current = flushPendingEditSave;

  const patchEditingView = useCallback(
    (patch: Partial<ExtendedSavedBaseView>, debounce = false) => {
      const cur = editingViewRef.current;
      if (!cur) return;
      const next: ExtendedSavedBaseView = { ...cur, ...patch };
      editingViewRef.current = next;
      setEditingView(next);
      if (debounce) {
        if (editSaveTimerRef.current) clearTimeout(editSaveTimerRef.current);
        editSaveTimerRef.current = setTimeout(() => {
          editSaveTimerRef.current = null;
          if (editingViewRef.current) commitEditedView(editingViewRef.current);
        }, 300);
      } else {
        if (editSaveTimerRef.current) {
          clearTimeout(editSaveTimerRef.current);
          editSaveTimerRef.current = null;
        }
        commitEditedView(next);
      }
    },
    [commitEditedView],
  );

  const handleCloseSheet = () => {
    if (pickerState) {
      setPickerState(null);
      return;
    }
    flushPendingEditSave();
    onClose();
  };

  const handleCreateView = () => {
    const typeMeta = VIEW_TYPE_DEFS.find((d) => d.type === newViewType);
    const draft: Partial<ExtendedSavedBaseView> = { ...newViewDraft };
    if (newViewType === "chart" && (draft.chartMetric ?? "count") !== "count" && !draft.chartValueField) {
      const fallback = numericColumns?.[0] || allColumns.find((c) => c !== "page");
      if (fallback) draft.chartValueField = fallback;
    }
    const created: ExtendedSavedBaseView = {
      ...draft,
      id: makeId("view"),
      name: newViewName.trim() || typeMeta?.label || "View",
      type: newViewType,
      filters: [],
      sortField: "title",
      sortDir: "asc",
    };
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    onSaveViews([...effectiveViews, created], created.id);
    setCreatingNew(false);
    setNewViewName("");
    setNewViewType("table");
    setNewViewDraft({});
    onClose();
  };

  const handleSaveEditedView = () => {
    if (!editingViewRef.current) return;
    if (editSaveTimerRef.current) {
      clearTimeout(editSaveTimerRef.current);
      editSaveTimerRef.current = null;
    }
    commitEditedView(editingViewRef.current);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setEditingView(null);
    setEditLayoutGridOpen(false);
  };

  const handleMoveView = (id: string, delta: -1 | 1) => {
    const idx = effectiveViews.findIndex((v) => v.id === id);
    if (idx < 0) return;
    const target = idx + delta;
    if (target < 0 || target >= effectiveViews.length) return;
    const copy = [...effectiveViews];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    void Haptics.selectionAsync();
    onSaveViews(copy, currentId);
  };

  const handleDuplicateView = (v: ExtendedSavedBaseView) => {
    const copy: ExtendedSavedBaseView = {
      ...cloneView(v),
      id: makeId("view"),
      name: `${v.name} copy`,
    };
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onSaveViews([...effectiveViews, copy], copy.id);
    setEditingView(copy);
  };

  const handleDeleteView = (id: string) => {
    if (effectiveViews.length <= 1) return;
    const remaining = effectiveViews.filter((v) => v.id !== id);
    const nextActive = currentId === id ? remaining[0].id : currentId;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onSaveViews(remaining, nextActive);
    if (editingView?.id === id) setEditingView(null);
  };

  const inSubPanel = creatingNew || editingView !== null;
  const activeTypeLabel =
    VIEW_TYPE_DEFS.find((d) => d.type === activeViewObj.type)?.label ?? activeViewObj.type;
  const EditLayoutIcon = editingView ? viewIconOf(editingView.type) : IconTable;
  const editTypeLabel = editingView
    ? VIEW_TYPE_DEFS.find((d) => d.type === editingView.type)?.label ?? editingView.type
    : "";

  return (
      <BottomSheet
        visible={visible}
        onClose={handleCloseSheet}
        title={
          editingView
            ? `Edit View`
            : creatingNew
              ? "New View"
              : "Views"
        }
        maxHeightFraction={0.88}
        contentStyle={pickerState ? { minHeight: 360 } : undefined}
        headerLeft={
          inSubPanel ? (
            <Pressable
              hitSlop={8}
              style={{ flexDirection: "row", alignItems: "center", gap: 2, paddingRight: 6 }}
              onPress={() => {
                void Haptics.selectionAsync();
                flushPendingEditSave();
                setCreatingNew(false);
                setEditingView(null);
                setEditLayoutGridOpen(false);
              }}
            >
              <IconChevronLeft size={16} color={theme.textSoft} />
              <Text style={{ fontSize: 13, fontWeight: "500", color: theme.textSoft }}>Views</Text>
            </Pressable>
          ) : undefined
        }
        headerRight={
          <View style={styles.headerActions}>
            {canManageViews && !inSubPanel && (
              <Pressable
                style={[
                  styles.smallPrimaryBtn,
                  { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setCreatingNew(true);
                }}
              >
                <IconPlus size={13} color={theme.accent} strokeWidth={2.4} />
                <Text style={[styles.smallPrimaryBtnText, { color: theme.accent }]}>New</Text>
              </Pressable>
            )}
            {editingView && (
              <Pressable
                style={[styles.saveBtn, { backgroundColor: theme.accent }]}
                onPress={handleSaveEditedView}
              >
                <IconCheck size={14} color={theme.accentText} strokeWidth={2.4} />
                <Text style={[styles.saveBtnText, { color: theme.accentText }]}>Done</Text>
              </Pressable>
            )}
            <Pressable style={styles.iconCloseBtn} onPress={handleCloseSheet} hitSlop={8}>
              <IconX size={18} color={theme.textMuted} />
            </Pressable>
          </View>
        }
      >
        <ScrollView
          contentContainerStyle={[styles.bodyContent, { paddingTop: 8 }]}
          keyboardShouldPersistTaps="handled"
        >
          {editingView ? (
            /* Edit View Panel (Name + Layout + Full Per-Layout Sub-Settings + Duplicate/Delete) */
            <View style={styles.sectionStack}>
              <View style={[styles.card, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
                {canManageViews ? (
                  <View style={styles.twoColRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>View Name</Text>
                      <TextInput
                        style={[
                          styles.textInput,
                          { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text },
                        ]}
                        value={editingView.name}
                        onChangeText={(txt) => patchEditingView({ name: txt }, true)}
                        onBlur={flushPendingEditSave}
                        placeholder="View name"
                        placeholderTextColor={theme.textDim}
                        keyboardAppearance={theme.mode}
                      />
                    </View>
                    <View style={{ width: 132 }}>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Layout</Text>
                      <Pressable
                        style={[
                          styles.selectTrigger,
                          {
                            backgroundColor: editLayoutGridOpen ? theme.accentBg : theme.bgInput,
                            borderColor: editLayoutGridOpen ? theme.accentBorder : theme.borderStrong,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setEditLayoutGridOpen((v) => !v);
                        }}
                      >
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                          <EditLayoutIcon
                            size={13}
                            color={editLayoutGridOpen ? theme.accent : theme.textSoft}
                          />
                          <Text
                            style={[
                              styles.selectTriggerText,
                              { color: editLayoutGridOpen ? theme.accent : theme.text },
                            ]}
                            numberOfLines={1}
                          >
                            {editTypeLabel}
                          </Text>
                        </View>
                        <IconChevronDown size={13} color={theme.textMuted} />
                      </Pressable>
                    </View>
                  </View>
                ) : null}

                {canManageViews && editLayoutGridOpen && (
                  <>
                    <View style={[styles.viewGrid, { marginTop: 10 }]}>
                      {TOP_MOBILE_VIEW_TYPE_DEFS.map(({ type, label, Icon }) => {
                        const sel = editingView.type === type;
                        return (
                          <Pressable
                            key={type}
                            style={[
                              styles.viewGridPill,
                              {
                                backgroundColor: sel ? theme.accentBg : theme.bgInput,
                                borderColor: sel ? theme.accentBorder : theme.border,
                              },
                            ]}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              patchEditingView({ type });
                              setEditLayoutGridOpen(false);
                            }}
                          >
                            <Icon size={13} color={sel ? theme.accent : theme.textSoft} />
                            <Text
                              style={[
                                styles.viewGridPillText,
                                { color: sel ? theme.accent : theme.textSoft },
                              ]}
                            >
                              {label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`More views (${MORE_VIEW_TYPE_DEFS.length})`}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        justifyContent: "space-between",
                        minHeight: 40,
                        paddingVertical: 6,
                        marginTop: 4,
                      }}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setMoreViewsOpen((v) => !v);
                      }}
                    >
                      <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.accent }}>
                        More views ({MORE_VIEW_TYPE_DEFS.length})
                      </Text>
                      <View style={{ transform: [{ rotate: moreViewsOpen ? "180deg" : "0deg" }] }}>
                        <IconChevronDown size={14} color={theme.accent} />
                      </View>
                    </Pressable>
                    {(moreViewsOpen || MORE_VIEW_TYPE_DEFS.some((v) => v.type === editingView.type)) && (
                      <View style={styles.viewGrid}>
                        {MORE_VIEW_TYPE_DEFS.map(({ type, label, Icon }) => {
                          const sel = editingView.type === type;
                          return (
                            <Pressable
                              key={type}
                              style={[
                                styles.viewGridPill,
                                {
                                  backgroundColor: sel ? theme.accentBg : theme.bgInput,
                                  borderColor: sel ? theme.accentBorder : theme.border,
                                },
                              ]}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                patchEditingView({ type });
                                setEditLayoutGridOpen(false);
                              }}
                            >
                              <Icon size={13} color={sel ? theme.accent : theme.textSoft} />
                              <Text
                                style={[
                                  styles.viewGridPillText,
                                  { color: sel ? theme.accent : theme.textSoft },
                                ]}
                              >
                                {label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                    <View
                      style={{
                        marginTop: 8,
                        paddingHorizontal: 10,
                        paddingVertical: 7,
                        borderRadius: 8,
                        backgroundColor: theme.accentBg,
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor: theme.accentBorder,
                      }}
                    >
                      <Text style={{ fontSize: 12, color: theme.textSoft, lineHeight: 17 }}>
                        <Text style={{ fontWeight: "700", color: theme.text }}>{editTypeLabel}: </Text>
                        {VIEW_TYPE_DEFS.find((d) => d.type === editingView.type)?.description ?? ""}
                      </Text>
                    </View>
                  </>
                )}

                {/* Per-layout Sub-Settings (Chronicle, Timeline, Board, Chart, Matrix, Atlas, etc.) */}
                <View
                  style={
                    canManageViews
                      ? {
                          marginTop: 12,
                          paddingTop: 12,
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: theme.border,
                        }
                      : undefined
                  }
                >
                  <Text style={[styles.sectionSubTitle, { color: theme.text }]}>
                    {editTypeLabel} Settings
                  </Text>
                  <LayoutSubSettingsPanel
                    view={editingView}
                    allColumns={allColumns}
                    numericColumns={numericColumns}
                    fieldSpecs={fieldSpecs}
                    modelForm={modelForm}
                    defaultChronicleAxis={defaultChronicleAxis}
                    onPatch={(patch) => patchEditingView(patch)}
                    openPicker={openPicker}
                  />
                </View>

                {canManageViews && (
                  <View
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 8,
                      marginTop: 14,
                      paddingTop: 12,
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: theme.border,
                    }}
                  >
                    <Pressable
                      style={[
                        styles.smallPrimaryBtn,
                        {
                          flex: 1,
                          justifyContent: "center",
                          backgroundColor: theme.bgInput,
                          borderColor: theme.border,
                        },
                      ]}
                      onPress={() => handleDuplicateView(editingView)}
                    >
                      <IconCopy size={13} color={theme.textSoft} />
                      <Text style={[styles.smallPrimaryBtnText, { color: theme.textSoft }]}>
                        Duplicate
                      </Text>
                    </Pressable>
                    {editingView.type === "calendar" && server && workspaceId && (
                      <Pressable
                        style={[
                          styles.smallPrimaryBtn,
                          {
                            flex: 1,
                            justifyContent: "center",
                            backgroundColor: theme.accentBg,
                            borderColor: theme.accentBorder,
                          },
                        ]}
                        onPress={() => {
                          const icsUrl = trackrApi.calendarIcsUrl(
                            server,
                            workspaceId,
                            editingView.dateField || "Date",
                            editingView.name || "Trackr Calendar",
                          );
                          void Clipboard.setStringAsync(icsUrl);
                          Alert.alert("Calendar Feed Copied", `Subscribed .ics URL copied:\n${icsUrl}`);
                        }}
                      >
                        <IconCalendar size={13} color={theme.accent} />
                        <Text style={[styles.smallPrimaryBtnText, { color: theme.accent }]}>
                          Copy .ics
                        </Text>
                      </Pressable>
                    )}
                    {effectiveViews.length > 1 && (
                      <Pressable
                        style={[
                          styles.smallPrimaryBtn,
                          {
                            flex: 1,
                            justifyContent: "center",
                            backgroundColor: "transparent",
                            borderColor: theme.err,
                          },
                        ]}
                        onPress={() => handleDeleteView(editingView.id)}
                      >
                        <IconTrash size={13} color={theme.err} />
                        <Text style={[styles.smallPrimaryBtnText, { color: theme.err }]}>Delete</Text>
                      </Pressable>
                    )}
                  </View>
                )}
              </View>
            </View>
          ) : !canManageViews ? (
            /* Clean layout selector list for child-page collections without a backing block */
            <View style={styles.sectionStack}>
              {TOP_MOBILE_VIEW_TYPE_DEFS.map(({ type, label, description, Icon }) => {
                const active = activeViewMode === type;
                return (
                  <View
                    key={type}
                    style={[
                      styles.viewRowCard,
                      {
                        backgroundColor: active ? theme.accentBg : theme.bgElevated,
                        borderColor: active ? theme.accentBorder : theme.border,
                      },
                    ]}
                  >
                    <Pressable
                      style={styles.viewRowMain}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        onSelectLayout?.(type);
                        onClose();
                      }}
                    >
                      <Icon size={15} color={active ? theme.accent : theme.textSoft} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          style={[
                            styles.viewRowTitle,
                            { color: active ? theme.accent : theme.text },
                          ]}
                        >
                          {label}
                        </Text>
                        <Text
                          style={[styles.viewRowSub, { color: theme.textMuted }]}
                          numberOfLines={1}
                        >
                          {description}
                        </Text>
                      </View>
                      {active && <IconCheck size={15} color={theme.accent} strokeWidth={2.4} />}
                    </Pressable>
                    {active && (
                      <View style={styles.rowIconActions}>
                        <Pressable
                          accessibilityLabel={`Edit ${label} settings`}
                          style={[styles.miniIconBtn, { borderColor: theme.border }]}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setEditingView(cloneView(activeViewObj));
                            setEditLayoutGridOpen(false);
                          }}
                        >
                          <IconEdit size={13} color={theme.textSoft} />
                        </Pressable>
                      </View>
                    )}
                  </View>
                );
              })}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`More views (${MORE_VIEW_TYPE_DEFS.length})`}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  minHeight: 40,
                  paddingHorizontal: 4,
                  paddingVertical: 6,
                }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setMoreViewsOpen((v) => !v);
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: "600", color: theme.accent }}>
                  More views ({MORE_VIEW_TYPE_DEFS.length})
                </Text>
                <View style={{ transform: [{ rotate: moreViewsOpen ? "180deg" : "0deg" }] }}>
                  <IconChevronDown size={15} color={theme.accent} />
                </View>
              </Pressable>
              {(moreViewsOpen || MORE_VIEW_TYPE_DEFS.some((v) => v.type === activeViewMode)) &&
                MORE_VIEW_TYPE_DEFS.map(({ type, label, description, Icon }) => {
                  const active = activeViewMode === type;
                  return (
                    <View
                      key={type}
                      style={[
                        styles.viewRowCard,
                        {
                          backgroundColor: active ? theme.accentBg : theme.bgElevated,
                          borderColor: active ? theme.accentBorder : theme.border,
                        },
                      ]}
                    >
                      <Pressable
                        style={styles.viewRowMain}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onSelectLayout?.(type);
                          onClose();
                        }}
                      >
                        <Icon size={15} color={active ? theme.accent : theme.textSoft} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                          <Text
                            style={[
                              styles.viewRowTitle,
                              { color: active ? theme.accent : theme.text },
                            ]}
                          >
                            {label}
                          </Text>
                          <Text
                            style={[styles.viewRowSub, { color: theme.textMuted }]}
                            numberOfLines={1}
                          >
                            {description}
                          </Text>
                        </View>
                        {active && <IconCheck size={15} color={theme.accent} strokeWidth={2.4} />}
                      </Pressable>
                      {active && (
                        <View style={styles.rowIconActions}>
                          <Pressable
                            accessibilityLabel={`Edit ${label} settings`}
                            style={[styles.miniIconBtn, { borderColor: theme.border }]}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              setEditingView(cloneView(activeViewObj));
                              setEditLayoutGridOpen(false);
                            }}
                          >
                            <IconEdit size={13} color={theme.textSoft} />
                          </Pressable>
                        </View>
                      )}
                    </View>
                  );
                })}
            </View>
          ) : creatingNew ? (
            /* Create New Saved View Panel (Name + 17 layouts + Layout Sub-Settings) */
            <View style={styles.sectionStack}>
              <View style={[styles.card, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>View Name</Text>
                <TextInput
                  style={[
                    styles.textInput,
                    { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text },
                  ]}
                  value={newViewName}
                  onChangeText={setNewViewName}
                  placeholder={VIEW_TYPE_DEFS.find((d) => d.type === newViewType)?.label ?? "View name"}
                  placeholderTextColor={theme.textDim}
                  keyboardAppearance={theme.mode}
                />
                {(() => {
                  const recs = recommendMobileViews(
                    allColumns,
                    numericColumns ?? [],
                    fieldSpecs,
                    effectiveViews.map((v) => v.type as BaseViewStyle),
                  );
                  if (recs.length === 0) return null;
                  return (
                    <View style={{ marginTop: 12, gap: 6 }}>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                        Suggested for your columns
                      </Text>
                      {recs.map((rec) => {
                        const RIcon = viewIconOf(rec.type);
                        const active = newViewType === rec.type && newViewName === rec.name;
                        return (
                          <Pressable
                            key={rec.id}
                            style={{
                              flexDirection: "row",
                              alignItems: "center",
                              gap: 10,
                              paddingHorizontal: 10,
                              paddingVertical: 8,
                              borderRadius: 9,
                              borderWidth: 1,
                              borderColor: active ? theme.accent : theme.accentBorder,
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                            }}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              setNewViewType(rec.type);
                              setNewViewName(rec.name);
                              setNewViewDraft(rec.patch as Partial<ExtendedSavedBaseView>);
                            }}
                          >
                            <RIcon size={15} color={theme.accent} />
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={{ fontSize: 13, fontWeight: "700", color: theme.text }}>
                                {rec.name}
                              </Text>
                              <Text style={{ fontSize: 11.5, color: theme.textMuted }} numberOfLines={1}>
                                {rec.reason}
                              </Text>
                            </View>
                          </Pressable>
                        );
                      })}
                    </View>
                  );
                })()}

                <Text style={[styles.fieldLabel, { color: theme.textMuted, marginTop: 12 }]}>
                  Quick Presets
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 6, paddingVertical: 2 }}
                >
                  {VIEW_PRESETS.map((preset) => (
                    <Pressable
                      key={preset.id}
                      style={{
                        paddingHorizontal: 10,
                        paddingVertical: 6,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: theme.borderStrong,
                        backgroundColor: theme.bgInput,
                      }}
                      onPress={() => {
                        const built = buildMobilePresetView(
                          preset.id,
                          allColumns,
                          numericColumns ?? [],
                        );
                        if (!built) return;
                        void Haptics.selectionAsync();
                        setNewViewType(built.type);
                        if (
                          !newViewName.trim() ||
                          VIEW_PRESETS.some((p) => p.label === newViewName.trim())
                        ) {
                          setNewViewName(built.name);
                        }
                        setNewViewDraft(built.patch as Partial<ExtendedSavedBaseView>);
                      }}
                    >
                      <Text style={{ fontSize: 12, fontWeight: "600", color: theme.textSoft }}>
                        {preset.label}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>

                <Text style={[styles.fieldLabel, { color: theme.textMuted, marginTop: 12 }]}>
                  Layout
                </Text>
                <View style={styles.viewGrid}>
                  {TOP_MOBILE_VIEW_TYPE_DEFS.map(({ type, label, Icon }) => {
                    const sel = newViewType === type;
                    return (
                      <Pressable
                        key={type}
                        style={[
                          styles.viewGridPill,
                          {
                            backgroundColor: sel ? theme.accentBg : theme.bgInput,
                            borderColor: sel ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setNewViewType(type);
                          setNewViewDraft({});
                        }}
                      >
                        <Icon size={13} color={sel ? theme.accent : theme.textSoft} />
                        <Text
                          style={[
                            styles.viewGridPillText,
                            { color: sel ? theme.accent : theme.textSoft },
                          ]}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`More views (${MORE_VIEW_TYPE_DEFS.length})`}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    justifyContent: "space-between",
                    minHeight: 40,
                    paddingVertical: 6,
                    marginTop: 4,
                  }}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setMoreViewsOpen((v) => !v);
                  }}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.accent }}>
                    More views ({MORE_VIEW_TYPE_DEFS.length})
                  </Text>
                  <View style={{ transform: [{ rotate: moreViewsOpen ? "180deg" : "0deg" }] }}>
                    <IconChevronDown size={14} color={theme.accent} />
                  </View>
                </Pressable>
                {(moreViewsOpen || MORE_VIEW_TYPE_DEFS.some((v) => v.type === newViewType)) && (
                  <View style={styles.viewGrid}>
                    {MORE_VIEW_TYPE_DEFS.map(({ type, label, Icon }) => {
                      const sel = newViewType === type;
                      return (
                        <Pressable
                          key={type}
                          style={[
                            styles.viewGridPill,
                            {
                              backgroundColor: sel ? theme.accentBg : theme.bgInput,
                              borderColor: sel ? theme.accentBorder : theme.border,
                            },
                          ]}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setNewViewType(type);
                            setNewViewDraft({});
                          }}
                        >
                          <Icon size={13} color={sel ? theme.accent : theme.textSoft} />
                          <Text
                            style={[
                              styles.viewGridPillText,
                              { color: sel ? theme.accent : theme.textSoft },
                            ]}
                          >
                            {label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}

                <View
                  style={{
                    marginTop: 8,
                    paddingHorizontal: 10,
                    paddingVertical: 7,
                    borderRadius: 8,
                    backgroundColor: theme.accentBg,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: theme.accentBorder,
                  }}
                >
                  <Text style={{ fontSize: 12, color: theme.textSoft, lineHeight: 17 }}>
                    <Text style={{ fontWeight: "700", color: theme.text }}>
                      {VIEW_TYPE_DEFS.find((d) => d.type === newViewType)?.label ?? newViewType}:{" "}
                    </Text>
                    {VIEW_TYPE_DEFS.find((d) => d.type === newViewType)?.description ?? ""}
                  </Text>
                </View>

                <View
                  style={{
                    marginTop: 14,
                    paddingTop: 12,
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: theme.border,
                  }}
                >
                  <Text style={[styles.sectionSubTitle, { color: theme.text }]}>
                    {VIEW_TYPE_DEFS.find((d) => d.type === newViewType)?.label ?? newViewType} Settings
                  </Text>
                  <LayoutSubSettingsPanel
                    view={{
                      id: "__new__",
                      name: newViewName,
                      type: newViewType,
                      ...newViewDraft,
                    }}
                    allColumns={allColumns}
                    numericColumns={numericColumns}
                    fieldSpecs={fieldSpecs}
                    modelForm={modelForm}
                    defaultChronicleAxis={defaultChronicleAxis}
                    onPatch={(patch) => setNewViewDraft((prev) => ({ ...prev, ...patch }))}
                    openPicker={openPicker}
                  />
                </View>

                <Pressable
                  style={[styles.fullActionBtn, { backgroundColor: theme.accent, marginTop: 14 }]}
                  onPress={handleCreateView}
                >
                  <IconPlus size={14} color={theme.accentText} strokeWidth={2.4} />
                  <Text style={[styles.fullActionBtnText, { color: theme.accentText }]}>
                    Create View
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : (
            /* Clean Saved Views Selector List (tap to switch, › to configure) */
            <View style={styles.sectionStack}>
              {effectiveViews.map((v, idx) => {
                const isActive = v.id === currentId;
                const VIcon = viewIconOf(v.type);
                const filterCount = (v.filters ?? []).filter((f) => !f.disabled).length;
                return (
                  <View
                    key={v.id}
                    style={[
                      styles.viewRowCard,
                      {
                        backgroundColor: isActive ? theme.surfaceHover : "transparent",
                        borderColor: isActive ? theme.borderStrong : theme.border,
                      },
                    ]}
                  >
                    <Pressable
                      style={styles.viewRowMain}
                      onPress={() => handleSelectSavedView(v.id)}
                    >
                      <VIcon size={15} color={isActive ? theme.text : theme.textMuted} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text
                          style={[
                            styles.viewRowTitle,
                            { color: theme.text },
                          ]}
                          numberOfLines={1}
                        >
                          {v.name}
                        </Text>
                        <Text style={[styles.viewRowSub, { color: theme.textMuted }]}>
                          {VIEW_TYPE_DEFS.find((d) => d.type === v.type)?.label ?? v.type}
                          {filterCount > 0 ? ` · ${filterCount} filter${filterCount === 1 ? "" : "s"}` : ""}
                        </Text>
                      </View>
                      {isActive && <IconCheck size={14} color={theme.accent} strokeWidth={2.4} />}
                    </Pressable>

                    <View style={styles.rowIconActions}>
                      {effectiveViews.length > 1 && (
                        <>
                          <Pressable
                            disabled={idx === 0}
                            hitSlop={8}
                            accessibilityLabel="Move view up"
                            style={[
                              styles.miniIconBtn,
                              { opacity: idx === 0 ? 0.25 : 0.72, borderColor: "transparent" },
                            ]}
                            onPress={() => handleMoveView(v.id, -1)}
                          >
                            <View style={{ transform: [{ rotate: "180deg" }] }}>
                              <IconChevronDown size={13} color={theme.textMuted} />
                            </View>
                          </Pressable>
                          <Pressable
                            disabled={idx === effectiveViews.length - 1}
                            hitSlop={8}
                            accessibilityLabel="Move view down"
                            style={[
                              styles.miniIconBtn,
                              {
                                opacity: idx === effectiveViews.length - 1 ? 0.25 : 0.72,
                                borderColor: "transparent",
                              },
                            ]}
                            onPress={() => handleMoveView(v.id, 1)}
                          >
                            <IconChevronDown size={13} color={theme.textMuted} />
                          </Pressable>
                        </>
                      )}
                      <Pressable
                        accessibilityLabel={`Edit ${v.name}`}
                        style={[styles.miniIconBtn, { borderColor: "transparent" }]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setEditingView(cloneView(v));
                          setEditLayoutGridOpen(false);
                        }}
                      >
                        <IconChevronRight size={15} color={theme.textMuted} />
                      </Pressable>
                    </View>
                  </View>
                );
              })}

              <Pressable
                style={[
                  styles.fullActionBtn,
                  {
                    backgroundColor: theme.bgElevated,
                    borderWidth: 1,
                    borderColor: theme.border,
                    marginTop: 2,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setCreatingNew(true);
                }}
              >
                <IconPlus size={14} color={theme.accent} strokeWidth={2.3} />
                <Text style={[styles.fullActionBtnText, { color: theme.accent }]}>Add view</Text>
              </Pressable>
            </View>
          )}
        </ScrollView>

        <OptionPickerModal
          inline
          visible={pickerState !== null}
          title={pickerState?.title ?? ""}
          options={pickerState?.options ?? []}
          selectedValue={pickerState?.selectedValue ?? ""}
          onSelect={(val) => pickerState?.onSelect(val)}
          onClose={() => setPickerState(null)}
        />
      </BottomSheet>
  );
}

/* ============================================================================
   1. CollectionViewConfigSheet
   ============================================================================ */

export interface CollectionViewConfigSheetProps {
  visible: boolean;
  views: SavedBaseView[];
  activeViewId: string;
  allColumns: string[];
  numericColumns?: string[];
  fieldSpecs?: CollectionFieldSpec[];
  modelForm?: ModelForm | null;
  rows?: TrackrNode[];
  locked?: boolean;
  onToggleLock?: () => void;
  initialTab?: ConfigTabId;
  onClose: () => void;
  onSaveViews: (nextViews: SavedBaseView[], nextActiveId: string) => void;
}

export function CollectionViewConfigSheet({
  visible,
  views,
  activeViewId,
  allColumns,
  numericColumns,
  fieldSpecs,
  modelForm,
  rows,
  locked,
  onToggleLock,
  initialTab = "filters",
  onClose,
  onSaveViews,
}: CollectionViewConfigSheetProps) {
  const { theme } = useTheme();
  const [tab, setTab] = useState<ConfigTabId>(initialTab === "highlights" ? "filters" : initialTab);
  const [advancedOpen, setAdvancedOpen] = useState(initialTab === "highlights");
  const [dateFilterPickerIdx, setDateFilterPickerIdx] = useState<number | null>(null);
  const [draftViews, setDraftViews] = useState<ExtendedSavedBaseView[]>([]);
  const [draftActiveId, setDraftActiveId] = useState<string>("");
  const draftViewsRef = useRef<ExtendedSavedBaseView[]>([]);
  draftViewsRef.current = draftViews;
  const draftActiveIdRef = useRef<string>("");
  draftActiveIdRef.current = draftActiveId;
  const wasVisibleRef = useRef(false);
  const configSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushConfigSaveRef = useRef<() => void>(() => {});

  const [pickerState, setPickerState] = useState<{
    title: string;
    options: OptionItem[];
    selectedValue: string;
    onSelect: (value: string) => void;
  } | null>(null);

  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    const justClosed = !visible && wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (justClosed) {
      flushConfigSaveRef.current();
      setPickerState(null);
      return;
    }
    if (!justOpened) return;
    flushConfigSaveRef.current();
    setPickerState(null);
    const baseViews: ExtendedSavedBaseView[] =
      views.length > 0
        ? views.map(cloneView)
        : [
            {
              id: "default",
              name: "Table",
              type: "table",
              filters: [],
              sortField: "title",
              sortDir: "asc",
            },
          ];
    draftViewsRef.current = baseViews;
    setDraftViews(baseViews);
    const hasActive = baseViews.some((v) => v.id === activeViewId);
    const nextActive = hasActive ? activeViewId : baseViews[0].id;
    draftActiveIdRef.current = nextActive;
    setDraftActiveId(nextActive);
    setTab(initialTab === "highlights" ? "filters" : initialTab);
    setAdvancedOpen(initialTab === "highlights");
    setDateFilterPickerIdx(null);
  }, [visible, views, activeViewId, initialTab]);

  useEffect(() => {
    return () => {
      flushConfigSaveRef.current();
    };
  }, []);

  const activeView = useMemo<ExtendedSavedBaseView>(() => {
    return (
      draftViews.find((v) => v.id === draftActiveId) ??
      draftViews[0] ?? {
        id: "default",
        name: "Table",
        type: "table",
        filters: [],
      }
    );
  }, [draftViews, draftActiveId]);

  const isLocked = Boolean(locked ?? activeView.locked);

  const filterFieldMetaByName = useMemo(() => {
    const map = new Map<string, { type: string; choices: string[] }>();
    for (const fs of fieldSpecs ?? []) {
      map.set(fs.name, { type: fs.type, choices: [...(fs.choices ?? [])] });
    }
    for (const mf of modelForm?.fields ?? []) {
      const existing = map.get(mf.name);
      const isRel =
        mf.widget === "relation" ||
        Boolean(mf.relation_model) ||
        /@relation\b/i.test(mf.doc || "");
      const isMulti = mf.widget === "tags" || /@multiselect\b/i.test(mf.doc || "");
      const inferredType = isRel
        ? "relation"
        : isMulti
          ? "multiselect"
          : mf.widget === "select"
            ? "select"
            : mf.widget === "date" || mf.widget === "datetime"
              ? "date"
              : mf.widget === "checkbox"
                ? "checkbox"
                : mf.widget === "number"
                  ? "number"
                  : "text";
      const mergedChoices = Array.from(
        new Set([...(existing?.choices ?? []), ...(mf.choices ?? [])].map((c) => c.trim()).filter(Boolean)),
      );
      map.set(mf.name, {
        type: existing?.type || inferredType,
        choices: mergedChoices,
      });
    }
    if (rows && rows.length > 0) {
      for (const [fname, meta] of map.entries()) {
        if (meta.type !== "select" && meta.type !== "multiselect") continue;
        const set = new Set(meta.choices);
        for (const r of rows) {
          const raw = r.props?.[fname];
          if (raw === undefined || raw === null || raw === "") continue;
          for (const tok of String(raw).split(",").map((s) => s.trim()).filter(Boolean)) {
            set.add(tok);
          }
        }
        meta.choices = Array.from(set).slice(0, 24);
      }
    }
    return map;
  }, [fieldSpecs, modelForm, rows]);

  const cleanCols = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const c of allColumns) {
      const t = c.trim();
      if (t && !seen.has(t)) {
        seen.add(t);
        out.push(t);
      }
    }
    if (fieldSpecs) {
      for (const fs of fieldSpecs) {
        if (fs.name && !seen.has(fs.name)) {
          seen.add(fs.name);
          out.push(fs.name);
        }
      }
    }
    return out;
  }, [allColumns, fieldSpecs]);

  const nonPageCols = useMemo(() => cleanCols.filter((c) => c !== "page"), [cleanCols]);

  const derivedNumericCols = useMemo(() => {
    if (numericColumns && numericColumns.length > 0) return numericColumns;
    if (fieldSpecs) {
      const nums = fieldSpecs
        .filter((f) => f.type === "number" || f.type === "currency" || f.type === "rating" || f.type === "progress")
        .map((f) => f.name);
      if (nums.length > 0) return nums;
    }
    return nonPageCols;
  }, [numericColumns, fieldSpecs, nonPageCols]);

  const filterFieldOptions = useMemo<OptionItem[]>(() => {
    const opts: OptionItem[] = [
      { value: "title", label: "title" },
      { value: "updated_at", label: "updated_at" },
    ];
    for (const c of cleanCols) {
      if (c !== "title" && c !== "updated_at") opts.push({ value: c, label: c });
    }
    if (!cleanCols.includes("page")) opts.push({ value: "page", label: "page" });
    return opts;
  }, [cleanCols]);

  const orderedColumns = useMemo(() => {
    const order = activeView.colOrder ?? [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const c of order) {
      if (cleanCols.includes(c) && !seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
    for (const c of cleanCols) {
      if (!seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
    return out;
  }, [activeView.colOrder, cleanCols]);

  const flushConfigSave = useCallback(() => {
    if (configSaveTimerRef.current) {
      clearTimeout(configSaveTimerRef.current);
      configSaveTimerRef.current = null;
      if (draftViewsRef.current.length > 0) {
        onSaveViews(draftViewsRef.current, draftActiveIdRef.current || draftViewsRef.current[0].id);
      }
    }
  }, [onSaveViews]);
  flushConfigSaveRef.current = flushConfigSave;

  const patchActiveView = (patch: Partial<ExtendedSavedBaseView>, debounce = false) => {
    if (isLocked) return;
    const targetId = draftActiveIdRef.current || activeView.id;
    const nextViews = draftViewsRef.current.map((v) =>
      v.id === targetId ? { ...v, ...patch } : v,
    );
    draftViewsRef.current = nextViews;
    setDraftViews(nextViews);
    if (debounce) {
      if (configSaveTimerRef.current) clearTimeout(configSaveTimerRef.current);
      configSaveTimerRef.current = setTimeout(() => {
        configSaveTimerRef.current = null;
        onSaveViews(draftViewsRef.current, draftActiveIdRef.current || targetId);
      }, 300);
    } else {
      if (configSaveTimerRef.current) {
        clearTimeout(configSaveTimerRef.current);
        configSaveTimerRef.current = null;
      }
      onSaveViews(nextViews, targetId);
    }
  };

  const openPicker = (
    title: string,
    options: OptionItem[],
    selectedValue: string,
    onSelect: (value: string) => void,
  ) => {
    if (isLocked) return;
    setPickerState({ title, options, selectedValue, onSelect });
  };

  /* ---- Filters tab actions ---- */

  const filters = activeView.filters ?? [];

  const handleAddFilter = () => {
    const defaultField =
      nonPageCols.find((c) => /^status$|^priority$|^assignee$|^due/i.test(c)) ??
      nonPageCols[0] ??
      "title";
    const next: BaseFilter = {
      id: makeId("flt"),
      field: defaultField,
      op: "is",
      value: "",
      disabled: false,
    };
    patchActiveView({ filters: [...filters, next] });
    void Haptics.selectionAsync();
  };

  const handleUpdateFilter = (idx: number, patch: Partial<BaseFilter>, debounce = false) => {
    const next = filters.map((f, i) => (i === idx ? { ...f, ...patch } : f));
    patchActiveView({ filters: next }, debounce);
  };

  const handleRemoveFilter = (idx: number) => {
    patchActiveView({ filters: filters.filter((_, i) => i !== idx) });
    void Haptics.selectionAsync();
  };

  /* ---- Sorts tab actions ---- */

  const sorts = useMemo(() => normalizeSorts(activeView), [activeView]);

  const setSorts = (nextSorts: BaseSortRule[]) => {
    patchActiveView({
      sorts: nextSorts,
      sortField: nextSorts[0]?.field ?? "manual",
      sortDir: nextSorts[0]?.dir ?? "asc",
    });
  };

  const handleAddSort = () => {
    const used = new Set(sorts.map((s) => s.field));
    const candidate =
      filterFieldOptions.find((o) => !used.has(o.value))?.value ?? "title";
    setSorts([...sorts, { field: candidate, dir: "asc" }]);
    void Haptics.selectionAsync();
  };

  const handleMoveSort = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= sorts.length) return;
    const copy = [...sorts];
    const [item] = copy.splice(idx, 1);
    copy.splice(target, 0, item);
    setSorts(copy);
    void Haptics.selectionAsync();
  };

  /* ---- Columns & Summaries tab actions ---- */

  const hiddenSet = useMemo(() => new Set(activeView.hiddenCols ?? []), [activeView.hiddenCols]);

  const toggleColumnVisibility = (col: string) => {
    const next = new Set(hiddenSet);
    if (next.has(col)) next.delete(col);
    else next.add(col);
    patchActiveView({ hiddenCols: Array.from(next) });
    void Haptics.selectionAsync();
  };

  const moveColumn = (col: string, delta: -1 | 1) => {
    const list = [...orderedColumns];
    const idx = list.indexOf(col);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= list.length) return;
    const [item] = list.splice(idx, 1);
    list.splice(target, 0, item);
    patchActiveView({ colOrder: list });
    void Haptics.selectionAsync();
  };

  const setColumnSummary = (col: string, agg: ColumnSummaryAgg) => {
    const next: Record<string, ColumnSummaryAgg> = { ...(activeView.colSummaries ?? {}) };
    if (agg === "none") delete next[col];
    else next[col] = agg;
    patchActiveView({ colSummaries: Object.keys(next).length > 0 ? next : undefined });
  };

  /* ---- Highlights tab actions ---- */

  const highlightRules = activeView.highlightRules ?? [];

  const handleAddHighlight = () => {
    const defaultField =
      nonPageCols.find((c) => /^status$|^priority$|^due/i.test(c)) ??
      nonPageCols[0] ??
      "title";
    const rule: ViewHighlightRule = {
      id: makeId("hl"),
      field: defaultField,
      op: "is",
      value: "",
      color: "red",
    };
    patchActiveView({ highlightRules: [...highlightRules, rule] });
    void Haptics.selectionAsync();
  };

  const handleUpdateHighlight = (id: string, patch: Partial<ViewHighlightRule>, debounce = false) => {
    patchActiveView(
      {
        highlightRules: highlightRules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
      },
      debounce,
    );
  };

  const handleDeleteHighlight = (id: string) => {
    const next = highlightRules.filter((r) => r.id !== id);
    patchActiveView({ highlightRules: next.length > 0 ? next : undefined });
    void Haptics.selectionAsync();
  };

  /* ---- Close / Done ---- */

  const handleCloseConfig = () => {
    if (pickerState) {
      setPickerState(null);
      return;
    }
    flushConfigSave();
    onClose();
  };

  const handleSave = () => {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    if (configSaveTimerRef.current) {
      clearTimeout(configSaveTimerRef.current);
      configSaveTimerRef.current = null;
    }
    if (draftViewsRef.current.length > 0) {
      onSaveViews(draftViewsRef.current, draftActiveIdRef.current || draftViewsRef.current[0].id);
    }
    onClose();
  };

  const tabs: Array<{
    id: ConfigTabId;
    label: string;
    badge?: number;
    Icon: React.ComponentType<{ size?: number; color?: string }>;
  }> = [
    { id: "filters", label: "Filters", badge: filters.filter((f) => !f.disabled).length, Icon: IconFilter },
    { id: "sort", label: "Sort", badge: sorts.length, Icon: IconArrowUpDown },
    { id: "columns", label: "Columns", Icon: IconColumns },
  ];
  const advancedBadgeCount =
    highlightRules.length + (activeView.filterScript?.trim() ? 1 : 0);

  const renderSelectButton = (
    label: string,
    valueLabel: string,
    onPress: () => void,
    compact = false,
  ) => (
    <View style={compact ? styles.fieldGroupCompact : styles.fieldGroup}>
      {label ? <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>{label}</Text> : null}
      <Pressable
        style={({ pressed }) => [
          styles.selectTrigger,
          {
            backgroundColor: theme.bgInput,
            borderColor: theme.borderStrong,
            opacity: pressed ? 0.78 : 1,
          },
        ]}
        onPress={onPress}
      >
        <Text style={[styles.selectTriggerText, { color: theme.text }]} numberOfLines={1}>
          {valueLabel}
        </Text>
        <IconChevronDown size={14} color={theme.textMuted} />
      </Pressable>
    </View>
  );

  const renderSegmented = <T extends string>(
    label: string,
    options: Array<{ value: T; label: string }>,
    current: T,
    onChange: (v: T) => void,
  ) => (
    <View style={styles.fieldGroup}>
      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>{label}</Text>
      <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
        {options.map((opt) => {
          const active = opt.value === current;
          return (
            <Pressable
              key={opt.value}
              style={[
                styles.segBtn,
                active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                onChange(opt.value);
              }}
            >
              <Text
                style={[
                  styles.segBtnText,
                  { color: active ? theme.accent : theme.textSoft, fontWeight: active ? "600" : "500" },
                ]}
              >
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );

  const fieldOptsWithEmpty = (emptyLabel: string, extra?: string[]): OptionItem[] => {
    const out: OptionItem[] = [{ value: "", label: emptyLabel }];
    const seen = new Set<string>([""]);
    for (const c of nonPageCols) {
      if (!seen.has(c)) {
        seen.add(c);
        out.push({ value: c, label: c });
      }
    }
    if (extra) {
      for (const e of extra) {
        if (!seen.has(e)) {
          seen.add(e);
          out.push({ value: e, label: e });
        }
      }
    }
    return out;
  };

  return (
      <BottomSheet
        visible={visible}
        onClose={handleCloseConfig}
        title={`View Settings: ${activeView.name}`}
        heightFraction={0.9}
        headerRight={
          <View style={styles.headerActions}>
            <Pressable
              style={[styles.saveBtn, { backgroundColor: theme.accent }]}
              onPress={handleSave}
            >
              <IconCheck size={14} color={theme.accentText} strokeWidth={2.4} />
              <Text style={[styles.saveBtnText, { color: theme.accentText }]}>Done</Text>
            </Pressable>
            <Pressable style={styles.iconCloseBtn} onPress={handleCloseConfig} hitSlop={8}>
              <IconX size={18} color={theme.textMuted} />
            </Pressable>
          </View>
        }
      >
        {/* Tab Strip */}
        <View style={[styles.tabBarWrap, { borderBottomColor: theme.border }]}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tabBarContent}
          >
            {tabs.map(({ id, label, badge, Icon }) => {
              const active = tab === id;
              return (
                <Pressable
                  key={id}
                  style={[
                    styles.tabChip,
                    {
                      backgroundColor: active ? theme.accentBg : "transparent",
                      borderColor: active ? theme.accentBorder : theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setTab(id);
                  }}
                >
                  <Icon size={13} color={active ? theme.accent : theme.textMuted} />
                  <Text
                    style={[
                      styles.tabChipText,
                      { color: active ? theme.accent : theme.textSoft },
                    ]}
                  >
                    {label}
                  </Text>
                  {badge !== undefined && badge > 0 && (
                    <View
                      style={[
                        styles.tabBadge,
                        { backgroundColor: active ? theme.accent : theme.pillBg },
                      ]}
                    >
                      <Text
                        style={[
                          styles.tabBadgeText,
                          { color: active ? theme.accentText : theme.textSoft },
                        ]}
                      >
                        {badge}
                      </Text>
                    </View>
                  )}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* Lock Banner */}
        {isLocked && (
          <View
            style={[
              styles.lockBanner,
              { backgroundColor: theme.warnBg, borderBottomColor: theme.border },
            ]}
          >
            <IconLock size={14} color={theme.warn} />
            <Text style={[styles.lockBannerText, { color: theme.text }]} numberOfLines={2}>
              View is locked. Unlock to edit filters, sorting, columns, or highlights.
            </Text>
            {onToggleLock && (
              <Pressable
                style={[
                  styles.lockUnlockBtn,
                  { backgroundColor: theme.bgElevated, borderColor: theme.borderStrong },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onToggleLock();
                }}
              >
                <Text style={{ fontSize: 12, fontWeight: "600", color: theme.accent }}>Unlock</Text>
              </Pressable>
            )}
          </View>
        )}

        {/* Tab Body */}
        <ScrollView
          style={styles.bodyScroll}
          contentContainerStyle={styles.bodyContent}
          keyboardShouldPersistTaps="handled"
        >
          <View
            pointerEvents={isLocked ? "none" : "auto"}
            style={{ opacity: isLocked ? 0.62 : 1 }}
          >
          {/* ---------------- FILTERS TAB ---------------- */}
          {tab === "filters" && (
            <View style={styles.sectionStack}>
              <View style={styles.sectionHeadRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.sectionTitle, { color: theme.text }]}>Filters</Text>
                  <Text style={[styles.helperText, { color: theme.textMuted }]}>
                    Combine rules with AND / OR, or use quick presets like Me, This page, and dates.
                  </Text>
                </View>
                <Pressable
                  disabled={isLocked}
                  style={[styles.smallPrimaryBtn, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
                  onPress={handleAddFilter}
                >
                  <IconPlus size={13} color={theme.accent} strokeWidth={2.4} />
                  <Text style={[styles.smallPrimaryBtnText, { color: theme.accent }]}>Add Filter</Text>
                </Pressable>
              </View>

              {filters.length === 0 ? (
                <View style={[styles.emptyCard, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}>
                  <IconFilter size={20} color={theme.textDim} />
                  <Text style={[styles.emptyCardText, { color: theme.textMuted }]}>
                    No filters on this view. Tap &ldquo;Add Filter&rdquo; to narrow down items.
                  </Text>
                </View>
              ) : (
                filters.map((f, idx) => {
                  const needsVal = !NO_VALUE_OPS.has(f.op);
                  const isAmount = AMOUNT_OPS.has(f.op);
                  const opMeta = FILTER_OP_DEFS.find((d) => d.op === (f.op as ExtendedFilterOp));
                  const joinMode: "and" | "or" = f.join === "or" ? "or" : "and";
                  const fieldMeta = filterFieldMetaByName.get(f.field);
                  const isDateField =
                    fieldMeta?.type === "date" ||
                    f.field === "updated_at" ||
                    /date|due|start|end|deadline|scheduled/i.test(f.field);
                  const isChoiceField =
                    fieldMeta?.type === "select" || fieldMeta?.type === "multiselect";
                  const fieldChoices = isChoiceField ? fieldMeta?.choices ?? [] : [];
                  const isMultiValOp = f.op === "is_any_of" || f.op === "is_none_of";
                  const isRelOrTextField =
                    !fieldMeta ||
                    fieldMeta.type === "relation" ||
                    fieldMeta.type === "text" ||
                    f.field === "title" ||
                    f.field === "page";
                  const activeTokens = new Set(
                    (f.value || "")
                      .split(",")
                      .map((s) => s.trim().toLowerCase())
                      .filter(Boolean),
                  );
                  const applyChoiceChip = (choice: string) => {
                    void Haptics.selectionAsync();
                    if (isMultiValOp) {
                      const existing = (f.value || "")
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean);
                      const hasChoice = existing.some(
                        (x) => x.toLowerCase() === choice.toLowerCase(),
                      );
                      const nextList = hasChoice
                        ? existing.filter((x) => x.toLowerCase() !== choice.toLowerCase())
                        : [...existing, choice];
                      handleUpdateFilter(idx, { value: nextList.join(", ") });
                    } else {
                      handleUpdateFilter(idx, { value: choice });
                    }
                  };
                  const friendlyValue = formatFriendlyFilterValue(f.value || "");
                  return (
                    <React.Fragment key={f.id ?? `flt-${idx}`}>
                      {idx > 0 && (
                        <View style={styles.joinRow}>
                          <View style={[styles.joinLine, { backgroundColor: theme.border }]} />
                          <Pressable
                            style={[
                              styles.joinTogglePill,
                              {
                                backgroundColor:
                                  joinMode === "or" ? theme.warnBg : theme.accentBg,
                                borderColor:
                                  joinMode === "or" ? theme.warn : theme.accentBorder,
                              },
                            ]}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              handleUpdateFilter(idx, {
                                join: joinMode === "or" ? "and" : "or",
                              });
                            }}
                          >
                            <Text
                              style={[
                                styles.joinToggleText,
                                { color: joinMode === "or" ? theme.warn : theme.accent },
                              ]}
                            >
                              {joinMode.toUpperCase()}
                            </Text>
                          </Pressable>
                          <View style={[styles.joinLine, { backgroundColor: theme.border }]} />
                        </View>
                      )}
                      <View
                        style={[
                          styles.card,
                          {
                            backgroundColor: theme.bgElevated,
                            borderColor: f.disabled ? theme.border : theme.borderStrong,
                            opacity: f.disabled ? 0.62 : 1,
                          },
                        ]}
                      >
                        <View style={styles.ruleTopRow}>
                          <Pressable
                            style={styles.toggleRowBtn}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              handleUpdateFilter(idx, { disabled: !f.disabled });
                            }}
                          >
                            {f.disabled ? (
                              <IconSquare size={16} color={theme.textDim} />
                            ) : (
                              <IconCheckSquare size={16} color={theme.accent} />
                            )}
                            <Text style={[styles.ruleIndexLabel, { color: theme.textSoft }]}>
                              {f.disabled ? "Paused" : `Filter ${idx + 1}`}
                            </Text>
                          </Pressable>
                          <Pressable
                            style={[styles.miniIconBtn, { borderColor: theme.border }]}
                            onPress={() => handleRemoveFilter(idx)}
                          >
                            <IconTrash size={13} color={theme.err} />
                          </Pressable>
                        </View>

                        <View style={styles.twoColRow}>
                          <View style={{ flex: 1 }}>
                            {renderSelectButton(
                              "Field",
                              f.field || "Select field",
                              () =>
                                openPicker("Filter Field", filterFieldOptions, f.field, (val) =>
                                  handleUpdateFilter(idx, { field: val }),
                                ),
                              true,
                            )}
                          </View>
                          <View style={{ flex: 1 }}>
                            {renderSelectButton(
                              "Operator",
                              opMeta ? opMeta.label : f.op,
                              () =>
                                openPicker(
                                  "Filter Operator",
                                  FILTER_OP_DEFS.map((o) => ({ value: o.op, label: o.label })),
                                  f.op,
                                  (val) => handleUpdateFilter(idx, { op: val as BaseFilterOp }),
                                ),
                              true,
                            )}
                          </View>
                        </View>

                        {/* Quick Date Presets for Date fields */}
                        {isDateField && (
                          <View style={styles.hintChipRow}>
                            {(
                              [
                                { label: "Today", op: "is_today" as BaseFilterOp },
                                { label: "This Week", op: "this_week" as BaseFilterOp },
                                { label: "Overdue", op: "is_overdue" as BaseFilterOp },
                              ] as const
                            ).map((preset) => {
                              const activePreset = f.op === preset.op;
                              return (
                                <Pressable
                                  key={preset.op}
                                  style={[
                                    styles.hintChip,
                                    {
                                      backgroundColor: activePreset ? theme.accentBg : theme.pillBg,
                                      borderColor: activePreset ? theme.accentBorder : theme.border,
                                    },
                                  ]}
                                  onPress={() => {
                                    void Haptics.selectionAsync();
                                    handleUpdateFilter(idx, { op: preset.op, value: "" });
                                  }}
                                >
                                  <Text
                                    style={[
                                      styles.hintChipText,
                                      { color: activePreset ? theme.accent : theme.textSoft },
                                    ]}
                                  >
                                    {preset.label}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        )}

                        {needsVal && (
                          <View style={styles.fieldGroupCompact}>
                            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                              {isAmount ? "Duration (e.g. 7 days, 2 weeks)" : "Value"}
                            </Text>
                            {isDateField && !isAmount ? (
                              <View style={{ gap: 6 }}>
                                <Pressable
                                  disabled={isLocked}
                                  style={[
                                    styles.selectTrigger,
                                    { backgroundColor: theme.bgInput, borderColor: theme.borderStrong },
                                  ]}
                                  onPress={() => {
                                    void Haptics.selectionAsync();
                                    setDateFilterPickerIdx((cur) => (cur === idx ? null : idx));
                                  }}
                                >
                                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1 }}>
                                    <IconCalendar size={14} color={theme.accent} />
                                    <Text
                                      style={[
                                        styles.selectTriggerText,
                                        { color: friendlyValue ? theme.text : theme.textDim },
                                      ]}
                                      numberOfLines={1}
                                    >
                                      {friendlyValue || "Pick a date..."}
                                    </Text>
                                  </View>
                                  <IconChevronDown size={14} color={theme.textMuted} />
                                </Pressable>
                                {dateFilterPickerIdx === idx && (
                                  <InlineMonthCalendarGrid
                                    valueStr={f.value || todayIso()}
                                    onPickDateStr={(next) => {
                                      handleUpdateFilter(idx, { value: next });
                                      setDateFilterPickerIdx(null);
                                    }}
                                  />
                                )}
                              </View>
                            ) : (
                              <TextInput
                                style={[
                                  styles.textInput,
                                  { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text },
                                ]}
                                editable={!isLocked}
                                value={
                                  f.value === "{{user}}" || f.value === "me()"
                                    ? "Me"
                                    : f.value === "{{self}}"
                                      ? "This page"
                                      : f.value
                                }
                                onChangeText={(val) => {
                                  const lowerVal = val.trim().toLowerCase();
                                  const mapped =
                                    lowerVal === "me"
                                      ? "{{user}}"
                                      : lowerVal === "this page"
                                        ? "{{self}}"
                                        : val;
                                  handleUpdateFilter(idx, { value: mapped }, true);
                                }}
                                placeholder={
                                  isAmount
                                    ? "7 days"
                                    : "Enter value or tap a quick preset below"
                                }
                                placeholderTextColor={theme.textDim}
                                keyboardAppearance={theme.mode}
                              />
                            )}
                            {fieldChoices.length > 0 && !isAmount && (
                              <View style={styles.hintChipRow}>
                                {fieldChoices.map((choice) => {
                                  const picked = isMultiValOp
                                    ? activeTokens.has(choice.toLowerCase())
                                    : (f.value || "").trim().toLowerCase() === choice.toLowerCase();
                                  return (
                                    <Pressable
                                      key={choice}
                                      style={[
                                        styles.hintChip,
                                        {
                                          backgroundColor: picked ? theme.accentBg : theme.bgInput,
                                          borderColor: picked ? theme.accentBorder : theme.border,
                                        },
                                      ]}
                                      onPress={() => applyChoiceChip(choice)}
                                    >
                                      <Text
                                        style={[
                                          styles.hintChipText,
                                          { color: picked ? theme.accent : theme.textSoft },
                                        ]}
                                      >
                                        {choice}
                                      </Text>
                                    </Pressable>
                                  );
                                })}
                              </View>
                            )}
                            <View style={styles.hintChipRow}>
                              {(isAmount
                                ? [
                                    { label: "24h", value: "24 hours" },
                                    { label: "7d", value: "7 days" },
                                    { label: "30d", value: "30 days" },
                                    { label: "90d", value: "90 days" },
                                  ]
                                : isDateField
                                  ? [
                                      { label: "Today", value: todayIso() },
                                      { label: "Tomorrow", value: todayIso(1) },
                                      { label: "Next Week", value: todayIso(7) },
                                    ]
                                  : [
                                      { label: "Me", value: "{{user}}" },
                                      ...(isRelOrTextField ? [{ label: "This page", value: "{{self}}" }] : []),
                                      { label: "Today", value: "today" },
                                      { label: "Checked", value: "true" },
                                    ]
                              ).map((tok) => {
                                const isSel =
                                  (f.value || "").trim() === tok.value ||
                                  (tok.value === "{{user}}" && (f.value || "").trim() === "me()");
                                return (
                                  <Pressable
                                    key={tok.label}
                                    style={[
                                      styles.hintChip,
                                      {
                                        backgroundColor: isSel ? theme.accentBg : theme.pillBg,
                                        borderColor: isSel ? theme.accentBorder : theme.border,
                                      },
                                    ]}
                                    onPress={() => {
                                      void Haptics.selectionAsync();
                                      handleUpdateFilter(idx, { value: tok.value });
                                    }}
                                  >
                                    <Text
                                      style={[
                                        styles.hintChipText,
                                        { color: isSel ? theme.accent : theme.textSoft },
                                      ]}
                                    >
                                      {tok.label}
                                    </Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                          </View>
                        )}
                      </View>
                    </React.Fragment>
                  );
                })
              )}
            </View>
          )}

          {/* ---------------- SORT & GROUP TAB ---------------- */}
          {tab === "sort" && (
            <View style={styles.sectionStack}>
              <View style={styles.sectionHeadRow}>
                <Text style={[styles.sectionTitle, { color: theme.text }]}>Sort Rules</Text>
                <Pressable
                  style={[styles.smallPrimaryBtn, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
                  onPress={handleAddSort}
                >
                  <IconPlus size={13} color={theme.accent} strokeWidth={2.4} />
                  <Text style={[styles.smallPrimaryBtnText, { color: theme.accent }]}>Add Sort</Text>
                </Pressable>
              </View>

              {sorts.length === 0 ? (
                <View style={[styles.emptyCard, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}>
                  <IconArrowUpDown size={20} color={theme.textDim} />
                  <Text style={[styles.emptyCardText, { color: theme.textMuted }]}>
                    Manual order. Add one or more sort rules to order rows automatically.
                  </Text>
                </View>
              ) : (
                sorts.map((s, idx) => (
                  <View
                    key={`${s.field}-${idx}`}
                    style={[styles.card, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                  >
                    <View style={styles.ruleTopRow}>
                      <Text style={[styles.ruleIndexLabel, { color: theme.textMuted }]}>
                        {idx === 0 ? "Primary Sort" : `Then by #${idx + 1}`}
                      </Text>
                      <View style={styles.rowIconActions}>
                        <Pressable
                          disabled={idx === 0}
                          hitSlop={8}
                          style={[styles.miniIconBtn, { opacity: idx === 0 ? 0.3 : 1, borderColor: theme.border }]}
                          onPress={() => handleMoveSort(idx, -1)}
                        >
                          <View style={{ transform: [{ rotate: "180deg" }] }}>
                            <IconChevronDown size={13} color={theme.textSoft} />
                          </View>
                        </Pressable>
                        <Pressable
                          disabled={idx === sorts.length - 1}
                          hitSlop={8}
                          style={[
                            styles.miniIconBtn,
                            { opacity: idx === sorts.length - 1 ? 0.3 : 1, borderColor: theme.border },
                          ]}
                          onPress={() => handleMoveSort(idx, 1)}
                        >
                          <IconChevronDown size={13} color={theme.textSoft} />
                        </Pressable>
                        <Pressable
                          style={[styles.miniIconBtn, { borderColor: theme.border }]}
                          onPress={() => setSorts(sorts.filter((_, i) => i !== idx))}
                        >
                          <IconTrash size={13} color={theme.err} />
                        </Pressable>
                      </View>
                    </View>

                    <View style={styles.twoColRow}>
                      <View style={{ flex: 1.3 }}>
                        {renderSelectButton(
                          "Field",
                          s.field,
                          () =>
                            openPicker("Sort Field", filterFieldOptions, s.field, (val) =>
                              setSorts(sorts.map((r, i) => (i === idx ? { ...r, field: val } : r))),
                            ),
                          true,
                        )}
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Direction</Text>
                        <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                          {(["asc", "desc"] as const).map((dir) => {
                            const active = s.dir === dir;
                            return (
                              <Pressable
                                key={dir}
                                style={[
                                  styles.segBtn,
                                  active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                                ]}
                                onPress={() => {
                                  void Haptics.selectionAsync();
                                  setSorts(sorts.map((r, i) => (i === idx ? { ...r, dir } : r)));
                                }}
                              >
                                <Text
                                  style={[
                                    styles.segBtnText,
                                    { color: active ? theme.accent : theme.textSoft },
                                  ]}
                                >
                                  {dir === "asc" ? "Asc" : "Desc"}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      </View>
                    </View>
                  </View>
                ))
              )}

              {/* Group By & Sub-items */}
              <View style={[styles.card, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
                <Text style={[styles.sectionSubTitle, { color: theme.text }]}>Grouping, Sub-items &amp; Pagination</Text>
                {renderSelectButton(
                  "Group By Field",
                  activeView.groupBy || "None",
                  () =>
                    openPicker(
                      "Group By Field",
                      fieldOptsWithEmpty("None", ["page", "view"]),
                      activeView.groupBy || "",
                      (val) => patchActiveView({ groupBy: val || undefined }),
                    ),
                )}

                {Boolean(activeView.groupBy) && (
                  <View style={styles.fieldGroup}>
                    <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                      Date Group Bucket (for date fields)
                    </Text>
                    <View style={styles.hintChipRow}>
                      {(
                        [
                          { id: undefined, label: "Exact" },
                          { id: "day", label: "Day" },
                          { id: "week", label: "Week" },
                          { id: "month", label: "Month" },
                        ] as const
                      ).map((b) => {
                        const active = effectiveDateGroupBucket(activeView) === b.id;
                        return (
                          <Pressable
                            key={b.label}
                            style={[
                              styles.hintChip,
                              {
                                backgroundColor: active ? theme.accentBg : theme.pillBg,
                                borderColor: active ? theme.accentBorder : theme.border,
                              },
                            ]}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              patchActiveView({
                                groupByDateBucket: b.id,
                                groupByGranularity: undefined,
                              });
                            }}
                          >
                            <Text
                              style={[
                                styles.hintChipText,
                                { color: active ? theme.accent : theme.textSoft },
                              ]}
                            >
                              {b.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                )}

                {(activeView.type === "table" || activeView.type === "list") &&
                  renderSelectButton(
                    "Sub-items",
                    formatSubItemValueLabel(activeView.tableSubItemField),
                    () =>
                      openPicker(
                        "Sub-items Hierarchy",
                        buildSubItemOptions(fieldSpecs, activeView.tableSubItemField, modelForm),
                        activeView.tableSubItemField || "",
                        (val) => patchActiveView({ tableSubItemField: val || undefined }),
                      ),
                  )}

                {/* Page Limit Stepper */}
                <View style={styles.fieldGroup}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                    Page Limit (0 = show all)
                  </Text>
                  <View style={styles.stepperRow}>
                    <Pressable
                      style={[styles.stepperBtn, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong }]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        const cur = activeView.pageLimit ?? 0;
                        const next = Math.max(0, cur - 5);
                        patchActiveView({ pageLimit: next > 0 ? next : undefined });
                      }}
                    >
                      <Text style={[styles.stepperBtnText, { color: theme.text }]}>-5</Text>
                    </Pressable>
                    <View style={[styles.stepperValueBox, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                      <Text style={[styles.stepperValueText, { color: theme.text }]}>
                        {activeView.pageLimit && activeView.pageLimit > 0
                          ? `${activeView.pageLimit} rows`
                          : "All rows"}
                      </Text>
                    </View>
                    <Pressable
                      style={[styles.stepperBtn, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong }]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        const cur = activeView.pageLimit ?? 0;
                        patchActiveView({ pageLimit: Math.min(500, cur + 5) });
                      }}
                    >
                      <Text style={[styles.stepperBtnText, { color: theme.text }]}>+5</Text>
                    </Pressable>
                  </View>
                  <View style={styles.hintChipRow}>
                    {PAGE_LIMIT_PRESETS.map((lim) => {
                      const active = (activeView.pageLimit ?? 0) === lim;
                      return (
                        <Pressable
                          key={lim}
                          style={[
                            styles.hintChip,
                            {
                              backgroundColor: active ? theme.accentBg : theme.pillBg,
                              borderColor: active ? theme.accentBorder : theme.border,
                            },
                          ]}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            patchActiveView({ pageLimit: lim > 0 ? lim : undefined });
                          }}
                        >
                          <Text style={[styles.hintChipText, { color: active ? theme.accent : theme.textSoft }]}>
                            {lim === 0 ? "All" : String(lim)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </View>
            </View>
          )}

          {/* ---------------- COLUMNS & SUMMARIES TAB ---------------- */}
          {tab === "columns" && (
            <View style={styles.sectionStack}>
              <View style={styles.sectionHeadRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.sectionTitle, { color: theme.text }]}>Columns & Summaries</Text>
                  <Text style={[styles.helperText, { color: theme.textMuted }]}>
                    Toggle visibility, reorder columns, and set footer summary calculations.
                  </Text>
                </View>
              </View>

              {orderedColumns.length === 0 ? (
                <View style={[styles.emptyCard, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}>
                  <IconColumns size={20} color={theme.textDim} />
                  <Text style={[styles.emptyCardText, { color: theme.textMuted }]}>
                    No property columns detected yet.
                  </Text>
                </View>
              ) : (
                orderedColumns.map((col, idx) => {
                  const isHidden = hiddenSet.has(col);
                  const curAgg: ColumnSummaryAgg = activeView.colSummaries?.[col] ?? "none";
                  const aggLabel = SUMMARY_AGG_DEFS.find((d) => d.agg === curAgg)?.label ?? "None";
                  return (
                    <View
                      key={col}
                      style={[
                        styles.colCard,
                        {
                          backgroundColor: theme.bgElevated,
                          borderColor: theme.border,
                          opacity: isHidden ? 0.58 : 1,
                        },
                      ]}
                    >
                      <View style={styles.colCardTop}>
                        <Pressable
                          style={styles.colToggleMain}
                          onPress={() => toggleColumnVisibility(col)}
                        >
                          {isHidden ? (
                            <IconSquare size={16} color={theme.textDim} />
                          ) : (
                            <IconEye size={16} color={theme.accent} />
                          )}
                          <Text style={[styles.colNameText, { color: theme.text }]} numberOfLines={1}>
                            {col}
                          </Text>
                        </Pressable>

                        <View style={styles.rowIconActions}>
                          <Pressable
                            disabled={idx === 0}
                            hitSlop={8}
                            style={[styles.miniIconBtn, { opacity: idx === 0 ? 0.3 : 1, borderColor: theme.border }]}
                            onPress={() => moveColumn(col, -1)}
                          >
                            <View style={{ transform: [{ rotate: "180deg" }] }}>
                              <IconChevronDown size={13} color={theme.textSoft} />
                            </View>
                          </Pressable>
                          <Pressable
                            disabled={idx === orderedColumns.length - 1}
                            hitSlop={8}
                            style={[
                              styles.miniIconBtn,
                              { opacity: idx === orderedColumns.length - 1 ? 0.3 : 1, borderColor: theme.border },
                            ]}
                            onPress={() => moveColumn(col, 1)}
                          >
                            <IconChevronDown size={13} color={theme.textSoft} />
                          </Pressable>
                          <Pressable
                            style={[
                              styles.summaryPillBtn,
                              {
                                backgroundColor: curAgg !== "none" ? theme.accentBg : theme.bgInput,
                                borderColor: curAgg !== "none" ? theme.accentBorder : theme.border,
                              },
                            ]}
                            onPress={() =>
                              openPicker(
                                `Summary for "${col}"`,
                                SUMMARY_AGG_DEFS.map((d) => ({ value: d.agg, label: d.label })),
                                curAgg,
                                (val) => setColumnSummary(col, val as ColumnSummaryAgg),
                              )
                            }
                          >
                            <Text
                              style={[
                                styles.summaryPillText,
                                { color: curAgg !== "none" ? theme.accent : theme.textMuted },
                              ]}
                            >
                              {aggLabel}
                            </Text>
                            <IconChevronDown size={11} color={curAgg !== "none" ? theme.accent : theme.textMuted} />
                          </Pressable>
                        </View>
                      </View>
                    </View>
                  );
                })
              )}
            </View>
          )}

          {/* ---------------- COLLAPSIBLE ADVANCED SECTION (Filter Script & Highlight Rules) ---------------- */}
          <View style={{ marginTop: 18 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Toggle Advanced view settings"
              accessibilityState={{ expanded: advancedOpen }}
              style={[
                styles.card,
                {
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  backgroundColor: theme.bgElevated,
                  borderColor: theme.border,
                  minHeight: 46,
                },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setAdvancedOpen((v) => !v);
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flex: 1 }}>
                <Text style={[styles.sectionSubTitle, { color: theme.text, marginBottom: 0 }]}>
                  Advanced
                </Text>
                <Text style={{ fontSize: 12, color: theme.textMuted }} numberOfLines={1}>
                  Filter Script &amp; Highlight Rules
                </Text>
                {advancedBadgeCount > 0 && (
                  <View style={[styles.tabBadge, { backgroundColor: theme.accentBg }]}>
                    <Text style={[styles.tabBadgeText, { color: theme.accent }]}>
                      {advancedBadgeCount}
                    </Text>
                  </View>
                )}
              </View>
              <View style={{ transform: [{ rotate: advancedOpen ? "180deg" : "0deg" }] }}>
                <IconChevronDown size={15} color={theme.textMuted} />
              </View>
            </Pressable>

            {advancedOpen && (
              <View style={[styles.sectionStack, { marginTop: 12 }]}>
                {/* Filter Script Editor */}
                <View style={[styles.card, { backgroundColor: theme.bgElevated, borderColor: theme.border, gap: 8 }]}>
                  <View style={styles.sectionHeadRow}>
                    <Text style={[styles.sectionSubTitle, { color: theme.text }]}>
                      Filter Script
                    </Text>
                    {filters.length > 0 && (
                      <Pressable
                        onPress={() => {
                          const script = filtersToScript(filters);
                          if (script) patchActiveView({ filterScript: script });
                        }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: "600", color: theme.accent }}>
                          Convert rules
                        </Text>
                      </Pressable>
                    )}
                  </View>
                  <TextInput
                    style={[
                      styles.textInput,
                      {
                        minHeight: 68,
                        textAlignVertical: "top",
                        fontFamily: MONO_FONT_FAMILY,
                        backgroundColor: theme.bgInput,
                        borderColor: theme.borderStrong,
                        color: theme.text,
                      },
                    ]}
                    multiline
                    value={activeView.filterScript ?? ""}
                    onChangeText={(txt) =>
                      patchActiveView({ filterScript: txt.trim() ? txt : undefined }, true)
                    }
                    placeholder='e.g. status != "done" && priority == "high"'
                    placeholderTextColor={theme.textDim}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardAppearance={theme.mode}
                  />
                  {(() => {
                    const raw = (activeView.filterScript || "").trim();
                    if (!raw) return null;
                    const compiled = compileFilterScript(raw);
                    return (
                      <Text
                        style={{
                          fontSize: 12,
                          color: compiled.ok ? theme.ok : theme.err,
                        }}
                      >
                        {compiled.ok ? "Valid filter script" : `Syntax error: ${compiled.error}`}
                      </Text>
                    );
                  })()}
                </View>

                {/* Conditional Highlight Rules */}
                <View style={styles.sectionHeadRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.sectionTitle, { color: theme.text }]}>Highlight Rules</Text>
                    <Text style={[styles.helperText, { color: theme.textMuted }]}>
                      Tint rows and cards when a rule matches. First matching rule wins.
                    </Text>
                  </View>
                  <Pressable
                    style={[styles.smallPrimaryBtn, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
                    onPress={handleAddHighlight}
                  >
                    <IconPlus size={13} color={theme.accent} strokeWidth={2.4} />
                    <Text style={[styles.smallPrimaryBtnText, { color: theme.accent }]}>Add Rule</Text>
                  </Pressable>
                </View>

                {highlightRules.length === 0 ? (
                  <View style={[styles.emptyCard, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}>
                    <IconTag size={20} color={theme.textDim} />
                    <Text style={[styles.emptyCardText, { color: theme.textMuted }]}>
                      No highlight rules yet. Add one to color overdue or urgent items.
                    </Text>
                  </View>
                ) : (
                  highlightRules.map((rule, idx) => {
                    const needsVal = !NO_VALUE_OPS.has(rule.op);
                    const opMeta = FILTER_OP_DEFS.find((d) => d.op === rule.op);
                    const cMeta = HIGHLIGHT_COLOR_META[rule.color] ?? HIGHLIGHT_COLOR_META.red;
                    return (
                      <View
                        key={rule.id}
                        style={[
                          styles.card,
                          {
                            backgroundColor: theme.bgElevated,
                            borderColor: theme.mode === "light" ? cMeta.lightBorder : cMeta.darkBorder,
                          },
                        ]}
                      >
                        <View style={styles.ruleTopRow}>
                          <View style={styles.colorRow}>
                            {HIGHLIGHT_COLORS.map((col) => {
                              const cm = HIGHLIGHT_COLOR_META[col];
                              const selected = rule.color === col;
                              return (
                                <Pressable
                                  key={col}
                                  style={[
                                    styles.colorDotWrap,
                                    {
                                      borderColor: selected ? theme.text : "transparent",
                                    },
                                  ]}
                                  onPress={() => {
                                    void Haptics.selectionAsync();
                                    handleUpdateHighlight(rule.id, { color: col });
                                  }}
                                >
                                  <View style={[styles.colorDot, { backgroundColor: cm.dot }]} />
                                </Pressable>
                              );
                            })}
                          </View>
                          <Pressable
                            style={[styles.miniIconBtn, { borderColor: theme.border }]}
                            onPress={() => handleDeleteHighlight(rule.id)}
                          >
                            <IconTrash size={13} color={theme.err} />
                          </Pressable>
                        </View>

                        <Text style={[styles.ruleIndexLabel, { color: theme.textDim, marginBottom: 6 }]}>
                          Rule #{idx + 1} · {cMeta.label}
                        </Text>

                        <View style={styles.twoColRow}>
                          <View style={{ flex: 1 }}>
                            {renderSelectButton(
                              "Field",
                              rule.field || "Select field",
                              () =>
                                openPicker("Highlight Field", filterFieldOptions, rule.field, (val) =>
                                  handleUpdateHighlight(rule.id, { field: val }),
                                ),
                              true,
                            )}
                          </View>
                          <View style={{ flex: 1 }}>
                            {renderSelectButton(
                              "Condition",
                              opMeta ? opMeta.label : rule.op,
                              () =>
                                openPicker(
                                  "Highlight Condition",
                                  FILTER_OP_DEFS.map((o) => ({ value: o.op, label: o.label })),
                                  rule.op,
                                  (val) => handleUpdateHighlight(rule.id, { op: val as BaseFilterOp }),
                                ),
                              true,
                            )}
                          </View>
                        </View>

                        {needsVal && (
                          <View style={styles.fieldGroupCompact}>
                            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Value</Text>
                            <TextInput
                              style={[
                                styles.textInput,
                                { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text },
                              ]}
                              value={rule.value === "{{user}}" ? "Me" : rule.value}
                              onChangeText={(val) =>
                                handleUpdateHighlight(
                                  rule.id,
                                  { value: val.trim().toLowerCase() === "me" ? "{{user}}" : val },
                                  true,
                                )
                              }
                              placeholder="e.g. High, Blocked, or Me"
                              placeholderTextColor={theme.textDim}
                              keyboardAppearance={theme.mode}
                            />
                          </View>
                        )}
                      </View>
                    );
                  })
                )}
              </View>
            )}
          </View>
          </View>
        </ScrollView>

        <OptionPickerModal
          inline
          visible={pickerState !== null}
          title={pickerState?.title ?? ""}
          options={pickerState?.options ?? []}
          selectedValue={pickerState?.selectedValue ?? ""}
          onSelect={(val) => pickerState?.onSelect(val)}
          onClose={() => setPickerState(null)}
        />
      </BottomSheet>
  );
}

/* ============================================================================
   2. RelationPickerSheet
   ============================================================================ */

export interface RelationPickerSheetProps {
  visible: boolean;
  title?: string;
  allNodes: TrackrNode[];
  selectedIds: number[];
  relationModel?: string;
  excludeNodeId?: number;
  multi?: boolean;
  inline?: boolean;
  onClose: () => void;
  onConfirm: (ids: number[]) => void;
}

export function RelationPickerSheet({
  visible,
  title = "Link Pages",
  allNodes,
  selectedIds,
  relationModel,
  excludeNodeId,
  multi = true,
  inline = false,
  onClose,
  onConfirm,
}: RelationPickerSheetProps) {
  const { theme } = useTheme();
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<number[]>(selectedIds);
  const wasVisibleRef = useRef(false);
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  const selectedKey = selectedIds.join(",");

  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (justOpened) {
      setPicked(selectedIdsRef.current);
      setQuery("");
    }
  }, [visible, selectedKey]);

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase();
    const targetModel = normalizeRelationTargetModel(relationModel).toLowerCase();
    const list = allNodes.filter((n) => {
      if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) return false;
      if (excludeNodeId !== undefined && n.id === excludeNodeId) return false;
      if (q) {
        const hitTitle = (n.title || "").toLowerCase().includes(q);
        const hitId = String(n.id) === q;
        const hitModel = n.models.some((m) => m.toLowerCase().includes(q));
        if (!hitTitle && !hitId && !hitModel) return false;
      }
      return true;
    });
    // Sort matching relationModel first, then selected, then alphabetical
    const pickedSet = new Set(picked);
    return list.sort((a, b) => {
      if (targetModel) {
        const am = a.models.some((m) => m.toLowerCase() === targetModel) ? 0 : 1;
        const bm = b.models.some((m) => m.toLowerCase() === targetModel) ? 0 : 1;
        if (am !== bm) return am - bm;
      }
      const as = pickedSet.has(a.id) ? 0 : 1;
      const bs = pickedSet.has(b.id) ? 0 : 1;
      if (as !== bs) return as - bs;
      return (a.title || "").localeCompare(b.title || "");
    });
  }, [allNodes, query, relationModel, excludeNodeId, picked]);

  const toggleId = (id: number) => {
    void Haptics.selectionAsync();
    if (!multi) {
      const next = picked.includes(id) ? [] : [id];
      setPicked(next);
      onConfirm(next);
      onClose();
      return;
    }
    setPicked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const headerTitle = formatRelationPickerTitle(title, relationModel);
  const headerRightEl = (
    <View style={styles.headerActions}>
      {picked.length > 0 && (
        <Pressable
          style={[styles.ghostHeaderBtn, { borderColor: theme.border }]}
          onPress={() => {
            void Haptics.selectionAsync();
            setPicked([]);
          }}
        >
          <Text style={[styles.ghostHeaderBtnText, { color: theme.textMuted }]}>Clear</Text>
        </Pressable>
      )}
      <Pressable
        style={[styles.saveBtn, { backgroundColor: theme.accent }]}
        onPress={() => {
          void Haptics.selectionAsync();
          onConfirm(picked);
          onClose();
        }}
      >
        <IconCheck size={14} color={theme.accentText} strokeWidth={2.4} />
        <Text style={[styles.saveBtnText, { color: theme.accentText }]}>
          Done{picked.length > 0 ? ` (${picked.length})` : ""}
        </Text>
      </Pressable>
    </View>
  );

  const pickerBody = (
    <>
      <View style={[styles.searchBoxWrap, { borderBottomColor: theme.border }]}>
        <View style={[styles.searchBox, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong }]}>
          <IconSearch size={15} color={theme.textMuted} />
          <TextInput
            style={[styles.searchInput, { color: theme.text }]}
            value={query}
            onChangeText={setQuery}
            placeholder="Search pages by title, model, or ID..."
            placeholderTextColor={theme.textDim}
            keyboardAppearance={theme.mode}
          />
          {query.length > 0 && (
            <Pressable onPress={() => setQuery("")} hitSlop={8}>
              <IconX size={14} color={theme.textMuted} />
            </Pressable>
          )}
        </View>
      </View>

      <ScrollView
        style={inline ? { maxHeight: 280 } : undefined}
        contentContainerStyle={styles.pickerList}
        keyboardShouldPersistTaps="handled"
        nestedScrollEnabled
      >
        {candidates.length === 0 ? (
          <View style={[styles.emptyCard, { borderColor: theme.border, backgroundColor: theme.bgElevated }]}>
            <IconFileText size={20} color={theme.textDim} />
            <Text style={[styles.emptyCardText, { color: theme.textMuted }]}>No matching pages found.</Text>
          </View>
        ) : (
          candidates.slice(0, 150).map((n) => {
            const active = picked.includes(n.id);
            return (
              <Pressable
                key={n.id}
                style={({ pressed }) => [
                  styles.relRow,
                  {
                    backgroundColor: active ? theme.accentBg : pressed ? theme.surfaceHover : theme.bgElevated,
                    borderColor: active ? theme.accentBorder : theme.border,
                  },
                ]}
                onPress={() => toggleId(n.id)}
              >
                {active ? (
                  <IconCheckSquare size={16} color={theme.accent} />
                ) : (
                  <IconSquare size={16} color={theme.textDim} />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={[styles.relRowTitle, { color: theme.text }]} numberOfLines={1}>
                    {n.title || `Untitled #${n.id}`}
                  </Text>
                  <Text style={[styles.relRowMeta, { color: theme.textMuted }]} numberOfLines={1}>
                    #{n.id}
                    {n.models.length > 0 ? ` · ${n.models.join(", ")}` : ""}
                  </Text>
                </View>
              </Pressable>
            );
          })
        )}
      </ScrollView>
    </>
  );

  if (inline) {
    if (!visible) return null;
    return (
      <View
        style={[
          styles.inlineRelPanel,
          { backgroundColor: theme.bgCard, borderColor: theme.borderStrong },
        ]}
      >
        <View style={[styles.inlineOverlayHeader, { borderBottomColor: theme.border }]}>
          <Text style={[styles.inlineOverlayTitle, { color: theme.text }]} numberOfLines={1}>
            {headerTitle}
          </Text>
          <View style={styles.headerActions}>
            {headerRightEl}
            <Pressable style={styles.iconCloseBtn} onPress={onClose} hitSlop={8}>
              <IconX size={16} color={theme.textMuted} />
            </Pressable>
          </View>
        </View>
        {pickerBody}
      </View>
    );
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={headerTitle}
      heightFraction={0.8}
      headerRight={headerRightEl}
    >
      {pickerBody}
    </BottomSheet>
  );
}

/* ============================================================================
   3. InlineMonthCalendarGrid & RichPropertyWidget
   ============================================================================ */

const CAL_MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];
const CAL_WEEKDAY_HDR = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

function InlineMonthCalendarGrid({
  valueStr,
  onPickDateStr,
}: {
  valueStr: string;
  onPickDateStr: (next: string) => void;
}) {
  const { theme } = useTheme();
  const today = todayIso();
  const trimmed = valueStr.trim();
  const hasRange = /\s*(?:->|\.\.)\s*/.test(trimmed);
  const parts = hasRange ? trimmed.split(/\s*(?:->|\.\.)\s*/) : [trimmed];
  const startRaw = (parts[0] || "").trim();
  const endRaw = hasRange ? (parts[1] || "").trim() : "";
  const startDate = startRaw.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? "";
  const endDate = endRaw.match(/^(\d{4}-\d{2}-\d{2})/)?.[1] ?? "";
  const startTimeSuffix = startRaw.match(/(T\d{2}:\d{2}(?::\d{2})?)/)?.[1] ?? "";
  const endTimeSuffix = endRaw.match(/(T\d{2}:\d{2}(?::\d{2})?)/)?.[1] ?? "";

  const [targetEdge, setTargetEdge] = useState<"start" | "end">("start");
  useEffect(() => {
    if (!hasRange) setTargetEdge("start");
  }, [hasRange]);

  const initialAnchor = parseIsoParts(startDate) ?? parseIsoParts(today) ?? [2026, 1, 1];
  const [viewYear, setViewYear] = useState(initialAnchor[0]);
  const [viewMonth0, setViewMonth0] = useState(initialAnchor[1] - 1);
  const [jumpOpen, setJumpOpen] = useState(false);

  const shiftMonth = (delta: number) => {
    void Haptics.selectionAsync();
    const total = viewYear * 12 + viewMonth0 + delta;
    const ny = Math.floor(total / 12);
    const nm0 = total - ny * 12;
    setViewYear(ny);
    setViewMonth0(nm0);
  };

  const jumpToToday = () => {
    void Haptics.selectionAsync();
    const p = parseIsoParts(today);
    if (p) {
      setViewYear(p[0]);
      setViewMonth0(p[1] - 1);
    }
    handleDayTap(today);
  };

  const handleDayTap = (iso: string) => {
    void Haptics.selectionAsync();
    if (!hasRange) {
      onPickDateStr(`${iso}${startTimeSuffix}`);
      return;
    }
    if (targetEdge === "start") {
      const nextEnd = endDate && endDate >= iso ? endDate : shiftIsoDay(iso, 1);
      onPickDateStr(`${iso}${startTimeSuffix} -> ${nextEnd}${endTimeSuffix}`);
      setTargetEdge("end");
    } else {
      const curStart = startDate || today;
      if (iso < curStart) {
        onPickDateStr(`${iso}${startTimeSuffix} -> ${curStart}${endTimeSuffix}`);
      } else {
        onPickDateStr(`${curStart}${startTimeSuffix} -> ${iso}${endTimeSuffix}`);
      }
    }
  };

  const cells = useMemo(() => {
    const firstDow = new Date(viewYear, viewMonth0, 1).getDay();
    const daysInMon = new Date(viewYear, viewMonth0 + 1, 0).getDate();
    const out: Array<{ iso: string; day: number } | null> = [];
    for (let i = 0; i < firstDow; i++) out.push(null);
    for (let d = 1; d <= daysInMon; d++) {
      out.push({ iso: toIsoDate(viewYear, viewMonth0, d), day: d });
    }
    while (out.length % 7 !== 0) out.push(null);
    return out;
  }, [viewYear, viewMonth0]);

  return (
    <View
      style={[
        styles.calGridBox,
        { backgroundColor: theme.bgElevated, borderColor: theme.border },
      ]}
    >
      <View style={styles.calGridHeader}>
        <Pressable
          hitSlop={6}
          style={[styles.calNavBtn, { borderColor: theme.border, backgroundColor: theme.bgInput }]}
          onPress={() => shiftMonth(-1)}
        >
          <IconChevronLeft size={13} color={theme.textSoft} />
        </Pressable>
        <Pressable
          hitSlop={6}
          style={[
            styles.calMonthJumpBtn,
            jumpOpen && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            setJumpOpen((v) => !v);
          }}
        >
          <Text style={[styles.calMonthLabel, { color: jumpOpen ? theme.accent : theme.text }]}>
            {CAL_MONTH_NAMES[viewMonth0]} {viewYear} {jumpOpen ? "▴" : "▾"}
          </Text>
        </Pressable>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable
            style={[styles.calTodayBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
            onPress={() => {
              setJumpOpen(false);
              jumpToToday();
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: "600", color: theme.accent }}>Today</Text>
          </Pressable>
          <Pressable
            hitSlop={6}
            style={[styles.calNavBtn, { borderColor: theme.border, backgroundColor: theme.bgInput }]}
            onPress={() => shiftMonth(1)}
          >
            <IconChevronRight size={13} color={theme.textSoft} />
          </Pressable>
        </View>
      </View>

      {jumpOpen ? (
        <View style={{ gap: 8, paddingTop: 2 }}>
          <View style={styles.calYearJumpRow}>
            <Pressable
              hitSlop={6}
              style={[styles.hintChip, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
              onPress={() => {
                void Haptics.selectionAsync();
                setViewYear((y) => y - 1);
              }}
            >
              <Text style={[styles.hintChipText, { color: theme.textSoft }]}>-1y</Text>
            </Pressable>
            <Text style={[styles.calMonthLabel, { color: theme.text }]}>{viewYear}</Text>
            <Pressable
              hitSlop={6}
              style={[styles.hintChip, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
              onPress={() => {
                void Haptics.selectionAsync();
                setViewYear((y) => y + 1);
              }}
            >
              <Text style={[styles.hintChipText, { color: theme.textSoft }]}>+1y</Text>
            </Pressable>
          </View>
          <View style={styles.calMonthGrid}>
            {CAL_MONTH_NAMES.map((mName, mIdx) => {
              const active = mIdx === viewMonth0;
              return (
                <Pressable
                  key={mName}
                  style={[
                    styles.calMonthGridCell,
                    {
                      backgroundColor: active ? theme.accent : theme.bgInput,
                      borderColor: active ? theme.accent : theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setViewMonth0(mIdx);
                    setJumpOpen(false);
                  }}
                >
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: active ? "700" : "500",
                      color: active ? theme.accentText : theme.text,
                    }}
                  >
                    {mName}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : (
        <>

      {hasRange && (
        <View style={styles.calRangeTargetRow}>
          {(["start", "end"] as const).map((edge) => {
            const active = targetEdge === edge;
            return (
              <Pressable
                key={edge}
                style={[
                  styles.calRangeTargetBtn,
                  {
                    backgroundColor: active ? theme.accentBg : theme.bgInput,
                    borderColor: active ? theme.accentBorder : theme.border,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setTargetEdge(edge);
                }}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: active ? "600" : "500",
                    color: active ? theme.accent : theme.textMuted,
                  }}
                >
                  {edge === "start" ? `Start: ${startDate || "pick"}` : `End: ${endDate || "pick"}`}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      <View style={styles.calDowRow}>
        {CAL_WEEKDAY_HDR.map((dow) => (
          <Text key={dow} style={[styles.calDowTxt, { color: theme.textDim }]}>
            {dow}
          </Text>
        ))}
      </View>

      <View style={styles.calCellsGrid}>
        {cells.map((cell, ci) => {
          if (!cell) {
            return <View key={`e-${ci}`} style={styles.calCell} />;
          }
          const isStart = Boolean(startDate && cell.iso === startDate);
          const isEnd = Boolean(hasRange && endDate && cell.iso === endDate);
          const inRange = Boolean(
            hasRange && startDate && endDate && cell.iso > startDate && cell.iso < endDate,
          );
          const isToday = cell.iso === today;
          const isSelected = isStart || isEnd;
          return (
            <Pressable
              key={cell.iso}
              style={[
                styles.calCell,
                isSelected
                  ? { backgroundColor: theme.accent, borderRadius: 7 }
                  : inRange
                    ? { backgroundColor: theme.accentBg, borderRadius: 4 }
                    : isToday
                      ? { borderWidth: 1, borderColor: theme.accentBorder, borderRadius: 7 }
                      : null,
              ]}
              onPress={() => handleDayTap(cell.iso)}
            >
              <Text
                style={[
                  styles.calCellTxt,
                  {
                    color: isSelected
                      ? theme.accentText
                      : isToday
                        ? theme.accent
                        : theme.text,
                    fontWeight: isSelected || isToday ? "700" : "500",
                  },
                ]}
              >
                {cell.day}
              </Text>
            </Pressable>
          );
        })}
      </View>
        </>
      )}
    </View>
  );
}

export interface RichPropertyWidgetProps {
  field:
    | CollectionFieldSpec
    | {
        name: string;
        type: CollectionFieldType | string;
        currencySymbol?: string;
        relationTarget?: string;
        choices?: string[];
      };
  value: PropValue | undefined;
  allNodes?: TrackrNode[];
  excludeNodeId?: number;
  readonly?: boolean;
  inlineRelationPicker?: boolean;
  onChange: (next: PropValue | null) => void;
  onOpenNode?: (node: TrackrNode) => void;
}

export function RichPropertyWidget({
  field,
  value,
  allNodes = [],
  excludeNodeId,
  readonly = false,
  inlineRelationPicker = false,
  onChange,
  onOpenNode,
}: RichPropertyWidgetProps) {
  const { theme } = useTheme();
  const [editingLink, setEditingLink] = useState(false);
  const [relPickerOpen, setRelPickerOpen] = useState(false);

  const strVal = value === undefined || value === null ? "" : String(value);
  const isNumericWidget = field.type === "currency" || field.type === "number";
  const externalNumText = useMemo(() => {
    if (!isNumericWidget || !strVal) return "";
    return field.type === "currency"
      ? strVal.replace(/^[^\d.-]+/, "").replace(/,/g, "")
      : strVal;
  }, [isNumericWidget, field.type, strVal]);

  const [numDraft, setNumDraft] = useState<string>(externalNumText);
  const numFocusedRef = useRef(false);
  const [progressDraft, setProgressDraft] = useState<string>(() => {
    const n = Number(strVal.replace(/%/g, "").trim());
    return Number.isFinite(n) ? String(Math.max(0, Math.min(100, Math.round(n)))) : "0";
  });
  const progressFocusedRef = useRef(false);

  useEffect(() => {
    numFocusedRef.current = false;
    progressFocusedRef.current = false;
    setNumDraft(externalNumText);
    const n = Number(strVal.replace(/%/g, "").trim());
    setProgressDraft(Number.isFinite(n) ? String(Math.max(0, Math.min(100, Math.round(n)))) : "0");
    setEditingLink(false);
  }, [field.name, field.type, excludeNodeId]);

  useEffect(() => {
    if (!numFocusedRef.current) {
      setNumDraft(externalNumText);
    }
    if (!progressFocusedRef.current && field.type === "progress") {
      const n = Number(strVal.replace(/%/g, "").trim());
      setProgressDraft(Number.isFinite(n) ? String(Math.max(0, Math.min(100, Math.round(n)))) : "0");
    }
  }, [externalNumText, field.type, strVal]);

  const handleNumericChange = (txt: string) => {
    setNumDraft(txt);
    const cleaned = txt.replace(/,/g, "").trim();
    if (!cleaned) {
      onChange(null);
      return;
    }
    if (cleaned === "-" || cleaned === "." || cleaned === "-." || cleaned.endsWith(".")) {
      return;
    }
    const n = Number(cleaned);
    if (Number.isFinite(n)) {
      onChange(n);
    }
  };

  const handleNumericBlur = () => {
    numFocusedRef.current = false;
    const cleaned = numDraft.replace(/,/g, "").trim();
    if (!cleaned) {
      setNumDraft("");
      onChange(null);
      return;
    }
    const n = Number(cleaned);
    if (Number.isFinite(n)) {
      onChange(n);
      setNumDraft(String(n));
    } else {
      setNumDraft(externalNumText);
    }
  };

  const numericKeyboardType =
    Platform.OS === "ios" ? "numbers-and-punctuation" : "numeric";

  // 1. Rating (1-5 tappable stars)
  if (field.type === "rating") {
    const rawNum = Number(strVal);
    const rating = Number.isFinite(rawNum) ? Math.max(0, Math.min(5, Math.round(rawNum))) : 0;
    return (
      <View style={styles.richRow}>
        {[1, 2, 3, 4, 5].map((star) => {
          const filled = star <= rating;
          return (
            <Pressable
              key={star}
              disabled={readonly}
              hitSlop={4}
              style={styles.starBtn}
              onPress={() => {
                void Haptics.selectionAsync();
                onChange(star === rating ? 0 : star);
              }}
            >
              <IconStar
                size={22}
                filled={filled}
                color={filled ? "#e5b567" : theme.textDim}
              />
            </Pressable>
          );
        })}
        <Text style={[styles.richMetaText, { color: theme.textMuted }]}>{rating}/5</Text>
      </View>
    );
  }

  // 2. Progress (bar + -10/+10% & 0/50/100% quick taps)
  if (field.type === "progress") {
    const cleaned = Number(strVal.replace(/%/g, "").trim());
    const pct = Number.isFinite(cleaned) ? Math.max(0, Math.min(100, Math.round(cleaned))) : 0;
    const setPct = (next: number) => {
      if (readonly) return;
      void Haptics.selectionAsync();
      onChange(Math.max(0, Math.min(100, Math.round(next))));
    };
    return (
      <View style={styles.richCol}>
        <View style={styles.progressHeader}>
          <View style={[styles.progressTrack, { backgroundColor: theme.pillBg }]}>
            <View
              style={[
                styles.progressFill,
                {
                  width: `${pct}%`,
                  backgroundColor: pct >= 100 ? theme.ok : theme.accent,
                },
              ]}
            />
          </View>
          <Text style={[styles.progressPctText, { color: theme.text }]}>{pct}%</Text>
        </View>
        {!readonly && (
          <View style={styles.hintChipRow}>
            <Pressable
              style={[styles.hintChip, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong }]}
              onPress={() => setPct(pct - 10)}
            >
              <Text style={[styles.hintChipText, { color: theme.text }]}>-10%</Text>
            </Pressable>
            <Pressable
              style={[styles.hintChip, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong }]}
              onPress={() => setPct(pct + 10)}
            >
              <Text style={[styles.hintChipText, { color: theme.text }]}>+10%</Text>
            </Pressable>
            {[0, 50, 100].map((preset) => (
              <Pressable
                key={preset}
                style={[
                  styles.hintChip,
                  {
                    backgroundColor: pct === preset ? theme.accentBg : theme.pillBg,
                    borderColor: pct === preset ? theme.accentBorder : theme.border,
                  },
                ]}
                onPress={() => setPct(preset)}
              >
                <Text
                  style={[
                    styles.hintChipText,
                    { color: pct === preset ? theme.accent : theme.textSoft },
                  ]}
                >
                  {preset}%
                </Text>
              </Pressable>
            ))}
            <View
              style={[
                styles.progressExactWrap,
                { backgroundColor: theme.bgInput, borderColor: theme.borderStrong },
              ]}
            >
              <TextInput
                style={[styles.progressExactInput, { color: theme.text }]}
                value={progressDraft}
                keyboardType={numericKeyboardType}
                keyboardAppearance={theme.mode}
                maxLength={3}
                selectTextOnFocus
                onFocus={() => {
                  progressFocusedRef.current = true;
                }}
                onChangeText={(txt) => {
                  const digits = txt.replace(/[^\d]/g, "");
                  setProgressDraft(digits);
                  if (digits.length > 0) {
                    const clamped = Math.max(0, Math.min(100, Number(digits)));
                    onChange(clamped);
                  }
                }}
                onBlur={() => {
                  progressFocusedRef.current = false;
                  const parsed = Number(progressDraft);
                  const clamped = Number.isFinite(parsed)
                    ? Math.max(0, Math.min(100, Math.round(parsed)))
                    : 0;
                  setProgressDraft(String(clamped));
                  onChange(clamped);
                }}
                placeholder="0-100"
                placeholderTextColor={theme.textDim}
              />
              <Text style={{ fontSize: 11, fontWeight: "600", color: theme.textMuted }}>%</Text>
            </View>
          </View>
        )}
      </View>
    );
  }

  // 3. Currency (formatted with symbol + numeric input)
  if (field.type === "currency") {
    const sym = field.currencySymbol || "$";
    const draftCleaned = numDraft.replace(/,/g, "").trim();
    const parsed = draftCleaned && draftCleaned !== "-" && draftCleaned !== "." && draftCleaned !== "-."
      ? Number(draftCleaned)
      : NaN;
    const formatted =
      Number.isFinite(parsed)
        ? `${parsed < 0 ? "-" : ""}${sym}${Math.abs(parsed).toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}`
        : "";
    return (
      <View style={styles.richCol}>
        <View style={[styles.currencyInputWrap, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong }]}>
          <Text style={[styles.currencySymbol, { color: theme.textMuted }]}>{sym}</Text>
          <TextInput
            style={[styles.currencyInput, { color: theme.text }]}
            editable={!readonly}
            keyboardType={numericKeyboardType}
            keyboardAppearance={theme.mode}
            value={numDraft}
            onFocus={() => {
              numFocusedRef.current = true;
            }}
            onChangeText={handleNumericChange}
            onBlur={handleNumericBlur}
            placeholder="0.00"
            placeholderTextColor={theme.textDim}
          />
          {formatted ? (
            <Text style={[styles.currencyFormatted, { color: theme.ok }]}>{formatted}</Text>
          ) : null}
        </View>
      </View>
    );
  }

  // 4. URL (MOB-SEC-03: validated external URL)
  if (field.type === "url") {
    const trimmed = strVal.trim();
    const openUrl = () => {
      if (!trimmed) return;
      void openSafeExternalUrl(trimmed);
    };
    return (
      <View style={styles.richCol}>
        {trimmed && !editingLink ? (
          <View style={styles.linkDisplayRow}>
            <Pressable
              style={[styles.linkPill, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
              onPress={openUrl}
            >
              <IconExternalLink size={13} color={theme.accent} />
              <Text style={[styles.linkPillText, { color: theme.accent }]} numberOfLines={1}>
                {trimmed}
              </Text>
            </Pressable>
            {!readonly && (
              <Pressable
                style={[styles.miniIconBtn, { borderColor: theme.border }]}
                onPress={() => setEditingLink(true)}
              >
                <IconEdit size={13} color={theme.textSoft} />
              </Pressable>
            )}
          </View>
        ) : (
          <View style={styles.linkDisplayRow}>
            <TextInput
              style={[
                styles.textInput,
                { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text },
              ]}
              editable={!readonly}
              autoFocus={editingLink}
              value={strVal}
              onFocus={() => setEditingLink(true)}
              onChangeText={(txt) => {
                if (!editingLink) setEditingLink(true);
                onChange(txt.trim() ? txt : null);
              }}
              placeholder="https://example.com"
              placeholderTextColor={theme.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              keyboardAppearance={theme.mode}
              onBlur={() => setEditingLink(false)}
            />
            {editingLink && (
              <Pressable
                style={[styles.miniIconBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
                onPress={() => setEditingLink(false)}
              >
                <IconCheck size={13} color={theme.accent} />
              </Pressable>
            )}
          </View>
        )}
      </View>
    );
  }

  // 5. Email (MOB-SEC-03: strictly validated mailto:)
  if (field.type === "email") {
    const trimmed = strVal.trim();
    const openMail = () => {
      if (!trimmed) return;
      void openSafeExternalUrl(`mailto:${trimmed}`);
    };
    return (
      <View style={styles.richCol}>
        {trimmed && !editingLink ? (
          <View style={styles.linkDisplayRow}>
            <Pressable
              style={[styles.linkPill, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
              onPress={openMail}
            >
              <IconLink size={13} color={theme.accent} />
              <Text style={[styles.linkPillText, { color: theme.accent }]} numberOfLines={1}>
                {trimmed}
              </Text>
            </Pressable>
            {!readonly && (
              <Pressable
                style={[styles.miniIconBtn, { borderColor: theme.border }]}
                onPress={() => setEditingLink(true)}
              >
                <IconEdit size={13} color={theme.textSoft} />
              </Pressable>
            )}
          </View>
        ) : (
          <View style={styles.linkDisplayRow}>
            <TextInput
              style={[
                styles.textInput,
                { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text },
              ]}
              editable={!readonly}
              autoFocus={editingLink}
              value={strVal}
              onFocus={() => setEditingLink(true)}
              onChangeText={(txt) => {
                if (!editingLink) setEditingLink(true);
                onChange(txt.trim() ? txt : null);
              }}
              placeholder="name@example.com"
              placeholderTextColor={theme.textDim}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              keyboardAppearance={theme.mode}
              onBlur={() => setEditingLink(false)}
            />
            {editingLink && (
              <Pressable
                style={[styles.miniIconBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
                onPress={() => setEditingLink(false)}
              >
                <IconCheck size={13} color={theme.accent} />
              </Pressable>
            )}
          </View>
        )}
      </View>
    );
  }

  // 5b. Phone (tel: link pill + phone-pad editor)
  if ((field.type as string) === "phone") {
    const trimmed = strVal.trim();
    const openPhone = () => {
      if (!trimmed) return;
      const cleaned = trimmed.replace(/[^\d+*#().\s-]/g, "");
      if (cleaned) void openSafeExternalUrl(`tel:${cleaned.replace(/\s+/g, "")}`);
    };
    return (
      <View style={styles.richCol}>
        {trimmed && !editingLink ? (
          <View style={styles.linkDisplayRow}>
            <Pressable
              style={[styles.linkPill, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
              onPress={openPhone}
            >
              <IconLink size={13} color={theme.accent} />
              <Text style={[styles.linkPillText, { color: theme.accent }]} numberOfLines={1}>
                {trimmed}
              </Text>
            </Pressable>
            {!readonly && (
              <Pressable
                style={[styles.miniIconBtn, { borderColor: theme.border }]}
                onPress={() => setEditingLink(true)}
              >
                <IconEdit size={13} color={theme.textSoft} />
              </Pressable>
            )}
          </View>
        ) : (
          <View style={styles.linkDisplayRow}>
            <TextInput
              style={[
                styles.textInput,
                { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text },
              ]}
              editable={!readonly}
              autoFocus={editingLink}
              value={strVal}
              onFocus={() => setEditingLink(true)}
              onChangeText={(txt) => {
                if (!editingLink) setEditingLink(true);
                onChange(txt.trim() ? txt : null);
              }}
              placeholder="+1 (555) 123-4567"
              placeholderTextColor={theme.textDim}
              keyboardType="phone-pad"
              keyboardAppearance={theme.mode}
              onBlur={() => setEditingLink(false)}
            />
            {editingLink && (
              <Pressable
                style={[styles.miniIconBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
                onPress={() => setEditingLink(false)}
              >
                <IconCheck size={13} color={theme.accent} />
              </Pressable>
            )}
          </View>
        )}
      </View>
    );
  }

  // 6. Date (inline input + compact visual month calendar grid + Today / Tomorrow / +7d / HH:MM / Range / Clear)
  if (field.type === "date") {
    const pickDate = (val: string | null) => {
      if (readonly) return;
      void Haptics.selectionAsync();
      onChange(val);
    };
    const hasTime = /T\d{2}:\d{2}/.test(strVal);
    const hasRange = /\s*(?:->|\.\.)\s*/.test(strVal);
    const toggleTime = () => {
      const base = strVal.trim() || todayIso();
      if (hasTime) {
        pickDate(base.replace(/T\d{2}:\d{2}(?::\d{2})?/g, ""));
      } else if (hasRange) {
        const parts = base.split(/\s*(?:->|\.\.)\s*/);
        pickDate(`${parts[0].slice(0, 10)}T09:00 -> ${(parts[1] || parts[0]).slice(0, 10)}T17:00`);
      } else {
        pickDate(`${base.slice(0, 10)}T09:00`);
      }
    };
    const toggleRange = () => {
      pickDate(buildToggledDateRangeValue(strVal));
    };
    const activeTimeMatch = strVal.match(/T(\d{2}):(\d{2})/);
    const activeTimeStr = activeTimeMatch ? `${activeTimeMatch[1]}:${activeTimeMatch[2]}` : "09:00";
    const applyTimeValue = (hhmm: string) => {
      const base = strVal.trim() || todayIso();
      if (hasRange) {
        const parts = base.split(/\s*(?:->|\.\.)\s*/);
        const startDay = (parts[0] || todayIso()).slice(0, 10);
        const endPart = (parts[1] || startDay).trim();
        const endFormatted = /T\d{2}:\d{2}/.test(endPart) ? endPart : `${endPart.slice(0, 10)}T17:00`;
        pickDate(`${startDay}T${hhmm} -> ${endFormatted}`);
      } else {
        pickDate(`${base.slice(0, 10)}T${hhmm}`);
      }
    };
    const stepTimeMinutes = (deltaMin: number) => {
      const [hStr, mStr] = activeTimeStr.split(":");
      const curMin = (Number(hStr) || 0) * 60 + (Number(mStr) || 0);
      const nextMin = Math.max(0, Math.min(23 * 60 + 59, curMin + deltaMin));
      const nh = String(Math.floor(nextMin / 60)).padStart(2, "0");
      const nm = String(nextMin % 60).padStart(2, "0");
      applyTimeValue(`${nh}:${nm}`);
    };
    return (
      <View style={styles.richCol}>
        <View style={[styles.currencyInputWrap, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong }]}>
          <IconCalendar size={14} color={theme.textMuted} />
          <TextInput
            style={[styles.currencyInput, { color: theme.text }]}
            editable={!readonly}
            value={strVal}
            onChangeText={(txt) => onChange(txt.trim() ? txt : null)}
            placeholder="Pick a date below (e.g. Dec 30, 2026)"
            placeholderTextColor={theme.textDim}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardAppearance={theme.mode}
          />
        </View>
        {!readonly && (
          <>
            <InlineMonthCalendarGrid
              valueStr={strVal}
              onPickDateStr={(next) => pickDate(next)}
            />
            {hasTime && (
              <View style={[styles.timePickerBox, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
                <View style={styles.hintChipRow}>
                  {(["09:00", "12:00", "14:00", "17:00", "19:00"] as const).map((preset) => {
                    const active = activeTimeStr === preset;
                    return (
                      <Pressable
                        key={preset}
                        style={[
                          styles.hintChip,
                          {
                            backgroundColor: active ? theme.accentBg : theme.pillBg,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => applyTimeValue(preset)}
                      >
                        <Text
                          style={[
                            styles.hintChipText,
                            { color: active ? theme.accent : theme.textSoft },
                          ]}
                        >
                          {preset}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                <View style={styles.hintChipRow}>
                  {(
                    [
                      { label: "-1h", delta: -60 },
                      { label: "-15m", delta: -15 },
                      { label: "+15m", delta: 15 },
                      { label: "+1h", delta: 60 },
                    ] as const
                  ).map((step) => (
                    <Pressable
                      key={step.label}
                      hitSlop={4}
                      style={[
                        styles.hintChip,
                        { backgroundColor: theme.bgInput, borderColor: theme.borderStrong },
                      ]}
                      onPress={() => stepTimeMinutes(step.delta)}
                    >
                      <Text style={[styles.hintChipText, { color: theme.text }]}>{step.label}</Text>
                    </Pressable>
                  ))}
                  <Text
                    style={{
                      fontSize: 11.5,
                      fontWeight: "600",
                      color: theme.accent,
                      alignSelf: "center",
                      marginLeft: 2,
                    }}
                  >
                    {activeTimeStr}
                  </Text>
                </View>
              </View>
            )}
            <View style={styles.hintChipRow}>
              <Pressable
                style={[styles.hintChip, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
                onPress={() => pickDate(todayIso())}
              >
                <Text style={[styles.hintChipText, { color: theme.textSoft }]}>Today</Text>
              </Pressable>
              <Pressable
                style={[styles.hintChip, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
                onPress={() => pickDate(todayIso(1))}
              >
                <Text style={[styles.hintChipText, { color: theme.textSoft }]}>Tomorrow</Text>
              </Pressable>
              <Pressable
                style={[styles.hintChip, { backgroundColor: theme.pillBg, borderColor: theme.border }]}
                onPress={() => pickDate(todayIso(7))}
              >
                <Text style={[styles.hintChipText, { color: theme.textSoft }]}>+7d</Text>
              </Pressable>
              <Pressable
                style={[
                  styles.hintChip,
                  {
                    backgroundColor: hasTime ? theme.accentBg : theme.pillBg,
                    borderColor: hasTime ? theme.accentBorder : theme.border,
                  },
                ]}
                onPress={toggleTime}
              >
                <Text style={[styles.hintChipText, { color: hasTime ? theme.accent : theme.textSoft }]}>
                  {hasTime ? "HH:MM ✓" : "+ Time"}
                </Text>
              </Pressable>
              <Pressable
                style={[
                  styles.hintChip,
                  {
                    backgroundColor: hasRange ? theme.accentBg : theme.pillBg,
                    borderColor: hasRange ? theme.accentBorder : theme.border,
                  },
                ]}
                onPress={toggleRange}
              >
                <Text style={[styles.hintChipText, { color: hasRange ? theme.accent : theme.textSoft }]}>
                  {hasRange ? "Range ✓" : "+ End date"}
                </Text>
              </Pressable>
              {strVal.trim().length > 0 && (
                <Pressable
                  style={[styles.hintChip, { backgroundColor: theme.errBg, borderColor: theme.err }]}
                  onPress={() => pickDate(null)}
                >
                  <Text style={[styles.hintChipText, { color: theme.err }]}>Clear</Text>
                </Pressable>
              )}
            </View>
          </>
        )}
      </View>
    );
  }

  // 7. Relation (linked page chips + RelationPickerSheet)
  if (field.type === "relation") {
    const selectedIds = parseCsvIds(strVal);
    const byId = new Map<number, TrackrNode>();
    for (const n of allNodes) byId.set(n.id, n);

    const removeRelId = (id: number) => {
      if (readonly) return;
      void Haptics.selectionAsync();
      const next = selectedIds.filter((x) => x !== id);
      onChange(next.length > 0 ? next.join(",") : null);
    };

    return (
      <View style={styles.richCol}>
        <View style={styles.relChipWrap}>
          {selectedIds.map((id) => {
            const target = byId.get(id);
            return (
              <View
                key={id}
                style={[styles.relChip, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
              >
                <Pressable
                  style={styles.relChipLabelBtn}
                  onPress={() => {
                    if (target && onOpenNode) onOpenNode(target);
                  }}
                >
                  <IconFileText size={12} color={theme.accent} />
                  <Text style={[styles.relChipText, { color: theme.accent }]} numberOfLines={1}>
                    {target ? target.title : `#${id}`}
                  </Text>
                  {target && onOpenNode && <IconChevronRight size={11} color={theme.accent} />}
                </Pressable>
                {!readonly && (
                  <Pressable onPress={() => removeRelId(id)} hitSlop={6}>
                    <IconX size={12} color={theme.accent} />
                  </Pressable>
                )}
              </View>
            );
          })}
          {!readonly && (
            <Pressable
              style={[styles.relAddChip, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong }]}
              onPress={() => {
                void Haptics.selectionAsync();
                setRelPickerOpen(true);
              }}
            >
              <IconPlus size={12} color={theme.textSoft} strokeWidth={2.2} />
              <Text style={[styles.relAddChipText, { color: theme.textSoft }]}>
                {selectedIds.length > 0 ? "Edit links" : "Link page"}
              </Text>
            </Pressable>
          )}
        </View>

        <RelationPickerSheet
          visible={relPickerOpen}
          title={`Link ${field.name}`}
          allNodes={allNodes}
          selectedIds={selectedIds}
          relationModel={field.relationTarget}
          excludeNodeId={excludeNodeId}
          multi
          inline={inlineRelationPicker}
          onClose={() => setRelPickerOpen(false)}
          onConfirm={(ids) => {
            onChange(ids.length > 0 ? ids.join(",") : null);
          }}
        />
      </View>
    );
  }

  // Fallback for checkbox / number / text
  if (field.type === "checkbox") {
    const checked = parseCheckboxValue(value);
    return (
      <Pressable
        disabled={readonly}
        style={styles.toggleRowBtn}
        onPress={() => {
          void Haptics.selectionAsync();
          onChange(!checked);
        }}
      >
        {checked ? (
          <IconCheckSquare size={18} color={theme.accent} />
        ) : (
          <IconSquare size={18} color={theme.textDim} />
        )}
        <Text style={[styles.richMetaText, { color: theme.text }]}>
          {checked ? "Checked" : "Unchecked"}
        </Text>
      </Pressable>
    );
  }

  if (field.type === "number") {
    return (
      <TextInput
        style={[
          styles.textInput,
          { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text },
        ]}
        editable={!readonly}
        keyboardType={numericKeyboardType}
        keyboardAppearance={theme.mode}
        value={numDraft}
        onFocus={() => {
          numFocusedRef.current = true;
        }}
        onChangeText={handleNumericChange}
        onBlur={handleNumericBlur}
        placeholder={`Enter ${field.name}...`}
        placeholderTextColor={theme.textDim}
      />
    );
  }

  return (
    <TextInput
      style={[
        styles.textInput,
        { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text },
      ]}
      editable={!readonly}
      keyboardType="default"
      keyboardAppearance={theme.mode}
      value={strVal}
      onChangeText={(txt) => {
        if (!txt.trim()) onChange(null);
        else onChange(txt);
      }}
      placeholder={`Enter ${field.name}...`}
      placeholderTextColor={theme.textDim}
    />
  );
}

/* ---------------- Styles ---------------- */

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  saveBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  saveBtnText: {
    fontSize: 13,
    fontWeight: "600",
  },
  ghostHeaderBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  ghostHeaderBtnText: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  iconCloseBtn: {
    padding: 4,
  },
  tabBarWrap: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabBarContent: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
    flexDirection: "row",
    alignItems: "center",
  },
  tabChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  tabChipText: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  tabBadge: {
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 5,
  },
  tabBadgeText: {
    fontSize: 10.5,
    fontWeight: "700",
  },
  bodyScroll: {
    flex: 1,
  },
  bodyContent: {
    padding: 16,
    paddingBottom: 32,
  },
  sectionStack: {
    gap: 12,
  },
  sectionHeadRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  sectionSubTitle: {
    fontSize: 14,
    fontWeight: "600",
    marginBottom: 8,
  },
  helperText: {
    fontSize: 12,
    marginTop: 2,
    lineHeight: 17,
  },
  smallPrimaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  smallPrimaryBtnText: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  card: {
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 8,
  },
  emptyCard: {
    borderRadius: 9,
    borderWidth: 1,
    borderStyle: "dashed",
    padding: 20,
    alignItems: "center",
    gap: 8,
  },
  emptyCardText: {
    fontSize: 12.5,
    textAlign: "center",
    lineHeight: 18,
  },
  viewRowCard: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 9,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  viewRowMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  viewRowTitle: {
    fontSize: 14,
    fontWeight: "600",
  },
  viewRowSub: {
    fontSize: 11.5,
    marginTop: 1,
  },
  rowIconActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  miniIconBtn: {
    width: 28,
    height: 28,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  viewGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 4,
  },
  viewGridPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  viewGridPillText: {
    fontSize: 12,
    fontWeight: "500",
  },
  fullActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderRadius: 9,
    marginTop: 8,
  },
  fullActionBtnText: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  fieldGroup: {
    gap: 5,
    marginTop: 4,
  },
  fieldGroupCompact: {
    gap: 4,
  },
  fieldLabel: {
    fontSize: 11.5,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.3,
  },
  textInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13.5,
  },
  selectTrigger: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  selectTriggerText: {
    flex: 1,
    fontSize: 13.5,
  },
  twoColRow: {
    flexDirection: "row",
    gap: 8,
    alignItems: "flex-end",
  },
  ruleTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  toggleRowBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
  },
  ruleIndexLabel: {
    fontSize: 12,
    fontWeight: "600",
  },
  hintChipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginTop: 4,
  },
  hintChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  hintChipText: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  segRow: {
    flexDirection: "row",
    borderRadius: 8,
    borderWidth: 1,
    padding: 2,
    gap: 2,
  },
  segBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 7,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "transparent",
  },
  segBtnText: {
    fontSize: 12,
  },
  stepperRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  stepperBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  stepperBtnText: {
    fontSize: 13,
    fontWeight: "600",
  },
  stepperValueBox: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  stepperValueText: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  colCard: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 9,
  },
  colCardTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  colToggleMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
  },
  colNameText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: "500",
  },
  summaryPillBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
  },
  summaryPillText: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  colorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  colorDotWrap: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  colorDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 4,
    marginTop: 4,
  },
  switchLabel: {
    fontSize: 13.5,
    fontWeight: "500",
    flex: 1,
  },
  pickerList: {
    padding: 14,
    gap: 6,
    paddingBottom: 24,
  },
  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
  },
  pickerRowLabel: {
    fontSize: 14,
    flex: 1,
  },
  searchBoxWrap: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    padding: 0,
  },
  relRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  relRowTitle: {
    fontSize: 14,
    fontWeight: "500",
  },
  relRowMeta: {
    fontSize: 11.5,
    marginTop: 1,
  },
  richRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  richCol: {
    gap: 6,
  },
  starBtn: {
    padding: 2,
  },
  richMetaText: {
    fontSize: 12.5,
    fontWeight: "600",
    marginLeft: 4,
  },
  progressHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  progressTrack: {
    flex: 1,
    height: 10,
    borderRadius: 999,
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 999,
  },
  progressPctText: {
    fontSize: 13,
    fontWeight: "700",
    minWidth: 38,
    textAlign: "right",
  },
  currencyInputWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  currencySymbol: {
    fontSize: 14,
    fontWeight: "700",
  },
  currencyInput: {
    flex: 1,
    fontSize: 14,
    padding: 0,
  },
  currencyFormatted: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  linkDisplayRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  linkPill: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
  },
  linkPillText: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: "500",
  },
  relChipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    alignItems: "center",
  },
  relChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    maxWidth: "100%",
  },
  relChipLabelBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    maxWidth: 220,
  },
  relChipText: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  relAddChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  relAddChipText: {
    fontSize: 12,
    fontWeight: "500",
  },
  inlineOverlayRoot: {
    zIndex: 50,
    justifyContent: "flex-end",
  },
  inlineOverlaySheet: {
    maxHeight: "82%",
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderTopWidth: 1,
    overflow: "hidden",
  },
  inlineOverlayHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  inlineOverlayTitle: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: "600",
  },
  inlineRelPanel: {
    marginTop: 4,
    borderRadius: 12,
    borderWidth: 1,
    overflow: "hidden",
  },
  lockBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  lockBannerText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
  },
  lockUnlockBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
  },
  joinRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginVertical: -2,
  },
  joinLine: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
  },
  joinTogglePill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  joinToggleText: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  calGridBox: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 8,
    gap: 6,
  },
  calGridHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  calNavBtn: {
    width: 26,
    height: 26,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  calTodayBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  calMonthLabel: {
    fontSize: 13,
    fontWeight: "600",
  },
  calMonthJumpBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: "transparent",
  },
  calYearJumpRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
  },
  calMonthGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  calMonthGridCell: {
    width: "23%",
    paddingVertical: 7,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  progressExactWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 7,
    height: 28,
    borderRadius: 7,
    borderWidth: 1,
  },
  progressExactInput: {
    width: 34,
    fontSize: 12,
    fontWeight: "600",
    paddingVertical: 0,
    textAlign: "right",
  },
  timePickerBox: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 8,
    gap: 6,
  },
  calRangeTargetRow: {
    flexDirection: "row",
    gap: 6,
  },
  calRangeTargetBtn: {
    flex: 1,
    paddingVertical: 5,
    paddingHorizontal: 8,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
  },
  calDowRow: {
    flexDirection: "row",
  },
  calDowTxt: {
    flex: 1,
    textAlign: "center",
    fontSize: 10.5,
    fontWeight: "600",
  },
  calCellsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
  },
  calCell: {
    width: "14.2857%",
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  calCellTxt: {
    fontSize: 12,
  },
});
