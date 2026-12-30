import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  Linking,
  PanResponder,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type RefreshControlProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { openSafeExternalUrl, trackrApi } from "./api";
import { isLocalServer } from "./hosts";
import { hasNodeBody, resolveNodeBodyState, useNodeBody } from "./nodeBodyStore";
import { BottomSheet } from "./BottomSheet";
import {
  expandRecurringCalendarInstances,
  expandSpanDays,
  extractNodeDateSpan,
  formatMultiDayAgendaLabel,
  resolveCalendarEndDateField,
  type DateSpan,
} from "./calendarSpan";
import { detectDefaultChronicleAxis } from "./chronicleEngine";
import { CollectionExtraView } from "./CollectionExtraViews";
import {
  buildMobileSubItemTree,
  buildReciprocalRelationBlockUpdate,
  computeMobileColSummary,
  exportCollectionToCsv,
  exportCollectionToJson,
  exportCollectionToMarkdown,
  formatSubItemBadge,
  type MobileColSummaryAgg,
  type MobileSubItemRow,
} from "./databaseDepth";
import {
  activeCollectionLabels,
  encodeCollectionLabels,
  parseCollectionLabels,
  parseSummaryNumber,
  type CollectionLabelSpec,
} from "./collectionLabels";
import { CollectionLabelsSheet } from "./CollectionLabelsSheet";
import {
  CollectionPropertiesSheet,
  extractWikilinkTarget,
  parseModelFieldDocAnnotations,
  pillColorsForOption,
  removeFieldFromSavedViews,
  renameFieldInSavedViews,
  stripWikilinkBrackets,
} from "./CollectionPropertiesSheet";
import {
  CollectionViewConfigSheet,
  CollectionViewsSheet,
  formatFriendlyFilterValue,
  RichPropertyWidget,
  type ExtendedSavedBaseView,
} from "./CollectionViewConfigSheet";
import { resolveCollectionRowsLocal } from "./docBlocks";
import {
  compileSavedFilterPlan,
  matchesCompiledSavedFilters,
  matchesSavedFilters,
  PAGE_VIEW_LABELS,
} from "./filterEval";
import {
  compileFilterScript,
  evaluateComputedField,
  evaluateHighlightRules,
  evaluateLocalFieldSpec,
  HIGHLIGHT_COLOR_META,
  isComputedField,
  resolveFieldValueForFilter,
  type ComputedResult,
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
  IconDatabase,
  IconDownload,
  IconEdit,
  IconExternalLink,
  IconFeed,
  IconFilter,
  IconGraph,
  IconHeatmap,
  IconImage,
  IconLayoutGrid,
  IconList,
  IconLock,
  IconMapPin,
  IconMatrix,
  IconMaximize,
  IconMoreHorizontal,
  IconPlay,
  IconPlus,
  IconSearch,
  IconSettings,
  IconShare,
  IconSliders,
  IconSplit,
  IconSquare,
  IconTable,
  IconTag,
  IconTimeline,
  IconTracker,
  IconTrash,
  IconTree,
  IconX,
} from "./Icons";
import { MarkdownView } from "./MarkdownView";
import { RowPeekSheet } from "./RowPeekSheet";
import { expandTemplateContent, mergeTemplateProperties } from "./markdownUtils";
import { useTheme } from "./theme";
import {
  canUserCreateRow,
  canUserEditRow,
  canUserRunAutomation,
  effectiveDateGroupBucket,
  encodeFlatDcf,
  extractIsoDate,
  formatRelativeDate,
  formatTemplateNodeDisplayName,
  isBackingList,
  isCollectionBlock,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  listSelectableTemplates,
  pad2,
  pageViewOf,
  parseAutomationBlock,
  parseCheckboxValue,
  parseCollectionFields,
  parseCsvIds,
  parseFlatDcf,
  parseSavedViews,
  resolvePagePolicy,
  todayIso,
  type Automation,
  type BaseViewStyle,
  type CollectionFieldSpec,
  type CollectionFieldType,
  type FormField,
  type Model,
  type ModelForm,
  type TagColor,
  type PageBlock,
  type PropValue,
  type SavedBaseView,
  type SavedServer,
  type TrackrNode,
  type VaultMetaIndex,
} from "./types";

type CollectionViewMode = BaseViewStyle;

interface DerivedField {
  name: string;
  kind: "select" | "checkbox" | "date" | "number" | "text";
  fieldType: CollectionFieldType;
  choices: string[];
  choiceColors?: Record<string, TagColor>;
  currencySymbol?: string;
  relationTarget?: string;
  twoWay?: boolean;
  reverseField?: string;
  computed?: boolean;
  modelField?: FormField;
  localComputedSpec?: CollectionFieldSpec;
}

interface SortSpec {
  field: "__title__" | "__updated__" | string;
  dir: "asc" | "desc";
}

export interface NewRowTemplateData {
  templateId?: number;
  title?: string;
  parent_id?: number | null;
  body_md?: string;
  models?: string[];
  view_mode?: string;
}

export const MAX_COLLECTION_HYDRATION_BATCH = 20;
const TABLE_FIXED_ROW_HEIGHT = 40;
const LIST_UNIFORM_ROW_HEIGHT = 46;

const tableRowGetItemLayout = (_data: unknown, index: number) => ({
  length: TABLE_FIXED_ROW_HEIGHT,
  offset: TABLE_FIXED_ROW_HEIGHT * index,
  index,
});

const listRowGetItemLayout = (_data: unknown, index: number) => ({
  length: LIST_UNIFORM_ROW_HEIGHT,
  offset: LIST_UNIFORM_ROW_HEIGHT * index,
  index,
});

/**
 * Selects up to `maxCount` unique positive node IDs whose bodies are omitted,
 * capping collection hydration bursts so large boards/feeds never fire hundreds
 * of concurrent HTTP requests.
 */
export function selectHydrationTargets(
  rows: TrackrNode[],
  maxCount = MAX_COLLECTION_HYDRATION_BATCH,
): number[] {
  const limit = Math.max(1, maxCount);
  const out: number[] = [];
  const seen = new Set<number>();
  for (const row of rows) {
    if (!row || !row.body_omitted || row.id <= 0 || seen.has(row.id)) continue;
    if (hasNodeBody(row.id, row.updated_at)) continue;
    seen.add(row.id);
    out.push(row.id);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Default page size for embedded (non-virtualized) collection views.
 * Feed mounts heavy `<MarkdownView>` trees so it defaults to 15; compact inline
 * views default to 25; standard embedded views default to 40.
 */
export function defaultCollectionPageSize(
  viewMode: string,
  compact?: boolean,
  configuredLimit?: number,
): number {
  if (configuredLimit && configuredLimit > 0) return configuredLimit;
  if (viewMode === "feed") return 15;
  return compact ? 25 : 40;
}

export interface CollectionViewProps {
  title?: string;
  block?: PageBlock | null;
  hostPage?: TrackrNode | null;
  rows: TrackrNode[];
  allNodes?: TrackrNode[];
  vaultMetaIndex?: VaultMetaIndex;
  allBlocks?: PageBlock[];
  availableModels?: Model[];
  modelForm?: ModelForm | null;
  formsByModel?: Record<string, ModelForm>;
  server?: SavedServer | null;
  workspaceId?: number | null;
  currentUsername?: string;
  isVaultOwner?: boolean;
  isViewer?: boolean;
  compact?: boolean;
  runningAutomationKey?: string | null;
  headerRight?: React.ReactNode;
  onHeaderPress?: () => void;
  /** Opens an inline/embedded collection in full-screen / full-page mode. */
  onExpandCollection?: () => void;
  /** Allows showing "Promote to standalone page" even when rendered in non-compact expanded mode. */
  canPromoteBlock?: boolean;
  onOpenRow: (node: TrackrNode) => void;
  onOpenRowNewTab?: (node: TrackrNode) => void;
  onUpdateRowProps: (node: TrackrNode, propsPatch: Record<string, PropValue | null>) => void;
  onUpdateRow?: (
    node: TrackrNode,
    patch: { title?: string; body_md?: string; props?: Record<string, PropValue | null> },
  ) => Promise<void> | void;
  onBulkUpdateRowProps?: (rowIds: number[], propsPatch: Record<string, PropValue | null>) => void;
  onBulkMoveRows?: (rowIds: number[], targetParentId: number | null) => void;
  onBulkTrashRows?: (rowIds: number[]) => void;
  onSaveSchemaAsModel?: (name: string, dcfSchema: string) => Promise<void> | void;
  onPromoteBlock?: (block: PageBlock) => void;
  onRunRowAutomation?: (automationId: number, rowNode: TrackrNode) => void;
  onRunBulkAutomation?: (automationId: number, rowIds: number[]) => void;
  onUpdateBlock?: (block: PageBlock) => Promise<void> | void;
  onEditBlock?: (block: PageBlock) => void;
  onTrashRow?: (node: TrackrNode) => void;
  onEnsureNodeBody?: (nodeId: number) => void;
  onEnsureNodeBodies?: (nodeIds: number[]) => void;
  onHydrateNode?: (nodeId: number) => Promise<TrackrNode | null>;
  /**
   * When true, CollectionView owns vertical scrolling (not nested inside an outer
   * vertical ScrollView), enabling FlatList virtualization for List, Cards, Table,
   * Board, and Feed views without triggering RN's nested-VirtualizedList warning.
   */
  primaryScroll?: boolean;
  /** Optional page-level header (cover, title, properties, tabs) scrolled inside the unified primaryScroll view. */
  listHeaderComponent?: React.ReactElement | null;
  /** Optional pull-to-refresh control attached to the primaryScroll FlatList/ScrollView. */
  refreshControl?: React.ReactElement<RefreshControlProps>;
  /** Optional scroll callback forwarded from the primaryScroll FlatList/ScrollView. */
  onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  /** Optional content padding applied to primaryScroll containers (e.g. full-page collections). */
  primaryScrollContentStyle?: StyleProp<ViewStyle>;
  rowsForBlock?: (block: PageBlock) => TrackrNode[];
  hasLoadedCollectionRows?: (blockId: number) => boolean;
  onLoadCollectionRows?: (blockId: number) => void;
  resolveModelFormForBlock?: (block: PageBlock) => ModelForm | null;
  /** Suppress nested Quick Peek sheets when rendered inline inside another Peek. */
  disablePeek?: boolean;
  /** Quiet collection chrome when embedded inside a Peek note sheet. */
  peekEmbedded?: boolean;
  onAddItem: (
    block?: PageBlock | null,
    initialProps?: Record<string, PropValue>,
    templateData?: NewRowTemplateData,
  ) => void;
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

function toIso(y: number, m0: number, d: number): string {
  const dt = new Date(y, m0, d);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}

function formatAgendaDate(iso: string): string {
  const parts = iso.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return iso;
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  return `${WEEKDAYS[dt.getDay()]}, ${SHORT_MONTHS[parts[1] - 1] ?? ""} ${parts[2]}`;
}

function extractBodySnippet(body: string): string {
  const clean = (body || "")
    .replace(/:::trackr-[^:\n]+:::/g, " ")
    .replace(/[#*_`>\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.slice(0, 110);
}

const ALL_VIEW_MODES = new Set<CollectionViewMode>([
  "table",
  "cards",
  "board",
  "list",
  "split",
  "feed",
  "calendar",
  "timeline",
  "chronicle",
  "atlas",
  "matrix",
  "tree",
  "graph",
  "heatmap",
  "lightbox",
  "tracker",
  "chart",
]);

function mapDesktopViewType(rawType: string | undefined): CollectionViewMode {
  const raw = (rawType || "").trim().toLowerCase();
  if (ALL_VIEW_MODES.has(raw as CollectionViewMode)) {
    return raw as CollectionViewMode;
  }
  if (raw === "gallery") return "lightbox";
  if (raw === "kanban") return "board";
  return "table";
}

function viewIconForMode(mode: CollectionViewMode): React.ComponentType<{ size?: number; color?: string }> {
  switch (mode) {
    case "table":
      return IconTable;
    case "cards":
      return IconLayoutGrid;
    case "board":
      return IconColumns;
    case "list":
      return IconList;
    case "split":
      return IconSplit;
    case "feed":
      return IconFeed;
    case "calendar":
      return IconCalendar;
    case "timeline":
      return IconTimeline;
    case "chronicle":
      return IconChronicle;
    case "atlas":
      return IconMapPin;
    case "matrix":
      return IconMatrix;
    case "tree":
      return IconTree;
    case "graph":
      return IconGraph;
    case "heatmap":
      return IconHeatmap;
    case "lightbox":
      return IconImage;
    case "tracker":
      return IconTracker;
    case "chart":
      return IconChart;
    default:
      return IconTable;
  }
}

function sortsFromSavedView(view: SavedBaseView | null): SortSpec[] {
  if (!view) return [{ field: "__updated__", dir: "desc" }];
  const mapField = (raw: string): string =>
    raw === "title" ? "__title__" : raw === "updated_at" ? "__updated__" : raw;
  if (Array.isArray(view.sorts) && view.sorts.length > 0) {
    return view.sorts.map((s) => ({
      field: mapField(s.field || "title"),
      dir: s.dir === "desc" ? "desc" : "asc",
    }));
  }
  if (view.sortField === "manual") return [];
  if (view.sortField) {
    return [{ field: mapField(view.sortField), dir: view.sortDir === "desc" ? "desc" : "asc" }];
  }
  return [{ field: "__updated__", dir: "desc" }];
}

function resolveDefaultView(block: PageBlock | null | undefined): CollectionViewMode {
  if (!block?.config_dcf) return "list";
  const cfg = parseFlatDcf(block.config_dcf);
  const views = parseSavedViews(cfg);
  if (views.length > 0) {
    const active = views.find((v) => v.id === cfg.active_view) ?? views[0];
    return mapDesktopViewType(active.type);
  }
  const raw = (cfg.view || cfg.default_view || cfg.layout || "").trim().toLowerCase();
  if (raw) return mapDesktopViewType(raw);
  return "list";
}

export function resolveDynamicSourceChoicesMobile(
  sourceCollectionId: number | undefined,
  allNodes: TrackrNode[] | undefined,
  allBlocks: PageBlock[] | undefined,
): string[] {
  if (!sourceCollectionId || !allNodes || !allBlocks) return [];
  const srcBlk =
    allBlocks.find((b) => b.id === sourceCollectionId && isCollectionBlock(b)) ??
    allBlocks.find((b) => b.container_id === sourceCollectionId && isCollectionBlock(b));
  if (!srcBlk) return [];
  const srcCfg = parseFlatDcf(srcBlk.config_dcf);
  const srcTag = (srcCfg.collection_tag || "").trim();
  const srcModel = (srcCfg.model || "").trim();
  const seen = new Set<string>();
  const out: string[] = [];
  for (const n of allNodes) {
    if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
    const matches = srcTag
      ? String(n.props?._collection ?? "").trim() === srcTag
      : srcModel
        ? (n.models ?? []).includes(srcModel)
        : n.parent_id === srcBlk.container_id;
    if (!matches) continue;
    const title = (n.title || "").trim();
    if (!title) continue;
    const opt = `[[${title.replace(/,/g, "")}]]`;
    const low = opt.toLowerCase();
    if (seen.has(low)) continue;
    seen.add(low);
    out.push(opt);
  }
  return out;
}

function deriveSchemaFields(
  block: PageBlock | null | undefined,
  modelForm: ModelForm | null | undefined,
  rows: TrackrNode[],
  overrideFieldSpecs?: CollectionFieldSpec[] | null,
  allNodes?: TrackrNode[],
  allBlocks?: PageBlock[],
): DerivedField[] {
  const out: DerivedField[] = [];
  const seen = new Set<string>();

  const add = (
    name: string,
    kind: DerivedField["kind"],
    fieldType: CollectionFieldType,
    choices: string[] = [],
    extra?: {
      choiceColors?: Record<string, TagColor>;
      currencySymbol?: string;
      relationTarget?: string;
      twoWay?: boolean;
      reverseField?: string;
      computed?: boolean;
      modelField?: FormField;
      localComputedSpec?: CollectionFieldSpec;
    },
  ) => {
    const clean = name.trim();
    if (!clean || isInternalPropKey(clean) || seen.has(clean)) return;
    seen.add(clean);
    out.push({
      name: clean,
      kind,
      fieldType,
      choices,
      choiceColors: extra?.choiceColors,
      currencySymbol: extra?.currencySymbol,
      relationTarget: extra?.relationTarget,
      twoWay: extra?.twoWay,
      reverseField: extra?.reverseField,
      computed: extra?.computed,
      modelField: extra?.modelField,
      localComputedSpec: extra?.localComputedSpec,
    });
  };

  if (modelForm) {
    for (const f of modelForm.fields) {
      const ann = parseModelFieldDocAnnotations(f.doc);
      const fieldType: CollectionFieldType =
        ann.isMultiSelect || f.widget === "tags"
          ? "multiselect"
          : f.widget === "relation" || Boolean(f.relation_model) || Boolean(ann.relationTarget)
            ? "relation"
            : f.format === "currency" || ann.isCurrency
              ? "currency"
              : f.format === "rating" || ann.isRating
                ? "rating"
                : f.format === "progress" || ann.isProgress
                  ? "progress"
                  : f.widget === "select"
                    ? "select"
                    : f.widget === "checkbox"
                      ? "checkbox"
                      : f.widget === "date" || f.widget === "datetime"
                        ? "date"
                        : f.widget === "url"
                          ? "url"
                          : f.widget === "email"
                            ? "email"
                            : String(f.widget) === "phone" ||
                                f.format === "phone" ||
                                /@phone\b/i.test(f.doc || "")
                              ? "phone"
                              : f.widget === "number"
                                ? "number"
                                : "text";
      const kind: DerivedField["kind"] =
        fieldType === "select" || fieldType === "multiselect"
          ? "select"
          : fieldType === "checkbox"
            ? "checkbox"
            : fieldType === "date"
              ? "date"
              : fieldType === "number" ||
                  fieldType === "currency" ||
                  fieldType === "rating" ||
                  fieldType === "progress"
                ? "number"
                : "text";
      const staticChoices =
        f.choices && f.choices.length > 0
          ? f.choices
          : ann.multiSelectChoices.length > 0
            ? ann.multiSelectChoices
            : [];
      const dynChoices =
        (fieldType === "select" || fieldType === "multiselect") && ann.sourceCollectionId
          ? resolveDynamicSourceChoicesMobile(ann.sourceCollectionId, allNodes, allBlocks)
          : [];
      const mergedChoices =
        dynChoices.length > 0
          ? [
              ...dynChoices,
              ...staticChoices.filter(
                (c) => !dynChoices.some((d) => d.toLowerCase() === c.toLowerCase()),
              ),
            ]
          : staticChoices;
      add(f.name, kind, fieldType, mergedChoices, {
        choiceColors: Object.keys(ann.choiceColors).length > 0 ? ann.choiceColors : undefined,
        currencySymbol: fieldType === "currency" ? ann.currencySymbol : undefined,
        relationTarget: f.relation_model || ann.relationTarget || undefined,
        twoWay: Boolean(ann.relationReverse),
        reverseField: ann.relationReverse || undefined,
        computed: isComputedField(f) || Boolean(ann.formulaExpr),
        modelField: f,
      });
    }
  }

  const cfg = block?.config_dcf ? parseFlatDcf(block.config_dcf) : {};
  const specs = overrideFieldSpecs ?? parseCollectionFields(cfg);
  for (const f of specs) {
    const isLocalComputed = f.type === "formula" || f.type === "rollup";
    const kind: DerivedField["kind"] =
      f.type === "select" || f.type === "multiselect"
        ? "select"
        : f.type === "checkbox"
          ? "checkbox"
          : f.type === "date"
            ? "date"
            : f.type === "number" ||
                f.type === "currency" ||
                f.type === "rating" ||
                f.type === "progress"
              ? "number"
              : "text";
    const dynChoices =
      (f.type === "select" || f.type === "multiselect") && f.sourceCollectionId
        ? resolveDynamicSourceChoicesMobile(f.sourceCollectionId, allNodes, allBlocks)
        : [];
    const mergedChoices =
      dynChoices.length > 0
        ? [
            ...dynChoices,
            ...(f.choices ?? []).filter(
              (c) => !dynChoices.some((d) => d.toLowerCase() === c.toLowerCase()),
            ),
          ]
        : (f.choices ?? []);
    add(f.name, kind, f.type, mergedChoices, {
      choiceColors: f.choiceColors,
      currencySymbol: f.currencySymbol,
      relationTarget: f.relationTarget,
      twoWay: f.twoWay,
      reverseField: f.reverseField,
      computed: isLocalComputed,
      localComputedSpec: isLocalComputed ? f : undefined,
    });
  }

  if (cfg.extra_fields) {
    for (const raw of cfg.extra_fields.split(",")) {
      const k = raw.trim();
      if (!k || isInternalPropKey(k) || seen.has(k)) continue;
      add(k, "text", "text");
    }
  }

  // Single O(N) pass to infer unknown property types and collect select option sets
  const discoveredProps = new Map<string, PropValue>();
  const selectValueSets = new Map<string, Set<string>>();
  for (const r of rows) {
    const props = r.props;
    if (!props) continue;
    for (const [k, v] of Object.entries(props)) {
      if (isInternalPropKey(k) || seen.has(k)) continue;
      if (v === undefined || v === null || v === "") continue;
      if (!discoveredProps.has(k)) {
        discoveredProps.set(k, v);
      }
      if (/status|state|stage|priority|category|type/i.test(k)) {
        const s = String(v).trim();
        if (s) {
          let set = selectValueSets.get(k);
          if (!set) {
            set = new Set<string>();
            selectValueSets.set(k, set);
          }
          set.add(s);
        }
      }
    }
  }
  for (const [k, v] of discoveredProps.entries()) {
    if (seen.has(k)) continue;
    if (typeof v === "boolean") {
      add(k, "checkbox", "checkbox");
    } else if (/date|due|sched|deadline/i.test(k) || (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v))) {
      add(k, "date", "date");
    } else if (/status|state|stage|priority|category|type/i.test(k)) {
      const vals = Array.from(selectValueSets.get(k) ?? []);
      add(k, "select", "select", vals);
    } else if (typeof v === "number") {
      add(k, "number", "number");
    } else {
      add(k, "text", "text");
    }
  }

  return out;
}

const VIEW_TABS: Array<{
  id: CollectionViewMode;
  label: string;
  Icon: React.ComponentType<{ size?: number; color?: string }>;
}> = [
  { id: "atlas", label: "Atlas", Icon: IconMapPin },
  { id: "board", label: "Board", Icon: IconColumns },
  { id: "calendar", label: "Calendar", Icon: IconCalendar },
  { id: "cards", label: "Cards", Icon: IconLayoutGrid },
  { id: "chart", label: "Chart", Icon: IconChart },
  { id: "chronicle", label: "Chronicle", Icon: IconChronicle },
  { id: "feed", label: "Feed", Icon: IconFeed },
  { id: "graph", label: "Graph", Icon: IconGraph },
  { id: "heatmap", label: "Heatmap", Icon: IconHeatmap },
  { id: "lightbox", label: "Lightbox", Icon: IconImage },
  { id: "list", label: "List", Icon: IconList },
  { id: "matrix", label: "Matrix", Icon: IconMatrix },
  { id: "split", label: "Split", Icon: IconSplit },
  { id: "table", label: "Table", Icon: IconTable },
  { id: "timeline", label: "Timeline", Icon: IconTimeline },
  { id: "tracker", label: "Tracker", Icon: IconTracker },
  { id: "tree", label: "Tree", Icon: IconTree },
];

/** Mobile swipeable row: swipe right to toggle Done (green), swipe left for quick row actions. */
function SwipeableListRow({
  canToggleDone,
  isDone,
  onSwipeRight,
  onSwipeLeft,
  themeOk,
  themeAccent,
  children,
}: {
  canToggleDone: boolean;
  isDone: boolean;
  onSwipeRight: () => void;
  onSwipeLeft: () => void;
  themeOk: string;
  themeAccent: string;
  children: React.ReactNode;
}) {
  const tx = useRef(new Animated.Value(0)).current;
  const swipeCallbacksRef = useRef({ canToggleDone, onSwipeRight, onSwipeLeft });
  swipeCallbacksRef.current = { canToggleDone, onSwipeRight, onSwipeLeft };
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, g) =>
          Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderMove: (_evt, g) => {
          const minDx = -92;
          const maxDx = swipeCallbacksRef.current.canToggleDone ? 92 : 0;
          const clamped = Math.max(minDx, Math.min(maxDx, g.dx));
          tx.setValue(clamped);
        },
        onPanResponderRelease: (_evt, g) => {
          if (swipeCallbacksRef.current.canToggleDone && g.dx > 58) {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            swipeCallbacksRef.current.onSwipeRight();
          } else if (g.dx < -58) {
            void Haptics.selectionAsync();
            swipeCallbacksRef.current.onSwipeLeft();
          }
          Animated.spring(tx, {
            toValue: 0,
            useNativeDriver: true,
            damping: 22,
            stiffness: 260,
          }).start();
        },
        onPanResponderTerminate: () => {
          Animated.spring(tx, {
            toValue: 0,
            useNativeDriver: true,
            damping: 22,
            stiffness: 260,
          }).start();
        },
      }),
    [tx],
  );

  return (
    <View style={{ position: "relative", overflow: "hidden" }}>
      <View
        style={[
          StyleSheet.absoluteFill,
          {
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 16,
          },
        ]}
        pointerEvents="none"
      >
        <Text style={{ color: themeOk, fontWeight: "700", fontSize: 12.5 }}>
          {canToggleDone ? (isDone ? "↺ Undo" : "✓ Done") : ""}
        </Text>
        <Text style={{ color: themeAccent, fontWeight: "700", fontSize: 12.5 }}>
          Actions ⋯
        </Text>
      </View>
      <Animated.View {...responder.panHandlers} style={{ transform: [{ translateX: tx }] }}>
        {children}
      </Animated.View>
    </View>
  );
}

const NATURAL_COLLATOR: Intl.Collator | null =
  typeof Intl !== "undefined" && typeof Intl.Collator === "function"
    ? new Intl.Collator(undefined, { numeric: true, sensitivity: "base" })
    : null;

function compareNaturalStrings(a: string, b: string): number {
  if (a === b) return 0;
  if (NATURAL_COLLATOR) return NATURAL_COLLATOR.compare(a, b);
  return a < b ? -1 : 1;
}

const CardBodySnippet = memo(function CardBodySnippet({
  node,
  color,
}: {
  node: TrackrNode;
  color: string;
}) {
  const storeEntry = useNodeBody(node.id);
  const { body, bodyOmitted } = resolveNodeBodyState(node, storeEntry);
  if (bodyOmitted && !body) return null;
  const snippet = extractBodySnippet(body);
  if (!snippet) return null;
  return (
    <Text style={[styles.cardSnippet, { color }]} numberOfLines={2}>
      {snippet}
    </Text>
  );
});

const FeedBodyPreview = memo(function FeedBodyPreview({
  node,
  server,
  borderTopColor,
  mutedColor,
}: {
  node: TrackrNode;
  server?: SavedServer | null;
  borderTopColor: string;
  mutedColor: string;
}) {
  const storeEntry = useNodeBody(node.id);
  const { body, bodyOmitted } = resolveNodeBodyState(node, storeEntry);
  if (bodyOmitted && !body) {
    return (
      <View style={[styles.feedBody, { borderTopColor }]}>
        <Text style={{ fontSize: 12.5, color: mutedColor }}>Loading note…</Text>
      </View>
    );
  }
  const previewMd = (body || "").split("\n").slice(0, 12).join("\n").trim();
  if (!previewMd) return null;
  return (
    <View style={[styles.feedBody, { borderTopColor }]}>
      <MarkdownView text={previewMd} server={server} />
    </View>
  );
});

const MemoCollectionCell = memo(
  function MemoCollectionCell({
    render,
  }: {
    node: TrackrNode;
    selected: boolean;
    selectMode: boolean;
    runningKey: string | null;
    subDepth: number;
    subExpanded: boolean;
    subHasChildren: boolean;
    layoutVersion: number;
    extraSig?: string;
    render: () => React.ReactNode;
  }) {
    return <>{render()}</>;
  },
  (prev, next) =>
    prev.node === next.node &&
    prev.selected === next.selected &&
    prev.selectMode === next.selectMode &&
    prev.runningKey === next.runningKey &&
    prev.subDepth === next.subDepth &&
    prev.subExpanded === next.subExpanded &&
    prev.subHasChildren === next.subHasChildren &&
    prev.layoutVersion === next.layoutVersion &&
    prev.extraSig === next.extraSig,
);

