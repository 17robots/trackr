import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import {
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
  formatSubItemBadge,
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
  RichPropertyWidget,
  type ExtendedSavedBaseView,
} from "./CollectionViewConfigSheet";
import { matchesSavedFilters, PAGE_VIEW_LABELS } from "./filterEval";
import {
  compileFilterScript,
  computeColumnSummary,
  evaluateComputedField,
  evaluateHighlightRules,
  HIGHLIGHT_COLOR_META,
  isComputedField,
  resolveFieldValueForFilter,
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
  IconDatabase,
  IconExternalLink,
  IconFeed,
  IconGraph,
  IconHeatmap,
  IconImage,
  IconLayoutGrid,
  IconList,
  IconMapPin,
  IconMatrix,
  IconMoreHorizontal,
  IconPlay,
  IconPlus,
  IconSearch,
  IconSettings,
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
import { useTheme } from "./theme";
import {
  canUserCreateRow,
  canUserEditRow,
  canUserRunAutomation,
  effectiveDateGroupBucket,
  encodeFlatDcf,
  formatRelativeDate,
  isBackingList,
  isCollectionBlock,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  pageViewOf,
  parseAutomationBlock,
  parseCheckboxValue,
  parseCollectionFields,
  parseRelationIds,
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
  type NotionColor,
  type PageBlock,
  type PropValue,
  type SavedBaseView,
  type SavedServer,
  type TrackrNode,
} from "./types";

type CollectionViewMode = BaseViewStyle;

interface DerivedField {
  name: string;
  kind: "select" | "checkbox" | "date" | "number" | "text";
  fieldType: CollectionFieldType;
  choices: string[];
  choiceColors?: Record<string, NotionColor>;
  currencySymbol?: string;
  relationTarget?: string;
  twoWay?: boolean;
  reverseField?: string;
  computed?: boolean;
  modelField?: FormField;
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

export interface CollectionViewProps {
  title?: string;
  block?: PageBlock | null;
  rows: TrackrNode[];
  allNodes?: TrackrNode[];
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
  onOpenRow: (node: TrackrNode) => void;
  onOpenRowNewTab?: (node: TrackrNode) => void;
  onUpdateRowProps: (node: TrackrNode, propsPatch: Record<string, PropValue | null>) => void;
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

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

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

function extractIsoDate(raw: PropValue | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim();
  const m = s.match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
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
      choiceColors?: Record<string, NotionColor>;
      currencySymbol?: string;
      relationTarget?: string;
      twoWay?: boolean;
      reverseField?: string;
      computed?: boolean;
      modelField?: FormField;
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
    const kind: DerivedField["kind"] =
      f.type === "select" || f.type === "multiselect"
        ? "select"
        : f.type === "checkbox"
          ? "checkbox"
          : f.type === "date"
            ? "date"
            : f.type === "number" || f.type === "currency" || f.type === "rating" || f.type === "progress"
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
    });
  }

  if (cfg.extra_fields) {
    for (const raw of cfg.extra_fields.split(",")) {
      const k = raw.trim();
      if (!k || isInternalPropKey(k) || seen.has(k)) continue;
      add(k, "text", "text");
    }
  }

  for (const r of rows) {
    for (const [k, v] of Object.entries(r.props ?? {})) {
      if (isInternalPropKey(k) || seen.has(k)) continue;
      if (v === undefined || v === null || v === "") continue;
      if (typeof v === "boolean") {
        add(k, "checkbox", "checkbox");
      } else if (/date|due|sched|deadline/i.test(k) || (typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v))) {
        add(k, "date", "date");
      } else if (/status|state|stage|priority|category|type/i.test(k)) {
        const vals = Array.from(
          new Set(rows.map((x) => String(x.props?.[k] ?? "").trim()).filter(Boolean)),
        );
        add(k, "select", "select", vals);
      } else if (typeof v === "number") {
        add(k, "number", "number");
      } else {
        add(k, "text", "text");
      }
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
  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_evt, g) =>
          Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
        onPanResponderMove: (_evt, g) => {
          const minDx = -92;
          const maxDx = canToggleDone ? 92 : 0;
          const clamped = Math.max(minDx, Math.min(maxDx, g.dx));
          tx.setValue(clamped);
        },
        onPanResponderRelease: (_evt, g) => {
          if (canToggleDone && g.dx > 58) {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
            onSwipeRight();
          } else if (g.dx < -58) {
            void Haptics.selectionAsync();
            onSwipeLeft();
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
    [canToggleDone, onSwipeRight, onSwipeLeft, tx],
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

export function CollectionView({
  title,
  block,
  rows,
  allNodes,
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
  onOpenRow,
  onOpenRowNewTab,
  onUpdateRowProps,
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
  const [toolsSheetOpen, setToolsSheetOpen] = useState(false);
  const [propsSheetOpen, setPropsSheetOpen] = useState(false);
  const [propsSheetInitialMode, setPropsSheetInitialMode] = useState<
    "list" | "add" | { editCol: string }
  >("list");
  const [editingCell, setEditingCell] = useState<{
    row: TrackrNode;
    field: DerivedField;
  } | null>(null);
  const [cellTextDraft, setCellTextDraft] = useState("");
  const [renderedRowLimit, setRenderedRowLimit] = useState(() => (compact ? 50 : 80));
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeFilterVal, setActiveFilterVal] = useState<string | null>(null);
  const [activeBoardTab, setActiveBoardTab] = useState<string>("");
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [sortRules, setSortRules] = useState<SortSpec[]>(() => sortsFromSavedView(activeSavedView));
  const [sortSheetOpen, setSortSheetOpen] = useState(false);
  const [bulkPropSheetOpen, setBulkPropSheetOpen] = useState(false);
  const [bulkPropField, setBulkPropField] = useState<string>("");
  const [bulkPropValue, setBulkPropValue] = useState<string>("");
  const [bulkMoveSheetOpen, setBulkMoveSheetOpen] = useState(false);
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
  const [selectedIso, setSelectedIso] = useState(today);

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

  const openOrSelectRow = (node: TrackrNode) => {
    if (selectMode) {
      toggleRowSelected(node.id);
      return;
    }
    void Haptics.selectionAsync();
    onOpenRow(node);
  };

  const effectiveUsername = currentUsername ?? server?.username ?? "";

  // MOB-PERF-05: Prebuilt nodesById Map & selectedRowIdSet
  const effectiveAllNodes = useMemo(() => allNodes ?? rows, [allNodes, rows]);
  const nodesById = useMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of effectiveAllNodes) m.set(n.id, n);
    return m;
  }, [effectiveAllNodes]);

  const nodesByTitleLower = useMemo(() => {
    const m = new Map<string, TrackrNode>();
    for (const n of effectiveAllNodes) {
      if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) continue;
      const key = (n.title || "").trim().toLowerCase();
      if (key && !m.has(key)) m.set(key, n);
    }
    return m;
  }, [effectiveAllNodes]);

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
    return resolvePagePolicy(cid, effectiveAllNodes).policy;
  }, [block?.container_id, rows, effectiveAllNodes]);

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

  // Row templates available in vault
  const rowTemplates = useMemo(
    () => effectiveAllNodes.filter((n) => isTemplateNode(n)),
    [effectiveAllNodes],
  );

  // Resolve computed formula/rollup field value
  const getCellValue = (node: TrackrNode, field: DerivedField): PropValue | undefined => {
    if (field.computed && field.modelField) {
      const res = evaluateComputedField(
        node,
        field.modelField,
        effectiveAllNodes,
        formsByModel ?? {},
        effectiveUsername,
      );
      if (!res || res.display === "") return undefined;
      return res.display;
    }
    return node.props?.[field.name];
  };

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
    (node: TrackrNode, field: string) =>
      resolveFieldValueForFilter(node, field, {
        allNodes: effectiveAllNodes,
        nodesById,
        modelForm,
        formsByModel,
        relationFields: relationFieldSet,
        collectionNameByNodeId,
        currentUsername: effectiveUsername,
      }),
    [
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
      if (derivedField?.computed && derivedField.modelField) {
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
    [nodesById, collectionNameByNodeId, relationFieldSet, resolveFieldForRow, effectiveAllNodes, formsByModel, effectiveUsername],
  );

  const automationMatchesRow = (a: Automation, row: TrackrNode): boolean => {
    const filters = a.trigger.filters;
    if (!filters || filters.length === 0) return true;
    return matchesSavedFilters(row, filters, {
      allNodes: effectiveAllNodes,
      nodesById,
      collectionNameByNodeId,
      currentUsername: effectiveUsername,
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
    const set = new Set<string>(primarySelectField.choices);
    for (const r of rows) {
      const v = String(r.props?.[primarySelectField.name] ?? "").trim();
      if (v) set.add(v);
    }
    return Array.from(set);
  }, [primarySelectField, rows]);

  const boardChoices = useMemo(() => {
    if (!boardGroupField) return [];
    const set = new Set<string>(boardGroupField.choices);
    for (const r of rows) {
      const v = readGroupFieldValue(r, boardGroupField.name, boardGroupField);
      if (v) set.add(v);
    }
    return Array.from(set);
  }, [boardGroupField, rows, readGroupFieldValue]);

  // Apply active saved view filters (declarative rules + optional filterScript)
  const compiledFilterScript = useMemo(() => {
    const src = activeSavedView?.filterScript?.trim();
    if (!src) return null;
    const res = compileFilterScript(src);
    return res.ok ? res.test : null;
  }, [activeSavedView?.filterScript]);

  const viewFilteredRows = useMemo(() => {
    const savedFilters = activeSavedView?.filters ?? [];
    if (savedFilters.length === 0 && !compiledFilterScript) return rows;
    return rows.filter((r) => {
      if (
        savedFilters.length > 0 &&
        !matchesSavedFilters(r, savedFilters, {
          allNodes: effectiveAllNodes,
          nodesById,
          collectionNameByNodeId,
          currentUsername: effectiveUsername,
          resolveFieldValue: resolveFieldForRow,
        })
      ) {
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
    rows,
    activeSavedView?.filters,
    compiledFilterScript,
    effectiveAllNodes,
    nodesById,
    formsByModel,
    collectionNameByNodeId,
    effectiveUsername,
    resolveFieldForRow,
  ]);

  const fieldsByName = useMemo(() => {
    const map = new Map<string, DerivedField>();
    for (const f of fields) map.set(f.name, f);
    return map;
  }, [fields]);

  const filteredAndSortedRows = useMemo(() => {
    const q = debouncedQuery.trim().toLowerCase();
    const filtered = viewFilteredRows.filter((r) => {
      if (activeFilterVal && primarySelectField) {
        const val = String(r.props?.[primarySelectField.name] ?? "").trim();
        if (val !== activeFilterVal) return false;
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
      if (fd?.computed && fd.modelField && !computedCache.has(rule.field)) {
        const perRow = new Map<number, string | number | undefined>();
        for (const r of filtered) {
          const res = evaluateComputedField(
            r,
            fd.modelField,
            effectiveAllNodes,
            formsByModel ?? {},
            effectiveUsername,
          );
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

    const readSortVal = (node: TrackrNode, field: string): PropValue | undefined => {
      const cached = computedCache.get(field);
      if (cached) return cached.get(node.id);
      const resolved = resolveFieldForRow(node, field);
      if (resolved !== undefined) return resolved.raw;
      return node.props?.[field];
    };

    return [...filtered].sort((a, b) => {
      for (const rule of sortRules) {
        const dirMul = rule.dir === "asc" ? 1 : -1;
        let cmp = 0;
        if (rule.field === "__title__") {
          cmp = (a.title || "").localeCompare(b.title || "", undefined, {
            numeric: true,
            sensitivity: "base",
          });
        } else if (rule.field === "__updated__") {
          cmp = (a.updated_at || "").localeCompare(b.updated_at || "");
        } else {
          const av = readSortVal(a, rule.field);
          const bv = readSortVal(b, rule.field);
          const aEmpty = av === undefined || av === null || av === "";
          const bEmpty = bv === undefined || bv === null || bv === "";
          if (aEmpty && bEmpty) {
            cmp = 0;
          } else if (aEmpty) {
            return 1;
          } else if (bEmpty) {
            return -1;
          } else if (typeof av === "number" && typeof bv === "number") {
            cmp = av - bv;
          } else {
            const fd = fieldsByName.get(rule.field);
            if (fd?.kind === "number") {
              const an = Number(String(av).replace(/[$€£¥,%\s]/g, ""));
              const bn = Number(String(bv).replace(/[$€£¥,%\s]/g, ""));
              if (Number.isFinite(an) && Number.isFinite(bn)) {
                cmp = an - bn;
              } else {
                cmp = String(av).localeCompare(String(bv), undefined, {
                  numeric: true,
                  sensitivity: "base",
                });
              }
            } else {
              cmp = stripWikilinkBrackets(String(av)).localeCompare(
                stripWikilinkBrackets(String(bv)),
                undefined,
                { numeric: true, sensitivity: "base" },
              );
            }
          }
        }
        if (cmp !== 0) return cmp * dirMul;
      }
      return 0;
    });
  }, [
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

  // Board groups (with groupByDateBucket support for date fields)
  const boardDateBucket = effectiveDateGroupBucket(activeSavedView);
  const boardGroups = useMemo(() => {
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
      groups.sort((a, b) => a.key.localeCompare(b.key));
    }
    if (unassigned.length > 0) {
      groups.push({ key: "__none__", label: "Unassigned", items: unassigned });
    }
    return groups;
  }, [filteredAndSortedRows, boardGroupField, boardChoices, boardDateBucket, readGroupFieldValue]);

  const currentBoardKey =
    activeBoardTab && boardGroups.some((g) => g.key === activeBoardTab)
      ? activeBoardTab
      : boardGroups[0]?.key ?? "";
  const activeBoardGroup =
    boardGroups.find((g) => g.key === currentBoardKey) ?? boardGroups[0];

  const calendarSpan: "month" | "week" | "day" =
    activeSavedView?.calendarSpan === "week" || activeSavedView?.calendarSpan === "day"
      ? activeSavedView.calendarSpan
      : "month";

  const calendarWeeks = useMemo(() => {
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
  }, [calYear, calMonth]);

  const visibleCalendarWeeks = useMemo(() => {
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
  }, [calendarSpan, calendarWeeks, selectedIso]);

  // Calendar items by date: expands multi-day start..end ranges across all covered days + recurrence
  const { itemsByDate, spanByNodeId } = useMemo(() => {
    const map = new Map<string, TrackrNode[]>();
    const spanMap = new Map<number, DateSpan>();

    const addDate = (iso: string, r: TrackrNode) => {
      const arr = map.get(iso) ?? [];
      if (!arr.some((x) => x.id === r.id)) arr.push(r);
      map.set(iso, arr);
    };

    const gridStartIso = calendarWeeks[0]?.[0]?.iso ?? toIso(calYear, calMonth, 1);
    const lastWeek = calendarWeeks[calendarWeeks.length - 1];
    const gridEndIso = lastWeek?.[lastWeek.length - 1]?.iso ?? toIso(calYear, calMonth + 1, 0);
    const visStartIso = visibleCalendarWeeks[0]?.[0]?.iso ?? gridStartIso;
    const lastVisWeek = visibleCalendarWeeks[visibleCalendarWeeks.length - 1];
    const visEndIso = lastVisWeek?.[lastVisWeek.length - 1]?.iso ?? gridEndIso;
    const windowStartIso = [gridStartIso, visStartIso, selectedIso].reduce((a, b) => (a < b ? a : b));
    const windowEndIso = [gridEndIso, visEndIso, selectedIso].reduce((a, b) => (a > b ? a : b));
    const monthEnd = new Date(calYear, calMonth + 1, 0);

    for (const r of filteredAndSortedRows) {
      const span = extractNodeDateSpan(r, primaryDateField, calendarEndDateField);
      if (!span) continue;
      spanMap.set(r.id, span);

      if (span.end && span.end > span.start) {
        for (const dayIso of expandSpanDays(span.start, span.end, windowStartIso, windowEndIso)) {
          addDate(dayIso, r);
        }
      } else {
        addDate(span.start, r);
      }

      const recRaw = String(r.props?.recurrence ?? r.props?.repeat ?? "").trim().toLowerCase();
      if (recRaw === "daily" || recRaw === "weekly" || recRaw === "monthly") {
        const [sy, sm, sd] = span.start.split("-").map(Number);
        const startDt = new Date(sy, sm - 1, sd);
        if (!Number.isNaN(startDt.getTime()) && startDt <= monthEnd) {
          for (let d = 1; d <= monthEnd.getDate(); d++) {
            const cur = new Date(calYear, calMonth, d);
            if (cur <= startDt) continue;
            if (
              recRaw === "daily" ||
              (recRaw === "weekly" && cur.getDay() === startDt.getDay()) ||
              (recRaw === "monthly" && cur.getDate() === startDt.getDate())
            ) {
              addDate(toIso(cur.getFullYear(), cur.getMonth(), cur.getDate()), r);
            }
          }
        }
      }
    }
    return {
      itemsByDate: map,
      spanByNodeId: spanMap,
    };
  }, [filteredAndSortedRows, primaryDateField, calendarEndDateField, calendarWeeks, visibleCalendarWeeks, calYear, calMonth, selectedIso]);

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
  }, [calendarSpan, selectedDayItems, visibleCalendarWeeks, calendarWeeks, itemsByDate]);

  const calendarPeriodSummary = useMemo(() => {
    if (!calendarSummaryCol) return null;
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
  }, [calendarSummaryCol, calendarSummaryAgg, calendarPeriodRows, resolveFieldForRow]);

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
    return orderedFields.filter((f) => !hiddenColsSet.has(f.name)).slice(0, 12);
  }, [orderedFields, hiddenColsSet]);

  // PERF-06: Cap initial rendered rows for BOTH inline (50) and full-page (80) collections
  // so large vaults never render unbounded rows inside a ScrollView; expand incrementally via "Load more".
  const basePageSize =
    extActiveView?.pageLimit && extActiveView.pageLimit > 0
      ? extActiveView.pageLimit
      : compact
        ? 50
        : 80;

  useEffect(() => {
    setRenderedRowLimit(basePageSize);
  }, [basePageSize, block?.id, extActiveView?.id]);

  const displayedRows = useMemo(
    () =>
      filteredAndSortedRows.length > renderedRowLimit
        ? filteredAndSortedRows.slice(0, renderedRowLimit)
        : filteredAndSortedRows,
    [filteredAndSortedRows, renderedRowLimit],
  );

  // Hydrate visible omitted bodies in Feed and Cards views so excerpts/previews aren't blank.
  useEffect(() => {
    if (!onEnsureNodeBody) return;
    if (viewMode !== "feed" && viewMode !== "cards") return;
    for (const row of displayedRows) {
      if (row.body_omitted) onEnsureNodeBody(row.id);
    }
  }, [viewMode, displayedRows, onEnsureNodeBody]);

  // Non-board groupBy sections for List / Cards / Table when activeSavedView.groupBy is explicitly configured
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
    for (const r of displayedRows) {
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
    const groups: Array<{ key: string; label: string; items: TrackrNode[] }> = [];
    for (const [k, items] of buckets.entries()) {
      if (items.length === 0) continue;
      groups.push({ key: k, label: stripWikilinkBrackets(k) || k, items });
    }
    if (isDateGroup) {
      groups.sort((a, b) => a.key.localeCompare(b.key));
    }
    if (unassigned.length > 0) {
      groups.push({ key: "__none__", label: "Unassigned", items: unassigned });
    }
    return groups;
  }, [explicitGroupFieldName, fieldsByName, displayedRows, boardDateBucket, readGroupFieldValue]);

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

  const summaryByCol = useMemo(() => {
    const map: Record<string, string> = {};
    const specs = extActiveView?.colSummaries;
    if (!specs) return map;
    for (const col of visibleTableCols) {
      const agg = specs[col.name];
      if (agg && agg !== "none") {
        map[col.name] = computeColumnSummary(filteredAndSortedRows, col.name, agg, {
          allNodes: effectiveAllNodes,
          formsByModel,
          currentUsername: effectiveUsername,
        });
      }
    }
    return map;
  }, [extActiveView?.colSummaries, visibleTableCols, filteredAndSortedRows, effectiveAllNodes, formsByModel, effectiveUsername]);

  const activeSubItemField = (extActiveView?.tableSubItemField || "").trim();

  const computeGroupSummaries = useCallback(
    (groupRows: TrackrNode[]): Array<{ col: string; text: string }> => {
      const specs = extActiveView?.colSummaries;
      if (!specs || groupRows.length === 0) return [];
      const out: Array<{ col: string; text: string }> = [];
      for (const col of visibleTableCols) {
        const agg = specs[col.name];
        if (!agg || agg === "none") continue;
        const text = computeColumnSummary(groupRows, col.name, agg, {
          allNodes: effectiveAllNodes,
          formsByModel,
          currentUsername: effectiveUsername,
        });
        if (text && text !== "—") out.push({ col: col.name, text });
      }
      return out;
    },
    [extActiveView?.colSummaries, visibleTableCols, effectiveAllNodes, formsByModel, effectiveUsername],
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
      onAddItem(null, initProps);
    }
  };

  const openGroupQuickAdd = (g: { key: string; label: string; items: TrackrNode[] }) => {
    if (!explicitGroupFieldName || g.key === "__none__") {
      onAddItem(block);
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

  const renderCard = (node: TrackrNode, showSnippet = true) => {
    const done = primaryCheckboxField
      ? parseCheckboxValue(node.props?.[primaryCheckboxField])
      : false;
    const pills = getRowPills(node, 4);
    const snippet = showSnippet && !node.body_omitted ? extractBodySnippet(node.body_md) : "";
    const actionsEl = renderRowActionPills(node);

    const hlStyle = highlightStyleFor(node);
    return (
      <Pressable
        key={node.id}
        style={[
          styles.cardItem,
          { backgroundColor: theme.bgCard, borderColor: theme.border },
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
        {snippet ? (
          <Text style={[styles.cardSnippet, { color: theme.textMuted }]} numberOfLines={2}>
            {snippet}
          </Text>
        ) : null}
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
  const activeFilterBadgeCount =
    (activeSavedView?.filters?.filter((f) => !f.disabled).length ?? 0) +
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

  const persistPatchActiveView = (patch: Partial<SavedBaseView>) => {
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

  const sharedModelFieldSet = useMemo(
    () => new Set((modelForm?.fields ?? []).map((f) => f.name)),
    [modelForm],
  );

  const toggleColumnVisibility = (col: string) => {
    const cur = new Set(activeSavedView?.hiddenCols ?? []);
    if (cur.has(col)) cur.delete(col);
    else cur.add(col);
    persistPatchActiveView({ hiddenCols: Array.from(cur) });
  };

  const showAllColumns = () => {
    persistPatchActiveView({ hiddenCols: [] });
  };

  const moveColumnOrder = (col: string, delta: -1 | 1) => {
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
    if (!fieldName || !block || !onUpdateBlock || isViewer) return;
    const remainingSpecs = effectiveFieldSpecsRef.current.filter((f) => f.name !== fieldName);
    effectiveFieldSpecsRef.current = remainingSpecs;
    setOptimisticFieldSpecs(remainingSpecs);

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

  return (
    <View
      style={[
        styles.container,
        compact && {
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 12,
          backgroundColor: theme.bgCard,
          padding: 10,
        },
      ]}
    >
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
          {headerRight}
        </View>
      ) : null}

      <View style={styles.toolbarRow}>
        {/* Left: Obsidian Bases-style View Switcher Button (opens Views manager & switcher) */}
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
        ) : null}
      </View>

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

      {/* On-Demand Search Bar + Quick Status Chips (Obsidian Bases mobile style: hidden at rest) */}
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

      {/* VIEW BODY */}
      {viewMode === "calendar" ? (
        /* 5. Trackr Mobile Calendar View: Month Grid with dots + Selected Day Agenda */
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
              <Text style={[styles.calMonthTitle, { color: theme.text }]}>
                {calendarSpan === "day"
                  ? formatAgendaDate(selectedIso)
                  : `${MONTHS[calMonth]} ${calYear}`}
              </Text>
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
                onPress={jumpToday}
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
                  const itemSpan = spanByNodeId.get(item.id);
                  const multiDayLabel =
                    itemSpan && itemSpan.end && itemSpan.end > itemSpan.start
                      ? formatMultiDayAgendaLabel(itemSpan.start, itemSpan.end, selectedIso)
                      : null;
                  return (
                    <View key={item.id} style={styles.agendaItemWrap}>
                      {primaryCheckboxField && (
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
                      )}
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
                  const aggs: Array<"sum" | "avg" | "count"> = ["sum", "avg", "count"];
                  const nextAgg = aggs[(aggs.indexOf(calendarSummaryAgg as "sum" | "avg" | "count") + 1) % aggs.length];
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
      ) : filteredAndSortedRows.length === 0 ? (
        <View style={[styles.emptyBox, { borderColor: theme.border }]}>
          <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
            {rows.length === 0 ? "No items yet." : "No items match this filter."}
          </Text>
        </View>
      ) : viewMode === "list" ? (
        /* 1. List View: Windowed mapped View (supports collapsible groups + expandable sub-items) */
        (() => {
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

          if (explicitGroups && explicitGroups.length > 0) {
            const grpField = fieldsByName.get(explicitGroupFieldName);
            const isSelectGrp = grpField?.kind === "select";
            return (
              <View style={styles.listWrap}>
                {explicitGroups.map((g) => {
                  const isClosed = Boolean(collapsedGroups[g.key]);
                  const grpSums = computeGroupSummaries(g.items);
                  const pillColors =
                    isSelectGrp && g.key !== "__none__"
                      ? pillColorsForOption(g.label, theme.mode, grpField?.choiceColors)
                      : null;
                  return (
                    <View key={g.key}>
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
                        {canCreateRow && g.key !== "__none__" && (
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
                      {!isClosed &&
                        buildMobileSubItemTree(g.items, activeSubItemField, expandedSubParents).map(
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
        /* 2. Table View: Full-width Obsidian Bases table (expands to fill phone width, scrolls horizontally only when columns overflow) */
        (() => {
          const BASE_TITLE_W = 172;
          const BASE_PROP_W = 122;
          const ADD_COL_W = canMutateConfig ? 44 : 0;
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
            visibleTableCols.length > 0 || canMutateConfig || hasTableRowActions;
          const titleCellStyle = [
            styles.tableTitleCell,
            {
              width: titleColWidth,
              borderRightColor: theme.rowSep,
              borderRightWidth: titleHasRightBorder ? StyleSheet.hairlineWidth : 0,
            },
          ];
          const propCellStyle = (colIdx: number) => [
            styles.tablePropCell,
            {
              width: propColWidth,
              borderRightColor: theme.rowSep,
              borderRightWidth:
                colIdx < visibleTableCols.length - 1 || canMutateConfig || hasTableRowActions
                  ? StyleSheet.hairlineWidth
                  : 0,
            },
          ];
          const addColCellStyle = [
            styles.tableAddColCell,
            {
              borderRightColor: theme.rowSep,
              borderRightWidth: hasTableRowActions ? StyleSheet.hairlineWidth : 0,
            },
          ];
          const actionColCellStyle = [styles.tableActionCell, { borderRightWidth: 0 }];

          return (
        <ScrollView
          horizontal
          nestedScrollEnabled
          scrollEnabled={tableNeedsScroll}
          showsHorizontalScrollIndicator={false}
          style={[styles.tableOuter, { borderColor: theme.border }]}
          contentContainerStyle={{ minWidth: "100%" }}
          onLayout={(e) => {
            const w = Math.floor(e.nativeEvent.layout.width);
            if (w > 0 && w !== tableContainerWidth) setTableContainerWidth(w);
          }}
        >
          <View style={{ minWidth: Math.max(availTableW, totalTableWidth) }}>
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
              <View style={titleCellStyle}>
                <Text style={[styles.tableHeadTxt, { color: theme.textMuted }]}>Name</Text>
              </View>
              {visibleTableCols.map((col, colIdx) => {
                const canEditCol = Boolean(
                  canMutateConfig && !sharedModelFieldSet.has(col.name),
                );
                return (
                  <Pressable
                    key={col.name}
                    disabled={!canEditCol}
                    style={propCellStyle(colIdx)}
                    onPress={() => canEditCol && openPropertiesSheet({ editCol: col.name })}
                  >
                    <Text
                      style={[styles.tableHeadTxt, { color: theme.textMuted }]}
                      numberOfLines={1}
                    >
                      {col.fieldType === "relation" && (col.twoWay || col.reverseField) ? "⇄ " : ""}
                      {col.name}
                    </Text>
                  </Pressable>
                );
              })}
              {canMutateConfig && (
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
                    style={[styles.tableRow, { borderBottomColor: theme.rowSep }, hlStyle]}
                  >
                    <View style={titleCellStyle}>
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
                    </View>

                    {visibleTableCols.map((col, colIdx) => {
                      const raw = getCellValue(node, col);
                      if (col.computed) {
                        const displayVal =
                          raw !== undefined && raw !== null && raw !== "" ? String(raw) : "";
                        return (
                          <View
                            key={col.name}
                            style={propCellStyle(colIdx)}
                          >
                            {displayVal ? (
                              <Text
                                style={[
                                  styles.tableCellTxt,
                                  { color: theme.accent, fontStyle: "italic" },
                                ]}
                                numberOfLines={1}
                              >
                                {displayVal}
                              </Text>
                            ) : null}
                          </View>
                        );
                      }
                      if (col.kind === "checkbox") {
                        const checked = parseCheckboxValue(raw);
                        return (
                          <Pressable
                            key={col.name}
                            style={propCellStyle(colIdx)}
                            onPress={() => {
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
                            style={propCellStyle(colIdx)}
                            onPress={() => openStatusPicker(node, col)}
                          >
                            {tokens.length > 0 ? (
                              <View style={{ flexDirection: "row", flexWrap: "nowrap", gap: 6, alignItems: "center" }}>
                                {tokens.slice(0, 2).map((tok) => {
                                  const c = pillColorsForOption(tok, theme.mode, col.choiceColors);
                                  const linked = resolveWikilinkNode(tok);
                                  const label = stripWikilinkBrackets(tok);
                                  return linked ? (
                                    <Pressable
                                      key={tok}
                                      onPress={(e) => {
                                        e.stopPropagation();
                                        void Haptics.selectionAsync();
                                        onOpenRow(linked);
                                      }}
                                    >
                                      <Text style={[styles.tableSelectTxt, { color: c.fg }]} numberOfLines={1}>
                                        {label} ↗
                                      </Text>
                                    </Pressable>
                                  ) : (
                                    <Text key={tok} style={[styles.tableSelectTxt, { color: c.fg }]} numberOfLines={1}>
                                      {label}
                                    </Text>
                                  );
                                })}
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
                            style={propCellStyle(colIdx)}
                            onPress={() => openCellEditor(node, col)}
                          >
                            {targets.length > 0 ? (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                                {targets.slice(0, 2).map((t) => (
                                  <Pressable
                                    key={t.id}
                                    disabled={!t.node}
                                    onPress={(e) => {
                                      if (t.node && isViewer) {
                                        e.stopPropagation();
                                        void Haptics.selectionAsync();
                                        onOpenRow(t.node);
                                      } else {
                                        openCellEditor(node, col);
                                      }
                                    }}
                                  >
                                    <Text
                                      style={[styles.tableRelTxt, { color: theme.textSoft }]}
                                      numberOfLines={1}
                                    >
                                      {t.label}
                                    </Text>
                                  </Pressable>
                                ))}
                                {targets.length > 2 && (
                                  <Text style={{ fontSize: 11, color: theme.textMuted }}>
                                    +{targets.length - 2}
                                  </Text>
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
                            : col.fieldType === "progress"
                              ? `${raw}%`
                              : col.fieldType === "rating"
                                ? `${raw}/5`
                                : stripWikilinkBrackets(String(raw))
                          : "";
                      return (
                        <Pressable
                          key={col.name}
                          style={propCellStyle(colIdx)}
                          onPress={() => openCellEditor(node, col)}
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
                    {canMutateConfig && (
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

              if (explicitGroups && explicitGroups.length > 0) {
                const grpField = fieldsByName.get(explicitGroupFieldName);
                const isSelectGrp = grpField?.kind === "select";
                return explicitGroups.map((g) => {
                  const isClosed = Boolean(collapsedGroups[g.key]);
                  const grpSums = computeGroupSummaries(g.items);
                  const pillColors =
                    isSelectGrp && g.key !== "__none__"
                      ? pillColorsForOption(g.label, theme.mode, grpField?.choiceColors)
                      : null;
                  return (
                    <React.Fragment key={g.key}>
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
                        {canCreateRow && g.key !== "__none__" && (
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
                      {!isClosed &&
                        buildSubRows(g.items).map((entry) => renderTableDataRow(entry.node, entry))}
                    </React.Fragment>
                  );
                });
              }

              return buildSubRows(displayedRows).map((entry) =>
                renderTableDataRow(entry.node, entry),
              );
            })()}
            {/* Optional Column Summaries Footer Row */}
            {extActiveView?.colSummaries &&
              Object.values(extActiveView.colSummaries).some((a) => a && a !== "none") && (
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
                  <View style={titleCellStyle}>
                    <Text style={[styles.tableHeadTxt, { color: theme.textMuted }]}>
                      Count {filteredAndSortedRows.length}
                    </Text>
                  </View>
                  {visibleTableCols.map((col, colIdx) => {
                    const label = summaryByCol[col.name] ?? "";
                    return (
                      <View
                        key={`sum-${col.name}`}
                        style={propCellStyle(colIdx)}
                      >
                        {label ? (
                          <Text style={[styles.tableHeadTxt, { color: theme.textSoft }]} numberOfLines={1}>
                            {label}
                          </Text>
                        ) : null}
                      </View>
                    );
                  })}
                  {canMutateConfig && (
                    <View style={addColCellStyle} />
                  )}
                  {hasTableRowActions && (
                    <View style={actionColCellStyle} />
                  )}
                </View>
              )}
          </View>
        </ScrollView>
          );
        })()
      ) : viewMode === "cards" ? (
        /* 3. Cards View: Windowed mapped View (no nested vertical FlatList inside ScrollView) */
        explicitGroups && explicitGroups.length > 0 ? (
          <View style={styles.cardsGrid}>
            {explicitGroups.map((g) => {
              const isClosed = Boolean(collapsedGroups[g.key]);
              return (
                <View key={g.key} style={{ gap: 8 }}>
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
                    <Text style={[styles.groupHeaderLabel, { color: theme.text }]} numberOfLines={1}>
                      {g.label}
                    </Text>
                    <Text style={[styles.groupCountBadge, { color: theme.textMuted }]}>
                      {g.items.length}
                    </Text>
                  </Pressable>
                  {!isClosed && g.items.map((node) => renderCard(node, true))}
                </View>
              );
            })}
          </View>
        ) : (
          <View style={styles.cardsGrid}>
            {displayedRows.map((node) => renderCard(node, true))}
          </View>
        )
      ) : viewMode === "board" ? (
        /* 4. Board View: Status column tabs + cards with 1-tap status cycling */
        <View style={{ gap: 10 }}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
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

          <View style={styles.cardsGrid}>
            {(activeBoardGroup?.items ?? []).length === 0 ? (
              <View style={[styles.emptyBox, { borderColor: theme.border }]}>
                <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
                  No cards in {stripWikilinkBrackets(activeBoardGroup?.label || "")}.
                </Text>
              </View>
            ) : (
              (activeBoardGroup?.items ?? []).map((node) => renderCard(node, true))
            )}
          </View>
        </View>
      ) : isExtraViewMode ? (
        <CollectionExtraView
          mode={viewMode}
          rows={filteredAndSortedRows}
          allNodes={effectiveAllNodes}
          fields={fields}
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
          onPatchActiveView={persistPatchActiveView}
          onAddItem={canCreateRow ? onAddItem : undefined}
          onEnsureNodeBody={onEnsureNodeBody}
          renderRowActionPills={renderRowActionPills}
        />
      ) : (
        /* 6. Feed View: Journal/Feed cards with rendered MarkdownView preview */
        <View style={{ gap: 10 }}>
          {displayedRows.map((node) => {
            const pills = getRowPills(node, 4);
            const previewMd = (node.body_md || "").split("\n").slice(0, 12).join("\n").trim();
            return (
              <View
                key={node.id}
                style={[
                  styles.feedCard,
                  { backgroundColor: theme.bgCard, borderColor: theme.border },
                ]}
              >
                <Pressable
                  style={styles.feedHead}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onOpenRow(node);
                  }}
                >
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

                {node.body_omitted ? (
                  <View style={[styles.feedBody, { borderTopColor: theme.rowSep }]}>
                    <Text style={{ fontSize: 12.5, color: theme.textMuted }}>Loading note…</Text>
                  </View>
                ) : previewMd ? (
                  <View style={[styles.feedBody, { borderTopColor: theme.rowSep }]}>
                    <MarkdownView text={previewMd} server={server} />
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      )}

      {/* Incremental pagination bar for large collections */}
      {filteredAndSortedRows.length > displayedRows.length && (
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
      <CollectionViewsSheet
        visible={viewsSheetOpen}
        views={effectiveViews}
        activeViewId={baseActiveSavedView?.id ?? "default"}
        activeViewMode={viewMode}
        allColumns={fields.map((f) => f.name)}
        numericColumns={fields.filter((f) => f.kind === "number").map((f) => f.name)}
        fieldSpecs={effectiveFieldSpecs}
        defaultChronicleAxis={detectDefaultChronicleAxis(
          fields.map((f) => f.name),
          primaryDateField,
        )}
        canManageViews={canMutateConfig}
        server={server}
        workspaceId={workspaceId}
        onClose={() => setViewsSheetOpen(false)}
        onSelectLayout={(mode) => {
          setViewMode(mode);
          setLocalViewOverrides((prev) => ({ ...prev, type: mode }));
        }}
        onPatchActiveView={persistPatchActiveView}
        onSaveViews={handleSaveViewsList}
      />

      {/* Dedicated Properties Sheet: View, Toggle Visibility, Reorder, Add, Edit & Delete Properties */}
      <CollectionPropertiesSheet
        visible={propsSheetOpen}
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
        initialMode={propsSheetInitialMode}
        onClose={() => setPropsSheetOpen(false)}
        onToggleColumn={toggleColumnVisibility}
        onShowAllColumns={showAllColumns}
        onMoveColumn={moveColumnOrder}
        onSaveFieldSpec={handleSaveFieldSpec}
        onDeleteFieldSpec={handleDeleteFieldSpec}
        onSaveSchemaAsModel={onSaveSchemaAsModel}
      />

      {/* Collection Tools Bottom Sheet (replaces cramped toolbar icon soup) */}
      <BottomSheet
        visible={toolsSheetOpen}
        onClose={() => setToolsSheetOpen(false)}
        title="Collection tools"
      >
        <View style={styles.sheetList}>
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
                <View style={{ flex: 1 }}>
                  <Text style={[styles.sheetRowTxt, { color: selectMode ? theme.accent : theme.text }]}>
                    {selectMode ? "Exit bulk select" : "Select multiple items"}
                  </Text>
                  <Text style={{ fontSize: 12, color: theme.textMuted }}>
                    Edit properties, run automations, move, or trash in bulk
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
            <View style={{ flex: 1 }}>
              <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                Sort ({sortLabel})
              </Text>
              <Text style={{ fontSize: 12, color: theme.textMuted }}>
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
            <View style={{ flex: 1 }}>
              <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Properties &amp; Columns</Text>
              <Text style={{ fontSize: 12, color: theme.textMuted }}>
                Add, reorder, hide, or save fields as a reusable Model
              </Text>
            </View>
          </Pressable>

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
              <View style={{ flex: 1 }}>
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>
                  Status labels{activeStatusLabels.length > 0 ? ` (${activeStatusLabels.length})` : ""}
                </Text>
                <Text style={{ fontSize: 12, color: theme.textMuted }}>
                  Manual badges or live rule-based status indicators
                </Text>
              </View>
            </Pressable>
          )}

          {!isViewer && compact && block && onPromoteBlock && (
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
              <View style={{ flex: 1 }}>
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Promote to standalone page</Text>
                <Text style={{ fontSize: 12, color: theme.textMuted }}>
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
              <View style={{ flex: 1 }}>
                <Text style={[styles.sheetRowTxt, { color: theme.text }]}>Collection settings</Text>
                <Text style={{ fontSize: 12, color: theme.textMuted }}>
                  Scope, source collections, attached models, and row opening mode
                </Text>
              </View>
            </Pressable>
          )}
        </View>
      </BottomSheet>

      {/* Right Sliders Button Sheet: Filters, Multi-Sort, Columns, Summaries, Highlights */}
      <CollectionViewConfigSheet
        visible={configSheetOpen}
        views={effectiveViews}
        activeViewId={baseActiveSavedView?.id ?? "default"}
        allColumns={fields.map((f) => f.name)}
        numericColumns={fields.filter((f) => f.kind === "number").map((f) => f.name)}
        fieldSpecs={effectiveFieldSpecs}
        initialTab="filters"
        onClose={() => setConfigSheetOpen(false)}
        onSaveViews={handleSaveViewsList}
      />

      {/* Sort Picker Bottom Sheet */}
      <BottomSheet
        visible={sortSheetOpen}
        onClose={() => setSortSheetOpen(false)}
        title="Sort by"
      >
        <ScrollView contentContainerStyle={styles.sheetList}>
          {(
            [
              { field: "__updated__", dir: "desc", label: "Recently updated" },
              { field: "__updated__", dir: "asc", label: "Oldest updated" },
              { field: "__title__", dir: "asc", label: "Title (A - Z)" },
              { field: "__title__", dir: "desc", label: "Title (Z - A)" },
              ...fields.map((f) => ({
                field: f.name,
                dir: "asc" as const,
                label: `${f.name} (Ascending)`,
              })),
            ] as Array<{ field: string; dir: "asc" | "desc"; label: string }>
          ).map((opt) => {
            const active =
              sortRules.length === 1 &&
              sortRules[0].field === opt.field &&
              sortRules[0].dir === opt.dir;
            return (
              <Pressable
                key={`${opt.field}:${opt.dir}`}
                style={[
                  styles.sheetRow,
                  active && { backgroundColor: theme.accentBg },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setSortRules([{ field: opt.field, dir: opt.dir }]);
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

      {/* Row Action Bottom Sheet (⋯) */}
      <BottomSheet
        visible={actionRow !== null}
        onClose={() => setActionRow(null)}
        title={actionRow?.title || "Item"}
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

      {/* Quick Add Sub-item Bottom Sheet */}
      <BottomSheet
        visible={subItemParent !== null}
        onClose={() => {
          setSubItemParent(null);
          setSubItemDraftTitle("");
        }}
        title={subItemParent ? `Sub-item under "${subItemParent.title || "Untitled"}"` : "Add sub-item"}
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

      {/* Select / Multi-Select Option Picker Bottom Sheet */}
      <BottomSheet
        visible={statusPickerRow !== null}
        onClose={() => setStatusPickerRow(null)}
        title={statusPickerRow ? `${statusPickerRow.field.name}` : "Select"}
      >
        {statusPickerRow && (
          <ScrollView contentContainerStyle={styles.sheetList}>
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
              return (
                <>
                  {opts.map((opt) => {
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
                        onPress={() => {
                          if (!canEditNodeRow(statusPickerRow.row)) {
                            Alert.alert("Read-only item", "You do not have permission to edit this item.");
                            return;
                          }
                          void Haptics.selectionAsync();
                          if (isMulti) {
                            const next = active
                              ? currentList.filter((x) => x !== opt)
                              : [...currentList, opt];
                            safeUpdateRowProps(statusPickerRow.row, {
                              [statusPickerRow.field.name]:
                                next.length > 0 ? next.join(", ") : null,
                            });
                            setStatusPickerRow({
                              ...statusPickerRow,
                              row: {
                                ...statusPickerRow.row,
                                props: {
                                  ...statusPickerRow.row.props,
                                  [statusPickerRow.field.name]: next.join(", "),
                                },
                              },
                            });
                          } else {
                            safeUpdateRowProps(statusPickerRow.row, {
                              [statusPickerRow.field.name]: opt,
                            });
                            setStatusPickerRow(null);
                          }
                        }}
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
        )}
      </BottomSheet>

      {/* Inline Table Cell Property Value Editor Sheet */}
      <BottomSheet
        visible={editingCell !== null}
        onClose={() => setEditingCell(null)}
        title={
          editingCell
            ? `${editingCell.field.name} · ${editingCell.row.title || "Item"}`
            : "Edit property"
        }
      >
        {editingCell && (
          <View style={styles.cellEditorBody}>
            {editingCell.field.fieldType === "rating" ||
            editingCell.field.fieldType === "progress" ||
            editingCell.field.fieldType === "currency" ||
            editingCell.field.fieldType === "url" ||
            editingCell.field.fieldType === "email" ||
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
                    editingCell.field.fieldType === "number" ? "numeric" : "default"
                  }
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

      <CollectionLabelsSheet
        visible={labelsSheetOpen}
        labels={collectionLabels}
        fieldNames={fields.map((f) => f.name)}
        onClose={() => setLabelsSheetOpen(false)}
        onSave={handleSaveLabels}
      />

      {/* Bulk Set Property BottomSheet */}
      <BottomSheet
        visible={bulkPropSheetOpen}
        onClose={() => setBulkPropSheetOpen(false)}
        title={`Set Property (${editableSelectedRows.length} editable${lockedSelectedCount > 0 ? ` · ${lockedSelectedCount} locked skipped` : ""})`}
      >
        <View style={styles.cellEditorBody}>
          <Text style={{ fontSize: 12, color: theme.textMuted, marginBottom: 6 }}>Property</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginBottom: 12 }}>
            {fields
              .filter((f) => !f.computed)
              .map((f) => {
                const active = bulkPropField === f.name;
                return (
                  <Pressable
                    key={f.name}
                    onPress={() => setBulkPropField(f.name)}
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
            Value (leave blank to clear)
          </Text>
          <TextInput
            style={[
              styles.cellEditorInput,
              { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text, marginBottom: 12 },
            ]}
            value={bulkPropValue}
            onChangeText={setBulkPropValue}
            placeholder="Enter value..."
            placeholderTextColor={theme.textDim}
          />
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
              const f = fields.find((x) => x.name === bulkPropField);
              const trimmed = bulkPropValue.trim();
              let val: PropValue | null = trimmed || null;
              if (f?.kind === "checkbox") {
                val = trimmed.toLowerCase() === "true" || trimmed === "1" || trimmed.toLowerCase() === "yes";
              } else if (f?.kind === "number" && trimmed && !Number.isNaN(Number(trimmed))) {
                val = Number(trimmed);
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
        </View>
      </BottomSheet>

      {/* Bulk Move BottomSheet */}
      <BottomSheet
        visible={bulkMoveSheetOpen}
        onClose={() => setBulkMoveSheetOpen(false)}
        title={`Move ${editableSelectedRows.length} item${editableSelectedRows.length === 1 ? "" : "s"} to...`}
      >
        <ScrollView style={{ maxHeight: 380 }} contentContainerStyle={styles.sheetList}>
          {lockedSelectedCount > 0 && (
            <Text style={{ fontSize: 12, color: theme.textMuted, paddingHorizontal: 4, paddingBottom: 6 }}>
              {lockedSelectedCount} locked/read-only item{lockedSelectedCount === 1 ? "" : "s"} will be skipped.
            </Text>
          )}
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
              setSelectedRowIds([]);
              setSelectMode(false);
            }}
          >
            <Text style={[styles.sheetRowTxt, { color: theme.accent, fontWeight: "600" }]}>
              Workspace Root
            </Text>
          </Pressable>
          {effectiveAllNodes
            .filter(
              (n) =>
                !selectedRowIdSet.has(n.id) &&
                !isTrashedNode(n) &&
                !isTemplateNode(n) &&
                !isBackingList(n),
            )
            .slice(0, 60)
            .map((target) => (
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
                  setSelectedRowIds([]);
                  setSelectMode(false);
                }}
              >
                <Text style={[styles.sheetRowTxt, { color: theme.text }]} numberOfLines={1}>
                  {target.title || "Untitled"}
                </Text>
              </Pressable>
            ))}
        </ScrollView>
      </BottomSheet>

      {/* Row Template Picker BottomSheet */}
      <BottomSheet
        visible={rowTemplateSheetOpen}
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
                const initProps: Record<string, PropValue> = {};
                for (const [k, v] of Object.entries(tpl.props ?? {})) {
                  if (!isInternalPropKey(k) && k !== "is_template") {
                    initProps[k] = v;
                  }
                }
                deferAfterSheetClose(() => {
                  onAddItem(block, initProps, {
                    templateId: tpl.id,
                    body_md: tpl.body_md,
                    models: tpl.models,
                    view_mode: tpl.view_mode,
                  });
                });
              }}
            >
              <Text style={[styles.sheetRowTxt, { color: theme.text }]} numberOfLines={1}>
                {tpl.title || "Template"}
              </Text>
            </Pressable>
          ))}
        </ScrollView>
      </BottomSheet>
    </View>
  );
}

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
});