export const CollectionView = memo(function CollectionView({
  title,
  block,
  hostPage,
  rows,
  allNodes,
  vaultMetaIndex,
  allBlocks,
  availableModels,
  modelForm,
  formsByModel,
  server,
  workspaceId,
  currentUsername,
  isVaultOwner,
  isViewer = false,
  compact,
  runningAutomationKey,
  headerRight,
  onHeaderPress,
  onExpandCollection,
  canPromoteBlock,
  onOpenRow,
  onOpenRowNewTab,
  onUpdateRowProps,
  onUpdateRow,
  onBulkUpdateRowProps,
  onBulkMoveRows,
  onBulkTrashRows,
  onSaveSchemaAsModel,
  onPromoteBlock,
  onRunRowAutomation,
  onRunBulkAutomation,
  onUpdateBlock,
  onEditBlock,
  onTrashRow,
  onEnsureNodeBody,
  onEnsureNodeBodies,
  onHydrateNode,
  primaryScroll = false,
  listHeaderComponent = null,
  refreshControl,
  onScroll,
  primaryScrollContentStyle,
  rowsForBlock,
  hasLoadedCollectionRows,
  onLoadCollectionRows,
  resolveModelFormForBlock,
  disablePeek = false,
  peekEmbedded = false,
  onAddItem,
}: CollectionViewProps) {
  const { theme } = useTheme();
  const [expandedSubParents, setExpandedSubParents] = useState<Record<number, boolean>>({});
  const [subItemParent, setSubItemParent] = useState<TrackrNode | null>(null);
  const [subItemDraftTitle, setSubItemDraftTitle] = useState("");
  const toggleSubParent = (id: number) => {
    void Haptics.selectionAsync();
    setExpandedSubParents((prev) => ({ ...prev, [id]: !prev[id] }));
  };
  const blockCfg = useMemo(
    () => (block?.config_dcf ? parseFlatDcf(block.config_dcf) : {}),
    [block?.config_dcf],
  );
  const parsedSavedViews = useMemo(() => parseSavedViews(blockCfg), [blockCfg]);
  const parsedFieldSpecs = useMemo(() => parseCollectionFields(blockCfg), [blockCfg]);
  const [optimisticViews, setOptimisticViews] = useState<SavedBaseView[] | null>(null);
  const [optimisticFieldSpecs, setOptimisticFieldSpecs] = useState<CollectionFieldSpec[] | null>(null);
  const savedViews = optimisticViews ?? parsedSavedViews;
  const effectiveFieldSpecs = optimisticFieldSpecs ?? parsedFieldSpecs;

  // Track the latest optimistic config synchronously so rapid config edits
  // (labels, views, filters, fields) before sync round-trip never clobber each other.
  const latestBlockCfgRef = useRef<Record<string, string>>(blockCfg);
  const latestBlockKeyRef = useRef<string>(`${block?.id ?? ""}|${block?.config_dcf ?? ""}`);
  const currentBlockKey = `${block?.id ?? ""}|${block?.config_dcf ?? ""}`;
  if (latestBlockKeyRef.current !== currentBlockKey) {
    latestBlockKeyRef.current = currentBlockKey;
    latestBlockCfgRef.current = blockCfg;
  }

  const savedViewsRef = useRef<SavedBaseView[]>(savedViews);
  savedViewsRef.current = savedViews;
  const effectiveFieldSpecsRef = useRef<CollectionFieldSpec[]>(effectiveFieldSpecs);
  effectiveFieldSpecsRef.current = effectiveFieldSpecs;

  const commitBlockCfg = (
    updater: (prev: Record<string, string>) => Record<string, string>,
  ) => {
    if (!block || !onUpdateBlock || isViewer) return;
    const nextCfg = updater({ ...latestBlockCfgRef.current });
    latestBlockCfgRef.current = nextCfg;
    void onUpdateBlock({
      ...block,
      config_dcf: encodeFlatDcf(nextCfg),
    });
  };

  const [activeSavedViewId, setActiveSavedViewId] = useState<string | null>(() => {
    if (savedViews.length === 0) return null;
    const matched = savedViews.find((v) => v.id === blockCfg.active_view);
    return (matched ?? savedViews[0]).id;
  });
  const activeSavedViewIdRef = useRef<string | null>(activeSavedViewId);
  activeSavedViewIdRef.current = activeSavedViewId;
  const lastBlockIdRef = useRef<number | undefined>(block?.id);
  const lastRemoteActiveViewRef = useRef<string | undefined>(blockCfg.active_view);

  const [localViewOverrides, setLocalViewOverrides] = useState<Partial<SavedBaseView>>({});

  const baseActiveSavedView = useMemo<SavedBaseView | null>(() => {
    if (savedViews.length === 0) return null;
    return (
      savedViews.find((v) => v.id === activeSavedViewId) ??
      savedViews.find((v) => v.id === blockCfg.active_view) ??
      savedViews[0]
    );
  }, [savedViews, activeSavedViewId, blockCfg.active_view]);

  const [viewMode, setViewMode] = useState<CollectionViewMode>(() => resolveDefaultView(block));

  const activeSavedView = useMemo<SavedBaseView | null>(() => {
    if (!baseActiveSavedView && Object.keys(localViewOverrides).length === 0) return null;
    if (!baseActiveSavedView) {
      return {
        id: "local_default",
        name: VIEW_TABS.find((v) => v.id === viewMode)?.label ?? "View",
        type: viewMode,
        ...localViewOverrides,
      };
    }
    return { ...baseActiveSavedView, ...localViewOverrides };
  }, [baseActiveSavedView, localViewOverrides, viewMode]);

  const { width: windowWidth } = useWindowDimensions();
  const [tableContainerWidth, setTableContainerWidth] = useState(0);
  const [viewsSheetOpen, setViewsSheetOpen] = useState(false);
  const [configSheetOpen, setConfigSheetOpen] = useState(false);
  const [configInitialTab, setConfigInitialTab] = useState<
    "filters" | "sort" | "columns" | "highlights"
  >("filters");
  const [toolsSheetOpen, setToolsSheetOpen] = useState(false);
  const [exportSheetOpen, setExportSheetOpen] = useState(false);
  const [propsSheetOpen, setPropsSheetOpen] = useState(false);
  const [propsSheetInitialMode, setPropsSheetInitialMode] = useState<
    "list" | "add" | { editCol: string }
  >("list");
  const [columnMenuCol, setColumnMenuCol] = useState<DerivedField | null>(null);
  const [summaryPickerCol, setSummaryPickerCol] = useState<DerivedField | null>(null);
  const [editingCell, setEditingCell] = useState<{
    row: TrackrNode;
    field: DerivedField;
  } | null>(null);
  const [cellTextDraft, setCellTextDraft] = useState("");
  const [statusOptionQuery, setStatusOptionQuery] = useState("");
  const [peekRowId, setPeekRowId] = useState<number | null>(null);
  const [renderedRowLimit, setRenderedRowLimit] = useState(() =>
    defaultCollectionPageSize("list", compact),
  );
  const [boardRowLimit, setBoardRowLimit] = useState(() =>
    defaultCollectionPageSize("board", compact),
  );
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeFilterVal, setActiveFilterVal] = useState<string | null>(null);
  const [activeBoardTab, setActiveBoardTab] = useState<string>("");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [sortRules, setSortRules] = useState<SortSpec[]>(() => sortsFromSavedView(activeSavedView));
  const [sortSheetOpen, setSortSheetOpen] = useState(false);
  const [quickFilterSheetOpen, setQuickFilterSheetOpen] = useState(false);
  const [bulkPropSheetOpen, setBulkPropSheetOpen] = useState(false);
  const [bulkPropField, setBulkPropField] = useState<string>("");
  const [bulkPropValue, setBulkPropValue] = useState<string>("");
  const [bulkPropTypedVal, setBulkPropTypedVal] = useState<PropValue | null>(null);
  const [bulkMoveSheetOpen, setBulkMoveSheetOpen] = useState(false);
  const [bulkMoveQuery, setBulkMoveQuery] = useState("");
  const [rowTemplateSheetOpen, setRowTemplateSheetOpen] = useState(false);
  const deferredSheetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const deferAfterSheetClose = (fn: () => void) => {
    if (deferredSheetTimerRef.current) clearTimeout(deferredSheetTimerRef.current);
    deferredSheetTimerRef.current = setTimeout(() => {
      deferredSheetTimerRef.current = null;
      fn();
    }, 260);
  };

  useEffect(() => {
    return () => {
      if (deferredSheetTimerRef.current) {
        clearTimeout(deferredSheetTimerRef.current);
        deferredSheetTimerRef.current = null;
      }
    };
  }, []);

  // MOB-PERF-05: Debounce collection search query
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(query), 180);
    return () => clearTimeout(t);
  }, [query]);

  // Sync saved view & layout both when switching blocks and when block.config_dcf updates from sync
  useEffect(() => {
    const blockChanged = lastBlockIdRef.current !== block?.id;
    const remoteActiveChanged = blockCfg.active_view !== lastRemoteActiveViewRef.current;
    lastBlockIdRef.current = block?.id;
    lastRemoteActiveViewRef.current = blockCfg.active_view;

    setOptimisticViews(null);
    setOptimisticFieldSpecs(null);
    setLocalViewOverrides({});

    if (parsedSavedViews.length > 0) {
      const curId = activeSavedViewIdRef.current;
      const keepCurrent =
        !blockChanged &&
        !remoteActiveChanged &&
        curId !== null &&
        parsedSavedViews.some((v) => v.id === curId);
      const target = keepCurrent
        ? parsedSavedViews.find((v) => v.id === curId)!
        : parsedSavedViews.find((v) => v.id === blockCfg.active_view) ?? parsedSavedViews[0];
      setActiveSavedViewId(target.id);
      setViewMode(mapDesktopViewType(target.type));
      setSortRules(sortsFromSavedView(target));
    } else if (blockChanged) {
      setActiveSavedViewId(null);
      setViewMode(resolveDefaultView(block));
      setSortRules([{ field: "__updated__", dir: "desc" }]);
    }

    if (blockChanged) {
      setActiveFilterVal(null);
      setActiveBoardTab("");
    }
  }, [block?.id, block?.config_dcf]);

  // Calendar state
  const today = todayIso();
  const nowDate = useMemo(() => new Date(), []);
  const [calYear, setCalYear] = useState(nowDate.getFullYear());
  const [calMonth, setCalMonth] = useState(nowDate.getMonth());
  const [calJumpOpen, setCalJumpOpen] = useState(false);
  const [selectedIso, setSelectedIso] = useState(today);
  const tableScrollXAnim = useRef(new Animated.Value(0)).current;
  const tableScrollXClamped = useMemo(
    () =>
      tableScrollXAnim.interpolate({
        inputRange: [0, 100000],
        outputRange: [0, 100000],
        extrapolateLeft: "clamp",
      }),
    [tableScrollXAnim],
  );
  const handleTableHorizontalScroll = useMemo(
    () =>
      Animated.event([{ nativeEvent: { contentOffset: { x: tableScrollXAnim } } }], {
        useNativeDriver: true,
      }),
    [tableScrollXAnim],
  );

  // Row action & status picker bottom sheets
  const [actionRow, setActionRow] = useState<TrackrNode | null>(null);
  const [statusPickerRow, setStatusPickerRow] = useState<{
    row: TrackrNode;
    field: DerivedField;
  } | null>(null);

  // Collection Status Labels & Bulk Selection Mode
  const [labelsSheetOpen, setLabelsSheetOpen] = useState(false);
  const [optimisticLabels, setOptimisticLabels] = useState<CollectionLabelSpec[] | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedRowIds, setSelectedRowIds] = useState<number[]>([]);

  useEffect(() => {
    setOptimisticLabels(null);
  }, [block?.id, blockCfg.labels_json]);

  const collectionLabels = useMemo(
    () => optimisticLabels ?? parseCollectionLabels(blockCfg),
    [optimisticLabels, blockCfg],
  );

  const handleSaveLabels = (next: CollectionLabelSpec[]) => {
    if (isViewer) return;
    setOptimisticLabels(next);
    const encoded = encodeCollectionLabels(next);
    commitBlockCfg((prev) => {
      const nextCfg = { ...prev };
      if (encoded) nextCfg.labels_json = encoded;
      else delete nextCfg.labels_json;
      return nextCfg;
    });
  };

  useEffect(() => {
    if (isViewer) {
      setSelectMode(false);
      setSelectedRowIds([]);
    }
  }, [isViewer]);

  const toggleRowSelected = (id: number) => {
    void Haptics.selectionAsync();
    setSelectedRowIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const rowOpenIn: "center" | "side" | "full" =
    !block
      ? "full"
      : blockCfg.open_in === "full"
        ? "full"
        : blockCfg.open_in === "side"
          ? "side"
          : "center";

  const openPeekRow = (node: TrackrNode) => {
    setPeekRowId(node.id);
    if (node.body_omitted && !hasNodeBody(node.id, node.updated_at) && onEnsureNodeBody) {
      onEnsureNodeBody(node.id);
    }
  };

  const openOrSelectRow = (node: TrackrNode) => {
    if (selectMode) {
      toggleRowSelected(node.id);
      return;
    }
    void Haptics.selectionAsync();
    if (!disablePeek && block && rowOpenIn !== "full") {
      openPeekRow(node);
      return;
    }
    onOpenRow(node);
  };

  const effectiveUsername = currentUsername ?? server?.username ?? "";

  // MOB-PERF-05: Reuse shared vaultMetaIndex when provided (zero duplicate O(N) Map rebuilds)
  const effectiveAllNodes = useMemo(() => allNodes ?? rows, [allNodes, rows]);
  const nodesById = useMemo(() => {
    if (vaultMetaIndex && allNodes) return vaultMetaIndex.byId;
    const m = new Map<number, TrackrNode>();
    for (const n of effectiveAllNodes) m.set(n.id, n);
    return m;
  }, [vaultMetaIndex, allNodes, effectiveAllNodes]);

  const activePeekRow = useMemo(
    () =>
      !disablePeek && peekRowId !== null
        ? (rows.find((r) => r.id === peekRowId) ?? nodesById.get(peekRowId) ?? null)
        : null,
    [disablePeek, peekRowId, rows, nodesById],
  );

  const nodesByTitleLower = useMemo(() => {
    if (vaultMetaIndex && allNodes) return vaultMetaIndex.byTitleLower;
    const m = new Map<string, TrackrNode>();
    for (const n of effectiveAllNodes) {
      if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
      const key = (n.title || "").trim().toLowerCase();
      if (key && !m.has(key)) m.set(key, n);
    }
    return m;
  }, [vaultMetaIndex, allNodes, effectiveAllNodes]);

  const resolveWikilinkNode = (raw: string): TrackrNode | undefined => {
    const target = extractWikilinkTarget(raw);
    if (!target) return undefined;
    return nodesByTitleLower.get(target.toLowerCase());
  };

  const resolveRelationTargets = (
    raw: PropValue | undefined,
  ): Array<{ id: number; node?: TrackrNode; label: string }> => {
    const ids = parseCsvIds(raw !== undefined && raw !== null ? String(raw) : "");
    return ids.map((id) => {
      const target = nodesById.get(id);
      return { id, node: target, label: target?.title || `#${id}` };
    });
  };

  const selectedRowIdSet = useMemo(() => new Set(selectedRowIds), [selectedRowIds]);

  // Page policy enforcement (create/edit/automation locks)
  const containerPolicy = useMemo(() => {
    const cid = block?.container_id ?? rows[0]?.parent_id ?? null;
    if (!cid) return null;
    return resolvePagePolicy(cid, effectiveAllNodes, nodesById).policy;
  }, [block?.container_id, rows, effectiveAllNodes, nodesById]);

  const createPolicy = useMemo(
    () => canUserCreateRow(containerPolicy, Boolean(isVaultOwner)),
    [containerPolicy, isVaultOwner],
  );

  const canCreateRow = !isViewer && createPolicy.allowed;
  const canMutateConfig = Boolean(block && onUpdateBlock && !isViewer);

  const canEditNodeRow = (row: TrackrNode): boolean =>
    !isViewer &&
    canUserEditRow(containerPolicy, row, {
      isVaultOwner: Boolean(isVaultOwner),
      username: effectiveUsername,
    }).allowed;

  const safeUpdateRowProps = (row: TrackrNode, patch: Record<string, PropValue | null>) => {
    if (isViewer) {
      Alert.alert("View-only access", "You cannot edit items in a read-only vault.");
      return;
    }
    const check = canUserEditRow(containerPolicy, row, {
      isVaultOwner: Boolean(isVaultOwner),
      username: effectiveUsername,
    });
    if (!check.allowed) {
      Alert.alert("Read-only item", check.reason || "You cannot edit this item.");
      return;
    }
    onUpdateRowProps(row, patch);
  };

  // Row templates available in vault (skips empty grouping folders inside Templates)
  const rowTemplates = useMemo(
    () => listSelectableTemplates(effectiveAllNodes),
    [effectiveAllNodes],
  );

  // Resolve computed formula/rollup field value (both attached model fields AND collection-local formula/rollup specs)
  const getComputedResult = useCallback(
    (node: TrackrNode, field: DerivedField): ComputedResult | null => {
      if (field.modelField && isComputedField(field.modelField)) {
        return evaluateComputedField(
          node,
          field.modelField,
          effectiveAllNodes,
          formsByModel ?? {},
          effectiveUsername,
        );
      }
      if (field.localComputedSpec) {
        return evaluateLocalFieldSpec(
          node,
          field.localComputedSpec,
          effectiveAllNodes,
          formsByModel ?? {},
          effectiveUsername,
        );
      }
      return null;
    },
    [effectiveAllNodes, formsByModel, effectiveUsername],
  );

  const getCellValue = useCallback(
    (node: TrackrNode, field: DerivedField): PropValue | undefined => {
      if (field.computed) {
        const res = getComputedResult(node, field);
        if (!res || (res.display === "" && !res.error)) return undefined;
        return res.error ? `! ${res.error}` : res.display;
      }
      return node.props?.[field.name];
    },
    [getComputedResult],
  );

  // Resolve configured inline row actions + accessible pageContext automations
  const { rowActionAutomations, accessiblePageAutomations } = useMemo(() => {
    if (!allBlocks || allBlocks.length === 0) {
      return { rowActionAutomations: [] as Automation[], accessiblePageAutomations: [] as Automation[] };
    }
    const ids = parseCsvIds(blockCfg.row_actions);
    const autoById = new Map<number, Automation>();
    const pageContextAutos: Automation[] = [];
    for (const b of allBlocks) {
      if (b.kind !== "automation") continue;
      const parsed = parseAutomationBlock(b);
      if (
        parsed &&
        parsed.enabled &&
        parsed.trigger.kind === "manual" &&
        canUserRunAutomation(containerPolicy, parsed, {
          isVaultOwner: Boolean(isVaultOwner),
          isViewer: Boolean(isViewer),
          username: effectiveUsername,
        }).allowed
      ) {
        autoById.set(parsed.id, parsed);
        if (parsed.trigger.pageContext) pageContextAutos.push(parsed);
      }
    }
    const rowOut: Automation[] = [];
    const seen = new Set<number>();
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const a = autoById.get(id);
      if (a) rowOut.push(a);
    }
    const allOut: Automation[] = [...rowOut];
    for (const a of pageContextAutos) {
      if (!seen.has(a.id)) {
        seen.add(a.id);
        allOut.push(a);
      }
    }
    return { rowActionAutomations: rowOut, accessiblePageAutomations: allOut };
  }, [allBlocks, blockCfg.row_actions, containerPolicy, effectiveUsername, isVaultOwner, isViewer]);

  const fields = useMemo(
    () => deriveSchemaFields(block, modelForm, rows, optimisticFieldSpecs, effectiveAllNodes, allBlocks),
    [block, modelForm, rows, optimisticFieldSpecs, effectiveAllNodes, allBlocks],
  );

  const relationFieldSet = useMemo(() => {
    const set = new Set<string>();
    for (const f of fields) {
      if (f.fieldType === "relation") set.add(f.name);
    }
    return set;
  }, [fields]);

  const localComputedFieldMap = useMemo(() => {
    const map = new Map<string, CollectionFieldSpec>();
    for (const f of fields) {
      if (f.localComputedSpec) map.set(f.name, f.localComputedSpec);
    }
    return map;
  }, [fields]);

  const collectionNameByNodeId = useMemo(() => {
    const map = new Map<number, string>();
    const byContainerAndTag = new Map<string, string>();
    const byTag = new Map<string, string>();
    for (const b of allBlocks ?? []) {
      if (!isCollectionBlock(b)) continue;
      const cfg = parseFlatDcf(b.config_dcf || "");
      const tag = (cfg.collection_tag || "").trim();
      const label =
        (cfg.title || "").trim() ||
        (b.container_id ? nodesById.get(b.container_id)?.title?.trim() : "") ||
        "";
      if (tag && label) {
        if (b.container_id) byContainerAndTag.set(`${b.container_id}:${tag}`, label);
        if (!byTag.has(tag)) byTag.set(tag, label);
      }
    }
    for (const r of rows) {
      const tag = typeof r.props?._collection === "string" ? r.props._collection.trim() : "";
      const hit =
        (tag && r.parent_id !== null ? byContainerAndTag.get(`${r.parent_id}:${tag}`) : undefined) ??
        (tag ? byTag.get(tag) : undefined);
      if (hit) {
        map.set(r.id, hit);
      } else if (r.parent_id !== null) {
        const pTitle = nodesById.get(r.parent_id)?.title?.trim();
        if (pTitle) map.set(r.id, pTitle);
      } else if (tag) {
        map.set(r.id, tag);
      }
    }
    return map;
  }, [allBlocks, rows, nodesById]);

  const resolveFieldForRow = useCallback(
    (node: TrackrNode, field: string) => {
      const localSpec = localComputedFieldMap.get(field);
      if (localSpec) {
        const res = evaluateLocalFieldSpec(
          node,
          localSpec,
          effectiveAllNodes,
          formsByModel ?? {},
          effectiveUsername,
        );
        return { raw: res ? res.display : "", has: true };
      }
      return resolveFieldValueForFilter(node, field, {
        allNodes: effectiveAllNodes,
        nodesById,
        modelForm,
        formsByModel,
        relationFields: relationFieldSet,
        collectionNameByNodeId,
        currentUsername: effectiveUsername,
      });
    },
    [
      localComputedFieldMap,
      effectiveAllNodes,
      nodesById,
      modelForm,
      formsByModel,
      relationFieldSet,
      collectionNameByNodeId,
      effectiveUsername,
    ],
  );

  const readGroupFieldValue = useCallback(
    (r: TrackrNode, fieldName: string, derivedField?: DerivedField | null): string => {
      if (fieldName === "view") {
        return PAGE_VIEW_LABELS[pageViewOf(r)];
      }
      if (fieldName === "page" || fieldName === "_source") {
        if (r.parent_id === null) return "Root";
        return nodesById.get(r.parent_id)?.title?.trim() || "Workspace";
      }
      if (fieldName === "collection") {
        const col = collectionNameByNodeId.get(r.id);
        if (col) return col;
        if (r.parent_id !== null) return nodesById.get(r.parent_id)?.title?.trim() || "Workspace";
        const tag = typeof r.props?._collection === "string" ? r.props._collection.trim() : "";
        return tag || "Root";
      }
      if (derivedField?.computed) {
        return String(getCellValue(r, derivedField) ?? "").trim();
      }
      if (derivedField?.fieldType === "relation" || relationFieldSet.has(fieldName)) {
        const targets = resolveRelationTargets(r.props?.[fieldName]);
        return targets.map((t) => t.label).join(", ");
      }
      const resolved = resolveFieldForRow(r, fieldName);
      if (resolved !== undefined) return resolved.raw.trim();
      return String(r.props?.[fieldName] ?? "").trim();
    },
    [nodesById, collectionNameByNodeId, relationFieldSet, resolveFieldForRow, getCellValue],
  );

  const automationMatchesRow = (a: Automation, row: TrackrNode): boolean => {
    const filters = a.trigger.filters;
    if (!filters || filters.length === 0) return true;
    return matchesSavedFilters(row, filters, {
      allNodes: effectiveAllNodes,
      nodesById,
      collectionNameByNodeId,
      currentUsername: effectiveUsername,
      hostPage,
      resolveFieldValue: resolveFieldForRow,
    });
  };

  const rowActionsForRow = (row: TrackrNode): Automation[] => {
    if (rowActionAutomations.length === 0) return [];
    return rowActionAutomations.filter((a) => automationMatchesRow(a, row));
  };

  const menuActionsForRow = (row: TrackrNode): Automation[] => {
    if (accessiblePageAutomations.length === 0) return [];
    return accessiblePageAutomations.filter((a) => automationMatchesRow(a, row));
  };

  const primaryCheckboxField = useMemo(
    () =>
      fields.find((f) => f.kind === "checkbox" || /^done$|^completed$/i.test(f.name))?.name ??
      null,
    [fields],
  );

  const primarySelectField = useMemo(
    () =>
      fields.find((f) => f.kind === "select" && /^status$|^stage$|^state$/i.test(f.name)) ??
      fields.find((f) => f.kind === "select" && f.choices.length > 0) ??
      fields.find((f) => /^status$|^stage$|^state$/i.test(f.name)) ??
      null,
    [fields],
  );

  const boardGroupField = useMemo<DerivedField | null>(() => {
    const custom = (activeSavedView?.groupBy || "").trim();
    if (custom) {
      const found = fields.find((f) => f.name === custom);
      if (found) return found;
      return { name: custom, kind: "select", fieldType: "select", choices: [] };
    }
    return primarySelectField;
  }, [activeSavedView?.groupBy, fields, primarySelectField]);

  const primaryDateField = useMemo(() => {
    const custom = (activeSavedView?.dateField || "").trim();
    if (custom) return custom;
    return (
      fields.find((f) => f.kind === "date")?.name ??
      fields.find((f) => /date|due|sched/i.test(f.name))?.name ??
      "updated_at"
    );
  }, [activeSavedView?.dateField, fields]);

  const calendarEndDateField = useMemo(
    () => resolveCalendarEndDateField(fields, primaryDateField, activeSavedView?.endDateField),
    [fields, primaryDateField, activeSavedView?.endDateField],
  );

  const statusChoices = useMemo(() => {
    if (!primarySelectField) return [];
    const isMulti = primarySelectField.fieldType === "multiselect";
    const set = new Set<string>(primarySelectField.choices);
    for (const r of rows) {
      const v = String(r.props?.[primarySelectField.name] ?? "").trim();
      if (!v) continue;
      if (isMulti) {
        for (const tok of v.split(",").map((s) => s.trim()).filter(Boolean)) {
          set.add(tok);
        }
      } else {
        set.add(v);
      }
    }
    return Array.from(set);
  }, [primarySelectField, rows]);

  const boardChoices = useMemo(() => {
    if (viewMode !== "board" || !boardGroupField) return [];
    const set = new Set<string>(boardGroupField.choices);
    for (const r of rows) {
      const v = readGroupFieldValue(r, boardGroupField.name, boardGroupField);
      if (v) set.add(v);
    }
    return Array.from(set);
  }, [viewMode, boardGroupField, rows, readGroupFieldValue]);

  // Apply active saved view filters (declarative rules + optional filterScript)
  const compiledFilterScript = useMemo(() => {
    const src = activeSavedView?.filterScript?.trim();
    if (!src) return null;
    const res = compileFilterScript(src);
    return res.ok ? res.test : null;
  }, [activeSavedView?.filterScript]);

  const [serverPagedRows, setServerPagedRows] = useState<TrackrNode[] | null>(null);
  const [serverHasMore, setServerHasMore] = useState(false);
  const serverQuerySeqRef = useRef(0);

  const viewFilteredRows = useMemo(() => {
    if (serverPagedRows) return serverPagedRows;
    const savedFilters = activeSavedView?.filters ?? [];
    if (savedFilters.length === 0 && !compiledFilterScript) return rows;
    const savedFilterPlan =
      savedFilters.length > 0
        ? compileSavedFilterPlan(savedFilters, {
            currentUsername: effectiveUsername,
            hostPage,
          })
        : null;
    const filterEvalOpts = savedFilterPlan
      ? {
          allNodes: effectiveAllNodes,
          nodesById,
          collectionNameByNodeId,
          resolveFieldValue: resolveFieldForRow,
        }
      : undefined;
    return rows.filter((r) => {
      if (savedFilterPlan && !matchesCompiledSavedFilters(r, savedFilterPlan, filterEvalOpts)) {
        return false;
      }
      if (compiledFilterScript) {
        return compiledFilterScript(r, {
          allNodes: effectiveAllNodes,
          nodesById,
          formsByModel,
          collectionNameByNodeId,
          currentUsername: effectiveUsername,
        });
      }
      return true;
    });
  }, [
    serverPagedRows,
    rows,
    activeSavedView?.filters,
    compiledFilterScript,
    effectiveAllNodes,
    nodesById,
    formsByModel,
    collectionNameByNodeId,
    effectiveUsername,
    hostPage,
    resolveFieldForRow,
  ]);

  const fieldsByName = useMemo(() => {
    const map = new Map<string, DerivedField>();
    for (const f of fields) map.set(f.name, f);
    return map;
  }, [fields]);

  const filteredAndSortedRows = useMemo(() => {
    if (serverPagedRows) return serverPagedRows;
    const q = debouncedQuery.trim().toLowerCase();
    const filtered = viewFilteredRows.filter((r) => {
      if (activeFilterVal && primarySelectField) {
        const val = String(r.props?.[primarySelectField.name] ?? "").trim();
        if (primarySelectField.fieldType === "multiselect") {
          const tokens = val
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean);
          if (!tokens.includes(activeFilterVal)) return false;
        } else if (val !== activeFilterVal) {
          return false;
        }
      }
      if (!q) return true;
      if ((r.title || "").toLowerCase().includes(q)) return true;
      for (const [k, v] of Object.entries(r.props ?? {})) {
        if (isInternalPropKey(k)) continue;
        if (String(v ?? "").toLowerCase().includes(q)) return true;
      }
      return false;
    });

    if (sortRules.length === 0) return filtered;

    // Precompute computed formula/rollup sort values once per row per sorted computed column
    const computedCache = new Map<string, Map<number, string | number | undefined>>();
    for (const rule of sortRules) {
      if (rule.field === "__title__" || rule.field === "__updated__") continue;
      const fd = fieldsByName.get(rule.field);
      if (fd?.computed && !computedCache.has(rule.field)) {
        const perRow = new Map<number, string | number | undefined>();
        for (const r of filtered) {
          const res = getComputedResult(r, fd);
          if (!res) perRow.set(r.id, undefined);
          else if (typeof res.numeric === "number" && Number.isFinite(res.numeric)) {
            perRow.set(r.id, res.numeric);
          } else {
            perRow.set(r.id, res.display);
          }
        }
        computedCache.set(rule.field, perRow);
      }
    }

    type PrecomputedSortKey =
      | { kind: "empty" }
      | { kind: "num"; num: number }
      | { kind: "str"; str: string }
      | { kind: "iso"; str: string };

    const readSortVal = (node: TrackrNode, field: string): PropValue | undefined => {
      const cached = computedCache.get(field);
      if (cached) return cached.get(node.id);
      const resolved = resolveFieldForRow(node, field);
      if (resolved !== undefined) return resolved.raw;
      return node.props?.[field];
    };

    // O(N) Schwartzian transform: precompute normalized sort keys once per row before O(N log N) sort
    const ruleKinds = sortRules.map((rule) => ({
      field: rule.field,
      dirMul: rule.dir === "asc" ? 1 : -1,
      isNumberField: fieldsByName.get(rule.field)?.kind === "number",
    }));

    const decorated = filtered.map((node) => {
      const keys: PrecomputedSortKey[] = new Array(ruleKinds.length);
      for (let i = 0; i < ruleKinds.length; i++) {
        const rk = ruleKinds[i];
        if (rk.field === "__title__") {
          keys[i] = { kind: "str", str: node.title || "" };
        } else if (rk.field === "__updated__") {
          keys[i] = { kind: "iso", str: node.updated_at || "" };
        } else {
          const val = readSortVal(node, rk.field);
          if (val === undefined || val === null || val === "") {
            keys[i] = { kind: "empty" };
          } else if (typeof val === "number") {
            keys[i] = { kind: "num", num: val };
          } else if (rk.isNumberField) {
            const rawStr = String(val);
            const parsedNum = Number(rawStr.replace(/[$€£¥,%\s]/g, ""));
            keys[i] = Number.isFinite(parsedNum)
              ? { kind: "num", num: parsedNum }
              : { kind: "str", str: rawStr };
          } else {
            keys[i] = { kind: "str", str: stripWikilinkBrackets(String(val)) };
          }
        }
      }
      return { node, keys };
    });

    decorated.sort((a, b) => {
      for (let i = 0; i < ruleKinds.length; i++) {
        const ak = a.keys[i];
        const bk = b.keys[i];
        let cmp = 0;
        if (ak.kind === "empty" && bk.kind === "empty") {
          cmp = 0;
        } else if (ak.kind === "empty") {
          return 1;
        } else if (bk.kind === "empty") {
          return -1;
        } else if (ak.kind === "iso" && bk.kind === "iso") {
          cmp = ak.str < bk.str ? -1 : ak.str > bk.str ? 1 : 0;
        } else if (ak.kind === "num" && bk.kind === "num") {
          cmp = ak.num - bk.num;
        } else {
          const as = ak.kind === "num" ? String(ak.num) : ak.str;
          const bs = bk.kind === "num" ? String(bk.num) : bk.str;
          cmp = compareNaturalStrings(as, bs);
        }
        if (cmp !== 0) return cmp * ruleKinds[i].dirMul;
      }
      return 0;
    });

    return decorated.map((d) => d.node);
  }, [
    serverPagedRows,
    viewFilteredRows,
    debouncedQuery,
    activeFilterVal,
    primarySelectField,
    sortRules,
    fieldsByName,
    effectiveAllNodes,
    formsByModel,
    effectiveUsername,
    resolveFieldForRow,
  ]);

  // Board groups (with groupByDateBucket support for date fields) — gated to board view only
  const boardDateBucket = effectiveDateGroupBucket(activeSavedView);
  const boardGroups = useMemo(() => {
    if (viewMode !== "board") return [];
    if (!boardGroupField) {
      return [{ key: "__all__", label: "All Items", items: filteredAndSortedRows }];
    }
    const isDateGroup = boardGroupField.kind === "date" || boardGroupField.fieldType === "date";
    const bucketKeyFor = (rawVal: string): string => {
      if (!isDateGroup || !rawVal) return rawVal;
      const iso = extractIsoDate(rawVal);
      if (!iso) return rawVal;
      if (boardDateBucket === "day") return iso;
      if (boardDateBucket === "month") return iso.slice(0, 7);
      if (boardDateBucket === "week") {
        const [y, m, d] = iso.split("-").map(Number);
        const dt = new Date(y, m - 1, d);
        const start = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - dt.getDay());
        return `Week of ${toIso(start.getFullYear(), start.getMonth(), start.getDate())}`;
      }
      return iso;
    };
    const buckets = new Map<string, TrackrNode[]>();
    if (!isDateGroup) {
      for (const c of boardChoices) buckets.set(c, []);
    }
    const unassigned: TrackrNode[] = [];
    for (const r of filteredAndSortedRows) {
      const rawVal = readGroupFieldValue(r, boardGroupField.name, boardGroupField);
      const val = bucketKeyFor(rawVal);
      if (!val) {
        unassigned.push(r);
      } else {
        const arr = buckets.get(val) ?? [];
        arr.push(r);
        buckets.set(val, arr);
      }
    }
    const groups: Array<{ key: string; label: string; items: TrackrNode[] }> = [];
    for (const [k, items] of buckets.entries()) {
      groups.push({ key: k, label: k, items });
    }
    if (isDateGroup) {
      groups.sort((a, b) => compareNaturalStrings(a.key, b.key));
    }
    if (unassigned.length > 0) {
      groups.push({ key: "__none__", label: "Unassigned", items: unassigned });
    }
    return groups;
  }, [viewMode, filteredAndSortedRows, boardGroupField, boardChoices, boardDateBucket, readGroupFieldValue]);

  const currentBoardKey =
    activeBoardTab && boardGroups.some((g) => g.key === activeBoardTab)
      ? activeBoardTab
      : boardGroups[0]?.key ?? "";
  const activeBoardGroup =
    boardGroups.find((g) => g.key === currentBoardKey) ?? boardGroups[0];

  const boardGroupsRef = useRef(boardGroups);
  boardGroupsRef.current = boardGroups;
  const activeBoardKeyRef = useRef(activeBoardGroup?.key ?? "");
  activeBoardKeyRef.current = activeBoardGroup?.key ?? "";
  const boardSwipeResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => false,
      onMoveShouldSetPanResponder: (_evt, g) =>
        boardGroupsRef.current.length > 1 &&
        Math.abs(g.dx) > 16 &&
        Math.abs(g.dx) > Math.abs(g.dy) * 1.8,
      onPanResponderRelease: (_evt, g) => {
        if (Math.abs(g.dx) > 56 && Math.abs(g.dx) > Math.abs(g.dy) * 1.8) {
          const groups = boardGroupsRef.current;
          if (groups.length <= 1) return;
          const curIdx = Math.max(
            0,
            groups.findIndex((grp) => grp.key === activeBoardKeyRef.current),
          );
          const nextIdx = curIdx + (g.dx < 0 ? 1 : -1);
          if (nextIdx >= 0 && nextIdx < groups.length) {
            void Haptics.selectionAsync();
            setActiveBoardTab(groups[nextIdx].key);
          }
        }
      },
    }),
  ).current;

  const calendarSpan: "month" | "week" | "day" =
    activeSavedView?.calendarSpan === "week" || activeSavedView?.calendarSpan === "day"
      ? activeSavedView.calendarSpan
      : "month";

  const calendarWeeks = useMemo(() => {
    if (viewMode !== "calendar") return [];
    const firstDay = new Date(calYear, calMonth, 1);
    const startDow = firstDay.getDay();
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    const totalCells = Math.ceil((startDow + daysInMonth) / 7) * 7;
    const cells: Array<{ iso: string; day: number; inMonth: boolean }> = [];
    for (let i = 0; i < totalCells; i++) {
      const dt = new Date(calYear, calMonth, 1 - startDow + i);
      cells.push({
        iso: toIso(dt.getFullYear(), dt.getMonth(), dt.getDate()),
        day: dt.getDate(),
        inMonth: dt.getMonth() === calMonth,
      });
    }
    const weeks: Array<typeof cells> = [];
    for (let i = 0; i < cells.length; i += 7) {
      weeks.push(cells.slice(i, i + 7));
    }
    return weeks;
  }, [viewMode, calYear, calMonth]);

  const visibleCalendarWeeks = useMemo(() => {
    if (viewMode !== "calendar") return [];
    if (calendarSpan === "month") return calendarWeeks;
    if (calendarSpan === "day") return [];
    const matched = calendarWeeks.find((w) => w.some((c) => c.iso === selectedIso));
    if (matched) return [matched];
    // Build the 7-day Sun-Sat week around selectedIso
    const parts = selectedIso.split("-").map(Number);
    const dt =
      parts.length === 3 && !parts.some(Number.isNaN)
        ? new Date(parts[0], parts[1] - 1, parts[2])
        : new Date();
    const dow = dt.getDay();
    const cells: Array<{ iso: string; day: number; inMonth: boolean }> = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - dow + i);
      cells.push({
        iso: toIso(d.getFullYear(), d.getMonth(), d.getDate()),
        day: d.getDate(),
        inMonth: d.getMonth() === dt.getMonth(),
      });
    }
    return [cells];
  }, [viewMode, calendarSpan, calendarWeeks, selectedIso]);

  // Calendar items by date: expands multi-day start..end ranges across all covered days + full 6-rule recurrence (gated to calendar view)
  const { itemsByDate, spanByNodeId, spanByDayAndNode } = useMemo(() => {
    const map = new Map<string, TrackrNode[]>();
    const spanMap = new Map<number, DateSpan>();
    const daySpanMap = new Map<string, DateSpan>();
    if (viewMode !== "calendar") {
      return {
        itemsByDate: map,
        spanByNodeId: spanMap,
        spanByDayAndNode: daySpanMap,
      };
    }

    const addDate = (iso: string, r: TrackrNode, instSpan?: DateSpan) => {
      const arr = map.get(iso) ?? [];
      if (!arr.some((x) => x.id === r.id)) arr.push(r);
      map.set(iso, arr);
      if (instSpan) {
        daySpanMap.set(`${iso}:${r.id}`, instSpan);
      }
    };

    const gridStartIso = calendarWeeks[0]?.[0]?.iso ?? toIso(calYear, calMonth, 1);
    const lastWeek = calendarWeeks[calendarWeeks.length - 1];
    const gridEndIso = lastWeek?.[lastWeek.length - 1]?.iso ?? toIso(calYear, calMonth + 1, 0);
    const visStartIso = visibleCalendarWeeks[0]?.[0]?.iso ?? gridStartIso;
    const lastVisWeek = visibleCalendarWeeks[visibleCalendarWeeks.length - 1];
    const visEndIso = lastVisWeek?.[lastVisWeek.length - 1]?.iso ?? gridEndIso;
    const windowStartIso = [gridStartIso, visStartIso, selectedIso].reduce((a, b) => (a < b ? a : b));
    const windowEndIso = [gridEndIso, visEndIso, selectedIso].reduce((a, b) => (a > b ? a : b));

    for (const r of filteredAndSortedRows) {
      const baseSpan = extractNodeDateSpan(r, primaryDateField, calendarEndDateField);
      if (!baseSpan) continue;
      spanMap.set(r.id, baseSpan);

      const instances = expandRecurringCalendarInstances(r, windowStartIso, windowEndIso, {
        dateField: primaryDateField,
        endDateField: calendarEndDateField,
      });
      for (const inst of instances) {
        const instSpan: DateSpan = { start: inst.start, end: inst.end };
        if (inst.end && inst.end > inst.start) {
          for (const dayIso of expandSpanDays(inst.start, inst.end, windowStartIso, windowEndIso)) {
            addDate(dayIso, r, instSpan);
          }
        } else {
          addDate(inst.start, r, instSpan);
        }
      }
    }
    return {
      itemsByDate: map,
      spanByNodeId: spanMap,
      spanByDayAndNode: daySpanMap,
    };
  }, [viewMode, filteredAndSortedRows, primaryDateField, calendarEndDateField, calendarWeeks, visibleCalendarWeeks, calYear, calMonth, selectedIso]);

  const selectedDayItems = itemsByDate.get(selectedIso) ?? [];

  const activeStatusLabels = useMemo(
    () =>
      activeCollectionLabels(collectionLabels, filteredAndSortedRows, {
        allNodes: effectiveAllNodes,
        nodesById,
        modelForm,
        formsByModel,
        relationFields: relationFieldSet,
        collectionNameByNodeId,
        currentUsername: effectiveUsername,
        resolveFieldValue: resolveFieldForRow,
      }),
    [
      collectionLabels,
      filteredAndSortedRows,
      effectiveAllNodes,
      nodesById,
      modelForm,
      formsByModel,
      relationFieldSet,
      collectionNameByNodeId,
      effectiveUsername,
      resolveFieldForRow,
    ],
  );

  const selectedRows = useMemo(() => {
    if (selectedRowIdSet.size === 0) return [];
    return filteredAndSortedRows.filter((r) => selectedRowIdSet.has(r.id));
  }, [filteredAndSortedRows, selectedRowIdSet]);

  const editableSelectedRows = useMemo(
    () => selectedRows.filter((r) => canEditNodeRow(r)),
    [selectedRows, isViewer, containerPolicy, isVaultOwner, effectiveUsername],
  );
  const lockedSelectedCount = selectedRows.length - editableSelectedRows.length;

  const bulkAutomationEntries = useMemo(() => {
    if (selectedRows.length === 0 || accessiblePageAutomations.length === 0) return [];
    return accessiblePageAutomations
      .map((auto) => {
        const matchingIds = selectedRows
          .filter((r) => automationMatchesRow(auto, r))
          .map((r) => r.id);
        return { auto, matchingIds };
      })
      .filter((entry) => entry.matchingIds.length > 0);
  }, [selectedRows, accessiblePageAutomations, allNodes, rows, effectiveUsername]);

  const numericFieldNames = useMemo(
    () =>
      fields
        .filter((f) => f.kind === "number" || /hour|hrs|time|cost|price|amount|budget|total/i.test(f.name))
        .map((f) => f.name),
    [fields],
  );

  const calendarSummaryCol = activeSavedView?.calendarSummaryCol || numericFieldNames[0] || "";
  const calendarSummaryAgg: "sum" | "avg" | "count" | "min" | "max" =
    activeSavedView?.calendarSummaryAgg || "sum";

  const calendarPeriodRows = useMemo(() => {
    if (viewMode !== "calendar") return [];
    if (calendarSpan === "day") return selectedDayItems;
    const isos = new Set<string>();
    if (calendarSpan === "week") {
      for (const w of visibleCalendarWeeks) for (const c of w) isos.add(c.iso);
    } else {
      for (const w of calendarWeeks) for (const c of w) if (c.inMonth) isos.add(c.iso);
    }
    const seenIds = new Set<number>();
    const out: TrackrNode[] = [];
    for (const iso of isos) {
      const list = itemsByDate.get(iso);
      if (!list) continue;
      for (const item of list) {
        if (!seenIds.has(item.id)) {
          seenIds.add(item.id);
          out.push(item);
        }
      }
    }
    return out;
  }, [viewMode, calendarSpan, selectedDayItems, visibleCalendarWeeks, calendarWeeks, itemsByDate]);

  const calendarPeriodSummary = useMemo(() => {
    if (viewMode !== "calendar" || !calendarSummaryCol) return null;
    if (calendarSummaryAgg === "count") {
      return `${calendarPeriodRows.length}`;
    }
    const nums: number[] = [];
    for (const r of calendarPeriodRows) {
      const resolved = resolveFieldForRow(r, calendarSummaryCol);
      const raw = resolved !== undefined ? resolved.raw : r.props?.[calendarSummaryCol];
      const txt = raw !== undefined && raw !== null ? String(raw) : "";
      const v = parseSummaryNumber(txt);
      if (Number.isFinite(v)) nums.push(v);
    }
    if (nums.length === 0) return "0";
    let res = 0;
    if (calendarSummaryAgg === "sum") res = nums.reduce((a, b) => a + b, 0);
    else if (calendarSummaryAgg === "avg") res = nums.reduce((a, b) => a + b, 0) / nums.length;
    else if (calendarSummaryAgg === "min") res = Math.min(...nums);
    else if (calendarSummaryAgg === "max") res = Math.max(...nums);
    return Number.isInteger(res) ? String(res) : res.toFixed(2).replace(/\.?0+$/, "");
  }, [viewMode, calendarSummaryCol, calendarSummaryAgg, calendarPeriodRows, resolveFieldForRow]);

  const shiftCalendarPeriod = (delta: number) => {
    void Haptics.selectionAsync();
    if (calendarSpan === "month") {
      const dt = new Date(calYear, calMonth + delta, 1);
      setCalYear(dt.getFullYear());
      setCalMonth(dt.getMonth());
      return;
    }
    const parts = selectedIso.split("-").map(Number);
    const base =
      parts.length === 3 && !parts.some(Number.isNaN)
        ? new Date(parts[0], parts[1] - 1, parts[2])
        : new Date();
    const stepDays = calendarSpan === "week" ? delta * 7 : delta;
    const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + stepDays);
    setCalYear(next.getFullYear());
    setCalMonth(next.getMonth());
    setSelectedIso(toIso(next.getFullYear(), next.getMonth(), next.getDate()));
  };

  const toggleDone = (node: TrackrNode) => {
    if (!primaryCheckboxField) return;
    const cur = parseCheckboxValue(node.props?.[primaryCheckboxField]);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    safeUpdateRowProps(node, { [primaryCheckboxField]: !cur });
  };

  const openStatusPicker = (node: TrackrNode, field: DerivedField) => {
    if (field.computed) return;
    if (!canEditNodeRow(node)) {
      Alert.alert("Read-only item", "You do not have permission to edit this item.");
      return;
    }
    void Haptics.selectionAsync();
    setStatusOptionQuery("");
    setStatusPickerRow({ row: node, field });
  };

  const cycleStatus = (node: TrackrNode) => {
    if (!primarySelectField || statusChoices.length === 0) return;
    const current = String(node.props?.[primarySelectField.name] ?? "").trim();
    const idx = statusChoices.indexOf(current);
    const next = statusChoices[(idx + 1) % statusChoices.length];
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    safeUpdateRowProps(node, { [primarySelectField.name]: next });
  };

  const extActiveView = activeSavedView as ExtendedSavedBaseView | null;

  const orderedFields = useMemo(() => {
    const order = extActiveView?.colOrder ?? [];
    if (order.length === 0) return fields;
    return [
      ...order
        .map((name) => fields.find((f) => f.name === name))
        .filter((f): f is DerivedField => Boolean(f)),
      ...fields.filter((f) => !order.includes(f.name)),
    ];
  }, [fields, extActiveView?.colOrder]);

  const hiddenColsSet = useMemo(
    () => new Set(extActiveView?.hiddenCols ?? []),
    [extActiveView?.hiddenCols],
  );

  const hasVisibleListPillFields = useMemo(
    () => orderedFields.some((f) => f.name !== primaryCheckboxField && !hiddenColsSet.has(f.name)),
    [orderedFields, primaryCheckboxField, hiddenColsSet],
  );

  const getRowPills = (node: TrackrNode, limit = 3) => {
    const entries: Array<{
      key: string;
      val: string;
      displayVal: string;
      field: DerivedField;
      linkedNode?: TrackrNode;
    }> = [];
    for (const f of orderedFields) {
      if (f.name === primaryCheckboxField) continue;
      if (hiddenColsSet.has(f.name)) continue;
      const raw = getCellValue(node, f);
      if (raw === undefined || raw === null || raw === "") continue;
      if (f.fieldType === "relation") {
        const targets = resolveRelationTargets(raw);
        if (targets.length === 0) continue;
        const label = targets.map((t) => t.label).join(", ");
        entries.push({
          key: f.name,
          val: label,
          displayVal: label,
          field: f,
          linkedNode: targets.length === 1 ? targets[0].node : undefined,
        });
      } else {
        const val = typeof raw === "boolean" ? (raw ? f.name : "") : String(raw);
        if (!val) continue;
        const linkedNode = resolveWikilinkNode(val);
        const stripped = stripWikilinkBrackets(val);
        entries.push({
          key: f.name,
          val,
          displayVal: linkedNode ? `${stripped} ↗` : stripped,
          field: f,
          linkedNode,
        });
      }
      if (entries.length >= limit) break;
    }
    return entries;
  };

  const visibleTableCols = useMemo(() => {
    return orderedFields.filter((f) => !hiddenColsSet.has(f.name));
  }, [orderedFields, hiddenColsSet]);

  // PERF-06: Cap initial rendered rows for embedded (non-FlatList) collections
  // so large vaults never render unbounded rows inside a ScrollView; expand incrementally via "Load more".
  const basePageSize = defaultCollectionPageSize(viewMode, compact, extActiveView?.pageLimit);

  useEffect(() => {
    setRenderedRowLimit(basePageSize);
  }, [basePageSize, block?.id, extActiveView?.id, viewMode]);

  useEffect(() => {
    setBoardRowLimit(basePageSize);
  }, [basePageSize, block?.id, extActiveView?.id, activeBoardGroup?.key]);

  useEffect(() => {
    const primarySort = sortRules[0] ?? null;
    const rawSortField = primarySort?.field || "";
    const serverSortField =
      rawSortField === "__title__"
        ? "title"
        : rawSortField === "__updated__"
          ? "updated_at"
          : rawSortField;
    const sortSpec = serverSortField
      ? fieldsByName.get(serverSortField.toLowerCase())
      : undefined;
    const hasUnsupportedSort =
      sortRules.length > 1 ||
      rawSortField === "manual" ||
      Boolean(
        sortSpec &&
          (sortSpec.fieldType === "formula" || sortSpec.fieldType === "rollup"),
      );
    const isLocalVault = isLocalServer(server);
    const hasGroupBy = Boolean((activeSavedView?.groupBy || "").trim());

    const canServerQuery =
      Boolean(server && workspaceId && workspaceId > 0 && block && block.id > 0) &&
      !isLocalVault &&
      !hasGroupBy &&
      rows.length >= 200 &&
      renderedRowLimit <= 1000 &&
      (viewMode === "table" || viewMode === "list" || viewMode === "cards" || viewMode === "feed") &&
      !activeFilterVal &&
      !hasUnsupportedSort &&
      !(extActiveView?.filterScript && extActiveView.filterScript.trim().length > 0);

    if (!canServerQuery || !server || !workspaceId || !block) {
      serverQuerySeqRef.current += 1;
      setServerPagedRows(null);
      setServerHasMore(false);
      return;
    }

    const filters = (extActiveView?.filters ?? []).filter((f) => !f.disabled);
    if (filters.some((f) => typeof f.value === "string" && f.value.includes("{{"))) {
      serverQuerySeqRef.current += 1;
      setServerPagedRows(null);
      setServerHasMore(false);
      return;
    }

    const seq = ++serverQuerySeqRef.current;
    const controller = new AbortController();
    void trackrApi
      .queryCollectionBlock(
        server,
        workspaceId,
        block.id,
        {
          filters: filters.map((f) => ({
            field: f.field,
            op: f.op,
            value: f.value,
            join: f.join,
            disabled: f.disabled,
          })),
          search: debouncedQuery.trim() || undefined,
          sort_field: serverSortField || undefined,
          sort_desc: primarySort ? primarySort.dir === "desc" : false,
          offset: 0,
          limit: renderedRowLimit,
          omit_body: true,
        },
        { signal: controller.signal },
      )
      .then((res) => {
        if (seq !== serverQuerySeqRef.current) return;
        setServerPagedRows(res.nodes ?? []);
        setServerHasMore(Boolean(res.has_more));
      })
      .catch(() => {
        if (seq !== serverQuerySeqRef.current || controller.signal.aborted) return;
        setServerPagedRows(null);
        setServerHasMore(false);
      });

    return () => {
      serverQuerySeqRef.current += 1;
      controller.abort();
    };
  }, [
    server,
    workspaceId,
    block,
    rows.length,
    viewMode,
    activeFilterVal,
    activeSavedView?.groupBy,
    extActiveView,
    sortRules,
    fieldsByName,
    debouncedQuery,
    renderedRowLimit,
  ]);

  const handleLoadNextPage = useCallback(() => {
    if (serverPagedRows !== null) {
      if (!serverHasMore || renderedRowLimit >= 1000) return;
      setRenderedRowLimit((prev) => Math.min(1000, prev + basePageSize));
      return;
    }
    if (renderedRowLimit < filteredAndSortedRows.length) {
      setRenderedRowLimit((prev) => prev + basePageSize);
    }
  }, [serverPagedRows, serverHasMore, renderedRowLimit, basePageSize, filteredAndSortedRows.length]);

  const displayedRows = useMemo(() => {
    if (serverPagedRows) {
      const localMap = new Map(rows.map((r) => [r.id, r]));
      const merged = serverPagedRows.map((sn) => {
        const local = localMap.get(sn.id);
        if (!local) return sn;
        if (local.updated_at > sn.updated_at) return local;
        if (sn.body_omitted && !local.body_omitted && local.updated_at === sn.updated_at) {
          return { ...sn, body_md: local.body_md, body_omitted: false };
        }
        return sn;
      });
      // Preserve offline-created temp rows (negative IDs) so they never disappear under server pagination.
      const tempRows = rows.filter((r) => r.id < 0);
      return tempRows.length > 0 ? [...tempRows, ...merged] : merged;
    }
    return filteredAndSortedRows.length > renderedRowLimit
      ? filteredAndSortedRows.slice(0, renderedRowLimit)
      : filteredAndSortedRows;
  }, [serverPagedRows, rows, filteredAndSortedRows, renderedRowLimit]);

  const activeBoardItems = activeBoardGroup?.items ?? [];
  const displayedBoardItems = useMemo(
    () =>
      activeBoardItems.length > boardRowLimit
        ? activeBoardItems.slice(0, boardRowLimit)
        : activeBoardItems,
    [activeBoardItems, boardRowLimit],
  );

  const triggerBatchHydration = useCallback(
    (rowsToCheck: TrackrNode[]) => {
      if (!onEnsureNodeBodies && !onEnsureNodeBody) return;
      const ids = selectHydrationTargets(rowsToCheck, MAX_COLLECTION_HYDRATION_BATCH);
      if (ids.length === 0) return;
      if (onEnsureNodeBodies) {
        onEnsureNodeBodies(ids);
      } else if (onEnsureNodeBody) {
        for (const id of ids) onEnsureNodeBody(id);
      }
    },
    [onEnsureNodeBodies, onEnsureNodeBody],
  );

  const triggerBatchHydrationRef = useRef(triggerBatchHydration);
  triggerBatchHydrationRef.current = triggerBatchHydration;

  const viewabilityConfigRef = useRef({ itemVisiblePercentThreshold: 10 });
  const onViewableNodeItemsChangedRef = useRef(
    ({ viewableItems }: { viewableItems: Array<{ item: TrackrNode }> }) => {
      const visibleNodes: TrackrNode[] = [];
      for (const token of viewableItems) {
        if (token.item) visibleNodes.push(token.item);
      }
      if (visibleNodes.length > 0) {
        triggerBatchHydrationRef.current(visibleNodes);
      }
    },
  );
  const onViewableCardFlatItemsChangedRef = useRef(
    ({
      viewableItems,
    }: {
      viewableItems: Array<{ item: { kind: "group"; group: unknown } | { kind: "card"; node: TrackrNode } }>;
    }) => {
      const visibleNodes: TrackrNode[] = [];
      for (const token of viewableItems) {
        if (token.item && token.item.kind === "card") {
          visibleNodes.push(token.item.node);
        }
      }
      if (visibleNodes.length > 0) {
        triggerBatchHydrationRef.current(visibleNodes);
      }
    },
  );

  // Hydrate visible omitted bodies in Feed, Cards, and Board views in bounded batches (<=20).
  useEffect(() => {
    if (!onEnsureNodeBodies && !onEnsureNodeBody) return;
    if (viewMode !== "feed" && viewMode !== "cards" && viewMode !== "board") return;
    const targets = viewMode === "board" ? displayedBoardItems : displayedRows;
    triggerBatchHydration(targets);
  }, [viewMode, displayedRows, displayedBoardItems, onEnsureNodeBodies, onEnsureNodeBody, triggerBatchHydration]);

  // Non-board groupBy sections for List / Cards / Table: group ALL filteredAndSortedRows BEFORE pagination
  // so group counts & group summaries stay 100% accurate, then project visibleItems capped by renderedRowLimit.
  const explicitGroupFieldName = (activeSavedView?.groupBy || "").trim();
  const explicitGroups = useMemo(() => {
    if (!explicitGroupFieldName) return null;
    const gField = fieldsByName.get(explicitGroupFieldName);
    const isDateGroup = gField?.kind === "date" || gField?.fieldType === "date";
    const bucketKeyFor = (rawVal: string): string => {
      if (!isDateGroup || !rawVal) return rawVal;
      const iso = extractIsoDate(rawVal);
      if (!iso) return rawVal;
      if (boardDateBucket === "day") return iso;
      if (boardDateBucket === "month") return iso.slice(0, 7);
      if (boardDateBucket === "week") {
        const [y, m, d] = iso.split("-").map(Number);
        const dt = new Date(y, m - 1, d);
        const start = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() - dt.getDay());
        return `Week of ${toIso(start.getFullYear(), start.getMonth(), start.getDate())}`;
      }
      return iso;
    };
    const buckets = new Map<string, TrackrNode[]>();
    if (!isDateGroup && gField?.choices?.length) {
      for (const c of gField.choices) buckets.set(c, []);
    }
    const unassigned: TrackrNode[] = [];
    for (const r of filteredAndSortedRows) {
      const rawVal = readGroupFieldValue(r, explicitGroupFieldName, gField);
      const val = bucketKeyFor(rawVal);
      if (!val) {
        unassigned.push(r);
      } else {
        const arr = buckets.get(val) ?? [];
        arr.push(r);
        buckets.set(val, arr);
      }
    }
    const rawGroups: Array<{ key: string; label: string; items: TrackrNode[] }> = [];
    for (const [k, items] of buckets.entries()) {
      if (items.length === 0) continue;
      rawGroups.push({ key: k, label: stripWikilinkBrackets(k) || k, items });
    }
    if (isDateGroup) {
      rawGroups.sort((a, b) => a.key.localeCompare(b.key));
    }
    if (unassigned.length > 0) {
      rawGroups.push({ key: "__none__", label: "Unassigned", items: unassigned });
    }
    let remaining = renderedRowLimit;
    return rawGroups.map((g) => {
      const isClosed = Boolean(collapsedGroups[g.key]);
      if (isClosed) {
        return { ...g, visibleItems: [] as TrackrNode[] };
      }
      const take = Math.max(0, Math.min(g.items.length, remaining));
      remaining = Math.max(0, remaining - take);
      return { ...g, visibleItems: g.items.slice(0, take) };
    });
  }, [
    explicitGroupFieldName,
    fieldsByName,
    filteredAndSortedRows,
    boardDateBucket,
    readGroupFieldValue,
    renderedRowLimit,
    collapsedGroups,
  ]);

  // MOB-PERF-05: Memoized per-row highlight styles & column summaries
  const highlightStyleById = useMemo(() => {
    const map = new Map<
      number,
      { backgroundColor: string; borderLeftColor: string; borderLeftWidth: number }
    >();
    const rules = extActiveView?.highlightRules;
    if (!rules || rules.length === 0) return map;
    const isLight = theme.mode === "light";
    for (const node of displayedRows) {
      const color = evaluateHighlightRules(node, rules, {
        allNodes: effectiveAllNodes,
        nodesById,
        modelForm,
        formsByModel,
        relationFields: relationFieldSet,
        collectionNameByNodeId,
        currentUsername: effectiveUsername,
        resolveFieldValue: resolveFieldForRow,
      });
      if (!color) continue;
      const meta = HIGHLIGHT_COLOR_META[color];
      if (!meta) continue;
      map.set(node.id, {
        backgroundColor: isLight ? meta.lightBg : meta.darkBg,
        borderLeftColor: isLight ? meta.lightBorder : meta.darkBorder,
        borderLeftWidth: 3,
      });
    }
    return map;
  }, [
    displayedRows,
    extActiveView?.highlightRules,
    effectiveAllNodes,
    nodesById,
    modelForm,
    formsByModel,
    relationFieldSet,
    collectionNameByNodeId,
    effectiveUsername,
    resolveFieldForRow,
    theme.mode,
  ]);

  const highlightStyleFor = (node: TrackrNode) => highlightStyleById.get(node.id) ?? null;

  const summaryCellResolver = useCallback(
    (row: TrackrNode, colName: string): PropValue | string | null | undefined => {
      const f = fieldsByName.get(colName);
      if (f) {
        const raw = getCellValue(row, f);
        if (f.fieldType === "relation") {
          const targets = resolveRelationTargets(raw);
          return targets.map((t) => t.label).join(", ");
        }
        return raw;
      }
      if (colName === "title") return row.title;
      if (colName === "updated_at") return row.updated_at;
      return row.props?.[colName];
    },
    [fieldsByName, getCellValue, nodesById],
  );

  const summaryByCol = useMemo(() => {
    const map: Record<string, string> = {};
    const specs = extActiveView?.colSummaries;
    if (!specs) return map;
    for (const col of visibleTableCols) {
      const agg = specs[col.name] as MobileColSummaryAgg | undefined;
      if (agg && agg !== "none") {
        map[col.name] = computeMobileColSummary(
          filteredAndSortedRows,
          col.name,
          agg,
          summaryCellResolver,
        );
      }
    }
    return map;
  }, [extActiveView?.colSummaries, visibleTableCols, filteredAndSortedRows, summaryCellResolver]);

  const activeSubItemField = (extActiveView?.tableSubItemField || "").trim();

  type SubRowFlatItem =
    | { kind: "group"; group: NonNullable<typeof explicitGroups>[number] }
    | { kind: "row"; entry: MobileSubItemRow };
  type CardFlatItem =
    | { kind: "group"; group: NonNullable<typeof explicitGroups>[number] }
    | { kind: "card"; node: TrackrNode };

  const listFlatItems = useMemo<SubRowFlatItem[]>(() => {
    if (!primaryScroll || viewMode !== "list") return [];
    const out: SubRowFlatItem[] = [];
    if (explicitGroups && explicitGroups.length > 0) {
      for (const g of explicitGroups) {
        out.push({ kind: "group", group: g });
        if (!collapsedGroups[g.key]) {
          for (const entry of buildMobileSubItemTree(
            g.items,
            activeSubItemField,
            expandedSubParents,
          )) {
            out.push({ kind: "row", entry });
          }
        }
      }
    } else {
      for (const entry of buildMobileSubItemTree(
        displayedRows,
        activeSubItemField,
        expandedSubParents,
      )) {
        out.push({ kind: "row", entry });
      }
    }
    return out;
  }, [
    primaryScroll,
    viewMode,
    explicitGroups,
    collapsedGroups,
    activeSubItemField,
    expandedSubParents,
    displayedRows,
  ]);

  const tableFlatItems = useMemo<SubRowFlatItem[]>(() => {
    if (!primaryScroll || viewMode !== "table") return [];
    const out: SubRowFlatItem[] = [];
    if (explicitGroups && explicitGroups.length > 0) {
      for (const g of explicitGroups) {
        out.push({ kind: "group", group: g });
        if (!collapsedGroups[g.key]) {
          for (const entry of buildMobileSubItemTree(
            g.items,
            activeSubItemField,
            expandedSubParents,
          )) {
            out.push({ kind: "row", entry });
          }
        }
      }
    } else {
      for (const entry of buildMobileSubItemTree(
        displayedRows,
        activeSubItemField,
        expandedSubParents,
      )) {
        out.push({ kind: "row", entry });
      }
    }
    return out;
  }, [
    primaryScroll,
    viewMode,
    explicitGroups,
    collapsedGroups,
    activeSubItemField,
    expandedSubParents,
    displayedRows,
  ]);

  const cardFlatItems = useMemo<CardFlatItem[]>(() => {
    if (!primaryScroll || viewMode !== "cards") return [];
    const out: CardFlatItem[] = [];
    if (explicitGroups && explicitGroups.length > 0) {
      for (const g of explicitGroups) {
        out.push({ kind: "group", group: g });
        if (!collapsedGroups[g.key]) {
          for (const node of g.items) {
            out.push({ kind: "card", node });
          }
        }
      }
    } else {
      for (const node of displayedRows) {
        out.push({ kind: "card", node });
      }
    }
    return out;
  }, [primaryScroll, viewMode, explicitGroups, collapsedGroups, displayedRows]);

  const computeGroupSummaries = useCallback(
    (groupRows: TrackrNode[]): Array<{ col: string; text: string }> => {
      const specs = extActiveView?.colSummaries;
      if (!specs || groupRows.length === 0) return [];
      const out: Array<{ col: string; text: string }> = [];
      for (const col of visibleTableCols) {
        const agg = specs[col.name] as MobileColSummaryAgg | undefined;
        if (!agg || agg === "none") continue;
        const text = computeMobileColSummary(groupRows, col.name, agg, summaryCellResolver);
        if (text && text !== "—" && text !== "--") out.push({ col: col.name, text });
      }
      return out;
    },
    [extActiveView?.colSummaries, visibleTableCols, summaryCellResolver],
  );

  const hasAnyExpandedSub = useMemo(
    () => displayedRows.some((r) => Boolean(expandedSubParents[r.id])),
    [displayedRows, expandedSubParents],
  );

  const allGroupsCollapsed = useMemo(
    () =>
      Boolean(
        explicitGroups &&
          explicitGroups.length > 0 &&
          explicitGroups.every((g) => Boolean(collapsedGroups[g.key])),
      ),
    [explicitGroups, collapsedGroups],
  );

  const toggleAllGroupsCollapsed = () => {
    if (!explicitGroups || explicitGroups.length === 0) return;
    void Haptics.selectionAsync();
    if (allGroupsCollapsed) {
      setCollapsedGroups({});
    } else {
      const next: Record<string, boolean> = {};
      for (const g of explicitGroups) next[g.key] = true;
      setCollapsedGroups(next);
    }
  };

  const toggleAllSubItemsExpanded = () => {
    void Haptics.selectionAsync();
    if (hasAnyExpandedSub) {
      setExpandedSubParents({});
    } else {
      const next: Record<number, boolean> = {};
      for (const r of displayedRows) next[r.id] = true;
      setExpandedSubParents(next);
    }
  };

  const openAddSubItem = (parentNode: TrackrNode) => {
    void Haptics.selectionAsync();
    setSubItemDraftTitle("");
    setSubItemParent(parentNode);
  };

  const handleSubmitSubItem = () => {
    const parentNode = subItemParent;
    const cleanTitle = subItemDraftTitle.trim();
    if (!parentNode || !cleanTitle || !activeSubItemField) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    setExpandedSubParents((prev) => ({ ...prev, [parentNode.id]: true }));
    const initProps: Record<string, PropValue> = {};
    if (activeSubItemField !== "_parent") {
      initProps[activeSubItemField] = parentNode.id;
    }
    if (explicitGroupFieldName) {
      const grpVal = parentNode.props?.[explicitGroupFieldName];
      if (grpVal !== undefined && grpVal !== null && grpVal !== "") {
        initProps[explicitGroupFieldName] = grpVal;
      }
    }
    setSubItemParent(null);
    setSubItemDraftTitle("");
    if (block) {
      onAddItem(block, initProps, {
        title: cleanTitle,
        ...(activeSubItemField === "_parent" ? { parent_id: parentNode.id } : {}),
      });
    } else {
      onAddItem(null, initProps, {
        title: cleanTitle,
        parent_id: parentNode.id,
      });
    }
  };

  const VIRTUAL_GROUP_FIELDS = useMemo(
    () => new Set(["page", "_source", "collection", "view"]),
    [],
  );

  const canQuickAddInGroup = useMemo(() => {
    if (!explicitGroupFieldName) return false;
    if (VIRTUAL_GROUP_FIELDS.has(explicitGroupFieldName)) return false;
    const gField = fieldsByName.get(explicitGroupFieldName);
    if (gField?.computed) return false;
    const isDateGroup = gField?.kind === "date" || gField?.fieldType === "date";
    if (isDateGroup && (boardDateBucket === "week" || boardDateBucket === "month")) {
      return false;
    }
    return true;
  }, [explicitGroupFieldName, VIRTUAL_GROUP_FIELDS, fieldsByName, boardDateBucket]);

  const canQuickAddInBoardGroup = useMemo(() => {
    if (!boardGroupField) return false;
    if (VIRTUAL_GROUP_FIELDS.has(boardGroupField.name)) return false;
    if (boardGroupField.computed) return false;
    const isDateGroup = boardGroupField.kind === "date" || boardGroupField.fieldType === "date";
    if (isDateGroup && (boardDateBucket === "week" || boardDateBucket === "month")) {
      return false;
    }
    return true;
  }, [boardGroupField, VIRTUAL_GROUP_FIELDS, boardDateBucket]);

  const openGroupQuickAdd = (g: { key: string; label: string; items: TrackrNode[] }) => {
    if (!canQuickAddInGroup || !explicitGroupFieldName || g.key === "__none__") {
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    if (collapsedGroups[g.key]) {
      setCollapsedGroups((prev) => ({ ...prev, [g.key]: false }));
    }
    const raw = g.items[0]?.props?.[explicitGroupFieldName];
    const prefill: PropValue =
      raw !== undefined && raw !== null && raw !== "" ? raw : g.key;
    onAddItem(block, { [explicitGroupFieldName]: prefill });
  };

  const primarySort = sortRules[0] ?? null;
  const baseSortLabel = !primarySort
    ? "Manual"
    : primarySort.field === "__title__"
      ? primarySort.dir === "asc"
        ? "Title A-Z"
        : "Title Z-A"
      : primarySort.field === "__updated__"
        ? primarySort.dir === "desc"
          ? "Updated"
          : "Oldest"
        : `${primarySort.field} (${primarySort.dir})`;
  const sortLabel =
    sortRules.length > 1 ? `${baseSortLabel} +${sortRules.length - 1}` : baseSortLabel;

  const shiftMonth = (delta: number) => {
    void Haptics.selectionAsync();
    const dt = new Date(calYear, calMonth + delta, 1);
    setCalYear(dt.getFullYear());
    setCalMonth(dt.getMonth());
  };

  const jumpToday = () => {
    void Haptics.selectionAsync();
    const now = new Date();
    setCalYear(now.getFullYear());
    setCalMonth(now.getMonth());
    setSelectedIso(today);
  };

  const renderRowActionPills = (node: TrackrNode) => {
    if (!onRunRowAutomation) return null;
    const acts = rowActionsForRow(node);
    if (acts.length === 0) return null;
    return (
      <View style={styles.rowActionsWrap}>
        {acts.map((auto) => {
          const key = `${auto.id}:${node.id}`;
          const running = runningAutomationKey === key;
          return (
            <Pressable
              key={auto.id}
              disabled={running}
              style={({ pressed }) => [
                styles.rowActionPill,
                {
                  backgroundColor: theme.accentBg,
                  borderColor: theme.accentBorder,
                  opacity: pressed ? 0.72 : 1,
                },
              ]}
              onPress={(e) => {
                e.stopPropagation();
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onRunRowAutomation(auto.id, node);
              }}
            >
              {running ? (
                <ActivityIndicator size={11} color={theme.accent} />
              ) : (
                <IconPlay size={10} color={theme.accent} filled />
              )}
              <Text style={[styles.rowActionPillTxt, { color: theme.accent }]} numberOfLines={1}>
                {auto.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
    );
  };

  const renderCard = (node: TrackrNode, showSnippet = true, showBoardMove = false) => {
    const done = primaryCheckboxField
      ? parseCheckboxValue(node.props?.[primaryCheckboxField])
      : false;
    const pills = getRowPills(node, 4);
    const actionsEl = renderRowActionPills(node);
    const canBoardMove =
      showBoardMove &&
      !selectMode &&
      Boolean(boardGroupField) &&
      !boardGroupField!.computed &&
      !VIRTUAL_GROUP_FIELDS.has(boardGroupField!.name) &&
      canEditNodeRow(node);

    const hlStyle = highlightStyleFor(node);
    return (
      <Pressable
        key={node.id}
        style={[
          styles.cardItem,
          {
            backgroundColor:
              selectMode && selectedRowIdSet.has(node.id) ? theme.accentBg : theme.bgCard,
            borderColor:
              selectMode && selectedRowIdSet.has(node.id) ? theme.accentBorder : theme.border,
          },
          hlStyle,
        ]}
        onPress={() => openOrSelectRow(node)}
      >
        <View style={styles.cardTopRow}>
          {selectMode ? (
            <Pressable
              hitSlop={8}
              onPress={() => toggleRowSelected(node.id)}
              style={{ paddingTop: 1 }}
            >
              {selectedRowIdSet.has(node.id) ? (
                <IconCheckSquare size={17} color={theme.accent} />
              ) : (
                <IconSquare size={17} color={theme.textMuted} />
              )}
            </Pressable>
          ) : primaryCheckboxField ? (
            <Pressable hitSlop={8} onPress={() => toggleDone(node)} style={{ paddingTop: 1 }}>
              {done ? (
                <IconCheckSquare size={17} color={theme.ok} />
              ) : (
                <IconSquare size={17} color={theme.textMuted} />
              )}
            </Pressable>
          ) : null}
          <Text
            style={[
              styles.cardTitle,
              {
                color: done ? theme.textMuted : theme.text,
                textDecorationLine: done ? "line-through" : "none",
              },
            ]}
            numberOfLines={2}
          >
            {node.title || "Untitled"}
          </Text>
          {canBoardMove && (
            <Pressable
              hitSlop={6}
              accessibilityLabel={`Move ${node.title || "card"} to another column`}
              style={[
                styles.boardMovePill,
                { backgroundColor: theme.bgElevated, borderColor: theme.border },
              ]}
              onPress={(e) => {
                e.stopPropagation();
                if (!boardGroupField) return;
                openStatusPicker(node, {
                  ...boardGroupField,
                  kind: "select",
                  fieldType:
                    boardGroupField.fieldType === "multiselect" ? "multiselect" : "select",
                  choices: boardChoices,
                });
              }}
            >
              <Text style={[styles.boardMovePillTxt, { color: theme.accent }]}>Move ⇄</Text>
            </Pressable>
          )}
          <Pressable
            hitSlop={8}
            style={styles.rowMoreBtn}
            onPress={() => {
              void Haptics.selectionAsync();
              setActionRow(node);
            }}
          >
            <IconMoreHorizontal size={15} color={theme.textMuted} />
          </Pressable>
        </View>
        {showSnippet ? <CardBodySnippet node={node} color={theme.textMuted} /> : null}
        {pills.length > 0 && (
          <View style={styles.pillWrap}>
            {pills.map((p) => {
              const c = pillColorsForOption(p.val, theme.mode, p.field.choiceColors);
              const isSel = p.field.kind === "select" && !p.field.computed;
              const canOpenLink = Boolean(p.linkedNode);
              const canTap = canOpenLink || (isSel && canEditNodeRow(node));
              return (
                <Pressable
                  key={p.key}
                  disabled={!canTap}
                  onPress={() => {
                    if (p.linkedNode) {
                      void Haptics.selectionAsync();
                      onOpenRow(p.linkedNode);
                    } else if (isSel) {
                      openStatusPicker(node, p.field);
                    }
                  }}
                  style={[styles.pill, { backgroundColor: c.bg, borderColor: c.border }]}
                >
                  <Text style={[styles.pillTxt, { color: c.fg }]} numberOfLines={1}>
                    {isSel ? p.displayVal : `${p.key}: ${p.displayVal}`}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
        {actionsEl}
      </Pressable>
    );
  };

  const ActiveLayoutIcon = viewIconForMode(viewMode);
  const effectiveViews = useMemo<SavedBaseView[]>(() => {
    if (savedViews.length > 0) {
      return savedViews.map((v) =>
        baseActiveSavedView && v.id === baseActiveSavedView.id
          ? { ...v, type: viewMode, ...localViewOverrides }
          : v,
      );
    }
    return [
      {
        id: "default",
        name: VIEW_TABS.find((v) => v.id === viewMode)?.label ?? "Table",
        type: viewMode,
        filters: [],
        sortField: "title",
        sortDir: "asc",
        ...localViewOverrides,
      },
    ];
  }, [savedViews, baseActiveSavedView, viewMode, localViewOverrides]);
  const effectiveViewsRef = useRef<SavedBaseView[]>(effectiveViews);
  effectiveViewsRef.current = effectiveViews;
  const activeViewLabel =
    activeSavedView?.name?.trim() ||
    VIEW_TABS.find((v) => v.id === viewMode)?.label ||
    "Table";
  const isViewLocked = Boolean(activeSavedView?.locked);
  const enabledSavedFilters = useMemo(
    () => (activeSavedView?.filters ?? []).filter((f) => !f.disabled && f.field?.trim()),
    [activeSavedView?.filters],
  );
  const activeFilterBadgeCount =
    enabledSavedFilters.length +
    (activeSavedView?.filterScript?.trim() ? 1 : 0) +
    (extActiveView?.highlightRules?.length ?? 0);
  const hasTableRowActions = Boolean(onRunRowAutomation && rowActionAutomations.length > 0);
  const isExtraViewMode =
    viewMode === "split" ||
    viewMode === "timeline" ||
    viewMode === "chronicle" ||
    viewMode === "atlas" ||
    viewMode === "matrix" ||
    viewMode === "tree" ||
    viewMode === "graph" ||
    viewMode === "heatmap" ||
    viewMode === "lightbox" ||
    viewMode === "tracker" ||
    viewMode === "chart";

  const handleSaveViewsList = (nextViews: SavedBaseView[], nextActiveId: string) => {
    const picked = nextViews.find((v) => v.id === nextActiveId) ?? nextViews[0];
    effectiveViewsRef.current = nextViews;
    savedViewsRef.current = nextViews;
    setOptimisticViews(nextViews);
    if (picked) {
      const switchedView = picked.id !== (baseActiveSavedView?.id ?? "default");
      setActiveSavedViewId(picked.id);
      activeSavedViewIdRef.current = picked.id;
      setViewMode(mapDesktopViewType(picked.type));
      setSortRules(sortsFromSavedView(picked));
      setLocalViewOverrides(picked);
      if (switchedView) {
        setActiveFilterVal(null);
        setActiveBoardTab("");
      }
    }
    if (block && onUpdateBlock && !isViewer) {
      lastRemoteActiveViewRef.current = nextActiveId;
      commitBlockCfg((prev) => ({
        ...prev,
        views_json: JSON.stringify(nextViews),
        active_view: nextActiveId,
      }));
    }
  };

  const persistPatchActiveView = (
    patch: Partial<SavedBaseView>,
    allowWhileLocked = false,
  ) => {
    if (isViewLocked && !allowWhileLocked && !("locked" in patch)) {
      Alert.alert("View locked", "Unlock this view to change filters, sorts, layout, or columns.");
      return;
    }
    setLocalViewOverrides((prev) => ({ ...prev, ...patch }));
    const currentViews = effectiveViewsRef.current;
    const currentSavedViews = savedViewsRef.current;
    const currentActiveId = activeSavedViewIdRef.current ?? baseActiveSavedView?.id ?? null;
    const matchedSaved =
      currentSavedViews.length > 0 && currentActiveId
        ? currentSavedViews.find((v) => v.id === currentActiveId) ?? currentSavedViews[0]
        : baseActiveSavedView;
    if (currentSavedViews.length === 0 || !matchedSaved) {
      const existingFirst = currentViews[0];
      const nextId =
        activeSavedViewIdRef.current ??
        (existingFirst && existingFirst.id !== "default"
          ? existingFirst.id
          : `v_${viewMode}_${Date.now().toString(36)}`);
      const created: SavedBaseView = {
        filters: [],
        sortField: "title",
        sortDir: "asc",
        ...(existingFirst ?? {}),
        id: nextId,
        name: existingFirst?.name ?? (VIEW_TABS.find((v) => v.id === viewMode)?.label ?? viewMode),
        type: viewMode,
        ...localViewOverrides,
        ...patch,
      };
      const nextViews = [created];
      effectiveViewsRef.current = nextViews;
      savedViewsRef.current = nextViews;
      setOptimisticViews(nextViews);
      setActiveSavedViewId(nextId);
      activeSavedViewIdRef.current = nextId;
      if (!block || !onUpdateBlock || isViewer) return;
      lastRemoteActiveViewRef.current = nextId;
      commitBlockCfg((prev) => ({
        ...prev,
        views_json: JSON.stringify(nextViews),
        active_view: nextId,
      }));
      return;
    }
    const activeId = matchedSaved.id;
    const nextViews = currentViews.map((v) =>
      v.id === activeId ? { ...v, type: viewMode, ...patch } : v,
    );
    effectiveViewsRef.current = nextViews;
    savedViewsRef.current = nextViews;
    setOptimisticViews(nextViews);
    if (!block || !onUpdateBlock || isViewer) return;
    lastRemoteActiveViewRef.current = activeId;
    commitBlockCfg((prev) => ({
      ...prev,
      views_json: JSON.stringify(nextViews),
      active_view: activeId,
    }));
  };

  const handleToggleViewLock = () => {
    if (!canMutateConfig) return;
    void Haptics.selectionAsync();
    persistPatchActiveView({ locked: !isViewLocked }, true);
  };

  const sharedModelFieldSet = useMemo(
    () => new Set((modelForm?.fields ?? []).map((f) => f.name)),
    [modelForm],
  );

  const toggleColumnVisibility = (col: string) => {
    if (isViewLocked) {
      Alert.alert("View locked", "Unlock this view to change columns.");
      return;
    }
    const cur = new Set(activeSavedView?.hiddenCols ?? []);
    if (cur.has(col)) cur.delete(col);
    else cur.add(col);
    persistPatchActiveView({ hiddenCols: Array.from(cur) });
  };

  const showAllColumns = () => {
    if (isViewLocked) {
      Alert.alert("View locked", "Unlock this view to change columns.");
      return;
    }
    persistPatchActiveView({ hiddenCols: [] });
  };

  const moveColumnOrder = (col: string, delta: -1 | 1) => {
    if (isViewLocked) {
      Alert.alert("View locked", "Unlock this view to reorder columns.");
      return;
    }
    const list = orderedFields.map((f) => f.name);
    const idx = list.indexOf(col);
    const target = idx + delta;
    if (idx < 0 || target < 0 || target >= list.length) return;
    const next = [...list];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    persistPatchActiveView({ colOrder: next });
  };

  const handleSaveFieldSpec = (
    spec: CollectionFieldSpec,
    prevName?: string,
    choiceRenames?: Record<string, string>,
  ) => {
    if (isViewLocked) {
      Alert.alert("View locked", "Unlock this view to modify properties.");
      return;
    }
    const cleanName = spec.name.trim().replace(/,/g, "");
    if (!cleanName || !block || !onUpdateBlock || isViewer) return;
    const reserved = new Set(["title", "kind", "view", "updated_at", "page", "collection"]);
    if (reserved.has(cleanName.toLowerCase())) {
      Alert.alert("Reserved name", `"${cleanName}" is reserved. Choose another property name.`);
      return;
    }
    const existingAll = new Set(fields.map((f) => f.name));
    if (prevName && prevName !== cleanName && existingAll.has(cleanName)) {
      Alert.alert("Duplicate property", `A property named "${cleanName}" already exists.`);
      return;
    }

    const matchName = prevName || cleanName;
    const cleanSpec: CollectionFieldSpec = { ...spec, name: cleanName };
    const currentSpecs = effectiveFieldSpecsRef.current;
    const idx = currentSpecs.findIndex(
      (f) => f.name === matchName || f.name === cleanName,
    );
    const nextSpecs =
      idx >= 0
        ? currentSpecs.map((f, i) => (i === idx ? cleanSpec : f))
        : [...currentSpecs, cleanSpec];

    effectiveFieldSpecsRef.current = nextSpecs;
    setOptimisticFieldSpecs(nextSpecs);

    // Keep saved views aligned on rename
    const hasPropRename = Boolean(prevName && prevName !== cleanName);
    const currentSaved = savedViewsRef.current;
    let migratedViews: SavedBaseView[] | null = null;
    if (hasPropRename && prevName && currentSaved.length > 0) {
      migratedViews = renameFieldInSavedViews(currentSaved, prevName, cleanName);
      savedViewsRef.current = migratedViews;
      effectiveViewsRef.current = migratedViews;
      setOptimisticViews(migratedViews);
    }

    commitBlockCfg((prev) => {
      const nextCfg: Record<string, string> = {
        ...prev,
        fields_json: JSON.stringify(nextSpecs),
      };

      // Keep extra_fields aligned if renamed
      const extraList = (nextCfg.extra_fields || "")
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      if (prevName && prevName !== cleanName && extraList.includes(prevName)) {
        nextCfg.extra_fields = extraList
          .map((f) => (f === prevName ? cleanName : f))
          .join(", ");
      }

      if (migratedViews) {
        nextCfg.views_json = JSON.stringify(migratedViews);
      }
      return nextCfg;
    });

    // Automatic Two-Way Relation: create or sync the reciprocal relation column on the target database
    const reciprocalBlock = buildReciprocalRelationBlockUpdate(block, cleanSpec, allBlocks);
    if (reciprocalBlock) {
      void onUpdateBlock(reciprocalBlock);
    }

    // Migrate row property values when property or select options were renamed
    const renameEntries = Object.entries(choiceRenames ?? {}).filter(
      ([oldOpt, newOpt]) => oldOpt && oldOpt !== newOpt,
    );
    const hasChoiceRenames = renameEntries.length > 0;
    if (hasPropRename || hasChoiceRenames) {
      const renameMap = new Map(renameEntries);
      const sourceKey = hasPropRename && prevName ? prevName : cleanName;
      for (const r of rows) {
        if (!canEditNodeRow(r)) continue;
        const curVal = r.props?.[sourceKey];
        if (curVal === undefined || curVal === null || curVal === "") continue;
        let nextVal: PropValue | null = curVal;
        if (hasChoiceRenames && typeof curVal === "string") {
          if (cleanSpec.type === "multiselect") {
            const parts = curVal
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean)
              .map((item) => (renameMap.has(item) ? renameMap.get(item)! : item))
              .filter(Boolean);
            nextVal = parts.length > 0 ? parts.join(", ") : null;
          } else {
            const trimmed = curVal.trim();
            if (renameMap.has(trimmed)) {
              const mapped = renameMap.get(trimmed)!;
              nextVal = mapped || null;
            }
          }
        }
        if (hasPropRename && prevName) {
          onUpdateRowProps(r, { [cleanName]: nextVal, [prevName]: null });
        } else if (nextVal !== curVal) {
          onUpdateRowProps(r, { [cleanName]: nextVal });
        }
      }
    }
  };

  const handleDeleteFieldSpec = (fieldName: string) => {
    if (isViewLocked) {
      Alert.alert("View locked", "Unlock this view to delete properties.");
      return;
    }
    if (!fieldName || !block || !onUpdateBlock || isViewer) return;
    const deletedSpec = effectiveFieldSpecsRef.current.find((f) => f.name === fieldName);
    const remainingSpecs = effectiveFieldSpecsRef.current.filter((f) => f.name !== fieldName);
    effectiveFieldSpecsRef.current = remainingSpecs;
    setOptimisticFieldSpecs(remainingSpecs);

    // Clean up reciprocal two-way relation metadata on the target collection block
    if (
      deletedSpec &&
      deletedSpec.type === "relation" &&
      deletedSpec.twoWay &&
      deletedSpec.reverseBlockId &&
      deletedSpec.reverseField?.trim() &&
      allBlocks
    ) {
      const targetBlk = allBlocks.find(
        (b) => isCollectionBlock(b) && b.id === deletedSpec.reverseBlockId && b.id !== block.id,
      );
      if (targetBlk) {
        const tCfg = parseFlatDcf(targetBlk.config_dcf);
        const tFields = parseCollectionFields(tCfg);
        const revLow = deletedSpec.reverseField.trim().toLowerCase();
        let changed = false;
        const cleanedTFields = tFields.map((tf) => {
          if (tf.name.trim().toLowerCase() !== revLow) return tf;
          if (!tf.twoWay && !tf.reverseField && !tf.reverseBlockId) return tf;
          changed = true;
          const { twoWay: _tw, reverseField: _rf, reverseBlockId: _rb, ...rest } = tf;
          return rest;
        });
        if (changed) {
          tCfg.fields_json = JSON.stringify(cleanedTFields);
          void onUpdateBlock({
            ...targetBlk,
            config_dcf: encodeFlatDcf(tCfg),
          });
        }
      }
    }

    const currentSaved = savedViewsRef.current;
    let migratedViews: SavedBaseView[] | null = null;
    if (currentSaved.length > 0) {
      migratedViews = removeFieldFromSavedViews(currentSaved, fieldName);
      savedViewsRef.current = migratedViews;
      effectiveViewsRef.current = migratedViews;
      setOptimisticViews(migratedViews);
    }

    commitBlockCfg((prev) => {
      const nextCfg: Record<string, string> = { ...prev };
      if (remainingSpecs.length > 0) {
        nextCfg.fields_json = JSON.stringify(remainingSpecs);
      } else {
        delete nextCfg.fields_json;
      }

      const extraList = (nextCfg.extra_fields || "")
        .split(",")
        .map((s) => s.trim())
        .filter((s) => Boolean(s) && s !== fieldName);
      if (extraList.length > 0) nextCfg.extra_fields = extraList.join(", ");
      else delete nextCfg.extra_fields;

      if (migratedViews) {
        nextCfg.views_json = JSON.stringify(migratedViews);
      }
      return nextCfg;
    });

    for (const r of rows) {
      if (!canEditNodeRow(r)) continue;
      if (r.props && fieldName in r.props && r.props[fieldName] !== "") {
        onUpdateRowProps(r, { [fieldName]: null });
      }
    }
  };

  const openPropertiesSheet = (mode: "list" | "add" | { editCol: string } = "list") => {
    void Haptics.selectionAsync();
    setPropsSheetInitialMode(mode);
    setPropsSheetOpen(true);
  };

  const openCellEditor = (row: TrackrNode, field: DerivedField) => {
    if (field.computed) return;
    if (!canEditNodeRow(row)) {
      Alert.alert("Read-only item", "You do not have permission to edit this item.");
      return;
    }
    void Haptics.selectionAsync();
    const raw = row.props?.[field.name];
    setCellTextDraft(raw !== undefined && raw !== null ? String(raw) : "");
    setEditingCell({ row, field });
  };

  const rowLayoutVersionRef = useRef(0);
  const rowLayoutVersion = useMemo(() => {
    rowLayoutVersionRef.current += 1;
    return rowLayoutVersionRef.current;
  }, [
    theme.mode,
    viewMode,
    activeSavedView,
    fields,
    visibleTableCols,
    tableContainerWidth,
    isViewer,
    containerPolicy,
    primaryCheckboxField,
    boardGroupField,
    collectionLabels,
    accessiblePageAutomations,
    server,
    onOpenRow,
    onUpdateRowProps,
    onTrashRow,
    onRunRowAutomation,
  ]);

  const selfVirtualizedExtraViewMode =
    isExtraViewMode &&
    (viewMode === "lightbox" ||
      viewMode === "matrix" ||
      viewMode === "tree" ||
      viewMode === "tracker" ||
      viewMode === "timeline" ||
      viewMode === "chronicle");

  const embedHeaderInsideScroll =
    primaryScroll &&
    Boolean(listHeaderComponent) &&
    viewMode !== "table" &&
    !selfVirtualizedExtraViewMode;

  const collectionControlsEl = (
    <>
      {/* Top Row: Optional Title (clickable when linked to a Collection page) + count + actions */}
      {title ? (
        <View style={styles.titleRow}>
          {onHeaderPress ? (
            <Pressable
              style={styles.titleLinkBtn}
              onPress={() => {
                void Haptics.selectionAsync();
                onHeaderPress();
              }}
            >
              <IconDatabase size={14} color={theme.accent} />
              <Text style={[styles.collTitle, { color: theme.text }]} numberOfLines={1}>
                {title}
              </Text>
              <Text style={[styles.countBadge, { color: theme.textMuted }]}>
                {filteredAndSortedRows.length}
              </Text>
              <IconChevronRight size={13} color={theme.textDim} />
            </Pressable>
          ) : (
            <View style={styles.titleLinkBtn}>
              <Text style={[styles.collTitle, { color: theme.text }]} numberOfLines={1}>
                {title}
              </Text>
              <Text style={[styles.countBadge, { color: theme.textMuted }]}>
                {filteredAndSortedRows.length}
              </Text>
            </View>
          )}
          {onExpandCollection && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open in full mode"
              hitSlop={8}
              style={({ pressed }) => [
                styles.layoutSwitchBtn,
                {
                  backgroundColor: pressed ? theme.surfaceHover : "transparent",
                  borderColor: "transparent",
                },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                onExpandCollection();
              }}
            >
              <IconMaximize size={14} color={theme.textMuted} />
            </Pressable>
          )}
          {headerRight}
        </View>
      ) : null}

      <View style={styles.toolbarRow}>
        {/* Left: View Switcher Button (opens Views manager & switcher) */}
        <Pressable
          accessibilityLabel="Switch, edit, or add views"
          style={({ pressed }) => [
            styles.viewTriggerBtn,
            {
              backgroundColor:
                viewsSheetOpen || pressed ? theme.surfaceHover : "transparent",
              borderColor: viewsSheetOpen ? theme.border : "transparent",
            },
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            setViewsSheetOpen(true);
          }}
        >
          <ActiveLayoutIcon
            size={14}
            color={viewsSheetOpen ? theme.accent : theme.text}
          />
          <Text
            style={[
              styles.viewTriggerTxt,
              { color: viewsSheetOpen ? theme.accent : theme.text },
            ]}
            numberOfLines={1}
          >
            {activeViewLabel}
          </Text>
          {effectiveViews.length > 1 && (
            <View
              style={[
                styles.viewCountPill,
                { backgroundColor: theme.bgInput, borderColor: theme.border },
              ]}
            >
              <Text style={[styles.viewCountTxt, { color: theme.textMuted }]}>
                {effectiveViews.length}
              </Text>
            </View>
          )}
          <IconChevronDown size={12} color={theme.textMuted} />
        </Pressable>

        <View style={{ flex: 1 }} />

        {(!peekEmbedded || searchOpen || query.length > 0 || activeFilterVal !== null) && (
          <Pressable
            accessibilityLabel={
              searchOpen || query.length > 0 || activeFilterVal !== null
                ? "Hide search"
                : "Search items"
            }
            style={({ pressed }) => [
              styles.layoutSwitchBtn,
              {
                backgroundColor:
                  searchOpen || query.length > 0 || activeFilterVal !== null
                    ? theme.accentBg
                    : pressed
                      ? theme.surfaceHover
                      : "transparent",
                borderColor:
                  searchOpen || query.length > 0 || activeFilterVal !== null
                    ? theme.accentBorder
                    : "transparent",
              },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              if (searchOpen && !query && !activeFilterVal) {
                setSearchOpen(false);
              } else if (searchOpen) {
                setQuery("");
                setActiveFilterVal(null);
                setSearchOpen(false);
              } else {
                setSearchOpen(true);
              }
            }}
          >
            <IconSearch
              size={14}
              color={
                searchOpen || query.length > 0 || activeFilterVal !== null
                  ? theme.accent
                  : theme.textMuted
              }
            />
          </Pressable>
        )}

        {isViewLocked && (
          <Pressable
            accessibilityLabel={canMutateConfig ? "View is locked. Tap to unlock" : "View is locked"}
            style={({ pressed }) => [
              styles.layoutSwitchBtn,
              {
                backgroundColor: pressed ? theme.surfaceHover : theme.accentBg,
                borderColor: theme.accentBorder,
              },
            ]}
            onPress={() => {
              if (canMutateConfig) {
                Alert.alert("View locked", "Unlock this view to edit filters, sorts, or columns?", [
                  { text: "Keep locked", style: "cancel" },
                  { text: "Unlock", onPress: handleToggleViewLock },
                ]);
              } else {
                Alert.alert("View locked", "This view is locked against edits.");
              }
            }}
          >
            <IconLock size={13} color={theme.accent} />
          </Pressable>
        )}

        {(!peekEmbedded || activeFilterBadgeCount > 0) && (
          <Pressable
            accessibilityLabel="Display: filter, sort, columns, and highlights"
            style={({ pressed }) => [
              styles.layoutSwitchBtn,
              {
                backgroundColor:
                  activeFilterBadgeCount > 0
                    ? theme.accentBg
                    : pressed
                      ? theme.surfaceHover
                      : "transparent",
                borderColor:
                  activeFilterBadgeCount > 0 ? theme.accentBorder : "transparent",
              },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              setConfigInitialTab("filters");
              setConfigSheetOpen(true);
            }}
          >
            <IconSliders
              size={14}
              color={activeFilterBadgeCount > 0 ? theme.accent : theme.textMuted}
            />
            {activeFilterBadgeCount > 0 && (
              <Text style={[styles.filterBadgeTxt, { color: theme.accent }]}>
                {activeFilterBadgeCount}
              </Text>
            )}
          </Pressable>
        )}

        {!title && onExpandCollection && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open in full mode"
            hitSlop={6}
            style={({ pressed }) => [
              styles.layoutSwitchBtn,
              {
                backgroundColor: pressed ? theme.surfaceHover : "transparent",
                borderColor: "transparent",
              },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              onExpandCollection();
            }}
          >
            <IconMaximize size={14} color={theme.textMuted} />
          </Pressable>
        )}

        <Pressable
          accessibilityLabel="Collection tools"
          style={({ pressed }) => [
            styles.layoutSwitchBtn,
            {
              backgroundColor:
                selectMode || activeStatusLabels.length > 0
                  ? theme.accentBg
                  : pressed
                    ? theme.surfaceHover
                    : "transparent",
              borderColor:
                selectMode || activeStatusLabels.length > 0
                  ? theme.accentBorder
                  : "transparent",
            },
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            setToolsSheetOpen(true);
          }}
        >
          <IconMoreHorizontal
            size={15}
            color={
              selectMode || activeStatusLabels.length > 0
                ? theme.accent
                : theme.textMuted
            }
          />
        </Pressable>

        {canCreateRow ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
            <Pressable
              style={({ pressed }) => [
                styles.newBtn,
                {
                  backgroundColor: pressed ? theme.surfaceHover : "transparent",
                  borderColor: "transparent",
                },
              ]}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onAddItem(block);
              }}
              onLongPress={() => {
                if (rowTemplates.length > 0) {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                  setRowTemplateSheetOpen(true);
                }
              }}
            >
              <IconPlus size={13} color={theme.textMuted} strokeWidth={2} />
              <Text style={[styles.newBtnTxt, { color: theme.textSoft }]}>New</Text>
            </Pressable>
            {rowTemplates.length > 0 && (
              <Pressable
                accessibilityLabel="New from template"
                hitSlop={4}
                style={({ pressed }) => [
                  styles.templateDropChip,
                  {
                    backgroundColor: pressed ? theme.surfaceHover : theme.bgElevated,
                    borderColor: theme.border,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setRowTemplateSheetOpen(true);
                }}
              >
                <IconChevronDown size={11} color={theme.textSoft} />
              </Pressable>
            )}
          </View>
        ) : null}
      </View>

      {/* Inline 1-Tap Sort & Quick Filter Bar + Active Filter Summary Chips */}
      {!peekEmbedded && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.quickBarStrip}
        >
          {(() => {
            const firstSort = sortRules[0];
            const hasSort = Boolean(firstSort && firstSort.field !== "manual");
            const sortFieldLabel = !firstSort
              ? ""
              : firstSort.field === "__title__" || firstSort.field === "title"
                ? "Title"
                : firstSort.field === "__updated__" || firstSort.field === "updated_at"
                  ? "Updated"
                  : firstSort.field;
            const sortChipText = hasSort
              ? `Sort: ${sortFieldLabel} ${firstSort.dir === "desc" ? "↓" : "↑"}`
              : "Sort";
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Sort items"
                style={({ pressed }) => [
                  styles.quickBarChip,
                  {
                    backgroundColor: hasSort
                      ? theme.accentBg
                      : pressed
                        ? theme.surfaceHover
                        : theme.bgElevated,
                    borderColor: hasSort ? theme.accentBorder : theme.border,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setSortSheetOpen(true);
                }}
              >
                <IconArrowUpDown
                  size={13}
                  color={hasSort ? theme.accent : theme.textMuted}
                />
                <Text
                  style={[
                    styles.quickBarChipTxt,
                    { color: hasSort ? theme.accent : theme.textSoft },
                  ]}
                  numberOfLines={1}
                >
                  {sortChipText}
                </Text>
              </Pressable>
            );
          })()}

          {(() => {
            const totalActiveFilters =
              enabledSavedFilters.length + (activeSavedView?.filterScript?.trim() ? 1 : 0);
            const hasFilters = totalActiveFilters > 0;
            return (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Quick filter items"
                style={({ pressed }) => [
                  styles.quickBarChip,
                  {
                    backgroundColor: hasFilters
                      ? theme.accentBg
                      : pressed
                        ? theme.surfaceHover
                        : theme.bgElevated,
                    borderColor: hasFilters ? theme.accentBorder : theme.border,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setQuickFilterSheetOpen(true);
                }}
              >
                <IconFilter
                  size={13}
                  color={hasFilters ? theme.accent : theme.textMuted}
                />
                <Text
                  style={[
                    styles.quickBarChipTxt,
                    { color: hasFilters ? theme.accent : theme.textSoft },
                  ]}
                  numberOfLines={1}
                >
                  {hasFilters ? `Filter (${totalActiveFilters})` : "Quick Filter"}
                </Text>
              </Pressable>
            );
          })()}

          {enabledSavedFilters.map((f, idx) => {
            const opLabel =
              f.op === "is"
                ? "="
                : f.op === "is_not"
                  ? "≠"
                  : f.op === "contains"
                    ? "contains"
                    : (f.op as string) === "does_not_contain"
                      ? "excludes"
                      : f.op === "is_empty"
                        ? "empty"
                        : f.op === "is_not_empty"
                          ? "filled"
                          : f.op === "is_today"
                            ? "Today"
                            : f.op === "this_week"
                              ? "This Week"
                              : f.op === "is_overdue"
                                ? "Overdue"
                                : f.op === "gt" || f.op === "after"
                                  ? ">"
                                  : f.op === "lt" || f.op === "before"
                                    ? "<"
                                    : (f.op as string) === ">=" || (f.op as string) === "gte"
                                      ? "≥"
                                      : (f.op as string) === "<=" || (f.op as string) === "lte"
                                        ? "≤"
                                        : f.op.replace(/_/g, " ");
            const displayVal = f.value ? formatFriendlyFilterValue(f.value) : "";
            return (
              <React.Fragment key={f.id || `${f.field}-${idx}`}>
                {idx > 0 && (
                  <Text style={[styles.filterJoinBadge, { color: theme.textDim }]}>
                    {f.join === "or" ? "OR" : "AND"}
                  </Text>
                )}
                <View
                  style={[
                    styles.activeFilterPill,
                    { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                  ]}
                >
                  <Pressable
                    style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setQuickFilterSheetOpen(true);
                    }}
                  >
                    <Text style={[styles.activeFilterPillTxt, { color: theme.accent }]} numberOfLines={1}>
                      {f.field} {opLabel}
                      {displayVal ? ` ${displayVal}` : ""}
                    </Text>
                  </Pressable>
                  {!isViewLocked && canMutateConfig && (
                    <Pressable
                      hitSlop={8}
                      accessibilityLabel={`Remove filter on ${f.field}`}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        const nextFilters = (activeSavedView?.filters ?? []).filter((item) =>
                          f.id ? item.id !== f.id : item !== f,
                        );
                        persistPatchActiveView({ filters: nextFilters });
                      }}
                    >
                      <IconX size={12} color={theme.accent} />
                    </Pressable>
                  )}
                </View>
              </React.Fragment>
            );
          })}
          {Boolean(activeSavedView?.filterScript?.trim()) && (
            <View
              style={[
                styles.activeFilterPill,
                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
              ]}
            >
              <Pressable
                onPress={() => {
                  void Haptics.selectionAsync();
                  setConfigInitialTab("filters");
                  setConfigSheetOpen(true);
                }}
              >
                <Text style={[styles.activeFilterPillTxt, { color: theme.accent }]} numberOfLines={1}>
                  Advanced filter
                </Text>
              </Pressable>
              {!isViewLocked && canMutateConfig && (
                <Pressable
                  hitSlop={8}
                  accessibilityLabel="Clear filter script"
                  onPress={() => {
                    void Haptics.selectionAsync();
                    persistPatchActiveView({ filterScript: "" });
                  }}
                >
                  <IconX size={12} color={theme.accent} />
                </Pressable>
              )}
            </View>
          )}
          {!isViewLocked &&
            canMutateConfig &&
            enabledSavedFilters.length + (activeSavedView?.filterScript?.trim() ? 1 : 0) > 0 && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear all filters"
                style={[
                  styles.activeFilterPill,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  persistPatchActiveView({ filters: [], filterScript: "" });
                }}
              >
                <Text style={[styles.activeFilterPillTxt, { color: theme.textMuted }]}>Clear</Text>
              </Pressable>
            )}
        </ScrollView>
      )}

      {/* Active Collection Status Label Pills */}
      {activeStatusLabels.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.statusLabelsRow}
        >
          {activeStatusLabels.map((lbl) => {
            const meta = HIGHLIGHT_COLOR_META[lbl.color] ?? HIGHLIGHT_COLOR_META.blue;
            const isLight = theme.mode === "light";
            return (
              <Pressable
                key={lbl.id}
                onPress={() => {
                  if (canMutateConfig) {
                    void Haptics.selectionAsync();
                    setLabelsSheetOpen(true);
                  }
                }}
                style={[
                  styles.statusLabelPill,
                  {
                    backgroundColor: isLight ? meta.lightBg : meta.darkBg,
                    borderColor: isLight ? meta.lightBorder : meta.darkBorder,
                  },
                ]}
              >
                <View style={[styles.statusLabelDot, { backgroundColor: meta.dot }]} />
                <Text style={[styles.statusLabelTxt, { color: meta.dot }]} numberOfLines={1}>
                  {lbl.text}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Bulk Selection & Automations Bar */}
      {selectMode && !isViewer && (
        <View
          style={[
            styles.bulkBar,
            { backgroundColor: theme.bgElevated, borderColor: theme.accentBorder },
          ]}
        >
          <View style={styles.bulkBarTop}>
            <Text style={[styles.bulkCountTxt, { color: theme.text }]}>
              {selectedRows.length} selected
              {lockedSelectedCount > 0 ? ` · ${lockedSelectedCount} locked` : ""}
            </Text>
            <View style={{ flexDirection: "row", gap: 6 }}>
              <Pressable
                style={[styles.bulkMiniBtn, { borderColor: theme.border, backgroundColor: theme.bgInput }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setSelectedRowIds(filteredAndSortedRows.map((r) => r.id));
                }}
              >
                <Text style={[styles.bulkMiniTxt, { color: theme.textSoft }]}>All</Text>
              </Pressable>
              <Pressable
                style={[styles.bulkMiniBtn, { borderColor: theme.border, backgroundColor: theme.bgInput }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setSelectedRowIds([]);
                }}
              >
                <Text style={[styles.bulkMiniTxt, { color: theme.textSoft }]}>Clear</Text>
              </Pressable>
              <Pressable
                style={[styles.bulkMiniBtn, { borderColor: theme.border, backgroundColor: theme.bgInput }]}
                onPress={() => {
                  setSelectMode(false);
                  setSelectedRowIds([]);
                }}
              >
                <Text style={[styles.bulkMiniTxt, { color: theme.textMuted }]}>Done</Text>
              </Pressable>
            </View>
          </View>
          {selectedRows.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.bulkActionsScroll}
            >
              {!isViewer && fields.filter((f) => !f.computed).length > 0 && (
                <Pressable
                  style={[
                    styles.bulkAutoBtn,
                    {
                      backgroundColor: theme.bgInput,
                      borderColor: theme.border,
                      opacity: editableSelectedRows.length === 0 ? 0.45 : 1,
                    },
                  ]}
                  onPress={() => {
                    if (editableSelectedRows.length === 0) {
                      Alert.alert(
                        "Read-only items",
                        "None of the selected items can be edited due to page permissions or row locks.",
                      );
                      return;
                    }
                    const editable = fields.filter((f) => !f.computed);
                    setBulkPropField(editable[0]?.name ?? "");
                    setBulkPropValue("");
                    setBulkPropTypedVal(null);
                    setBulkPropSheetOpen(true);
                  }}
                >
                  <IconTag size={11} color={theme.textSoft} />
                  <Text style={[styles.bulkAutoTxt, { color: theme.text }]}>Set Property</Text>
                </Pressable>
              )}
              {!isViewer && onBulkMoveRows && (
                <Pressable
                  style={[
                    styles.bulkAutoBtn,
                    {
                      backgroundColor: theme.bgInput,
                      borderColor: theme.border,
                      opacity: editableSelectedRows.length === 0 ? 0.45 : 1,
                    },
                  ]}
                  onPress={() => {
                    if (editableSelectedRows.length === 0) {
                      Alert.alert(
                        "Read-only items",
                        "None of the selected items can be moved due to page permissions or row locks.",
                      );
                      return;
                    }
                    setBulkMoveQuery("");
                    setBulkMoveSheetOpen(true);
                  }}
                >
                  <IconExternalLink size={11} color={theme.textSoft} />
                  <Text style={[styles.bulkAutoTxt, { color: theme.text }]}>Move</Text>
                </Pressable>
              )}
              {!isViewer && (onBulkTrashRows || onTrashRow) && (
                <Pressable
                  style={[
                    styles.bulkAutoBtn,
                    {
                      backgroundColor: theme.errBg,
                      borderColor: theme.err,
                      opacity: editableSelectedRows.length === 0 ? 0.45 : 1,
                    },
                  ]}
                  onPress={() => {
                    if (editableSelectedRows.length === 0) {
                      Alert.alert(
                        "Read-only items",
                        "None of the selected items can be trashed due to page permissions or row locks.",
                      );
                      return;
                    }
                    const targets = editableSelectedRows;
                    const skippedNote =
                      lockedSelectedCount > 0
                        ? `\n\n${lockedSelectedCount} locked/read-only item${lockedSelectedCount === 1 ? "" : "s"} will be skipped.`
                        : "";
                    Alert.alert(
                      "Trash selected items?",
                      `Move ${targets.length} item${targets.length === 1 ? "" : "s"} to Trash?${skippedNote}`,
                      [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Trash",
                          style: "destructive",
                          onPress: () => {
                            const ids = targets.map((r) => r.id);
                            if (ids.length === 0) return;
                            if (onBulkTrashRows) {
                              onBulkTrashRows(ids);
                            } else if (onTrashRow) {
                              for (const r of targets) onTrashRow(r);
                            }
                            setSelectedRowIds([]);
                            setSelectMode(false);
                          },
                        },
                      ],
                    );
                  }}
                >
                  <IconTrash size={11} color={theme.err} />
                  <Text style={[styles.bulkAutoTxt, { color: theme.err }]}>Trash</Text>
                </Pressable>
              )}
              {onRunBulkAutomation &&
                bulkAutomationEntries.map(({ auto, matchingIds }) => {
                  const running = runningAutomationKey === `${auto.id}:bulk`;
                  const partial = matchingIds.length < selectedRows.length;
                  return (
                    <Pressable
                      key={auto.id}
                      disabled={running}
                      style={[
                        styles.bulkAutoBtn,
                        { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                      ]}
                      onPress={() => {
                        void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                        onRunBulkAutomation(auto.id, matchingIds);
                      }}
                    >
                      {running ? (
                        <ActivityIndicator size={11} color={theme.accent} />
                      ) : (
                        <IconPlay size={11} color={theme.accent} filled />
                      )}
                      <Text style={[styles.bulkAutoTxt, { color: theme.accent }]}>
                        {auto.name}
                        {partial ? ` (${matchingIds.length})` : ""}
                      </Text>
                    </Pressable>
                  );
                })}
            </ScrollView>
          ) : (
            <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
              Tap rows below to select them for bulk actions.
            </Text>
          )}
        </View>
      )}

      {/* On-Demand Search Bar + Quick Status Chips (hidden at rest on mobile) */}
      {(searchOpen || query.length > 0 || activeFilterVal !== null) && (
        <View style={styles.filterToolbar}>
          <View
            style={[
              styles.searchBar,
              { backgroundColor: theme.bgInput, borderColor: theme.border },
            ]}
          >
            <IconSearch size={13} color={theme.textMuted} />
            <TextInput
              style={[styles.searchInput, { color: theme.text }]}
              placeholder="Search items..."
              placeholderTextColor={theme.textMuted}
              keyboardAppearance={theme.mode}
              value={query}
              onChangeText={setQuery}
              autoFocus={searchOpen && !query && !activeFilterVal}
            />
            <Pressable
              accessibilityLabel="Clear and close search"
              onPress={() => {
                setQuery("");
                setActiveFilterVal(null);
                setSearchOpen(false);
              }}
              hitSlop={8}
            >
              <IconX size={13} color={theme.textMuted} />
            </Pressable>
          </View>
        </View>
      )}

      {(searchOpen || query.length > 0 || activeFilterVal !== null) &&
        viewMode !== "board" &&
        statusChoices.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterChipsRow}
        >
          <Pressable
            style={[
              styles.filterChip,
              {
                borderColor: !activeFilterVal ? theme.accentBorder : theme.border,
                backgroundColor: !activeFilterVal ? theme.accentBg : "transparent",
              },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              setActiveFilterVal(null);
            }}
          >
            <Text
              style={[
                styles.filterChipTxt,
                { color: !activeFilterVal ? theme.accent : theme.textSoft },
              ]}
            >
              All ({viewFilteredRows.length})
            </Text>
          </Pressable>
          {statusChoices.map((ch) => {
            const active = activeFilterVal === ch;
            return (
              <Pressable
                key={ch}
                style={[
                  styles.filterChip,
                  {
                    borderColor: active ? theme.accentBorder : theme.border,
                    backgroundColor: active ? theme.accentBg : "transparent",
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setActiveFilterVal(active ? null : ch);
                }}
              >
                <Text
                  style={[
                    styles.filterChipTxt,
                    { color: active ? theme.accent : theme.textSoft },
                  ]}
                >
                  {stripWikilinkBrackets(ch)}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Compact Grouping & Sub-item Controls (Table & List) */}
      {(viewMode === "table" || viewMode === "list") &&
        ((explicitGroups && explicitGroups.length > 0) || Boolean(activeSubItemField)) && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.depthBar}
          >
            {explicitGroups && explicitGroups.length > 0 && (
              <Pressable
                style={[
                  styles.depthPill,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
                onPress={toggleAllGroupsCollapsed}
              >
                <Text style={[styles.depthPillTxt, { color: theme.textSoft }]}>
                  {allGroupsCollapsed ? "▸ Expand groups" : "▾ Collapse groups"}
                </Text>
              </Pressable>
            )}
            {Boolean(activeSubItemField) && (
              <Pressable
                style={[
                  styles.depthPill,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
                onPress={toggleAllSubItemsExpanded}
              >
                <Text style={[styles.depthPillTxt, { color: theme.textSoft }]}>
                  {hasAnyExpandedSub ? "▾ Collapse sub-items" : "▸ Expand sub-items"}
                </Text>
              </Pressable>
            )}
            {Boolean(activeSubItemField) && (
              <Pressable
                disabled={!canMutateConfig}
                style={[
                  styles.depthPill,
                  { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setConfigSheetOpen(true);
                }}
              >
                <Text style={[styles.depthPillTxt, { color: theme.accent }]}>
                  Sub-items: {activeSubItemField === "_parent" ? "Nested pages" : activeSubItemField}
                </Text>
              </Pressable>
            )}
          </ScrollView>
        )}
    </>
  );

  const unifiedScrollHeaderEl = embedHeaderInsideScroll ? (
    <View style={{ gap: 8, marginBottom: 8 }}>
      {listHeaderComponent}
      {collectionControlsEl}
    </View>
  ) : undefined;

  return (
    <View
      style={[
        styles.container,
        primaryScroll && { flex: 1 },
        peekEmbedded
          ? {
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: theme.border,
              borderRadius: 8,
              backgroundColor:
                theme.mode === "light" ? theme.bgElevated : "rgba(255, 255, 255, 0.02)",
              paddingHorizontal: 10,
              paddingVertical: 8,
            }
          : compact && {
              borderWidth: 1,
              borderColor: theme.border,
              borderRadius: 12,
              backgroundColor: theme.bgCard,
              padding: 10,
            },
      ]}
    >
      {!embedHeaderInsideScroll && (
        <>
          {primaryScroll && listHeaderComponent ? (
            <View style={[primaryScrollContentStyle, { paddingBottom: 0, gap: 8 }]}>
              {listHeaderComponent}
              {collectionControlsEl}
            </View>
          ) : (
            collectionControlsEl
          )}
        </>
      )}

      {/* VIEW BODY */}
      {viewMode === "calendar" ? (
        /* 5. Trackr Mobile Calendar View: Month Grid with dots + Selected Day Agenda */
        (() => {
          const calBody = (
        <View style={styles.calWrap}>
          {/* Calendar Header */}
          <View style={styles.calHeader}>
            <View style={styles.calNavGroup}>
              <Pressable
                hitSlop={8}
                style={[styles.calNavBtn, { borderColor: theme.border }]}
                onPress={() => shiftCalendarPeriod(-1)}
              >
                <IconChevronLeft size={15} color={theme.textSoft} />
              </Pressable>
              <Pressable
                hitSlop={6}
                disabled={calendarSpan === "day"}
                style={[
                  styles.calMonthJumpBtn,
                  calJumpOpen && calendarSpan !== "day" && {
                    backgroundColor: theme.accentBg,
                    borderColor: theme.accentBorder,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setCalJumpOpen((v) => !v);
                }}
              >
                <Text
                  style={[
                    styles.calMonthTitle,
                    { color: calJumpOpen && calendarSpan !== "day" ? theme.accent : theme.text },
                  ]}
                >
                  {calendarSpan === "day"
                    ? formatAgendaDate(selectedIso)
                    : `${MONTHS[calMonth]} ${calYear} ${calJumpOpen ? "▴" : "▾"}`}
                </Text>
              </Pressable>
              <Pressable
                hitSlop={8}
                style={[styles.calNavBtn, { borderColor: theme.border }]}
                onPress={() => shiftCalendarPeriod(1)}
              >
                <IconChevronRight size={15} color={theme.textSoft} />
              </Pressable>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <View
                style={[
                  styles.calSpanGroup,
                  { backgroundColor: theme.bgInput, borderColor: theme.border },
                ]}
              >
                {(["month", "week", "day"] as const).map((sp) => {
                  const active = calendarSpan === sp;
                  return (
                    <Pressable
                      key={sp}
                      style={[
                        styles.calSpanBtn,
                        active && { backgroundColor: theme.accentBg },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        persistPatchActiveView({ calendarSpan: sp });
                      }}
                    >
                      <Text
                        style={[
                          styles.calSpanTxt,
                          { color: active ? theme.accent : theme.textMuted },
                        ]}
                      >
                        {sp === "month" ? "M" : sp === "week" ? "W" : "D"}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Pressable
                style={[
                  styles.todayBtn,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
                onPress={() => {
                  setCalJumpOpen(false);
                  jumpToday();
                }}
              >
                <Text style={[styles.todayBtnTxt, { color: theme.textSoft }]}>Today</Text>
              </Pressable>
              {server && workspaceId && block?.id ? (
                <Pressable
                  style={[
                    styles.todayBtn,
                    { backgroundColor: theme.bgElevated, borderColor: theme.border },
                  ]}
                  onPress={async () => {
                    const icsUrl = trackrApi.calendarIcsUrl(
                      server,
                      workspaceId,
                      primaryDateField,
                      title || "Trackr Calendar",
                    );
                    await Clipboard.setStringAsync(icsUrl);
                    void Haptics.selectionAsync();
                    Alert.alert("Copied", "Calendar .ics subscription URL copied to clipboard.");
                  }}
                >
                  <Text style={[styles.todayBtnTxt, { color: theme.accent }]}>.ics</Text>
                </Pressable>
              ) : null}
            </View>
          </View>

          {/* Quick Year & Month Jump Panel */}
          {calendarSpan !== "day" && calJumpOpen && (
            <View
              style={[
                styles.calJumpCard,
                { backgroundColor: theme.bgElevated, borderColor: theme.border },
              ]}
            >
              <View style={styles.calJumpYearRow}>
                <Pressable
                  hitSlop={8}
                  style={[
                    styles.todayBtn,
                    { backgroundColor: theme.bgInput, borderColor: theme.border },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setCalYear((y) => y - 1);
                  }}
                >
                  <Text style={[styles.todayBtnTxt, { color: theme.textSoft }]}>-1y</Text>
                </Pressable>
                <Text style={[styles.calMonthTitle, { color: theme.text }]}>{calYear}</Text>
                <Pressable
                  hitSlop={8}
                  style={[
                    styles.todayBtn,
                    { backgroundColor: theme.bgInput, borderColor: theme.border },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setCalYear((y) => y + 1);
                  }}
                >
                  <Text style={[styles.todayBtnTxt, { color: theme.textSoft }]}>+1y</Text>
                </Pressable>
              </View>
              <View style={styles.calJumpMonthGrid}>
                {MONTHS.map((mName, mIdx) => {
                  const active = mIdx === calMonth;
                  return (
                    <Pressable
                      key={mName}
                      style={[
                        styles.calJumpMonthCell,
                        {
                          backgroundColor: active ? theme.accent : theme.bgInput,
                          borderColor: active ? theme.accent : theme.border,
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setCalMonth(mIdx);
                        setCalJumpOpen(false);
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 12,
                          fontWeight: active ? "700" : "500",
                          color: active ? theme.accentText : theme.text,
                        }}
                      >
                        {mName.slice(0, 3)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          {/* Weekday Headers & Grid (Month or Week) */}
          {calendarSpan !== "day" && (
            <>
              <View style={styles.calWeekRow}>
                {WEEKDAYS.map((wd) => (
                  <Text key={wd} style={[styles.calWeekdayTxt, { color: theme.textMuted }]}>
                    {wd}
                  </Text>
                ))}
              </View>

              <View style={[styles.calGrid, { borderColor: theme.border }]}>
                {visibleCalendarWeeks.map((week, wi) => (
                  <View
                    key={wi}
                    style={[
                      styles.calGridRow,
                      wi > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
                    ]}
                  >
                    {week.map((cell, ci) => {
                      const items = itemsByDate.get(cell.iso) ?? [];
                      const isToday = cell.iso === today;
                      const isSel = cell.iso === selectedIso;
                      return (
                        <Pressable
                          key={cell.iso}
                          style={[
                            styles.calCell,
                            ci > 0 && {
                              borderLeftWidth: StyleSheet.hairlineWidth,
                              borderLeftColor: theme.border,
                            },
                            isSel && {
                              backgroundColor: theme.accentBg,
                              borderColor: theme.accent,
                            },
                          ]}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setSelectedIso(cell.iso);
                          }}
                        >
                          <View
                            style={[
                              styles.calDayBadge,
                              isToday && { backgroundColor: theme.accent },
                            ]}
                          >
                            <Text
                              style={[
                                styles.calDayNum,
                                {
                                  color: isToday
                                    ? theme.accentText
                                    : cell.inMonth
                                      ? theme.text
                                      : theme.textDim,
                                },
                                isToday && { fontWeight: "700" },
                              ]}
                            >
                              {cell.day}
                            </Text>
                          </View>
                          <View style={styles.calDotsRow}>
                            {items.slice(0, 3).map((ev) => {
                              const statusVal = primarySelectField
                                ? String(ev.props?.[primarySelectField.name] ?? "")
                                : "";
                              const dotColor = statusVal
                                ? pillColorsForOption(statusVal, theme.mode, primarySelectField?.choiceColors).fg
                                : theme.accent;
                              return (
                                <View
                                  key={ev.id}
                                  style={[styles.calDot, { backgroundColor: dotColor }]}
                                />
                              );
                            })}
                            {items.length > 3 && (
                              <Text style={[styles.calMoreBadge, { color: theme.accent }]}>
                                +{items.length - 3}
                              </Text>
                            )}
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                ))}
              </View>
            </>
          )}

          {/* Selected-Day Agenda Card */}
          <View
            style={[
              styles.agendaCard,
              { backgroundColor: theme.bgCard, borderColor: theme.border },
            ]}
          >
            <View style={styles.agendaHead}>
              <View style={styles.agendaTitleGroup}>
                <Text style={[styles.agendaDateTxt, { color: theme.text }]}>
                  {formatAgendaDate(selectedIso)}
                </Text>
                <Text style={[styles.agendaCountTxt, { color: theme.textMuted }]}>
                  {selectedDayItems.length}{" "}
                  {selectedDayItems.length === 1 ? "item" : "items"}
                </Text>
              </View>
              {canCreateRow && (
                <Pressable
                  style={[
                    styles.agendaAddBtn,
                    { backgroundColor: theme.bgElevated, borderColor: theme.border },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    const initial =
                      primaryDateField !== "updated_at"
                        ? { [primaryDateField]: selectedIso }
                        : { Date: selectedIso };
                    onAddItem(block, initial);
                  }}
                >
                  <IconPlus size={12} color={theme.accent} />
                  <Text style={[styles.agendaAddTxt, { color: theme.accent }]}>Add</Text>
                </Pressable>
              )}
            </View>

            {selectedDayItems.length === 0 ? (
              <Text style={[styles.agendaEmpty, { color: theme.textMuted }]}>
                Nothing scheduled for this day.
              </Text>
            ) : (
              <View style={{ gap: 6 }}>
                {selectedDayItems.map((item) => {
                  const done = primaryCheckboxField
                    ? parseCheckboxValue(item.props?.[primaryCheckboxField])
                    : false;
                  const pills = getRowPills(item, 2);
                  const itemSpan =
                    spanByDayAndNode.get(`${selectedIso}:${item.id}`) ??
                    spanByNodeId.get(item.id);
                  const multiDayLabel =
                    itemSpan && itemSpan.end && itemSpan.end > itemSpan.start
                      ? formatMultiDayAgendaLabel(itemSpan.start, itemSpan.end, selectedIso)
                      : null;
                  const rescheduleFieldName =
                    primaryDateField !== "updated_at" ? primaryDateField : "Date";
                  return (
                    <View key={item.id} style={styles.agendaItemWrap}>
                      {selectMode ? (
                        <Pressable
                          style={[
                            styles.agendaCheckBtn,
                            {
                              backgroundColor: selectedRowIdSet.has(item.id)
                                ? theme.accentBg
                                : theme.bg,
                              borderColor: selectedRowIdSet.has(item.id)
                                ? theme.accent
                                : theme.border,
                            },
                          ]}
                          onPress={() => toggleRowSelected(item.id)}
                        >
                          {selectedRowIdSet.has(item.id) ? (
                            <IconCheckSquare size={16} color={theme.accent} />
                          ) : (
                            <IconSquare size={16} color={theme.textMuted} />
                          )}
                        </Pressable>
                      ) : primaryCheckboxField ? (
                        <Pressable
                          style={[
                            styles.agendaCheckBtn,
                            {
                              backgroundColor: done ? theme.accentBg : theme.bg,
                              borderColor: done ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() => toggleDone(item)}
                        >
                          {done ? (
                            <IconCheckSquare size={16} color={theme.accent} />
                          ) : (
                            <IconSquare size={16} color={theme.textMuted} />
                          )}
                        </Pressable>
                      ) : null}
                      <Pressable
                        style={[
                          styles.agendaItemBtn,
                          {
                            backgroundColor:
                              selectMode && selectedRowIdSet.has(item.id)
                                ? theme.accentBg
                                : theme.bgElevated,
                            borderColor:
                              selectMode && selectedRowIdSet.has(item.id)
                                ? theme.accentBorder
                                : theme.border,
                          },
                        ]}
                        onPress={() => openOrSelectRow(item)}
                        onLongPress={() => {
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                          setActionRow(item);
                        }}
                      >
                        <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                          <Text
                            style={[
                              styles.agendaItemTitle,
                              {
                                color: done ? theme.textMuted : theme.text,
                                textDecorationLine: done ? "line-through" : "none",
                              },
                            ]}
                            numberOfLines={1}
                          >
                            {item.title || "Untitled"}
                          </Text>
                          {multiDayLabel ? (
                            <Text
                              style={[styles.agendaSpanTxt, { color: theme.accent }]}
                              numberOfLines={1}
                            >
                              {multiDayLabel}
                            </Text>
                          ) : null}
                          {pills.length > 0 && (
                            <View style={styles.pillWrap}>
                              {pills.map((p) => {
                                const c = pillColorsForOption(p.val, theme.mode, p.field.choiceColors);
                                return (
                                  <Pressable
                                    key={p.key}
                                    disabled={!p.linkedNode}
                                    onPress={() => {
                                      if (p.linkedNode) {
                                        void Haptics.selectionAsync();
                                        onOpenRow(p.linkedNode);
                                      }
                                    }}
                                    style={[
                                      styles.pill,
                                      { backgroundColor: c.bg, borderColor: c.border },
                                    ]}
                                  >
                                    <Text style={[styles.pillTxt, { color: c.fg }]}>
                                      {p.displayVal}
                                    </Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                          )}
                        </View>
                        {!selectMode && canEditNodeRow(item) && (
                          <Pressable
                            hitSlop={6}
                            accessibilityLabel={`Reschedule ${item.title || "item"}`}
                            style={[
                              styles.agendaRescheduleBtn,
                              { backgroundColor: theme.bg, borderColor: theme.border },
                            ]}
                            onPress={(e) => {
                              e.stopPropagation();
                              const existing = fieldsByName.get(rescheduleFieldName);
                              openCellEditor(
                                item,
                                existing && existing.fieldType === "date"
                                  ? existing
                                  : {
                                      name: rescheduleFieldName,
                                      kind: "date",
                                      fieldType: "date",
                                      choices: [],
                                    },
                              );
                            }}
                          >
                            <IconCalendar size={13} color={theme.accent} />
                          </Pressable>
                        )}
                        <IconChevronRight size={14} color={theme.textDim} />
                      </Pressable>
                    </View>
                  );
                })}
              </View>
            )}
          </View>

          {/* Calendar Period Summary Bar */}
          {calendarSummaryCol ? (
            <View
              style={[
                styles.calSummaryBar,
                { backgroundColor: theme.bgCard, borderColor: theme.border },
              ]}
            >
              <Text style={[styles.calSummaryLabel, { color: theme.textMuted }]}>
                {calendarSpan === "week"
                  ? "Week"
                  : calendarSpan === "day"
                    ? "Day"
                    : "Month"}{" "}
                · {calendarPeriodRows.length}{" "}
                {calendarPeriodRows.length === 1 ? "entry" : "entries"}
              </Text>
              <Pressable
                style={[
                  styles.calSummaryPill,
                  { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                ]}
                onPress={() => {
                  const aggs: Array<"sum" | "avg" | "min" | "max" | "count"> = [
                    "sum",
                    "avg",
                    "min",
                    "max",
                    "count",
                  ];
                  const idx = aggs.indexOf(calendarSummaryAgg);
                  const nextAgg = aggs[(idx >= 0 ? idx + 1 : 0) % aggs.length];
                  void Haptics.selectionAsync();
                  persistPatchActiveView({
                    calendarSummaryCol,
                    calendarSummaryAgg: nextAgg,
                  });
                }}
              >
                <Text style={[styles.calSummaryVal, { color: theme.accent }]}>
                  {calendarSummaryAgg.toUpperCase()} {calendarSummaryCol}: {calendarPeriodSummary}
                </Text>
              </Pressable>
            </View>
          ) : null}
        </View>
          );
          return primaryScroll ? (
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={[primaryScrollContentStyle, { paddingBottom: 28 }]}
              refreshControl={refreshControl}
              onScroll={onScroll}
              scrollEventThrottle={120}
              keyboardShouldPersistTaps="handled"
            >
              {unifiedScrollHeaderEl}
              {calBody}
            </ScrollView>
          ) : (
            calBody
          );
        })()
      ) : filteredAndSortedRows.length === 0 ? (
        primaryScroll && (listHeaderComponent || refreshControl) ? (
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={[primaryScrollContentStyle, { paddingBottom: 28 }]}
            refreshControl={refreshControl}
            onScroll={onScroll}
            scrollEventThrottle={120}
            keyboardShouldPersistTaps="handled"
          >
            {unifiedScrollHeaderEl}
            <View style={[styles.emptyBox, { borderColor: theme.border }]}>
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                {rows.length === 0 ? "No items yet." : "No items match this filter."}
              </Text>
            </View>
          </ScrollView>
        ) : (
          <View style={[styles.emptyBox, { borderColor: theme.border }]}>
            <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
              {rows.length === 0 ? "No items yet." : "No items match this filter."}
            </Text>
          </View>
        )
      ) : viewMode === "list" ? (
        /* 1. List View: Windowed mapped View (supports collapsible groups + expandable sub-items) */
        (() => {
          const isUniformListRowHeight =
            primaryScroll &&
            !(explicitGroups && explicitGroups.length > 0) &&
            !hasTableRowActions &&
            !hasVisibleListPillFields;
          const renderListRow = (node: TrackrNode, subMeta?: MobileSubItemRow) => {
            const done = primaryCheckboxField
              ? parseCheckboxValue(node.props?.[primaryCheckboxField])
              : false;
            const pills = getRowPills(node, 3);
            const hlStyle = highlightStyleFor(node);
            const isSubExpanded = Boolean(expandedSubParents[node.id]);
            const subBadge =
              subMeta && subMeta.childCount > 0
                ? formatSubItemBadge(subMeta.childCount, subMeta.doneCount)
                : "";
            const subAllDone = Boolean(
              subMeta && subMeta.childCount > 0 && subMeta.doneCount === subMeta.childCount,
            );
            return (
              <SwipeableListRow
                key={node.id}
                canToggleDone={Boolean(primaryCheckboxField) && !selectMode && canEditNodeRow(node)}
                isDone={done}
                onSwipeRight={() => toggleDone(node)}
                onSwipeLeft={() => setActionRow(node)}
                themeOk={theme.ok}
                themeAccent={theme.accent}
              >
              <Pressable
                style={[
                  styles.listRow,
                  isUniformListRowHeight && styles.listRowFixed,
                  {
                    borderBottomColor: theme.rowSep,
                    paddingLeft: 10 + (subMeta && subMeta.depth > 0 ? subMeta.depth * 16 : 0),
                    backgroundColor:
                      selectMode && selectedRowIdSet.has(node.id)
                        ? theme.accentBg
                        : theme.bg,
                  },
                  hlStyle,
                ]}
                onPress={() => openOrSelectRow(node)}
              >
                {subMeta && subMeta.childCount > 0 ? (
                  <Pressable
                    hitSlop={8}
                    style={{ paddingTop: 3 }}
                    onPress={(e) => {
                      e.stopPropagation();
                      toggleSubParent(node.id);
                    }}
                  >
                    {isSubExpanded ? (
                      <IconChevronDown size={14} color={theme.textMuted} />
                    ) : (
                      <IconChevronRight size={14} color={theme.textMuted} />
                    )}
                  </Pressable>
                ) : null}
                {selectMode ? (
                  <Pressable
                    hitSlop={8}
                    onPress={() => toggleRowSelected(node.id)}
                    style={{ paddingTop: 2 }}
                  >
                    {selectedRowIdSet.has(node.id) ? (
                      <IconCheckSquare size={17} color={theme.accent} />
                    ) : (
                      <IconSquare size={17} color={theme.textMuted} />
                    )}
                  </Pressable>
                ) : primaryCheckboxField ? (
                  <Pressable hitSlop={8} onPress={() => toggleDone(node)} style={{ paddingTop: 2 }}>
                    {done ? (
                      <IconCheckSquare size={17} color={theme.ok} />
                    ) : (
                      <IconSquare size={17} color={theme.textMuted} />
                    )}
                  </Pressable>
                ) : null}
                <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Text
                      style={[
                        styles.rowTitle,
                        {
                          flexShrink: 1,
                          color: done ? theme.textMuted : theme.text,
                          textDecorationLine: done ? "line-through" : "none",
                        },
                      ]}
                      numberOfLines={1}
                    >
                      {node.title || "Untitled"}
                    </Text>
                    {subBadge ? (
                      <View
                        style={[
                          styles.subItemBadge,
                          {
                            backgroundColor: subAllDone ? theme.okBg : theme.bgElevated,
                            borderColor: subAllDone ? theme.ok : theme.border,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.subItemBadgeTxt,
                            { color: subAllDone ? theme.ok : theme.textMuted },
                          ]}
                        >
                          {subBadge}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  {pills.length > 0 && (
                    <View style={styles.pillWrap}>
                      {pills.map((p) => {
                        const c = pillColorsForOption(p.val, theme.mode, p.field.choiceColors);
                        const isSel = p.field.kind === "select" && !p.field.computed;
                        const canTap = Boolean(p.linkedNode) || (isSel && canEditNodeRow(node));
                        return (
                          <Pressable
                            key={p.key}
                            disabled={!canTap}
                            onPress={() => {
                              if (p.linkedNode) {
                                void Haptics.selectionAsync();
                                onOpenRow(p.linkedNode);
                              } else if (isSel) {
                                openStatusPicker(node, p.field);
                              }
                            }}
                            style={[
                              styles.pill,
                              { backgroundColor: c.bg, borderColor: c.border },
                            ]}
                          >
                            <Text style={[styles.pillTxt, { color: c.fg }]} numberOfLines={1}>
                              {isSel ? p.displayVal : `${p.key}: ${p.displayVal}`}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                  {renderRowActionPills(node)}
                </View>
                {Boolean(activeSubItemField) && canCreateRow && (
                  <Pressable
                    hitSlop={6}
                    accessibilityLabel={`Add sub-item under ${node.title || "item"}`}
                    style={styles.subAddInlineBtn}
                    onPress={(e) => {
                      e.stopPropagation();
                      openAddSubItem(node);
                    }}
                  >
                    <IconPlus size={13} color={theme.textMuted} strokeWidth={2.2} />
                  </Pressable>
                )}
                <Pressable
                  hitSlop={8}
                  style={styles.rowMoreBtn}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setActionRow(node);
                  }}
                >
                  <IconMoreHorizontal size={15} color={theme.textMuted} />
                </Pressable>
              </Pressable>
              </SwipeableListRow>
            );
          };

          const renderListGroupHeader = (
            g: NonNullable<typeof explicitGroups>[number],
            isSelectGrp: boolean,
            grpField: DerivedField | undefined,
          ) => {
            const isClosed = Boolean(collapsedGroups[g.key]);
            const grpSums = computeGroupSummaries(g.items);
            const pillColors =
              isSelectGrp && g.key !== "__none__"
                ? pillColorsForOption(g.label, theme.mode, grpField?.choiceColors)
                : null;
            return (
              <Pressable
                style={[
                  styles.groupHeaderBtn,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setCollapsedGroups((prev) => ({ ...prev, [g.key]: !prev[g.key] }));
                }}
              >
                {isClosed ? (
                  <IconChevronRight size={13} color={theme.textMuted} />
                ) : (
                  <IconChevronDown size={13} color={theme.textMuted} />
                )}
                {pillColors ? (
                  <View
                    style={[
                      styles.pill,
                      { backgroundColor: pillColors.bg, borderColor: pillColors.border },
                    ]}
                  >
                    <Text style={[styles.pillTxt, { color: pillColors.fg }]} numberOfLines={1}>
                      {g.label}
                    </Text>
                  </View>
                ) : (
                  <Text style={[styles.groupHeaderLabel, { color: theme.text }]} numberOfLines={1}>
                    {g.label}
                  </Text>
                )}
                <Text style={[styles.groupCountBadge, { color: theme.textMuted }]}>
                  {g.items.length}
                </Text>
                {grpSums.slice(0, 2).map((gs) => (
                  <View
                    key={gs.col}
                    style={[
                      styles.groupSummaryChip,
                      { backgroundColor: theme.bg, borderColor: theme.border },
                    ]}
                  >
                    <Text style={[styles.groupSummaryChipTxt, { color: theme.textMuted }]} numberOfLines={1}>
                      {gs.col}: <Text style={{ color: theme.textSoft, fontWeight: "600" }}>{gs.text}</Text>
                    </Text>
                  </View>
                ))}
                <View style={{ flex: 1 }} />
                {canCreateRow && canQuickAddInGroup && g.key !== "__none__" && (
                  <Pressable
                    hitSlop={6}
                    style={styles.groupAddMiniBtn}
                    onPress={(e) => {
                      e.stopPropagation();
                      openGroupQuickAdd(g);
                    }}
                  >
                    <IconPlus size={13} color={theme.textMuted} strokeWidth={2.2} />
                  </Pressable>
                )}
              </Pressable>
            );
          };

          if (primaryScroll) {
            const grpField = explicitGroups?.length
              ? fieldsByName.get(explicitGroupFieldName)
              : undefined;
            const isSelectGrp = grpField?.kind === "select";
            return (
              <FlatList
                data={listFlatItems}
                keyExtractor={(item) =>
                  item.kind === "group" ? `grp-${item.group.key}` : `row-${item.entry.node.id}`
                }
                getItemLayout={isUniformListRowHeight ? listRowGetItemLayout : undefined}
                renderItem={({ item }) =>
                  item.kind === "group" ? (
                    renderListGroupHeader(item.group, isSelectGrp, grpField)
                  ) : (
                    <MemoCollectionCell
                      node={item.entry.node}
                      selected={selectMode && selectedRowIdSet.has(item.entry.node.id)}
                      selectMode={selectMode}
                      runningKey={
                        runningAutomationKey &&
                        runningAutomationKey.endsWith(`:${item.entry.node.id}`)
                          ? runningAutomationKey
                          : null
                      }
                      subDepth={item.entry.depth}
                      subExpanded={Boolean(expandedSubParents[item.entry.node.id])}
                      subHasChildren={item.entry.childCount > 0}
                      layoutVersion={rowLayoutVersion}
                      render={() => renderListRow(item.entry.node, item.entry)}
                    />
                  )
                }
                ListHeaderComponent={unifiedScrollHeaderEl}
                refreshControl={refreshControl}
                onScroll={onScroll}
                scrollEventThrottle={120}
                onEndReached={handleLoadNextPage}
                onEndReachedThreshold={0.4}
                initialNumToRender={16}
                maxToRenderPerBatch={12}
                windowSize={7}
                removeClippedSubviews
                style={[styles.listWrap, { flex: 1 }]}
                contentContainerStyle={[primaryScrollContentStyle, { paddingBottom: 28 }]}
                keyboardShouldPersistTaps="handled"
              />
            );
          }

          if (explicitGroups && explicitGroups.length > 0) {
            const grpField = fieldsByName.get(explicitGroupFieldName);
            const isSelectGrp = grpField?.kind === "select";
            return (
              <View style={styles.listWrap}>
                {explicitGroups.map((g) => {
                  const isClosed = Boolean(collapsedGroups[g.key]);
                  return (
                    <View key={g.key}>
                      {renderListGroupHeader(g, isSelectGrp, grpField)}
                      {!isClosed &&
                        buildMobileSubItemTree(g.visibleItems, activeSubItemField, expandedSubParents).map(
                          (entry) => renderListRow(entry.node, entry),
                        )}
                    </View>
                  );
                })}
              </View>
            );
          }

          return (
            <View style={styles.listWrap}>
              {buildMobileSubItemTree(displayedRows, activeSubItemField, expandedSubParents).map(
                (entry) => renderListRow(entry.node, entry),
              )}
            </View>
          );
        })()
      ) : viewMode === "table" ? (
        /* 2. Table View: Full-width collection table (expands to fill phone width, scrolls horizontally only when columns overflow) */
        (() => {
          const BASE_TITLE_W = 172;
          const BASE_PROP_W = 122;
          const canShowAddCol = Boolean(canMutateConfig && !isViewLocked);
          const ADD_COL_W = canShowAddCol ? 44 : 0;
          const ACTION_COL_W = hasTableRowActions ? 140 : 0;
          const fallbackAvailW = Math.max(260, windowWidth - (compact ? 52 : 32));
          const availTableW = Math.max(
            0,
            (tableContainerWidth > 0 ? tableContainerWidth : fallbackAvailW) - 2,
          );
          const naturalTableW =
            BASE_TITLE_W + visibleTableCols.length * BASE_PROP_W + ADD_COL_W + ACTION_COL_W;
          const extraTableW = Math.max(0, availTableW - naturalTableW);
          const titleExtra =
            visibleTableCols.length === 0 ? extraTableW : Math.round(extraTableW * 0.45);
          const titleColWidth = BASE_TITLE_W + titleExtra;
          const propColWidth =
            visibleTableCols.length > 0
              ? BASE_PROP_W + Math.floor((extraTableW - titleExtra) / visibleTableCols.length)
              : BASE_PROP_W;
          const totalTableWidth =
            titleColWidth + visibleTableCols.length * propColWidth + ADD_COL_W + ACTION_COL_W;
          const tableNeedsScroll = naturalTableW > availTableW;
          const titleHasRightBorder =
            visibleTableCols.length > 0 || canShowAddCol || hasTableRowActions;
          const stickyTitleStyle = tableNeedsScroll
            ? {
                zIndex: 4,
                elevation: 2,
                backgroundColor: theme.bg,
                borderRightColor: theme.borderStrong,
                borderRightWidth: 1,
                transform: [{ translateX: tableScrollXClamped }],
              }
            : null;
          const titleCellStyle = [
            styles.tableTitleCell,
            {
              width: titleColWidth,
              borderRightColor: theme.rowSep,
              borderRightWidth: titleHasRightBorder ? StyleSheet.hairlineWidth : 0,
            },
          ];
          const propCellStyles = visibleTableCols.map((_, colIdx) => [
            styles.tablePropCell,
            {
              width: propColWidth,
              borderRightColor: theme.rowSep,
              borderRightWidth:
                colIdx < visibleTableCols.length - 1 || canShowAddCol || hasTableRowActions
                  ? StyleSheet.hairlineWidth
                  : 0,
            },
          ]);
          const addColCellStyle = [
            styles.tableAddColCell,
            {
              borderRightColor: theme.rowSep,
              borderRightWidth: hasTableRowActions ? StyleSheet.hairlineWidth : 0,
            },
          ];
          const actionColCellStyle = [styles.tableActionCell, { borderRightWidth: 0 }];

          const tableSummaryFooter =
            (extActiveView?.colSummaries &&
              Object.values(extActiveView.colSummaries).some((a) => a && a !== "none")) ||
            (canMutateConfig && !isViewLocked && visibleTableCols.length > 0) ? (
              <View
                style={[
                  styles.tableRow,
                  {
                    backgroundColor: theme.bg,
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: theme.border,
                  },
                ]}
              >
                <Animated.View style={[titleCellStyle, stickyTitleStyle]}>
                  <Text style={[styles.tableHeadTxt, { color: theme.textMuted }]}>
                    Count {filteredAndSortedRows.length}
                  </Text>
                </Animated.View>
                {visibleTableCols.map((col, colIdx) => {
                  const label = summaryByCol[col.name] ?? "";
                  const canPickSummary = Boolean(canMutateConfig && !isViewLocked);
                  return (
                    <Pressable
                      key={`sum-${col.name}`}
                      disabled={!canPickSummary}
                      style={propCellStyles[colIdx]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSummaryPickerCol(col);
                      }}
                    >
                      {label ? (
                        <Text style={[styles.tableHeadTxt, { color: theme.textSoft }]} numberOfLines={1}>
                          {label}
                        </Text>
                      ) : canPickSummary ? (
                        <Text style={[styles.tableHeadTxt, { color: theme.textDim, fontWeight: "400" }]} numberOfLines={1}>
                          Calculate
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                })}
                {canShowAddCol && <View style={addColCellStyle} />}
                {hasTableRowActions && <View style={actionColCellStyle} />}
              </View>
            ) : null;

          return (
        <Animated.ScrollView
          horizontal
          nestedScrollEnabled
          scrollEnabled={tableNeedsScroll}
          showsHorizontalScrollIndicator={false}
          scrollEventThrottle={16}
          onScroll={handleTableHorizontalScroll}
          style={[styles.tableOuter, { borderColor: theme.border }, primaryScroll && { flex: 1 }]}
          contentContainerStyle={primaryScroll ? { minWidth: "100%", flexGrow: 1 } : { minWidth: "100%" }}
          onLayout={(e) => {
            const w = Math.floor(e.nativeEvent.layout.width);
            if (w > 0 && w !== tableContainerWidth) setTableContainerWidth(w);
          }}
        >
          <View style={[{ minWidth: Math.max(availTableW, totalTableWidth) }, primaryScroll && { flex: 1 }]}>
            {/* Header Row */}
            <View
              style={[
                styles.tableRow,
                {
                  backgroundColor: theme.bg,
                  borderBottomColor: theme.border,
                },
              ]}
            >
              <Animated.View style={[titleCellStyle, stickyTitleStyle]}>
                <Pressable
                  style={{ flex: 1 }}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    const nextDir: "asc" | "desc" =
                      primarySort?.field === "__title__" && primarySort.dir === "asc"
                        ? "desc"
                        : "asc";
                    if (isViewLocked) {
                      Alert.alert("View locked", "Unlock this view to change sort order.");
                      return;
                    }
                    setSortRules([{ field: "__title__", dir: nextDir }]);
                    persistPatchActiveView({
                      sortField: "title",
                      sortDir: nextDir,
                      sorts: [{ field: "title", dir: nextDir }],
                    });
                  }}
                >
                  <Text style={[styles.tableHeadTxt, { color: theme.textMuted }]}>
                    Name{primarySort?.field === "__title__" ? (primarySort.dir === "asc" ? " ↑" : " ↓") : ""}
                  </Text>
                </Pressable>
              </Animated.View>
              {visibleTableCols.map((col, colIdx) => {
                const isSortedCol = primarySort?.field === col.name;
                const sortArrow = isSortedCol ? (primarySort.dir === "asc" ? " ↑" : " ↓") : "";
                const compPrefix = col.computed
                  ? col.localComputedSpec?.type === "rollup" ||
                    (col.modelField?.doc && /@rollup\b/i.test(col.modelField.doc))
                    ? "Σ "
                    : "ƒ "
                  : "";
                return (
                  <Pressable
                    key={col.name}
                    style={propCellStyles[colIdx]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setColumnMenuCol(col);
                    }}
                  >
                    <Text
                      style={[
                        styles.tableHeadTxt,
                        { color: isSortedCol ? theme.accent : theme.textMuted },
                      ]}
                      numberOfLines={1}
                    >
                      {col.fieldType === "relation" && (col.twoWay || col.reverseField) ? "⇄ " : ""}
                      {compPrefix}
                      {col.name}
                      {sortArrow}
                    </Text>
                  </Pressable>
                );
              })}
              {canShowAddCol && (
                <Pressable
                  accessibilityLabel="Add property column"
                  style={addColCellStyle}
                  onPress={() => openPropertiesSheet("add")}
                >
                  <IconPlus size={14} color={theme.textMuted} strokeWidth={2.2} />
                </Pressable>
              )}
              {hasTableRowActions && (
                <View style={actionColCellStyle}>
                  <Text style={[styles.tableHeadTxt, { color: theme.textMuted }]}>Actions</Text>
                </View>
              )}
            </View>

            {/* Data Rows (grouped if activeSavedView.groupBy is configured; supports expandable sub-items) */}
            {(() => {
              const buildSubRows = (list: TrackrNode[]): MobileSubItemRow[] =>
                buildMobileSubItemTree(list, activeSubItemField, expandedSubParents);

              const isFixedTableRowHeight =
                primaryScroll &&
                !(explicitGroups && explicitGroups.length > 0) &&
                !hasTableRowActions;

              const renderTableDataRow = (node: TrackrNode, subMeta?: MobileSubItemRow) => {
                const hlStyle = highlightStyleFor(node);
                const isSubExpanded = Boolean(expandedSubParents[node.id]);
                const subBadge =
                  subMeta && subMeta.childCount > 0
                    ? formatSubItemBadge(subMeta.childCount, subMeta.doneCount)
                    : "";
                const subAllDone = Boolean(
                  subMeta && subMeta.childCount > 0 && subMeta.doneCount === subMeta.childCount,
                );
                return (
                  <View
                    key={node.id}
                    style={[
                      styles.tableRow,
                      isFixedTableRowHeight && styles.tableRowFixed,
                      { borderBottomColor: theme.rowSep },
                      hlStyle,
                    ]}
                  >
                    <Animated.View style={[titleCellStyle, stickyTitleStyle]}>
                      <Pressable
                        style={{
                          flex: 1,
                          minWidth: 0,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 5,
                          paddingLeft: subMeta && subMeta.depth > 0 ? subMeta.depth * 14 : 0,
                        }}
                        onPress={() => openOrSelectRow(node)}
                      >
                        {subMeta && subMeta.childCount > 0 ? (
                          <Pressable
                            hitSlop={8}
                            onPress={(e) => {
                              e.stopPropagation();
                              toggleSubParent(node.id);
                            }}
                          >
                            {isSubExpanded ? (
                              <IconChevronDown size={13} color={theme.textMuted} />
                            ) : (
                              <IconChevronRight size={13} color={theme.textMuted} />
                            )}
                          </Pressable>
                        ) : null}
                        {selectMode && (
                          selectedRowIdSet.has(node.id) ? (
                            <IconCheckSquare size={15} color={theme.accent} />
                          ) : (
                            <IconSquare size={15} color={theme.textMuted} />
                          )
                        )}
                        <Text
                          style={[styles.tableTitleTxt, { flexShrink: 1, color: theme.text }]}
                          numberOfLines={1}
                        >
                          {node.title || "Untitled"}
                        </Text>
                        {subBadge ? (
                          <View
                            style={[
                              styles.subItemBadge,
                              {
                                backgroundColor: subAllDone ? theme.okBg : theme.bgElevated,
                                borderColor: subAllDone ? theme.ok : theme.border,
                              },
                            ]}
                          >
                            <Text
                              style={[
                                styles.subItemBadgeTxt,
                                { color: subAllDone ? theme.ok : theme.textMuted },
                              ]}
                            >
                              {subBadge}
                            </Text>
                          </View>
                        ) : null}
                      </Pressable>
                      {Boolean(activeSubItemField) && canCreateRow && (
                        <Pressable
                          hitSlop={6}
                          accessibilityLabel={`Add sub-item under ${node.title || "item"}`}
                          onPress={(e) => {
                            e.stopPropagation();
                            openAddSubItem(node);
                          }}
                        >
                          <IconPlus size={13} color={theme.textDim} strokeWidth={2.2} />
                        </Pressable>
                      )}
                      <Pressable
                        hitSlop={6}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setActionRow(node);
                        }}
                      >
                        <IconMoreHorizontal size={14} color={theme.textDim} />
                      </Pressable>
                    </Animated.View>

                    {visibleTableCols.map((col, colIdx) => {
                      if (col.computed) {
                        const comp = getComputedResult(node, col);
                        const isRollup =
                          comp?.kind === "rollup" || col.localComputedSpec?.type === "rollup";
                        const pct =
                          !comp?.error &&
                          typeof comp?.percent === "number" &&
                          Number.isFinite(comp.percent)
                            ? Math.max(0, Math.min(100, Math.round(comp.percent)))
                            : null;
                        return (
                          <Pressable
                            key={col.name}
                            disabled={!selectMode}
                            onPress={() => selectMode && toggleRowSelected(node.id)}
                            style={propCellStyles[colIdx]}
                          >
                            {comp ? (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flex: 1 }}>
                                <Text
                                  style={{
                                    fontSize: 10,
                                    fontWeight: "700",
                                    color: comp.error ? theme.err : theme.accent,
                                  }}
                                >
                                  {isRollup ? "Σ" : "ƒ"}
                                </Text>
                                {pct !== null ? (
                                  <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flex: 1 }}>
                                    <View style={[styles.tableProgTrack, { backgroundColor: theme.bgElevated }]}>
                                      <View
                                        style={[
                                          styles.tableProgFill,
                                          {
                                            width: `${pct}%`,
                                            backgroundColor: pct >= 100 ? theme.ok : theme.accent,
                                          },
                                        ]}
                                      />
                                    </View>
                                    <Text style={[styles.tableCellTxt, { color: theme.textSoft, fontSize: 11.5 }]} numberOfLines={1}>
                                      {pct}%
                                    </Text>
                                  </View>
                                ) : (
                                  <Text
                                    style={[
                                      styles.tableCellTxt,
                                      {
                                        color: comp.error ? theme.err : theme.accent,
                                        fontStyle: comp.error ? "normal" : "italic",
                                        flexShrink: 1,
                                      },
                                    ]}
                                    numberOfLines={1}
                                  >
                                    {comp.error ? `! ${comp.error}` : comp.display}
                                  </Text>
                                )}
                              </View>
                            ) : null}
                          </Pressable>
                        );
                      }
                      const raw = getCellValue(node, col);
                      if (col.kind === "checkbox") {
                        const checked = parseCheckboxValue(raw);
                        return (
                          <Pressable
                            key={col.name}
                            style={propCellStyles[colIdx]}
                            onPress={() => {
                              if (selectMode) {
                                toggleRowSelected(node.id);
                                return;
                              }
                              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                              safeUpdateRowProps(node, { [col.name]: !checked });
                            }}
                          >
                            {checked ? (
                              <IconCheckSquare size={16} color={theme.ok} />
                            ) : (
                              <IconSquare size={16} color={theme.textMuted} />
                            )}
                          </Pressable>
                        );
                      }
                      if (col.kind === "select") {
                        const rawStr = String(raw ?? "").trim();
                        const tokens =
                          col.fieldType === "multiselect"
                            ? rawStr
                                .split(",")
                                .map((s) => s.trim())
                                .filter(Boolean)
                            : rawStr
                              ? [rawStr]
                              : [];
                        return (
                          <Pressable
                            key={col.name}
                            style={propCellStyles[colIdx]}
                            onPress={() =>
                              selectMode ? toggleRowSelected(node.id) : openStatusPicker(node, col)
                            }
                          >
                            {tokens.length > 0 ? (
                              <View style={{ flexDirection: "row", flexWrap: "nowrap", gap: 4, alignItems: "center", overflow: "hidden" }}>
                                {tokens.slice(0, 2).map((tok) => {
                                  const c = pillColorsForOption(tok, theme.mode, col.choiceColors);
                                  const linked = resolveWikilinkNode(tok);
                                  const label = stripWikilinkBrackets(tok);
                                  return linked && !selectMode ? (
                                    <Pressable
                                      key={tok}
                                      style={[
                                        styles.tablePill,
                                        { backgroundColor: c.bg, borderColor: c.border },
                                      ]}
                                      onPress={(e) => {
                                        e.stopPropagation();
                                        void Haptics.selectionAsync();
                                        onOpenRow(linked);
                                      }}
                                    >
                                      <Text style={[styles.tablePillTxt, { color: c.fg }]} numberOfLines={1}>
                                        {label} ↗
                                      </Text>
                                    </Pressable>
                                  ) : (
                                    <View
                                      key={tok}
                                      style={[
                                        styles.tablePill,
                                        { backgroundColor: c.bg, borderColor: c.border },
                                      ]}
                                    >
                                      <Text style={[styles.tablePillTxt, { color: c.fg }]} numberOfLines={1}>
                                        {label}
                                      </Text>
                                    </View>
                                  );
                                })}
                                {tokens.length > 2 && (
                                  <View
                                    style={[
                                      styles.tablePill,
                                      { backgroundColor: theme.bgElevated, borderColor: theme.border },
                                    ]}
                                  >
                                    <Text style={[styles.tablePillTxt, { color: theme.textMuted }]}>
                                      +{tokens.length - 2}
                                    </Text>
                                  </View>
                                )}
                              </View>
                            ) : null}
                          </Pressable>
                        );
                      }
                      if (col.fieldType === "relation") {
                        const targets = resolveRelationTargets(raw);
                        return (
                          <Pressable
                            key={col.name}
                            style={propCellStyles[colIdx]}
                            onPress={() =>
                              selectMode ? toggleRowSelected(node.id) : openCellEditor(node, col)
                            }
                          >
                            {targets.length > 0 ? (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flex: 1 }}>
                                {targets.slice(0, 2).map((t) => (
                                  <Pressable
                                    key={t.id}
                                    disabled={selectMode || !t.node}
                                    style={[
                                      styles.tablePill,
                                      { backgroundColor: theme.bgElevated, borderColor: theme.border, maxWidth: 82 },
                                    ]}
                                    onPress={(e) => {
                                      if (selectMode) {
                                        toggleRowSelected(node.id);
                                        return;
                                      }
                                      if (t.node) {
                                        e.stopPropagation();
                                        void Haptics.selectionAsync();
                                        onOpenRow(t.node);
                                      } else {
                                        openCellEditor(node, col);
                                      }
                                    }}
                                  >
                                    <Text
                                      style={[styles.tablePillTxt, { color: theme.accent }]}
                                      numberOfLines={1}
                                    >
                                      {t.label}
                                    </Text>
                                  </Pressable>
                                ))}
                                {targets.length > 2 && (
                                  <Text style={{ fontSize: 10.5, color: theme.textMuted }}>
                                    +{targets.length - 2}
                                  </Text>
                                )}
                                {!selectMode && canEditNodeRow(node) && (
                                  <Pressable
                                    hitSlop={6}
                                    style={{ marginLeft: "auto" }}
                                    onPress={(e) => {
                                      e.stopPropagation();
                                      openCellEditor(node, col);
                                    }}
                                  >
                                    <IconEdit size={11} color={theme.textDim} />
                                  </Pressable>
                                )}
                              </View>
                            ) : null}
                          </Pressable>
                        );
                      }
                      if (col.fieldType === "progress") {
                        const num = Number(String(raw ?? "").replace(/%/g, "").trim());
                        const hasPct = raw !== undefined && raw !== null && raw !== "" && Number.isFinite(num);
                        const pct = hasPct ? Math.max(0, Math.min(100, Math.round(num))) : 0;
                        return (
                          <Pressable
                            key={col.name}
                            style={propCellStyles[colIdx]}
                            onPress={() =>
                              selectMode ? toggleRowSelected(node.id) : openCellEditor(node, col)
                            }
                          >
                            {hasPct ? (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 5, flex: 1 }}>
                                <View style={[styles.tableProgTrack, { backgroundColor: theme.bgElevated }]}>
                                  <View
                                    style={[
                                      styles.tableProgFill,
                                      {
                                        width: `${pct}%`,
                                        backgroundColor: pct >= 100 ? theme.ok : theme.accent,
                                      },
                                    ]}
                                  />
                                </View>
                                <Text style={[styles.tableCellTxt, { color: theme.textSoft, fontSize: 11.5 }]}>
                                  {pct}%
                                </Text>
                              </View>
                            ) : null}
                          </Pressable>
                        );
                      }
                      if (col.fieldType === "rating") {
                        const num = Number(raw);
                        const hasRating =
                          raw !== undefined && raw !== null && raw !== "" && Number.isFinite(num) && num > 0;
                        const stars = hasRating ? Math.max(0, Math.min(5, Math.round(num))) : 0;
                        return (
                          <Pressable
                            key={col.name}
                            style={propCellStyles[colIdx]}
                            onPress={() =>
                              selectMode ? toggleRowSelected(node.id) : openCellEditor(node, col)
                            }
                          >
                            {hasRating ? (
                              <Text style={{ fontSize: 12.5, letterSpacing: 1 }} numberOfLines={1}>
                                <Text style={{ color: "#f59e0b" }}>{"★".repeat(stars)}</Text>
                                <Text style={{ color: theme.textDim }}>{"☆".repeat(5 - stars)}</Text>
                              </Text>
                            ) : null}
                          </Pressable>
                        );
                      }
                      if (
                        col.fieldType === "url" ||
                        col.fieldType === "email" ||
                        col.fieldType === "phone"
                      ) {
                        const strVal = raw !== undefined && raw !== null ? String(raw).trim() : "";
                        const handleOpenExternal = () => {
                          if (!strVal) return;
                          void Haptics.selectionAsync();
                          if (col.fieldType === "url") {
                            const href = /^https?:\/\//i.test(strVal) ? strVal : `https://${strVal}`;
                            void openSafeExternalUrl(href);
                          } else if (col.fieldType === "email") {
                            void Linking.openURL(`mailto:${strVal}`).catch(() => {});
                          } else {
                            void Linking.openURL(`tel:${strVal.replace(/[^+\d#*]/g, "")}`).catch(() => {});
                          }
                        };
                        return (
                          <Pressable
                            key={col.name}
                            style={propCellStyles[colIdx]}
                            onPress={() =>
                              selectMode ? toggleRowSelected(node.id) : openCellEditor(node, col)
                            }
                          >
                            {strVal ? (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flex: 1 }}>
                                <Text
                                  style={[styles.tableCellTxt, { color: theme.accent, flex: 1 }]}
                                  numberOfLines={1}
                                >
                                  {strVal}
                                </Text>
                                {!selectMode && (
                                  <Pressable
                                    hitSlop={6}
                                    accessibilityLabel={`Open ${col.fieldType}`}
                                    onPress={(e) => {
                                      e.stopPropagation();
                                      handleOpenExternal();
                                    }}
                                  >
                                    <IconExternalLink size={12} color={theme.accent} />
                                  </Pressable>
                                )}
                              </View>
                            ) : null}
                          </Pressable>
                        );
                      }
                      const displayVal =
                        raw !== undefined && raw !== null && raw !== ""
                          ? col.fieldType === "currency"
                            ? `${col.currencySymbol || "$"}${raw}`
                            : stripWikilinkBrackets(String(raw))
                          : "";
                      return (
                        <Pressable
                          key={col.name}
                          style={propCellStyles[colIdx]}
                          onPress={() =>
                            selectMode ? toggleRowSelected(node.id) : openCellEditor(node, col)
                          }
                        >
                          {displayVal ? (
                            <Text
                              style={[styles.tableCellTxt, { color: theme.textSoft }]}
                              numberOfLines={1}
                            >
                              {displayVal}
                            </Text>
                          ) : null}
                        </Pressable>
                      );
                    })}
                    {canShowAddCol && (
                      <View style={addColCellStyle} />
                    )}
                    {hasTableRowActions && (
                      <View style={actionColCellStyle}>
                        {renderRowActionPills(node) ?? null}
                      </View>
                    )}
                  </View>
                );
              };

              const renderTableGroupHeader = (
                g: NonNullable<typeof explicitGroups>[number],
                isSelectGrp: boolean,
                grpField: DerivedField | undefined,
              ) => {
                const isClosed = Boolean(collapsedGroups[g.key]);
                const grpSums = computeGroupSummaries(g.items);
                const pillColors =
                  isSelectGrp && g.key !== "__none__"
                    ? pillColorsForOption(g.label, theme.mode, grpField?.choiceColors)
                    : null;
                return (
                  <Pressable
                    style={[
                      styles.tableGroupRow,
                      { backgroundColor: theme.surfaceHover, borderBottomColor: theme.rowSep },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setCollapsedGroups((prev) => ({ ...prev, [g.key]: !prev[g.key] }));
                    }}
                  >
                    {isClosed ? (
                      <IconChevronRight size={13} color={theme.textMuted} />
                    ) : (
                      <IconChevronDown size={13} color={theme.textMuted} />
                    )}
                    {pillColors ? (
                      <View
                        style={[
                          styles.pill,
                          { backgroundColor: pillColors.bg, borderColor: pillColors.border },
                        ]}
                      >
                        <Text style={[styles.pillTxt, { color: pillColors.fg }]} numberOfLines={1}>
                          {g.label}
                        </Text>
                      </View>
                    ) : (
                      <Text style={[styles.groupHeaderLabel, { flex: 0, color: theme.text }]} numberOfLines={1}>
                        {g.label}
                      </Text>
                    )}
                    <Text style={[styles.groupCountBadge, { color: theme.textMuted }]}>
                      {g.items.length}
                    </Text>
                    {grpSums.map((gs) => (
                      <View
                        key={gs.col}
                        style={[
                          styles.groupSummaryChip,
                          { backgroundColor: theme.bg, borderColor: theme.border },
                        ]}
                      >
                        <Text style={[styles.groupSummaryChipTxt, { color: theme.textMuted }]} numberOfLines={1}>
                          {gs.col}: <Text style={{ color: theme.textSoft, fontWeight: "600" }}>{gs.text}</Text>
                        </Text>
                      </View>
                    ))}
                    {canCreateRow && canQuickAddInGroup && g.key !== "__none__" && (
                      <Pressable
                        hitSlop={6}
                        accessibilityLabel={`Add item in ${g.label}`}
                        style={styles.groupAddMiniBtn}
                        onPress={(e) => {
                          e.stopPropagation();
                          openGroupQuickAdd(g);
                        }}
                      >
                        <IconPlus size={13} color={theme.textMuted} strokeWidth={2.2} />
                      </Pressable>
                    )}
                  </Pressable>
                );
              };

              if (primaryScroll) {
                const grpField = explicitGroups?.length
                  ? fieldsByName.get(explicitGroupFieldName)
                  : undefined;
                const isSelectGrp = grpField?.kind === "select";
                return (
                  <FlatList
                    data={tableFlatItems}
                    keyExtractor={(item) =>
                      item.kind === "group" ? `tgrp-${item.group.key}` : `trow-${item.entry.node.id}`
                    }
                    getItemLayout={isFixedTableRowHeight ? tableRowGetItemLayout : undefined}
                    renderItem={({ item }) =>
                      item.kind === "group" ? (
                        renderTableGroupHeader(item.group, isSelectGrp, grpField)
                      ) : (
                        <MemoCollectionCell
                          node={item.entry.node}
                          selected={selectMode && selectedRowIdSet.has(item.entry.node.id)}
                          selectMode={selectMode}
                          runningKey={
                            runningAutomationKey &&
                            runningAutomationKey.endsWith(`:${item.entry.node.id}`)
                              ? runningAutomationKey
                              : null
                          }
                          subDepth={item.entry.depth}
                          subExpanded={Boolean(expandedSubParents[item.entry.node.id])}
                          subHasChildren={item.entry.childCount > 0}
                          layoutVersion={rowLayoutVersion}
                          extraSig={`${totalTableWidth}:${availTableW}`}
                          render={() => renderTableDataRow(item.entry.node, item.entry)}
                        />
                      )
                    }
                    ListFooterComponent={tableSummaryFooter ?? undefined}
                    refreshControl={refreshControl}
                    onScroll={onScroll}
                    scrollEventThrottle={120}
                    onEndReached={handleLoadNextPage}
                    onEndReachedThreshold={0.4}
                    initialNumToRender={18}
                    maxToRenderPerBatch={14}
                    windowSize={7}
                    removeClippedSubviews
                    style={{ flex: 1 }}
                    contentContainerStyle={{ paddingBottom: 24 }}
                    keyboardShouldPersistTaps="handled"
                  />
                );
              }

              if (explicitGroups && explicitGroups.length > 0) {
                const grpField = fieldsByName.get(explicitGroupFieldName);
                const isSelectGrp = grpField?.kind === "select";
                return explicitGroups.map((g) => {
                  const isClosed = Boolean(collapsedGroups[g.key]);
                  return (
                    <React.Fragment key={g.key}>
                      {renderTableGroupHeader(g, isSelectGrp, grpField)}
                      {!isClosed &&
                        buildSubRows(g.visibleItems).map((entry) => renderTableDataRow(entry.node, entry))}
                    </React.Fragment>
                  );
                });
              }

              return buildSubRows(displayedRows).map((entry) =>
                renderTableDataRow(entry.node, entry),
              );
            })()}
            {/* Tappable Column Summaries Footer Row (inline/embedded mode; primaryScroll renders it as FlatList footer) */}
            {!primaryScroll && tableSummaryFooter}
          </View>
        </Animated.ScrollView>
          );
        })()
      ) : viewMode === "cards" ? (
        /* 3. Cards View: FlatList when primaryScroll, windowed mapped View when embedded inside ScrollView */
        (() => {
          const grpField = explicitGroups?.length
            ? fieldsByName.get(explicitGroupFieldName)
            : undefined;
          const isSelectGrp = grpField?.kind === "select";
          const renderCardsGroupHeader = (g: NonNullable<typeof explicitGroups>[number]) => {
            const isClosed = Boolean(collapsedGroups[g.key]);
            const grpSums = computeGroupSummaries(g.items);
            const pillColors =
              isSelectGrp && g.key !== "__none__"
                ? pillColorsForOption(g.label, theme.mode, grpField?.choiceColors)
                : null;
            return (
              <Pressable
                style={[
                  styles.groupHeaderBtn,
                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setCollapsedGroups((prev) => ({ ...prev, [g.key]: !prev[g.key] }));
                }}
              >
                {isClosed ? (
                  <IconChevronRight size={13} color={theme.textMuted} />
                ) : (
                  <IconChevronDown size={13} color={theme.textMuted} />
                )}
                {pillColors ? (
                  <View
                    style={[
                      styles.pill,
                      { backgroundColor: pillColors.bg, borderColor: pillColors.border },
                    ]}
                  >
                    <Text style={[styles.pillTxt, { color: pillColors.fg }]} numberOfLines={1}>
                      {g.label}
                    </Text>
                  </View>
                ) : (
                  <Text style={[styles.groupHeaderLabel, { color: theme.text }]} numberOfLines={1}>
                    {g.label}
                  </Text>
                )}
                <Text style={[styles.groupCountBadge, { color: theme.textMuted }]}>
                  {g.items.length}
                </Text>
                {grpSums.slice(0, 2).map((gs) => (
                  <View
                    key={gs.col}
                    style={[
                      styles.groupSummaryChip,
                      { backgroundColor: theme.bg, borderColor: theme.border },
                    ]}
                  >
                    <Text style={[styles.groupSummaryChipTxt, { color: theme.textMuted }]} numberOfLines={1}>
                      {gs.col}: <Text style={{ color: theme.textSoft, fontWeight: "600" }}>{gs.text}</Text>
                    </Text>
                  </View>
                ))}
                <View style={{ flex: 1 }} />
                {canCreateRow && canQuickAddInGroup && g.key !== "__none__" && (
                  <Pressable
                    hitSlop={6}
                    accessibilityLabel={`Add item in ${g.label}`}
                    style={styles.groupAddMiniBtn}
                    onPress={(e) => {
                      e.stopPropagation();
                      openGroupQuickAdd(g);
                    }}
                  >
                    <IconPlus size={13} color={theme.textMuted} strokeWidth={2.2} />
                  </Pressable>
                )}
              </Pressable>
            );
          };

          if (primaryScroll) {
            return (
              <FlatList
                data={cardFlatItems}
                keyExtractor={(item) =>
                  item.kind === "group" ? `cgrp-${item.group.key}` : `card-${item.node.id}`
                }
                renderItem={({ item }) =>
                  item.kind === "group" ? (
                    renderCardsGroupHeader(item.group)
                  ) : (
                    <MemoCollectionCell
                      node={item.node}
                      selected={selectMode && selectedRowIdSet.has(item.node.id)}
                      selectMode={selectMode}
                      runningKey={
                        runningAutomationKey &&
                        runningAutomationKey.endsWith(`:${item.node.id}`)
                          ? runningAutomationKey
                          : null
                      }
                      subDepth={0}
                      subExpanded={false}
                      subHasChildren={false}
                      layoutVersion={rowLayoutVersion}
                      render={() => renderCard(item.node, true)}
                    />
                  )
                }
                ListHeaderComponent={unifiedScrollHeaderEl}
                refreshControl={refreshControl}
                onScroll={onScroll}
                scrollEventThrottle={120}
                onEndReached={handleLoadNextPage}
                onEndReachedThreshold={0.4}
                initialNumToRender={10}
                maxToRenderPerBatch={8}
                windowSize={5}
                removeClippedSubviews
                onViewableItemsChanged={onViewableCardFlatItemsChangedRef.current}
                viewabilityConfig={viewabilityConfigRef.current}
                style={{ flex: 1 }}
                contentContainerStyle={[styles.cardsGrid, primaryScrollContentStyle, { paddingBottom: 28 }]}
                keyboardShouldPersistTaps="handled"
              />
            );
          }

          if (explicitGroups && explicitGroups.length > 0) {
            return (
              <View style={styles.cardsGrid}>
                {explicitGroups.map((g) => {
                  const isClosed = Boolean(collapsedGroups[g.key]);
                  return (
                    <View key={g.key} style={{ gap: 8 }}>
                      {renderCardsGroupHeader(g)}
                      {!isClosed && g.visibleItems.map((node) => renderCard(node, true))}
                    </View>
                  );
                })}
              </View>
            );
          }

          return (
            <View style={styles.cardsGrid}>
              {displayedRows.map((node) => renderCard(node, true))}
            </View>
          );
        })()
      ) : viewMode === "board" ? (
        /* 4. Board View: Status column tabs + virtualized/paginated cards with 1-tap Move & + New in column */
        (() => {
          const boardAddButton =
            canCreateRow && activeBoardGroup ? (
              <Pressable
                style={[
                  styles.boardAddInColBtn,
                  { borderColor: theme.border, backgroundColor: theme.bgElevated },
                ]}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  if (
                    canQuickAddInBoardGroup &&
                    boardGroupField &&
                    activeBoardGroup.key !== "__none__" &&
                    activeBoardGroup.key !== "__all__"
                  ) {
                    const sampleRaw = activeBoardGroup.items[0]?.props?.[boardGroupField.name];
                    const prefill: PropValue =
                      sampleRaw !== undefined && sampleRaw !== null && sampleRaw !== ""
                        ? sampleRaw
                        : activeBoardGroup.key;
                    onAddItem(block, { [boardGroupField.name]: prefill });
                  } else {
                    onAddItem(block);
                  }
                }}
              >
                <IconPlus size={13} color={theme.accent} strokeWidth={2.2} />
                <Text style={[styles.boardAddInColTxt, { color: theme.accent }]}>
                  New in {stripWikilinkBrackets(activeBoardGroup.label)}
                </Text>
              </Pressable>
            ) : null;

          const boardTabsBar = (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={primaryScroll ? { flexGrow: 0 } : undefined}
              contentContainerStyle={styles.filterChipsRow}
            >
              {boardGroups.map((g) => {
                const active = g.key === activeBoardGroup?.key;
                return (
                  <Pressable
                    key={g.key}
                    style={[
                      styles.boardTab,
                      {
                        borderColor: active ? theme.accentBorder : theme.border,
                        backgroundColor: active ? theme.accentBg : theme.bgElevated,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setActiveBoardTab(g.key);
                    }}
                  >
                    <Text
                      style={[
                        styles.boardTabTxt,
                        { color: active ? theme.accent : theme.textSoft },
                      ]}
                    >
                      {stripWikilinkBrackets(g.label)}
                    </Text>
                    <Text style={[styles.boardTabCount, { color: theme.textMuted }]}>
                      {g.items.length}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          );

          return (
        <View style={[{ gap: 10 }, primaryScroll && { flex: 1 }]}>
          {!embedHeaderInsideScroll && boardTabsBar}

          <View
            {...boardSwipeResponder.panHandlers}
            style={primaryScroll ? { flex: 1 } : undefined}
          >
          {primaryScroll ? (
            <FlatList
              data={activeBoardItems}
              keyExtractor={(node) => String(node.id)}
              renderItem={({ item }) => (
                <MemoCollectionCell
                  node={item}
                  selected={selectMode && selectedRowIdSet.has(item.id)}
                  selectMode={selectMode}
                  runningKey={
                    runningAutomationKey &&
                    runningAutomationKey.endsWith(`:${item.id}`)
                      ? runningAutomationKey
                      : null
                  }
                  subDepth={0}
                  subExpanded={false}
                  subHasChildren={false}
                  layoutVersion={rowLayoutVersion}
                  extraSig={currentBoardKey}
                  render={() => renderCard(item, true, true)}
                />
              )}
              ListHeaderComponent={
                embedHeaderInsideScroll ? (
                  <View style={{ gap: 10, marginBottom: 4 }}>
                    {unifiedScrollHeaderEl}
                    {boardTabsBar}
                  </View>
                ) : undefined
              }
              ListEmptyComponent={
                <View style={[styles.emptyBox, { borderColor: theme.border }]}>
                  <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                    No cards in {stripWikilinkBrackets(activeBoardGroup?.label || "")}.
                  </Text>
                </View>
              }
              ListFooterComponent={boardAddButton ?? undefined}
              refreshControl={refreshControl}
              onScroll={onScroll}
              scrollEventThrottle={120}
              initialNumToRender={10}
              maxToRenderPerBatch={8}
              windowSize={5}
              removeClippedSubviews
              onViewableItemsChanged={onViewableNodeItemsChangedRef.current}
              viewabilityConfig={viewabilityConfigRef.current}
              style={{ flex: 1 }}
              contentContainerStyle={[styles.cardsGrid, primaryScrollContentStyle, { paddingBottom: 28 }]}
              keyboardShouldPersistTaps="handled"
            />
          ) : (
            <View style={styles.cardsGrid}>
              {activeBoardItems.length === 0 ? (
                <View style={[styles.emptyBox, { borderColor: theme.border }]}>
                  <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                    No cards in {stripWikilinkBrackets(activeBoardGroup?.label || "")}.
                  </Text>
                </View>
              ) : (
                displayedBoardItems.map((node) => renderCard(node, true, true))
              )}
              {activeBoardItems.length > displayedBoardItems.length && (
                <Pressable
                  style={[
                    styles.emptyBox,
                    { paddingVertical: 10, borderColor: theme.border, backgroundColor: theme.bgCard },
                  ]}
                  onPress={() => setBoardRowLimit((prev) => prev + basePageSize)}
                >
                  <Text style={[styles.emptyTxt, { color: theme.accent, fontWeight: "600" }]}>
                    Load {Math.min(basePageSize, activeBoardItems.length - displayedBoardItems.length)} more (
                    {displayedBoardItems.length} of {activeBoardItems.length})
                  </Text>
                </Pressable>
              )}
              {boardAddButton}
            </View>
          )}
          </View>
        </View>
          );
        })()
      ) : isExtraViewMode ? (
        (() => {
          const extraViewEl = (
        <CollectionExtraView
          mode={viewMode}
          rows={filteredAndSortedRows}
          allNodes={effectiveAllNodes}
          fields={fields}
          fieldSpecs={effectiveFieldSpecs}
          activeSavedView={activeSavedView}
          primaryDateField={primaryDateField}
          primarySelectField={primarySelectField}
          server={server}
          block={block}
          modelForm={modelForm}
          formsByModel={formsByModel}
          currentUsername={effectiveUsername}
          collectionNameByNodeId={collectionNameByNodeId}
          resolveFieldValue={resolveFieldForRow}
          onOpenRow={onOpenRow}
          onOpenActionMenu={(r) => setActionRow(r)}
          onUpdateRowProps={safeUpdateRowProps}
          onPatchProps={safeUpdateRowProps}
          onEditCell={(r, f) => {
            const df = fieldsByName.get(f.name);
            if (!df || df.computed) return;
            if (df.kind === "select") openStatusPicker(r, df);
            else openCellEditor(r, df);
          }}
          onPatchActiveView={persistPatchActiveView}
          onAddItem={canCreateRow ? onAddItem : undefined}
          onEnsureNodeBody={onEnsureNodeBody}
          renderRowActionPills={renderRowActionPills}
          selectMode={selectMode}
          selectedRowIds={selectedRowIdSet}
          onToggleSelectRow={toggleRowSelected}
          primaryScroll={primaryScroll}
        />
          );
          const selfVirtualizedExtraView =
            viewMode === "lightbox" ||
            viewMode === "matrix" ||
            viewMode === "tree" ||
            viewMode === "tracker" ||
            viewMode === "timeline" ||
            viewMode === "chronicle";
          return primaryScroll && !selfVirtualizedExtraView ? (
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={[primaryScrollContentStyle, { paddingBottom: 28 }]}
              refreshControl={refreshControl}
              onScroll={onScroll}
              scrollEventThrottle={120}
              keyboardShouldPersistTaps="handled"
            >
              {unifiedScrollHeaderEl}
              {extraViewEl}
            </ScrollView>
          ) : (
            extraViewEl
          );
        })()
      ) : (
        /* 6. Feed View: Journal/Feed cards with rendered MarkdownView preview */
        (() => {
          const renderFeedCard = (node: TrackrNode) => {
            const pills = getRowPills(node, 4);
            const isSel = selectMode && selectedRowIdSet.has(node.id);
            return (
              <View
                key={node.id}
                style={[
                  styles.feedCard,
                  {
                    backgroundColor: isSel ? theme.accentBg : theme.bgCard,
                    borderColor: isSel ? theme.accentBorder : theme.border,
                  },
                ]}
              >
                <Pressable
                  style={styles.feedHead}
                  onPress={() => openOrSelectRow(node)}
                >
                  {selectMode && (
                    <Pressable
                      hitSlop={8}
                      onPress={() => toggleRowSelected(node.id)}
                      style={{ paddingTop: 2 }}
                    >
                      {isSel ? (
                        <IconCheckSquare size={17} color={theme.accent} />
                      ) : (
                        <IconSquare size={17} color={theme.textMuted} />
                      )}
                    </Pressable>
                  )}
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[styles.feedTitle, { color: theme.text }]} numberOfLines={2}>
                      {node.title || "Untitled"}
                    </Text>
                    <Text style={[styles.feedMeta, { color: theme.textMuted }]}>
                      {formatRelativeDate(node.updated_at)}
                    </Text>
                  </View>
                  <Pressable
                    hitSlop={8}
                    style={styles.rowMoreBtn}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setActionRow(node);
                    }}
                  >
                    <IconMoreHorizontal size={15} color={theme.textMuted} />
                  </Pressable>
                </Pressable>

                {pills.length > 0 && (
                  <View style={styles.pillWrap}>
                    {pills.map((p) => {
                      const c = pillColorsForOption(p.val, theme.mode, p.field.choiceColors);
                      return (
                        <Pressable
                          key={p.key}
                          disabled={!p.linkedNode}
                          onPress={() => {
                            if (p.linkedNode) {
                              void Haptics.selectionAsync();
                              onOpenRow(p.linkedNode);
                            }
                          }}
                          style={[styles.pill, { backgroundColor: c.bg, borderColor: c.border }]}
                        >
                          <Text style={[styles.pillTxt, { color: c.fg }]}>
                            {p.field.kind === "select" ? p.displayVal : `${p.key}: ${p.displayVal}`}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}

                {renderRowActionPills(node)}

                <FeedBodyPreview
                  node={node}
                  server={server}
                  borderTopColor={theme.rowSep}
                  mutedColor={theme.textMuted}
                />
              </View>
            );
          };

          if (primaryScroll) {
            return (
              <FlatList
                data={displayedRows}
                keyExtractor={(node) => String(node.id)}
                renderItem={({ item }) => (
                  <MemoCollectionCell
                    node={item}
                    selected={selectMode && selectedRowIdSet.has(item.id)}
                    selectMode={selectMode}
                    runningKey={
                      runningAutomationKey &&
                      runningAutomationKey.endsWith(`:${item.id}`)
                        ? runningAutomationKey
                        : null
                    }
                    subDepth={0}
                    subExpanded={false}
                    subHasChildren={false}
                    layoutVersion={rowLayoutVersion}
                    render={() => renderFeedCard(item)}
                  />
                )}
                ListHeaderComponent={unifiedScrollHeaderEl}
                refreshControl={refreshControl}
                onScroll={onScroll}
                scrollEventThrottle={120}
                onEndReached={handleLoadNextPage}
                onEndReachedThreshold={0.4}
                initialNumToRender={6}
                maxToRenderPerBatch={5}
                windowSize={5}
                removeClippedSubviews
                onViewableItemsChanged={onViewableNodeItemsChangedRef.current}
                viewabilityConfig={viewabilityConfigRef.current}
                style={{ flex: 1 }}
                contentContainerStyle={[primaryScrollContentStyle, { gap: 10, paddingBottom: 28 }]}
                keyboardShouldPersistTaps="handled"
              />
            );
          }

          return (
            <View style={{ gap: 10 }}>
              {displayedRows.map((node) => renderFeedCard(node))}
            </View>
          );
        })()
      )}

      {/* Incremental pagination bar for embedded large collections (hidden when FlatList virtualized, calendar, board, or extra views) */}
      {!primaryScroll &&
        viewMode !== "calendar" &&
        viewMode !== "board" &&
        !isExtraViewMode &&
        filteredAndSortedRows.length > displayedRows.length && (
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pressable
              style={[
                styles.emptyBox,
                { flex: 1, paddingVertical: 10, borderColor: theme.border, backgroundColor: theme.bgCard },
              ]}
              onPress={() => setRenderedRowLimit((prev) => prev + basePageSize)}
            >
              <Text style={[styles.emptyTxt, { color: theme.accent, fontWeight: "600" }]}>
                Load {Math.min(basePageSize, filteredAndSortedRows.length - displayedRows.length)} more (
                {displayedRows.length} of {filteredAndSortedRows.length})
              </Text>
            </Pressable>
          </View>
        )}

      {/* Left View Button Sheet: Switch, Create, Rename, Reorder, Duplicate, Delete Views + Per-Layout Sub-Settings in Edit/New */}
      {viewsSheetOpen && (
        <CollectionViewsSheet
          visible
          views={effectiveViews}
          activeViewId={baseActiveSavedView?.id ?? "default"}
          activeViewMode={viewMode}
          allColumns={fields.map((f) => f.name)}
          numericColumns={fields.filter((f) => f.kind === "number").map((f) => f.name)}
          fieldSpecs={effectiveFieldSpecs}
          modelForm={modelForm}
          defaultChronicleAxis={detectDefaultChronicleAxis(
            fields.map((f) => f.name),
            primaryDateField,
          )}
          canManageViews={canMutateConfig && !isViewLocked}
          server={server}
          workspaceId={workspaceId}
          onClose={() => setViewsSheetOpen(false)}
          onSelectLayout={(mode) => {
            if (isViewLocked) {
              Alert.alert("View locked", "Unlock this view to change layout.");
              return;
            }
            setViewMode(mode);
            setLocalViewOverrides((prev) => ({ ...prev, type: mode }));
          }}
          onPatchActiveView={persistPatchActiveView}
          onSaveViews={handleSaveViewsList}
        />
      )}

      {/* Dedicated Properties Sheet: View, Toggle Visibility, Reorder, Add, Edit & Delete Properties */}
      {propsSheetOpen && (
        <CollectionPropertiesSheet
          visible
          allColumns={fields.map((f) => f.name)}
          hiddenCols={activeSavedView?.hiddenCols ?? []}
          colOrder={activeSavedView?.colOrder ?? []}
          fieldSpecs={effectiveFieldSpecs}
          modelForm={modelForm}
          rows={rows}
          allNodes={effectiveAllNodes}
          allBlocks={allBlocks}
          currentBlockId={block?.id}
          currentCollectionTitle={title || blockCfg.title || undefined}
          availableModels={availableModels}
          canMutateSchema={canMutateConfig}
          locked={isViewLocked}
          onToggleLock={canMutateConfig ? handleToggleViewLock : undefined}
          initialMode={propsSheetInitialMode}
          onClose={() => setPropsSheetOpen(false)}
          onToggleColumn={toggleColumnVisibility}
          onShowAllColumns={showAllColumns}
          onMoveColumn={moveColumnOrder}
          onSaveFieldSpec={handleSaveFieldSpec}
          onDeleteFieldSpec={handleDeleteFieldSpec}
          onSaveSchemaAsModel={onSaveSchemaAsModel}
        />
      )}

      {/* Collection Tools Bottom Sheet (replaces cramped toolbar icon soup) */}
      {toolsSheetOpen && (
      <BottomSheet
        visible
        onClose={() => setToolsSheetOpen(false)}
        title="Collection tools"
      >
        <ScrollView contentContainerStyle={styles.sheetList}>
          {onExpandCollection && (
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsSheetOpen(false);
                onExpandCollection();
              }}
            >
              <IconMaximize size={16} color={theme.accent} />
              <View style={styles.sheetRowBody}>
                <Text style={[styles.sheetRowTitle, { color: theme.text }]}>
                  Open in full mode
                </Text>
                <Text style={[styles.sheetRowSub, { color: theme.textMuted }]}>
                  Expand this inline collection to fill the screen
                </Text>
              </View>
            </Pressable>
          )}

          {canCreateRow && rowTemplates.length > 0 && (
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsSheetOpen(false);
                deferAfterSheetClose(() => {
                  setRowTemplateSheetOpen(true);
                });
              }}
            >
              <IconPlus size={16} color={theme.accent} strokeWidth={2.2} />
              <View style={styles.sheetRowBody}>
                <Text style={[styles.sheetRowTitle, { color: theme.text }]}>
                  New from template… ({rowTemplates.length})
                </Text>
                <Text style={[styles.sheetRowSub, { color: theme.textMuted }]}>
                  Create a new item prefilled from a vault template
                </Text>
              </View>
            </Pressable>
          )}

          {filteredAndSortedRows.length > 0 &&
            (onRunBulkAutomation || onTrashRow || onBulkUpdateRowProps || onBulkMoveRows || onBulkTrashRows) && (
              <Pressable
                style={[styles.sheetRow, selectMode && { backgroundColor: theme.accentBg }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setToolsSheetOpen(false);
                  if (selectMode) {
                    setSelectMode(false);
                    setSelectedRowIds([]);
                  } else {
                    setSelectMode(true);
                  }
                }}
              >
                <IconCheckSquare size={16} color={selectMode ? theme.accent : theme.textSoft} />
                <View style={styles.sheetRowBody}>
                  <Text style={[styles.sheetRowTitle, { color: selectMode ? theme.accent : theme.text }]}>
                    {selectMode ? "Exit bulk select" : "Select multiple items"}
                  </Text>
                  <Text style={[styles.sheetRowSub, { color: theme.textMuted }]}>
                    Edit properties, run automations, move, or trash in bulk
                  </Text>
                </View>
              </Pressable>
            )}

          {canMutateConfig && (
            <Pressable
              style={[styles.sheetRow, isViewLocked && { backgroundColor: theme.accentBg }]}
              onPress={() => {
                setToolsSheetOpen(false);
                handleToggleViewLock();
              }}
            >
              <IconLock size={16} color={isViewLocked ? theme.accent : theme.textSoft} />
              <View style={styles.sheetRowBody}>
                <Text style={[styles.sheetRowTitle, { color: isViewLocked ? theme.accent : theme.text }]}>
                  {isViewLocked ? "Unlock view" : "Lock view"}
                </Text>
                <Text style={[styles.sheetRowSub, { color: theme.textMuted }]}>
                  {isViewLocked
                    ? "Allow editing filters, sorts, layout, and schema"
                    : "Prevent accidental edits to filters, sorts, or columns"}
                </Text>
              </View>
            </Pressable>
          )}

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              void Haptics.selectionAsync();
              setToolsSheetOpen(false);
              deferAfterSheetClose(() => {
                setSortSheetOpen(true);
              });
            }}
          >
            <IconArrowUpDown size={16} color={theme.textSoft} />
            <View style={styles.sheetRowBody}>
              <Text style={[styles.sheetRowTitle, { color: theme.text }]}>
                Sort ({sortLabel})
              </Text>
              <Text style={[styles.sheetRowSub, { color: theme.textMuted }]}>
                Quick-pick sort order for this view
              </Text>
            </View>
          </Pressable>

          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              void Haptics.selectionAsync();
              setToolsSheetOpen(false);
              deferAfterSheetClose(() => {
                setPropsSheetInitialMode("list");
                setPropsSheetOpen(true);
              });
            }}
          >
            <IconSliders size={16} color={theme.textSoft} />
            <View style={styles.sheetRowBody}>
              <Text style={[styles.sheetRowTitle, { color: theme.text }]}>Properties &amp; Columns</Text>
              <Text style={[styles.sheetRowSub, { color: theme.textMuted }]}>
                Add, reorder, hide, or save fields as a reusable Model
              </Text>
            </View>
          </Pressable>

          {filteredAndSortedRows.length > 0 && (
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsSheetOpen(false);
                deferAfterSheetClose(() => {
                  setExportSheetOpen(true);
                });
              }}
            >
              <IconDownload size={16} color={theme.textSoft} />
              <View style={styles.sheetRowBody}>
                <Text style={[styles.sheetRowTitle, { color: theme.text }]}>
                  Export view (CSV / JSON / Markdown)
                </Text>
                <Text style={[styles.sheetRowSub, { color: theme.textMuted }]}>
                  Share or copy {filteredAndSortedRows.length} visible{" "}
                  {filteredAndSortedRows.length === 1 ? "row" : "rows"}
                </Text>
              </View>
            </Pressable>
          )}

          {canMutateConfig && (
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsSheetOpen(false);
                deferAfterSheetClose(() => {
                  setLabelsSheetOpen(true);
                });
              }}
            >
              <IconTag size={16} color={activeStatusLabels.length > 0 ? theme.accent : theme.textSoft} />
              <View style={styles.sheetRowBody}>
                <Text style={[styles.sheetRowTitle, { color: theme.text }]}>
                  Status labels{activeStatusLabels.length > 0 ? ` (${activeStatusLabels.length})` : ""}
                </Text>
                <Text style={[styles.sheetRowSub, { color: theme.textMuted }]}>
                  Manual badges or live rule-based status indicators
                </Text>
              </View>
            </Pressable>
          )}

          {!isViewer && (canPromoteBlock ?? compact) && block && onPromoteBlock && (
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsSheetOpen(false);
                deferAfterSheetClose(() => {
                  Alert.alert(
                    "Promote to page?",
                    "Convert this inline collection into a full standalone page linked here?",
                    [
                      { text: "Cancel", style: "cancel" },
                      { text: "Promote", onPress: () => onPromoteBlock(block) },
                    ],
                  );
                });
              }}
            >
              <IconExternalLink size={16} color={theme.textSoft} />
              <View style={styles.sheetRowBody}>
                <Text style={[styles.sheetRowTitle, { color: theme.text }]}>Promote to standalone page</Text>
                <Text style={[styles.sheetRowSub, { color: theme.textMuted }]}>
                  Give this collection its own page while keeping a link here
                </Text>
              </View>
            </Pressable>
          )}

          {!isViewer && block && onEditBlock && (
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsSheetOpen(false);
                deferAfterSheetClose(() => onEditBlock(block));
              }}
            >
              <IconSettings size={16} color={theme.textSoft} />
              <View style={styles.sheetRowBody}>
                <Text style={[styles.sheetRowTitle, { color: theme.text }]}>Collection settings</Text>
                <Text style={[styles.sheetRowSub, { color: theme.textMuted }]}>
                  Scope, source collections, attached models, and row opening mode
                </Text>
              </View>
            </Pressable>
          )}
        </ScrollView>
      </BottomSheet>
      )}

      {/* Right Sliders Button Sheet: Filters, Multi-Sort, Columns, Summaries, Highlights */}
      {configSheetOpen && (
        <CollectionViewConfigSheet
          visible
          views={effectiveViews}
          activeViewId={baseActiveSavedView?.id ?? "default"}
          allColumns={fields.map((f) => f.name)}
          numericColumns={fields.filter((f) => f.kind === "number").map((f) => f.name)}
          fieldSpecs={effectiveFieldSpecs}
          modelForm={modelForm}
          rows={rows}
          locked={isViewLocked}
          onToggleLock={canMutateConfig ? handleToggleViewLock : undefined}
          initialTab={configInitialTab}
          onClose={() => setConfigSheetOpen(false)}
          onSaveViews={handleSaveViewsList}
        />
      )}

      {/* Sort Picker Bottom Sheet */}
      {sortSheetOpen && (
      <BottomSheet
        visible
        onClose={() => setSortSheetOpen(false)}
        title="Sort by"
      >
        <ScrollView style={{ maxHeight: 420 }} contentContainerStyle={styles.sheetList}>
          {isViewLocked && (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                gap: 8,
                paddingHorizontal: 10,
                paddingVertical: 8,
                borderRadius: 8,
                backgroundColor: theme.accentBg,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: theme.accentBorder,
                marginBottom: 4,
              }}
            >
              <IconLock size={13} color={theme.accent} />
              <Text style={{ fontSize: 12, color: theme.accent, flex: 1 }}>
                View is locked. Unlock to change sort order.
              </Text>
            </View>
          )}
          {sortRules.length > 0 && !isViewLocked && (
            <Pressable
              style={[styles.sheetRow, { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: theme.border }]}
              onPress={() => {
                void Haptics.selectionAsync();
                setSortRules([]);
                persistPatchActiveView({
                  sortField: "manual",
                  sortDir: "asc",
                  sorts: [],
                });
                setSortSheetOpen(false);
              }}
            >
              <Text style={[styles.sheetRowTxt, { color: theme.textMuted }]}>
                Reset to manual order
              </Text>
            </Pressable>
          )}
          {(
            [
              { field: "__updated__", dir: "desc", label: "Recently updated" },
              { field: "__updated__", dir: "asc", label: "Oldest updated" },
              { field: "__title__", dir: "asc", label: "Title (A - Z ↑)" },
              { field: "__title__", dir: "desc", label: "Title (Z - A ↓)" },
              ...fields.flatMap((f) => [
                { field: f.name, dir: "asc" as const, label: `${f.name} (Ascending ↑)` },
                { field: f.name, dir: "desc" as const, label: `${f.name} (Descending ↓)` },
              ]),
            ] as Array<{ field: string; dir: "asc" | "desc"; label: string }>
          ).map((opt) => {
            const active =
              sortRules.length === 1 &&
              sortRules[0].field === opt.field &&
              sortRules[0].dir === opt.dir;
            return (
              <Pressable
                key={`${opt.field}:${opt.dir}`}
                disabled={isViewLocked}
                style={[
                  styles.sheetRow,
                  active && { backgroundColor: theme.accentBg },
                  isViewLocked && { opacity: 0.55 },
                ]}
                onPress={() => {
                  if (isViewLocked) return;
                  void Haptics.selectionAsync();
                  setSortRules([{ field: opt.field, dir: opt.dir }]);
                  const savedField =
                    opt.field === "__title__"
                      ? "title"
                      : opt.field === "__updated__"
                        ? "updated_at"
                        : opt.field;
                  persistPatchActiveView({
                    sortField: savedField,
                    sortDir: opt.dir,
                    sorts: [{ field: savedField, dir: opt.dir }],
                  });
                  setSortSheetOpen(false);
                }}
              >
                <Text
                  style={[
                    styles.sheetRowTxt,
                    { color: active ? theme.accent : theme.text },
                  ]}
                >
                  {opt.label}
                </Text>
                {active && <IconCheck size={15} color={theme.accent} />}
              </Pressable>
            );
          })}
        </ScrollView>
      </BottomSheet>
      )}

      {/* Lightweight Quick Filter Bottom Sheet */}
      {quickFilterSheetOpen && (
        <BottomSheet
          visible
          onClose={() => setQuickFilterSheetOpen(false)}
          title="Quick Filter"
          heightFraction={0.68}
          headerRight={
            enabledSavedFilters.length > 0 && !isViewLocked && canMutateConfig ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear all quick filters"
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  persistPatchActiveView({ filters: [], filterScript: "" });
                }}
              >
                <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.err }}>Clear all</Text>
              </Pressable>
            ) : undefined
          }
        >
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 14, gap: 14, paddingBottom: 28 }}>
            {isViewLocked && (
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 10,
                  paddingVertical: 8,
                  borderRadius: 8,
                  backgroundColor: theme.accentBg,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: theme.accentBorder,
                }}
              >
                <IconLock size={13} color={theme.accent} />
                <Text style={{ fontSize: 12.5, color: theme.accent, flex: 1 }}>
                  View is locked. Unlock to change filters.
                </Text>
              </View>
            )}

            {/* Quick Date Presets */}
            {(() => {
              const dateField =
                fields.find((f) => f.kind === "date") ??
                fields.find((f) => /date|due|deadline|start|scheduled/i.test(f.name));
              if (!dateField) return null;
              const currentFilters = activeSavedView?.filters ?? [];
              const toggleDatePreset = (op: "is_today" | "this_week" | "is_overdue") => {
                if (isViewLocked) return;
                void Haptics.selectionAsync();
                const exists = currentFilters.some(
                  (f) => !f.disabled && f.field === dateField.name && f.op === op,
                );
                const stripped = currentFilters.filter(
                  (f) =>
                    !(
                      f.field === dateField.name &&
                      (f.op === "is_today" || f.op === "this_week" || f.op === "is_overdue")
                    ),
                );
                const next = exists
                  ? stripped
                  : [
                      ...stripped,
                      {
                        id: `qflt_${Date.now().toString(36)}`,
                        field: dateField.name,
                        op,
                        value: "",
                        disabled: false,
                      },
                    ];
                persistPatchActiveView({ filters: next });
              };
              return (
                <View style={{ gap: 8 }}>
                  <Text style={{ fontSize: 12, fontWeight: "700", color: theme.textMuted, textTransform: "uppercase", letterSpacing: 0.4 }}>
                    {dateField.name} (Date)
                  </Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    {(
                      [
                        { op: "is_today" as const, label: "Today" },
                        { op: "this_week" as const, label: "This Week" },
                        { op: "is_overdue" as const, label: "Overdue" },
                      ] as const
                    ).map((p) => {
                      const active = currentFilters.some(
                        (f) => !f.disabled && f.field === dateField.name && f.op === p.op,
                      );
                      return (
                        <Pressable
                          key={p.op}
                          disabled={isViewLocked}
                          style={[
                            styles.quickFilterOptionChip,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgElevated,
                              borderColor: active ? theme.accentBorder : theme.border,
                            },
                          ]}
                          onPress={() => toggleDatePreset(p.op)}
                        >
                          <Text
                            style={{
                              fontSize: 13,
                              fontWeight: "600",
                              color: active ? theme.accent : theme.textSoft,
                            }}
                          >
                            {p.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              );
            })()}

            {/* Quick "Me" Assignee Filter */}
            {(() => {
              const ownerField = fields.find((f) =>
                /assignee|owner|author|person|assigned/i.test(f.name),
              );
              if (!ownerField) return null;
              const currentFilters = activeSavedView?.filters ?? [];
              const active = currentFilters.some(
                (f) =>
                  !f.disabled &&
                  f.field === ownerField.name &&
                  (f.value === "{{user}}" || f.value === "me()"),
              );
              return (
                <View style={{ gap: 8 }}>
                  <Text style={{ fontSize: 12, fontWeight: "700", color: theme.textMuted, textTransform: "uppercase", letterSpacing: 0.4 }}>
                    {ownerField.name}
                  </Text>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                    <Pressable
                      disabled={isViewLocked}
                      style={[
                        styles.quickFilterOptionChip,
                        {
                          backgroundColor: active ? theme.accentBg : theme.bgElevated,
                          borderColor: active ? theme.accentBorder : theme.border,
                        },
                      ]}
                      onPress={() => {
                        if (isViewLocked) return;
                        void Haptics.selectionAsync();
                        const next = active
                          ? currentFilters.filter(
                              (f) =>
                                !(
                                  f.field === ownerField.name &&
                                  (f.value === "{{user}}" || f.value === "me()")
                                ),
                            )
                          : [
                              ...currentFilters,
                              {
                                id: `qflt_${Date.now().toString(36)}`,
                                field: ownerField.name,
                                op: "is" as const,
                                value: "{{user}}",
                                disabled: false,
                              },
                            ];
                        persistPatchActiveView({ filters: next });
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 13,
                          fontWeight: "600",
                          color: active ? theme.accent : theme.textSoft,
                        }}
                      >
                        Assigned to Me
                      </Text>
                    </Pressable>
                  </View>
                </View>
              );
            })()}

            {/* Quick Value Chips for Select / Tag Fields */}
            {fields
              .filter((f) => f.kind === "select" && f.choices.length > 0)
              .slice(0, 3)
              .map((field) => {
                const currentFilters = activeSavedView?.filters ?? [];
                return (
                  <View key={field.name} style={{ gap: 8 }}>
                    <Text style={{ fontSize: 12, fontWeight: "700", color: theme.textMuted, textTransform: "uppercase", letterSpacing: 0.4 }}>
                      {field.name}
                    </Text>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                      {field.choices.slice(0, 14).map((choice) => {
                        const active = currentFilters.some(
                          (f) =>
                            !f.disabled &&
                            f.field === field.name &&
                            f.op === "is" &&
                            (f.value || "").trim().toLowerCase() === choice.toLowerCase(),
                        );
                        return (
                          <Pressable
                            key={choice}
                            disabled={isViewLocked}
                            style={[
                              styles.quickFilterOptionChip,
                              {
                                backgroundColor: active ? theme.accentBg : theme.bgElevated,
                                borderColor: active ? theme.accentBorder : theme.border,
                              },
                            ]}
                            onPress={() => {
                              if (isViewLocked) return;
                              void Haptics.selectionAsync();
                              const stripped = currentFilters.filter(
                                (f) => !(f.field === field.name && f.op === "is"),
                              );
                              const next = active
                                ? stripped
                                : [
                                    ...stripped,
                                    {
                                      id: `qflt_${Date.now().toString(36)}`,
                                      field: field.name,
                                      op: "is" as const,
                                      value: choice,
                                      disabled: false,
                                    },
                                  ];
                              persistPatchActiveView({ filters: next });
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 13,
                                fontWeight: "600",
                                color: active ? theme.accent : theme.textSoft,
                              }}
                            >
                              {choice}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                );
              })}

            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open all filter rules and view settings"
              style={{
                minHeight: 44,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: theme.border,
                backgroundColor: theme.bgElevated,
                alignItems: "center",
                justifyContent: "center",
                flexDirection: "row",
                gap: 6,
                marginTop: 4,
              }}
              onPress={() => {
                void Haptics.selectionAsync();
                setQuickFilterSheetOpen(false);
                deferAfterSheetClose(() => {
                  setConfigInitialTab("filters");
                  setConfigSheetOpen(true);
                });
              }}
            >
              <IconSliders size={14} color={theme.accent} />
              <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.accent }}>
                More filter rules &amp; view settings…
              </Text>
            </Pressable>
          </ScrollView>
        </BottomSheet>
      )}

      {/* Row Action Bottom Sheet (⋯) */}
      {actionRow !== null && (
      <BottomSheet
        visible
        onClose={() => setActionRow(null)}
        title={actionRow.title || "Item"}
      >
        {actionRow && (
          <View style={styles.sheetList}>
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                const r = actionRow;
                setActionRow(null);
                onOpenRow(r);
              }}
            >
              <IconChevronRight size={16} color={theme.textSoft} />
              <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Open page</Text>
            </Pressable>

            {onOpenRowNewTab && (
              <Pressable
                style={styles.sheetRow}
                onPress={() => {
                  const r = actionRow;
                  setActionRow(null);
                  onOpenRowNewTab(r);
                }}
              >
                <IconExternalLink size={16} color={theme.textSoft} />
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Open in new tab</Text>
              </Pressable>
            )}

            {Boolean(activeSubItemField) && canCreateRow && (
              <Pressable
                style={styles.sheetRow}
                onPress={() => {
                  const r = actionRow;
                  setActionRow(null);
                  deferAfterSheetClose(() => {
                    openAddSubItem(r);
                  });
                }}
              >
                <IconPlus size={16} color={theme.accent} strokeWidth={2.2} />
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Add sub-item</Text>
              </Pressable>
            )}

            {primaryCheckboxField && canEditNodeRow(actionRow) && (
              <Pressable
                style={styles.sheetRow}
                onPress={() => {
                  const r = actionRow;
                  setActionRow(null);
                  toggleDone(r);
                }}
              >
                <IconCheckSquare size={16} color={theme.ok} />
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                  {parseCheckboxValue(actionRow.props?.[primaryCheckboxField])
                    ? `Uncheck ${primaryCheckboxField}`
                    : `Mark ${primaryCheckboxField}`}
                </Text>
              </Pressable>
            )}

            {primarySelectField && !primarySelectField.computed && canEditNodeRow(actionRow) && (
              <Pressable
                style={styles.sheetRow}
                onPress={() => {
                  const r = actionRow;
                  setActionRow(null);
                  if (statusChoices.length > 0) {
                    const nextField = { ...primarySelectField, choices: statusChoices };
                    deferAfterSheetClose(() => {
                      openStatusPicker(r, nextField);
                    });
                  } else {
                    cycleStatus(r);
                  }
                }}
              >
                <IconColumns size={16} color={theme.accent} />
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                  Change {primarySelectField.name}
                </Text>
              </Pressable>
            )}

            {onRunRowAutomation &&
              menuActionsForRow(actionRow).map((auto) => (
                <Pressable
                  key={`sheet-act-${auto.id}`}
                  style={styles.sheetRow}
                  onPress={() => {
                    const r = actionRow;
                    setActionRow(null);
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    if (auto.inputs.length > 0) {
                      deferAfterSheetClose(() => onRunRowAutomation(auto.id, r));
                    } else {
                      onRunRowAutomation(auto.id, r);
                    }
                  }}
                >
                  <IconPlay size={14} color={theme.accent} filled />
                  <Text style={[styles.sheetRowTxt, { color: theme.accent }]}>{auto.name}</Text>
                </Pressable>
              ))}

            {!isViewer && onTrashRow && canEditNodeRow(actionRow) && (
              <Pressable
                style={[
                  styles.sheetRow,
                  {
                    borderTopWidth: StyleSheet.hairlineWidth,
                    borderTopColor: theme.border,
                    marginTop: 4,
                  },
                ]}
                onPress={() => {
                  const r = actionRow;
                  setActionRow(null);
                  deferAfterSheetClose(() => {
                    Alert.alert("Move to Trash", `Move "${r.title || "Untitled"}" to Trash?`, [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Move to Trash",
                        style: "destructive",
                        onPress: () => onTrashRow(r),
                      },
                    ]);
                  });
                }}
              >
                <IconTrash size={16} color={theme.err} />
                <Text style={[styles.sheetRowTxt, { color: theme.err }]}>Move to Trash</Text>
              </Pressable>
            )}
          </View>
        )}
      </BottomSheet>
      )}

      {/* Quick Add Sub-item Bottom Sheet */}
      {subItemParent !== null && (
      <BottomSheet
        visible
        onClose={() => {
          setSubItemParent(null);
          setSubItemDraftTitle("");
        }}
        title={`Sub-item under "${subItemParent.title || "Untitled"}"`}
      >
        <View style={{ padding: 14, gap: 12 }}>
          <TextInput
            style={{
              height: 42,
              borderRadius: 9,
              borderWidth: 1,
              borderColor: theme.borderStrong,
              backgroundColor: theme.bgInput,
              color: theme.text,
              paddingHorizontal: 12,
              fontSize: 14.5,
            }}
            value={subItemDraftTitle}
            onChangeText={setSubItemDraftTitle}
            placeholder="Sub-item title..."
            placeholderTextColor={theme.textDim}
            keyboardAppearance={theme.mode}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={handleSubmitSubItem}
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Pressable
              style={{
                flex: 1,
                height: 40,
                borderRadius: 9,
                borderWidth: 1,
                borderColor: theme.borderStrong,
                alignItems: "center",
                justifyContent: "center",
              }}
              onPress={() => {
                setSubItemParent(null);
                setSubItemDraftTitle("");
              }}
            >
              <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.textSoft }}>Cancel</Text>
            </Pressable>
            <Pressable
              disabled={!subItemDraftTitle.trim()}
              style={{
                flex: 2,
                height: 40,
                borderRadius: 9,
                backgroundColor: subItemDraftTitle.trim() ? theme.accent : theme.bgElevated,
                opacity: subItemDraftTitle.trim() ? 1 : 0.55,
                alignItems: "center",
                justifyContent: "center",
              }}
              onPress={handleSubmitSubItem}
            >
              <Text
                style={{
                  fontSize: 13.5,
                  fontWeight: "700",
                  color: subItemDraftTitle.trim() ? theme.accentText : theme.textMuted,
                }}
              >
                Add Sub-item
              </Text>
            </Pressable>
          </View>
        </View>
      </BottomSheet>
      )}

      {/* Select / Multi-Select Option Picker Bottom Sheet (with inline + Create option) */}
      {statusPickerRow !== null && (
      <BottomSheet
        visible
        onClose={() => {
          setStatusPickerRow(null);
          setStatusOptionQuery("");
        }}
        title={`${statusPickerRow.field.name}`}
      >
        {statusPickerRow && (
          <View style={{ maxHeight: 420 }}>
            <View style={{ paddingHorizontal: 14, paddingTop: 6, paddingBottom: 8 }}>
              <TextInput
                style={[
                  styles.cellEditorInput,
                  {
                    backgroundColor: theme.bgInput,
                    borderColor: theme.borderStrong,
                    color: theme.text,
                    paddingVertical: 8,
                  },
                ]}
                value={statusOptionQuery}
                onChangeText={setStatusOptionQuery}
                placeholder="Filter or create option..."
                placeholderTextColor={theme.textDim}
                keyboardAppearance={theme.mode}
                returnKeyType="done"
              />
            </View>
            <ScrollView contentContainerStyle={styles.sheetList} keyboardShouldPersistTaps="handled">
              {(() => {
                const isMulti = statusPickerRow.field.fieldType === "multiselect";
                const currentRaw = String(
                  statusPickerRow.row.props?.[statusPickerRow.field.name] ?? "",
                ).trim();
                const currentList = isMulti
                  ? currentRaw
                      .split(",")
                      .map((s) => s.trim())
                      .filter(Boolean)
                  : currentRaw
                    ? [currentRaw]
                    : [];
                const opts = Array.from(
                  new Set([
                    ...statusPickerRow.field.choices,
                    ...rows.flatMap((x) => {
                      const v = String(x.props?.[statusPickerRow.field.name] ?? "").trim();
                      if (!v) return [];
                      return isMulti
                        ? v
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean)
                        : [v];
                    }),
                  ]),
                );
                const qTrim = statusOptionQuery.trim();
                const qLow = qTrim.toLowerCase();
                const filteredOpts = qLow
                  ? opts.filter((o) => stripWikilinkBrackets(o).toLowerCase().includes(qLow))
                  : opts;
                const exactExists =
                  Boolean(qTrim) &&
                  opts.some((o) => o.trim().toLowerCase() === qLow);

                const applyOptionChoice = (opt: string, isNewOption = false) => {
                  if (!canEditNodeRow(statusPickerRow.row)) {
                    Alert.alert("Read-only item", "You do not have permission to edit this item.");
                    return;
                  }
                  void Haptics.selectionAsync();
                  const cleanOpt = opt.replace(/,/g, "").trim();
                  if (!cleanOpt) return;

                  if (
                    isNewOption &&
                    canMutateConfig &&
                    !isViewLocked &&
                    !sharedModelFieldSet.has(statusPickerRow.field.name)
                  ) {
                    const existingSpec = effectiveFieldSpecsRef.current.find(
                      (s) => s.name === statusPickerRow.field.name,
                    );
                    const baseChoices = existingSpec?.choices ?? statusPickerRow.field.choices ?? [];
                    const nextChoices = baseChoices.some(
                      (c) => c.trim().toLowerCase() === cleanOpt.toLowerCase(),
                    )
                      ? baseChoices
                      : [...baseChoices, cleanOpt];
                    const nextSpec: CollectionFieldSpec = existingSpec
                      ? { ...existingSpec, choices: nextChoices }
                      : {
                          name: statusPickerRow.field.name,
                          type: isMulti ? "multiselect" : "select",
                          choices: nextChoices,
                        };
                    handleSaveFieldSpec(nextSpec);
                  }

                  if (isMulti) {
                    const already = currentList.includes(cleanOpt);
                    const next =
                      already && !isNewOption
                        ? currentList.filter((x) => x !== cleanOpt)
                        : already
                          ? currentList
                          : [...currentList, cleanOpt];
                    safeUpdateRowProps(statusPickerRow.row, {
                      [statusPickerRow.field.name]:
                        next.length > 0 ? next.join(", ") : null,
                    });
                    setStatusPickerRow({
                      ...statusPickerRow,
                      field: isNewOption
                        ? {
                            ...statusPickerRow.field,
                            choices: Array.from(
                              new Set([...statusPickerRow.field.choices, cleanOpt]),
                            ),
                          }
                        : statusPickerRow.field,
                      row: {
                        ...statusPickerRow.row,
                        props: {
                          ...statusPickerRow.row.props,
                          [statusPickerRow.field.name]: next.join(", "),
                        },
                      },
                    });
                    if (isNewOption) setStatusOptionQuery("");
                  } else {
                    safeUpdateRowProps(statusPickerRow.row, {
                      [statusPickerRow.field.name]: cleanOpt,
                    });
                    setStatusOptionQuery("");
                    setStatusPickerRow(null);
                  }
                };

                return (
                  <>
                    {qTrim && !exactExists && (
                      <Pressable
                        style={[
                          styles.sheetRow,
                          {
                            backgroundColor: theme.accentBg,
                            borderWidth: StyleSheet.hairlineWidth,
                            borderColor: theme.accentBorder,
                            borderRadius: 8,
                            marginBottom: 4,
                          },
                        ]}
                        onPress={() => applyOptionChoice(qTrim, true)}
                      >
                        <IconPlus size={14} color={theme.accent} strokeWidth={2.2} />
                        <Text style={[styles.sheetRowTxt, { color: theme.accent, fontWeight: "600" }]}>
                          Create "{qTrim}"
                        </Text>
                      </Pressable>
                    )}
                    {filteredOpts.map((opt) => {
                      const active = currentList.includes(opt);
                      const c = pillColorsForOption(
                        opt,
                        theme.mode,
                        statusPickerRow.field.choiceColors,
                      );
                      return (
                        <Pressable
                          key={opt}
                          style={[
                            styles.sheetRow,
                            active && { backgroundColor: theme.accentBg },
                          ]}
                          onPress={() => applyOptionChoice(opt, false)}
                        >
                          <View
                            style={[
                              styles.pill,
                              { backgroundColor: c.bg, borderColor: c.border },
                            ]}
                          >
                            <Text style={[styles.pillTxt, { color: c.fg }]}>
                              {stripWikilinkBrackets(opt)}
                            </Text>
                          </View>
                          <View style={{ flex: 1 }} />
                          {active && <IconCheck size={15} color={theme.accent} />}
                        </Pressable>
                      );
                    })}
                    {currentRaw ? (
                      <Pressable
                        style={styles.sheetRow}
                        onPress={() => {
                          if (!canEditNodeRow(statusPickerRow.row)) {
                            Alert.alert("Read-only item", "You do not have permission to edit this item.");
                            return;
                          }
                          void Haptics.selectionAsync();
                          safeUpdateRowProps(statusPickerRow.row, {
                            [statusPickerRow.field.name]: null,
                          });
                          setStatusOptionQuery("");
                          setStatusPickerRow(null);
                        }}
                      >
                        <IconX size={15} color={theme.textMuted} />
                        <Text style={[styles.sheetRowTxt, { color: theme.textMuted }]}>
                          Clear value
                        </Text>
                      </Pressable>
                    ) : null}
                  </>
                );
              })()}
            </ScrollView>
          </View>
        )}
      </BottomSheet>
      )}

      {/* Inline Table Cell Property Value Editor Sheet */}
      {editingCell !== null && (
      <BottomSheet
        visible
        onClose={() => setEditingCell(null)}
        title={`${editingCell.field.name} · ${editingCell.row.title || "Item"}`}
      >
        {editingCell && (
          <View style={styles.cellEditorBody}>
            {editingCell.field.fieldType === "rating" ||
            editingCell.field.fieldType === "progress" ||
            editingCell.field.fieldType === "currency" ||
            editingCell.field.fieldType === "url" ||
            editingCell.field.fieldType === "email" ||
            editingCell.field.fieldType === "phone" ||
            editingCell.field.fieldType === "date" ||
            editingCell.field.fieldType === "relation" ? (
              <RichPropertyWidget
                field={{
                  name: editingCell.field.name,
                  type: editingCell.field.fieldType,
                  relationTarget: editingCell.field.relationTarget,
                  currencySymbol: editingCell.field.currencySymbol,
                  choices: editingCell.field.choices,
                }}
                value={editingCell.row.props?.[editingCell.field.name]}
                allNodes={allNodes ?? rows}
                excludeNodeId={editingCell.row.id}
                readonly={!canEditNodeRow(editingCell.row)}
                inlineRelationPicker
                onChange={(nextVal) => {
                  safeUpdateRowProps(editingCell.row, {
                    [editingCell.field.name]: nextVal,
                  });
                  const nextProps = { ...editingCell.row.props };
                  if (nextVal === null) {
                    delete nextProps[editingCell.field.name];
                  } else {
                    nextProps[editingCell.field.name] = nextVal;
                  }
                  setEditingCell({
                    ...editingCell,
                    row: {
                      ...editingCell.row,
                      props: nextProps,
                    },
                  });
                }}
                onOpenNode={(n) => {
                  setEditingCell(null);
                  onOpenRow(n);
                }}
              />
            ) : (
              <View style={{ gap: 10 }}>
                <TextInput
                  style={[
                    styles.cellEditorInput,
                    {
                      backgroundColor: theme.bgInput,
                      borderColor: theme.borderStrong,
                      color: theme.text,
                    },
                  ]}
                  value={cellTextDraft}
                  onChangeText={setCellTextDraft}
                  keyboardType={
                    editingCell.field.fieldType === "number"
                      ? Platform.OS === "ios"
                        ? "numbers-and-punctuation"
                        : "numeric"
                      : "default"
                  }
                  keyboardAppearance={theme.mode}
                  placeholder={`Enter ${editingCell.field.name}...`}
                  placeholderTextColor={theme.textDim}
                  autoFocus
                  returnKeyType="done"
                  onSubmitEditing={() => {
                    const trimmed = cellTextDraft.trim();
                    const typed: PropValue | null = !trimmed
                      ? null
                      : editingCell.field.fieldType === "number" &&
                          !Number.isNaN(Number(trimmed))
                        ? Number(trimmed)
                        : trimmed;
                    safeUpdateRowProps(editingCell.row, {
                      [editingCell.field.name]: typed,
                    });
                    setEditingCell(null);
                  }}
                />
                <View style={{ flexDirection: "row", gap: 8 }}>
                  <Pressable
                    style={[
                      styles.cellEditorBtn,
                      { borderColor: theme.borderStrong, backgroundColor: theme.bgElevated },
                    ]}
                    onPress={() => {
                      safeUpdateRowProps(editingCell.row, {
                        [editingCell.field.name]: null,
                      });
                      setEditingCell(null);
                    }}
                  >
                    <Text style={{ fontSize: 13, color: theme.textMuted, fontWeight: "600" }}>
                      Clear
                    </Text>
                  </Pressable>
                  <Pressable
                    style={[
                      styles.cellEditorBtn,
                      {
                        flex: 1,
                        backgroundColor: theme.accent,
                        borderColor: theme.accent,
                      },
                    ]}
                    onPress={() => {
                      const trimmed = cellTextDraft.trim();
                      const typed: PropValue | null = !trimmed
                        ? null
                        : editingCell.field.fieldType === "number" &&
                            !Number.isNaN(Number(trimmed))
                          ? Number(trimmed)
                          : trimmed;
                      safeUpdateRowProps(editingCell.row, {
                        [editingCell.field.name]: typed,
                      });
                      setEditingCell(null);
                    }}
                  >
                    <Text style={{ fontSize: 13, color: theme.accentText, fontWeight: "600" }}>
                      Save
                    </Text>
                  </Pressable>
                </View>
              </View>
            )}
          </View>
        )}
      </BottomSheet>
      )}

      {labelsSheetOpen && (
        <CollectionLabelsSheet
          visible
          labels={collectionLabels}
          fieldNames={fields.map((f) => f.name)}
          onClose={() => setLabelsSheetOpen(false)}
          onSave={handleSaveLabels}
        />
      )}

      {/* Typed Bulk Set Property BottomSheet */}
      {bulkPropSheetOpen && (
      <BottomSheet
        visible
        onClose={() => setBulkPropSheetOpen(false)}
        title={`Set Property (${editableSelectedRows.length} editable${lockedSelectedCount > 0 ? ` · ${lockedSelectedCount} locked skipped` : ""})`}
      >
        {(() => {
          const activeBulkField = fields.find((x) => x.name === bulkPropField) ?? null;
          const isRichBulk = Boolean(
            activeBulkField &&
              (activeBulkField.fieldType === "date" ||
                activeBulkField.fieldType === "rating" ||
                activeBulkField.fieldType === "progress" ||
                activeBulkField.fieldType === "currency" ||
                activeBulkField.fieldType === "url" ||
                activeBulkField.fieldType === "email" ||
                activeBulkField.fieldType === "phone" ||
                activeBulkField.fieldType === "relation"),
          );
          const bulkSelectOpts =
            activeBulkField && activeBulkField.kind === "select"
              ? Array.from(
                  new Set([
                    ...activeBulkField.choices,
                    ...rows.flatMap((x) => {
                      const v = String(x.props?.[activeBulkField.name] ?? "").trim();
                      if (!v) return [];
                      return activeBulkField.fieldType === "multiselect"
                        ? v.split(",").map((s) => s.trim()).filter(Boolean)
                        : [v];
                    }),
                  ]),
                )
              : [];
          const bulkSelectedTokens =
            activeBulkField?.fieldType === "multiselect"
              ? String(bulkPropTypedVal ?? "")
                  .split(",")
                  .map((s) => s.trim())
                  .filter(Boolean)
              : [];
          return (
            <ScrollView style={{ maxHeight: 460 }} contentContainerStyle={styles.cellEditorBody} keyboardShouldPersistTaps="handled">
              <Text style={{ fontSize: 12, color: theme.textMuted, marginBottom: 6 }}>Property</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 6, marginBottom: 12 }}
              >
                {fields
                  .filter((f) => !f.computed)
                  .map((f) => {
                    const active = bulkPropField === f.name;
                    return (
                      <Pressable
                        key={f.name}
                        onPress={() => {
                          setBulkPropField(f.name);
                          setBulkPropValue("");
                          setBulkPropTypedVal(f.kind === "checkbox" ? true : null);
                        }}
                        style={[
                          styles.filterChip,
                          {
                            borderColor: active ? theme.accentBorder : theme.border,
                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                          },
                        ]}
                      >
                        <Text style={[styles.filterChipTxt, { color: active ? theme.accent : theme.text }]}>
                          {f.name}
                        </Text>
                      </Pressable>
                    );
                  })}
              </ScrollView>

              <Text style={{ fontSize: 12, color: theme.textMuted, marginBottom: 6 }}>
                Value {activeBulkField?.kind === "checkbox" ? "" : "(leave blank to clear)"}
              </Text>

              {activeBulkField?.kind === "checkbox" ? (
                <View style={{ flexDirection: "row", gap: 8, marginBottom: 14 }}>
                  {[
                    { label: "Checked", val: true },
                    { label: "Unchecked", val: false },
                  ].map((opt) => {
                    const active = parseCheckboxValue(bulkPropTypedVal ?? undefined) === opt.val;
                    return (
                      <Pressable
                        key={opt.label}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setBulkPropTypedVal(opt.val);
                        }}
                        style={[
                          styles.cellEditorBtn,
                          {
                            flex: 1,
                            flexDirection: "row",
                            gap: 6,
                            borderColor: active ? theme.accentBorder : theme.border,
                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                          },
                        ]}
                      >
                        {opt.val ? (
                          <IconCheckSquare size={15} color={active ? theme.accent : theme.textMuted} />
                        ) : (
                          <IconSquare size={15} color={active ? theme.accent : theme.textMuted} />
                        )}
                        <Text
                          style={{
                            fontSize: 13,
                            fontWeight: "600",
                            color: active ? theme.accent : theme.textSoft,
                          }}
                        >
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : activeBulkField?.kind === "select" ? (
                <View style={{ gap: 8, marginBottom: 14 }}>
                  {bulkSelectOpts.length > 0 && (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
                      {bulkSelectOpts.map((opt) => {
                        const isMulti = activeBulkField.fieldType === "multiselect";
                        const active = isMulti
                          ? bulkSelectedTokens.includes(opt)
                          : String(bulkPropTypedVal ?? "") === opt;
                        const c = pillColorsForOption(opt, theme.mode, activeBulkField.choiceColors);
                        return (
                          <Pressable
                            key={opt}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              if (isMulti) {
                                const next = active
                                  ? bulkSelectedTokens.filter((t) => t !== opt)
                                  : [...bulkSelectedTokens, opt];
                                setBulkPropTypedVal(next.length > 0 ? next.join(", ") : null);
                                setBulkPropValue(next.join(", "));
                              } else {
                                const next = active ? null : opt;
                                setBulkPropTypedVal(next);
                                setBulkPropValue(next ?? "");
                              }
                            }}
                            style={[
                              styles.pill,
                              {
                                backgroundColor: active ? theme.accentBg : c.bg,
                                borderColor: active ? theme.accent : c.border,
                                paddingHorizontal: 10,
                                paddingVertical: 5,
                              },
                            ]}
                          >
                            <Text style={[styles.pillTxt, { color: active ? theme.accent : c.fg }]}>
                              {active ? "✓ " : ""}
                              {stripWikilinkBrackets(opt)}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                  <TextInput
                    style={[
                      styles.cellEditorInput,
                      { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text },
                    ]}
                    value={bulkPropValue}
                    onChangeText={(txt) => {
                      setBulkPropValue(txt);
                      setBulkPropTypedVal(txt.trim() || null);
                    }}
                    placeholder="Or type custom value..."
                    placeholderTextColor={theme.textDim}
                    keyboardAppearance={theme.mode}
                  />
                </View>
              ) : isRichBulk && activeBulkField ? (
                <View style={{ marginBottom: 14 }}>
                  <RichPropertyWidget
                    field={{
                      name: activeBulkField.name,
                      type: activeBulkField.fieldType,
                      relationTarget: activeBulkField.relationTarget,
                      currencySymbol: activeBulkField.currencySymbol,
                      choices: activeBulkField.choices,
                    }}
                    value={bulkPropTypedVal ?? undefined}
                    allNodes={effectiveAllNodes}
                    inlineRelationPicker
                    onChange={(nextVal) => setBulkPropTypedVal(nextVal)}
                  />
                </View>
              ) : (
                <TextInput
                  style={[
                    styles.cellEditorInput,
                    { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text, marginBottom: 12 },
                  ]}
                  value={bulkPropValue}
                  onChangeText={setBulkPropValue}
                  keyboardType={
                    activeBulkField?.kind === "number"
                      ? Platform.OS === "ios"
                        ? "numbers-and-punctuation"
                        : "numeric"
                      : "default"
                  }
                  keyboardAppearance={theme.mode}
                  placeholder="Enter value..."
                  placeholderTextColor={theme.textDim}
                />
              )}

              <Pressable
                disabled={editableSelectedRows.length === 0}
                style={[
                  styles.cellEditorBtn,
                  {
                    backgroundColor: theme.accent,
                    borderColor: theme.accent,
                    opacity: editableSelectedRows.length === 0 ? 0.45 : 1,
                  },
                ]}
                onPress={() => {
                  if (!bulkPropField) return;
                  const targets = editableSelectedRows;
                  if (targets.length === 0) {
                    Alert.alert(
                      "Read-only items",
                      "None of the selected items can be edited due to page permissions or row locks.",
                    );
                    setBulkPropSheetOpen(false);
                    return;
                  }
                  let val: PropValue | null = null;
                  if (activeBulkField?.kind === "checkbox") {
                    val = parseCheckboxValue(bulkPropTypedVal ?? undefined);
                  } else if (activeBulkField?.kind === "select" || isRichBulk) {
                    val = bulkPropTypedVal;
                  } else {
                    const trimmed = bulkPropValue.trim();
                    val = trimmed || null;
                    if (activeBulkField?.kind === "number" && trimmed && !Number.isNaN(Number(trimmed))) {
                      val = Number(trimmed);
                    }
                  }
                  const ids = targets.map((r) => r.id);
                  if (onBulkUpdateRowProps) {
                    onBulkUpdateRowProps(ids, { [bulkPropField]: val });
                  } else {
                    for (const r of targets) safeUpdateRowProps(r, { [bulkPropField]: val });
                  }
                  setBulkPropSheetOpen(false);
                }}
              >
                <Text style={{ fontSize: 13.5, fontWeight: "700", color: theme.accentText }}>
                  Apply to {editableSelectedRows.length} item{editableSelectedRows.length === 1 ? "" : "s"}
                </Text>
              </Pressable>
            </ScrollView>
          );
        })()}
      </BottomSheet>
      )}

      {/* Bulk Move BottomSheet (with search) */}
      {bulkMoveSheetOpen && (
      <BottomSheet
        visible
        onClose={() => {
          setBulkMoveSheetOpen(false);
          setBulkMoveQuery("");
        }}
        title={`Move ${editableSelectedRows.length} item${editableSelectedRows.length === 1 ? "" : "s"} to...`}
      >
        <View style={{ maxHeight: 420 }}>
          <View style={{ paddingHorizontal: 14, paddingTop: 6, paddingBottom: 8 }}>
            <TextInput
              style={[
                styles.cellEditorInput,
                {
                  backgroundColor: theme.bgInput,
                  borderColor: theme.borderStrong,
                  color: theme.text,
                  paddingVertical: 8,
                },
              ]}
              value={bulkMoveQuery}
              onChangeText={setBulkMoveQuery}
              placeholder="Search destination page..."
              placeholderTextColor={theme.textDim}
              keyboardAppearance={theme.mode}
            />
          </View>
          <ScrollView contentContainerStyle={styles.sheetList} keyboardShouldPersistTaps="handled">
            {lockedSelectedCount > 0 && (
              <Text style={{ fontSize: 12, color: theme.textMuted, paddingHorizontal: 4, paddingBottom: 6 }}>
                {lockedSelectedCount} locked/read-only item{lockedSelectedCount === 1 ? "" : "s"} will be skipped.
              </Text>
            )}
            {!bulkMoveQuery.trim() && (
              <Pressable
                style={styles.sheetRow}
                onPress={() => {
                  const ids = editableSelectedRows.map((r) => r.id);
                  if (ids.length === 0) {
                    Alert.alert(
                      "Read-only items",
                      "None of the selected items can be moved due to page permissions or row locks.",
                    );
                  } else if (onBulkMoveRows) {
                    onBulkMoveRows(ids, null);
                  }
                  setBulkMoveSheetOpen(false);
                  setBulkMoveQuery("");
                  setSelectedRowIds([]);
                  setSelectMode(false);
                }}
              >
                <Text style={[styles.sheetRowTxt, { color: theme.accent, fontWeight: "600" }]}>
                  Workspace Root
                </Text>
              </Pressable>
            )}
            {(() => {
              const qLow = bulkMoveQuery.trim().toLowerCase();
              const candidates = effectiveAllNodes.filter(
                (n) =>
                  !selectedRowIdSet.has(n.id) &&
                  !isTrashedNode(n) &&
                  !isTemplateNode(n) &&
                  !isBackingList(n) &&
                  (!qLow || (n.title || "").toLowerCase().includes(qLow)),
              );
              return candidates.slice(0, qLow ? 200 : 100).map((target) => (
                <Pressable
                  key={target.id}
                  style={styles.sheetRow}
                  onPress={() => {
                    const ids = editableSelectedRows.map((r) => r.id);
                    if (ids.length === 0) {
                      Alert.alert(
                        "Read-only items",
                        "None of the selected items can be moved due to page permissions or row locks.",
                      );
                    } else if (onBulkMoveRows) {
                      onBulkMoveRows(ids, target.id);
                    }
                    setBulkMoveSheetOpen(false);
                    setBulkMoveQuery("");
                    setSelectedRowIds([]);
                    setSelectMode(false);
                  }}
                >
                  <Text style={[styles.sheetRowTxt, { color: theme.text }]} numberOfLines={1}>
                    {target.title || "Untitled"}
                  </Text>
                </Pressable>
              ));
            })()}
          </ScrollView>
        </View>
      </BottomSheet>
      )}

      {/* Row Template Picker BottomSheet (hydrates omitted body + expands template tokens) */}
      {rowTemplateSheetOpen && (
      <BottomSheet
        visible
        onClose={() => setRowTemplateSheetOpen(false)}
        title="New item from template"
      >
        <ScrollView style={{ maxHeight: 340 }} contentContainerStyle={styles.sheetList}>
          {rowTemplates.map((tpl) => (
            <Pressable
              key={tpl.id}
              style={styles.sheetRow}
              onPress={() => {
                setRowTemplateSheetOpen(false);
                deferAfterSheetClose(() => {
                  void (async () => {
                    let hydratedTpl = tpl;
                    if (tpl.body_omitted) {
                      if (onHydrateNode) {
                        const fetched = await onHydrateNode(tpl.id).catch(() => null);
                        if (fetched) hydratedTpl = fetched;
                      } else if (server && workspaceId) {
                        const fetched = await trackrApi
                          .getNode(server, workspaceId, tpl.id)
                          .catch(() => null);
                        if (fetched) hydratedTpl = fetched;
                      } else {
                        onEnsureNodeBody?.(tpl.id);
                      }
                    }
                    const now = new Date();
                    const expandedTitle =
                      expandTemplateContent(hydratedTpl.title || "Untitled", { now }).body.trim() ||
                      hydratedTpl.title ||
                      "Untitled";
                    const expanded = expandTemplateContent(hydratedTpl.body_md || "", {
                      title: expandedTitle,
                      now,
                    });
                    const rawTplProps: Record<string, unknown> = {};
                    for (const [k, v] of Object.entries(hydratedTpl.props ?? {})) {
                      if (!isInternalPropKey(k) && k !== "is_template") {
                        rawTplProps[k] =
                          typeof v === "string"
                            ? expandTemplateContent(v, { title: expandedTitle, now }).body
                            : v;
                      }
                    }
                    const mergedRaw = mergeTemplateProperties(rawTplProps, expanded.props);
                    const initProps: Record<string, PropValue> = {};
                    for (const [k, v] of Object.entries(mergedRaw)) {
                      if (isInternalPropKey(k) || k === "is_template") continue;
                      if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
                        initProps[k] = v;
                      } else if (Array.isArray(v)) {
                        const joined = v.map((x) => String(x ?? "").trim()).filter(Boolean).join(", ");
                        if (joined) initProps[k] = joined;
                      }
                    }
                    onAddItem(block, initProps, {
                      templateId: hydratedTpl.id,
                      title: expandedTitle,
                      body_md: expanded.body,
                      models: hydratedTpl.models,
                      view_mode: hydratedTpl.view_mode,
                    });
                  })();
                });
              }}
            >
              <Text style={[styles.sheetRowTxt, { color: theme.text }]} numberOfLines={1}>
                {formatTemplateNodeDisplayName(tpl)}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </BottomSheet>
      )}

      {/* Table Column Header Actions Sheet */}
      {columnMenuCol !== null && (
      <BottomSheet
        visible
        onClose={() => setColumnMenuCol(null)}
        title={`Column: ${columnMenuCol.name}`}
      >
        {columnMenuCol && (
          <View style={styles.sheetList}>
            <Pressable
              disabled={isViewLocked}
              style={[styles.sheetRow, isViewLocked && { opacity: 0.5 }]}
              onPress={() => {
                if (isViewLocked) return;
                const col = columnMenuCol;
                setColumnMenuCol(null);
                void Haptics.selectionAsync();
                setSortRules([{ field: col.name, dir: "asc" }]);
                persistPatchActiveView({
                  sortField: col.name,
                  sortDir: "asc",
                  sorts: [{ field: col.name, dir: "asc" }],
                });
              }}
            >
              <IconArrowUpDown size={15} color={theme.accent} />
              <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Sort Ascending ↑</Text>
            </Pressable>
            <Pressable
              disabled={isViewLocked}
              style={[styles.sheetRow, isViewLocked && { opacity: 0.5 }]}
              onPress={() => {
                if (isViewLocked) return;
                const col = columnMenuCol;
                setColumnMenuCol(null);
                void Haptics.selectionAsync();
                setSortRules([{ field: col.name, dir: "desc" }]);
                persistPatchActiveView({
                  sortField: col.name,
                  sortDir: "desc",
                  sorts: [{ field: col.name, dir: "desc" }],
                });
              }}
            >
              <IconArrowUpDown size={15} color={theme.accent} />
              <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Sort Descending ↓</Text>
            </Pressable>
            {canMutateConfig && !isViewLocked && (
              <Pressable
                style={styles.sheetRow}
                onPress={() => {
                  const col = columnMenuCol;
                  setColumnMenuCol(null);
                  deferAfterSheetClose(() => setSummaryPickerCol(col));
                }}
              >
                <IconChart size={15} color={theme.textSoft} />
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                  Summary ({(extActiveView?.colSummaries?.[columnMenuCol.name] as string) || "none"})
                </Text>
              </Pressable>
            )}
            {canMutateConfig && !isViewLocked && (
              <Pressable
                style={styles.sheetRow}
                onPress={() => {
                  const col = columnMenuCol;
                  setColumnMenuCol(null);
                  void Haptics.selectionAsync();
                  const nextGroup =
                    activeSavedView?.groupBy === col.name ? "" : col.name;
                  persistPatchActiveView({ groupBy: nextGroup });
                }}
              >
                <IconColumns size={15} color={theme.textSoft} />
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                  {activeSavedView?.groupBy === columnMenuCol.name
                    ? "Remove grouping"
                    : `Group by ${columnMenuCol.name}`}
                </Text>
              </Pressable>
            )}
            {canMutateConfig && !isViewLocked && (
              <Pressable
                style={styles.sheetRow}
                onPress={() => {
                  const col = columnMenuCol;
                  setColumnMenuCol(null);
                  toggleColumnVisibility(col.name);
                }}
              >
                <IconX size={15} color={theme.textMuted} />
                <Text style={[styles.sheetRowTxt, { color: theme.textSoft }]}>Hide column</Text>
              </Pressable>
            )}
            {canMutateConfig && !isViewLocked && !sharedModelFieldSet.has(columnMenuCol.name) && (
              <Pressable
                style={styles.sheetRow}
                onPress={() => {
                  const col = columnMenuCol;
                  setColumnMenuCol(null);
                  deferAfterSheetClose(() => openPropertiesSheet({ editCol: col.name }));
                }}
              >
                <IconEdit size={15} color={theme.textSoft} />
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Edit property</Text>
              </Pressable>
            )}
          </View>
        )}
      </BottomSheet>
      )}

      {/* Table Footer Column Summary Picker Sheet */}
      {summaryPickerCol !== null && (
      <BottomSheet
        visible
        onClose={() => setSummaryPickerCol(null)}
        title={`Summary: ${summaryPickerCol.name}`}
      >
        {summaryPickerCol && (
          <ScrollView style={{ maxHeight: 400 }} contentContainerStyle={styles.sheetList}>
            {(
              [
                { agg: "none", label: "None" },
                { agg: "count", label: "Count all" },
                { agg: "filled", label: "Count filled" },
                { agg: "empty", label: "Count empty" },
                { agg: "pct_filled", label: "% Filled" },
                { agg: "unique", label: "Count unique" },
                ...(summaryPickerCol.kind === "checkbox"
                  ? [
                      { agg: "checked", label: "Checked" },
                      { agg: "unchecked", label: "Unchecked" },
                      { agg: "pct_checked", label: "% Checked" },
                      { agg: "pct_unchecked", label: "% Unchecked" },
                    ]
                  : []),
                ...(summaryPickerCol.kind === "date"
                  ? [
                      { agg: "earliest_date", label: "Earliest date" },
                      { agg: "latest_date", label: "Latest date" },
                      { agg: "date_range", label: "Date range (days)" },
                    ]
                  : []),
                ...(summaryPickerCol.kind === "number" || summaryPickerCol.computed
                  ? [
                      { agg: "sum", label: "Sum" },
                      { agg: "avg", label: "Average" },
                      { agg: "min", label: "Min" },
                      { agg: "max", label: "Max" },
                      { agg: "median", label: "Median" },
                      { agg: "range", label: "Range" },
                    ]
                  : []),
              ] as Array<{ agg: MobileColSummaryAgg; label: string }>
            ).map((opt) => {
              const curAgg = (extActiveView?.colSummaries?.[summaryPickerCol.name] ?? "none") as string;
              const active = curAgg === opt.agg;
              const preview =
                opt.agg === "none"
                  ? ""
                  : computeMobileColSummary(
                      filteredAndSortedRows,
                      summaryPickerCol.name,
                      opt.agg,
                      summaryCellResolver,
                    );
              return (
                <Pressable
                  key={opt.agg}
                  style={[styles.sheetRow, active && { backgroundColor: theme.accentBg }]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    const nextSummaries: Record<string, string> = {
                      ...(activeSavedView?.colSummaries ?? {}),
                    };
                    if (opt.agg === "none") delete nextSummaries[summaryPickerCol.name];
                    else nextSummaries[summaryPickerCol.name] = opt.agg;
                    persistPatchActiveView({ colSummaries: nextSummaries });
                    setSummaryPickerCol(null);
                  }}
                >
                  <Text
                    style={[
                      styles.sheetRowTxt,
                      { flex: 1, color: active ? theme.accent : theme.text },
                    ]}
                  >
                    {opt.label}
                  </Text>
                  {preview ? (
                    <Text style={{ fontSize: 12, color: theme.textMuted }}>{preview}</Text>
                  ) : null}
                  {active && <IconCheck size={15} color={theme.accent} />}
                </Pressable>
              );
            })}
          </ScrollView>
        )}
      </BottomSheet>
      )}

      {/* Export Collection View BottomSheet (CSV / JSON / Markdown) */}
      {exportSheetOpen && (
      <BottomSheet
        visible
        onClose={() => setExportSheetOpen(false)}
        title={`Export ${title || activeViewLabel}`}
      >
        <View style={styles.sheetList}>
          {(
            [
              {
                id: "csv",
                label: "CSV (.csv)",
                desc: "Spreadsheet-safe columns with formula-injection protection",
                build: () =>
                  exportCollectionToCsv(
                    filteredAndSortedRows,
                    visibleTableCols.map((c) => c.name),
                    summaryCellResolver,
                  ),
              },
              {
                id: "json",
                label: "JSON (.json)",
                desc: "Structured array with id, title, updated_at, and properties",
                build: () =>
                  exportCollectionToJson(
                    filteredAndSortedRows,
                    visibleTableCols.map((c) => c.name),
                    summaryCellResolver,
                  ),
              },
              {
                id: "md",
                label: "Markdown table (.md)",
                desc: "GitHub-Flavored Markdown table ready to paste into notes",
                build: () =>
                  exportCollectionToMarkdown(
                    filteredAndSortedRows,
                    visibleTableCols.map((c) => c.name),
                    summaryCellResolver,
                  ),
              },
            ] as const
          ).map((fmt) => (
            <View
              key={fmt.id}
              style={[
                styles.sheetRow,
                {
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: theme.border,
                  borderRadius: 10,
                  marginBottom: 6,
                  backgroundColor: theme.bgElevated,
                },
              ]}
            >
              <View style={styles.sheetRowBody}>
                <Text style={[styles.sheetRowTitle, { color: theme.text, fontWeight: "600" }]}>
                  {fmt.label}
                </Text>
                <Text style={[styles.sheetRowSub, { fontSize: 11.5, color: theme.textMuted }]}>
                  {fmt.desc}
                </Text>
              </View>
              <Pressable
                hitSlop={6}
                style={[
                  styles.bulkMiniBtn,
                  { borderColor: theme.border, backgroundColor: theme.bg },
                ]}
                onPress={async () => {
                  const content = fmt.build();
                  await Clipboard.setStringAsync(content);
                  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                  setExportSheetOpen(false);
                  Alert.alert("Copied", `${fmt.label} copied to clipboard.`);
                }}
              >
                <IconCopy size={13} color={theme.textSoft} />
              </Pressable>
              <Pressable
                hitSlop={6}
                style={[
                  styles.bulkMiniBtn,
                  { borderColor: theme.accentBorder, backgroundColor: theme.accentBg },
                ]}
                onPress={async () => {
                  const content = fmt.build();
                  void Haptics.selectionAsync();
                  setExportSheetOpen(false);
                  try {
                    await Share.share({
                      title: `${title || activeViewLabel}.${fmt.id}`,
                      message: content,
                    });
                  } catch {
                    // user cancelled share sheet
                  }
                }}
              >
                <IconShare size={13} color={theme.accent} />
              </Pressable>
            </View>
          ))}
        </View>
      </BottomSheet>
      )}

      {/* Database Quick Peek / Quick Edit BottomSheet (open_in: center | side) */}
      {!disablePeek && peekRowId !== null && (
        <RowPeekSheet
          visible
          row={activePeekRow}
          siblingRows={
            viewMode === "calendar" &&
            activePeekRow &&
            selectedDayItems.some((n) => n.id === activePeekRow.id)
              ? selectedDayItems
              : filteredAndSortedRows
          }
          onSelectSibling={openPeekRow}
          fields={orderedFields.filter((f) => !hiddenColsSet.has(f.name))}
          rows={rows}
          allNodes={effectiveAllNodes}
          allBlocks={allBlocks}
          nodesById={nodesById}
          hostBlockId={block?.id ?? null}
          server={server}
          canEdit={Boolean(activePeekRow && canEditNodeRow(activePeekRow))}
          getComputedResult={(r, f) => getComputedResult(r, f)}
          onUpdateRowProps={safeUpdateRowProps}
          onUpdateRow={onUpdateRow}
          onOpenFull={onOpenRow}
          onOpenNewTab={onOpenRowNewTab}
          onOpenNode={onOpenRow}
          onHydrateNode={onHydrateNode}
          hasLoadedCollectionRows={hasLoadedCollectionRows}
          onLoadCollectionRows={onLoadCollectionRows}
          onClose={() => setPeekRowId(null)}
          renderInlineCollection={({ live, peekRow, key, closePeek, closePeekAndRun }) => {
            const targetPage = live.targetPage;
            const colRows = rowsForBlock
              ? rowsForBlock(live.block)
              : resolveCollectionRowsLocal(live.block, effectiveAllNodes, allBlocks ?? []);
            const colForm = resolveModelFormForBlock
              ? resolveModelFormForBlock(live.block)
              : (() => {
                  const colCfg = parseFlatDcf(live.block.config_dcf);
                  return colCfg.model ? formsByModel?.[colCfg.model] ?? null : null;
                })();
            return (
              <CollectionView
                key={key}
                title={live.title}
                block={live.block}
                hostPage={targetPage ?? peekRow}
                rows={colRows}
                allNodes={effectiveAllNodes}
                vaultMetaIndex={allNodes ? vaultMetaIndex : undefined}
                allBlocks={allBlocks}
                availableModels={availableModels}
                modelForm={colForm}
                formsByModel={formsByModel}
                server={server}
                workspaceId={workspaceId}
                currentUsername={currentUsername}
                isVaultOwner={isVaultOwner}
                isViewer={isViewer}
                compact
                disablePeek
                peekEmbedded
                runningAutomationKey={runningAutomationKey}
                rowsForBlock={rowsForBlock}
                hasLoadedCollectionRows={hasLoadedCollectionRows}
                onLoadCollectionRows={onLoadCollectionRows}
                resolveModelFormForBlock={resolveModelFormForBlock}
                onHeaderPress={
                  targetPage
                    ? () => {
                        closePeek();
                        onOpenRow(targetPage);
                      }
                    : undefined
                }
                onExpandCollection={() => {
                  closePeek();
                  onOpenRow(targetPage ?? peekRow);
                }}
                onOpenRow={(n) => {
                  closePeek();
                  onOpenRow(n);
                }}
                onOpenRowNewTab={
                  onOpenRowNewTab
                    ? (n) => {
                        closePeek();
                        onOpenRowNewTab(n);
                      }
                    : undefined
                }
                onUpdateRowProps={onUpdateRowProps}
                onUpdateRow={onUpdateRow}
                onBulkUpdateRowProps={onBulkUpdateRowProps}
                onBulkMoveRows={onBulkMoveRows}
                onBulkTrashRows={onBulkTrashRows}
                onSaveSchemaAsModel={onSaveSchemaAsModel}
                onPromoteBlock={onPromoteBlock}
                onRunRowAutomation={onRunRowAutomation}
                onRunBulkAutomation={onRunBulkAutomation}
                onUpdateBlock={onUpdateBlock}
                onEditBlock={
                  onEditBlock ? (b) => closePeekAndRun(() => onEditBlock(b)) : undefined
                }
                onTrashRow={onTrashRow}
                onEnsureNodeBody={onEnsureNodeBody}
                onEnsureNodeBodies={onEnsureNodeBodies}
                onHydrateNode={onHydrateNode}
                onAddItem={(targetBlk, initialProps, templateData) => {
                  if (templateData) {
                    onAddItem(targetBlk, initialProps, templateData);
                  } else {
                    closePeekAndRun(() => onAddItem(targetBlk, initialProps));
                  }
                }}
              />
            );
          }}
        />
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  container: { gap: 8 },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 6,
  },
  titleLinkBtn: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 2,
  },
  viewTriggerBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    height: 32,
    paddingHorizontal: 6,
    borderRadius: 6,
    borderWidth: 1,
    maxWidth: "54%",
  },
  viewTriggerTxt: {
    fontSize: 13,
    fontWeight: "600",
    flexShrink: 1,
  },
  viewCountPill: {
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  viewCountTxt: {
    fontSize: 10.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  filterBadgeTxt: {
    fontSize: 11,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  propCountPillTxt: {
    fontSize: 11,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  tableAddColCell: {
    width: 44,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "center",
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  cellEditorBody: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 24,
  },
  cellEditorInput: {
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
  },
  cellEditorBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  layoutSwitchBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    height: 32,
    minWidth: 30,
    paddingHorizontal: 6,
    borderRadius: 6,
    borderWidth: 1,
  },
  addViewPillBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  addViewPillTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  rowActionsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
    marginTop: 2,
  },
  rowActionPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 6,
    borderWidth: 1,
  },
  rowActionPillTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  tableActionCell: {
    minWidth: 140,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRightWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
  },
  collTitle: {
    fontSize: 15,
    fontWeight: "600",
    flexShrink: 1,
  },
  countBadge: {
    fontSize: 12,
    fontVariant: ["tabular-nums"],
  },
  toolbarRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  viewTabsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingRight: 4,
  },
  viewTabPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 7,
    borderWidth: 1,
  },
  viewTabTxt: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  newBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 32,
    paddingHorizontal: 8,
    borderRadius: 6,
    borderWidth: 1,
  },
  newBtnTxt: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  filterToolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  searchBar: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    height: 34,
    paddingHorizontal: 9,
    borderRadius: 7,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    paddingVertical: 0,
  },
  sortBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    height: 34,
    paddingHorizontal: 10,
    borderRadius: 7,
    borderWidth: 1,
    maxWidth: 130,
  },
  sortBtnTxt: {
    fontSize: 12,
    fontWeight: "500",
  },
  filterChipsRow: {
    flexDirection: "row",
    gap: 6,
    paddingVertical: 2,
  },
  filterChip: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  filterChipTxt: {
    fontSize: 12,
    fontWeight: "500",
  },
  listWrap: {},
  listRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 9,
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  listRowFixed: {
    height: LIST_UNIFORM_ROW_HEIGHT,
    alignItems: "center",
    paddingVertical: 0,
  },
  rowTitle: {
    fontSize: 14.5,
    fontWeight: "500",
  },
  rowMoreBtn: {
    width: 26,
    height: 26,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  tableOuter: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 6,
    overflow: "hidden",
  },
  tableRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 38,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tableRowFixed: {
    height: TABLE_FIXED_ROW_HEIGHT,
  },
  tableTitleCell: {
    width: 172,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  tablePropCell: {
    width: 122,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRightWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
  },
  tableHeadTxt: {
    fontSize: 12,
    fontWeight: "500",
  },
  tableTitleTxt: {
    fontSize: 13.5,
    fontWeight: "500",
    textDecorationLine: "underline",
  },
  tableCellTxt: {
    fontSize: 13,
  },
  tableSelectTxt: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  tableRelTxt: {
    fontSize: 12.5,
    fontWeight: "400",
    textDecorationLine: "underline",
  },
  cardsGrid: { gap: 8 },
  cardItem: {
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 12,
    gap: 7,
  },
  cardTopRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  cardTitle: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: "600",
    lineHeight: 20,
  },
  cardSnippet: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  pillWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
  },
  pill: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 5,
    borderWidth: 1,
  },
  pillTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  boardTab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  boardTabTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  boardTabCount: {
    fontSize: 11.5,
    fontVariant: ["tabular-nums"],
  },
  calWrap: { gap: 8 },
  calHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  calNavGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  calNavBtn: {
    width: 30,
    height: 30,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  calMonthTitle: {
    fontSize: 14.5,
    fontWeight: "600",
    minWidth: 124,
    textAlign: "center",
  },
  todayBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
  },
  todayBtnTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  calWeekRow: {
    flexDirection: "row",
  },
  calWeekdayTxt: {
    flex: 1,
    textAlign: "center",
    fontSize: 11,
    fontWeight: "600",
    paddingVertical: 3,
  },
  calGrid: {
    borderWidth: 1,
    borderRadius: 10,
    overflow: "hidden",
  },
  calGridRow: {
    flexDirection: "row",
  },
  calCell: {
    flex: 1,
    height: 44,
    alignItems: "center",
    justifyContent: "flex-start",
    paddingTop: 4,
    gap: 3,
  },
  agendaSpanTxt: {
    fontSize: 11,
    fontWeight: "600",
  },
  calDayBadge: {
    minWidth: 22,
    height: 22,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 4,
  },
  calDayNum: {
    fontSize: 12.5,
    fontVariant: ["tabular-nums"],
  },
  calDotsRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 3,
    minHeight: 6,
  },
  calDot: {
    width: 5.5,
    height: 5.5,
    borderRadius: 999,
  },
  calMoreBadge: {
    fontSize: 9,
    fontWeight: "700",
    lineHeight: 10,
    marginLeft: 1,
  },
  calMonthJumpBtn: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: "transparent",
  },
  calJumpCard: {
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    gap: 8,
  },
  calJumpYearRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  calJumpMonthGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  calJumpMonthCell: {
    width: "23%",
    paddingVertical: 7,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  agendaCard: {
    borderRadius: 11,
    borderWidth: 1,
    padding: 11,
    gap: 8,
  },
  agendaHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  agendaTitleGroup: {
    flexDirection: "row",
    alignItems: "baseline",
    gap: 8,
    flex: 1,
    minWidth: 0,
  },
  agendaDateTxt: {
    fontSize: 14,
    fontWeight: "600",
  },
  agendaCountTxt: {
    fontSize: 12,
  },
  agendaAddBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: 1,
  },
  agendaAddTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  agendaEmpty: {
    fontSize: 13,
    paddingVertical: 4,
  },
  agendaItemWrap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  agendaCheckBtn: {
    width: 34,
    height: 34,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  agendaItemBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 9,
    borderWidth: 1,
    minWidth: 0,
  },
  agendaItemTitle: {
    fontSize: 14,
    fontWeight: "500",
  },
  feedCard: {
    borderRadius: 11,
    borderWidth: 1,
    padding: 13,
    gap: 8,
  },
  feedHead: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  feedTitle: {
    fontSize: 15.5,
    fontWeight: "600",
  },
  feedMeta: {
    fontSize: 11.5,
    marginTop: 2,
  },
  feedBody: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: 8,
  },
  emptyBox: {
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: 10,
    padding: 20,
    alignItems: "center",
  },
  emptyTxt: { fontSize: 13 },
  sheetList: {
    padding: 10,
    gap: 2,
  },
  sheetRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 9,
  },
  sheetRowTxt: {
    fontSize: 14.5,
    fontWeight: "500",
    flex: 1,
  },
  sheetRowBody: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  sheetRowTitle: {
    fontSize: 14.5,
    fontWeight: "500",
    lineHeight: 20,
  },
  sheetRowSub: {
    fontSize: 12,
    lineHeight: 16,
  },
  statusLabelsRow: {
    gap: 6,
    paddingVertical: 2,
  },
  statusLabelPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  statusLabelDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusLabelTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  bulkBar: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 9,
    gap: 7,
  },
  bulkBarTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  bulkCountTxt: {
    fontSize: 12.5,
    fontWeight: "700",
  },
  bulkMiniBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  bulkMiniTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  bulkActionsScroll: {
    gap: 6,
  },
  bulkAutoBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  bulkAutoTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  calSpanGroup: {
    flexDirection: "row",
    borderWidth: 1,
    borderRadius: 7,
    overflow: "hidden",
  },
  calSpanBtn: {
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  calSpanTxt: {
    fontSize: 11,
    fontWeight: "700",
  },
  calSummaryBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  calSummaryLabel: {
    fontSize: 12,
    fontWeight: "500",
  },
  calSummaryPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  calSummaryVal: {
    fontSize: 12,
    fontWeight: "700",
    fontVariant: ["tabular-nums"],
  },
  groupHeaderBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    marginTop: 6,
    marginBottom: 4,
  },
  groupHeaderLabel: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: "600",
  },
  groupCountBadge: {
    fontSize: 11.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  tableGroupRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  relMiniPill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 112,
  },
  relMiniPillTxt: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  depthBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingBottom: 6,
  },
  depthPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  depthPillTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  subItemBadge: {
    paddingHorizontal: 5.5,
    paddingVertical: 1.5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  subItemBadgeTxt: {
    fontSize: 10.5,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  subAddInlineBtn: {
    padding: 4,
    borderRadius: 6,
  },
  groupSummaryChip: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 160,
  },
  groupSummaryChipTxt: {
    fontSize: 11,
    fontVariant: ["tabular-nums"],
  },
  groupAddMiniBtn: {
    padding: 4,
    borderRadius: 6,
  },
  templateDropChip: {
    height: 26,
    width: 22,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  quickBarStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 4,
  },
  quickBarChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  quickBarChipTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  quickFilterOptionChip: {
    minHeight: 40,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  activeFiltersStrip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingVertical: 2,
  },
  filterJoinBadge: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.4,
    paddingHorizontal: 2,
  },
  activeFilterPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 220,
  },
  activeFilterPillTxt: {
    fontSize: 12,
    fontWeight: "600",
    flexShrink: 1,
  },
  agendaRescheduleBtn: {
    width: 28,
    height: 28,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  tablePill: {
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: 5,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: 96,
  },
  tablePillTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  tableProgTrack: {
    flex: 1,
    height: 6,
    borderRadius: 999,
    overflow: "hidden",
    minWidth: 34,
  },
  tableProgFill: {
    height: "100%",
    borderRadius: 999,
  },
  boardMovePill: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  boardMovePillTxt: {
    fontSize: 11,
    fontWeight: "600",
  },
  boardAddInColBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    borderStyle: "dashed",
  },
  boardAddInColTxt: {
    fontSize: 13,
    fontWeight: "600",
  },
});
