import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import { detectDefaultChronicleAxis } from "./chronicleEngine";
import { CollectionExtraView } from "./CollectionExtraViews";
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
  pillColorsForOption,
  removeFieldFromSavedViews,
  renameFieldInSavedViews,
} from "./CollectionPropertiesSheet";
import {
  CollectionViewConfigSheet,
  CollectionViewsSheet,
  RichPropertyWidget,
  type ExtendedSavedBaseView,
} from "./CollectionViewConfigSheet";
import { matchesSavedFilters } from "./filterEval";
import {
  compileFilterScript,
  computeColumnSummary,
  evaluateComputedField,
  evaluateHighlightRules,
  HIGHLIGHT_COLOR_META,
  isComputedField,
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
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  parseAutomationBlock,
  parseCheckboxValue,
  parseCollectionFields,
  parseCsvIds,
  parseFlatDcf,
  parseSavedViews,
  pillColorsForValue,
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
  computed?: boolean;
  modelField?: FormField;
}

interface SortSpec {
  field: "__title__" | "__updated__" | string;
  dir: "asc" | "desc";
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
  onAddItem: (block?: PageBlock | null, initialProps?: Record<string, PropValue>) => void;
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

function sortFromSavedView(view: SavedBaseView | null): SortSpec {
  if (!view) return { field: "__updated__", dir: "desc" };
  const primary = Array.isArray(view.sorts) && view.sorts.length > 0
    ? view.sorts[0]
    : view.sortField && view.sortField !== "manual"
      ? { field: view.sortField, dir: view.sortDir === "desc" ? ("desc" as const) : ("asc" as const) }
      : null;
  if (!primary) return { field: "__updated__", dir: "desc" };
  const f = primary.field === "title" ? "__title__" : primary.field === "updated_at" ? "__updated__" : primary.field;
  return { field: f, dir: primary.dir === "desc" ? "desc" : "asc" };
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

function resolveDynamicSourceChoicesMobile(
  sourceCollectionId: number | undefined,
  allNodes: TrackrNode[] | undefined,
  allBlocks: PageBlock[] | undefined,
): string[] {
  if (!sourceCollectionId || !allNodes || !allBlocks) return [];
  const srcBlk =
    allBlocks.find((b) => b.id === sourceCollectionId && b.kind === "collection") ??
    allBlocks.find((b) => b.container_id === sourceCollectionId && b.kind === "collection");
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
      computed: extra?.computed,
      modelField: extra?.modelField,
    });
  };

  if (modelForm) {
    for (const f of modelForm.fields) {
      const fieldType: CollectionFieldType =
        f.widget === "select"
          ? "select"
          : f.widget === "tags"
            ? "multiselect"
            : f.widget === "checkbox"
              ? "checkbox"
              : f.widget === "date" || f.widget === "datetime"
                ? "date"
                : f.widget === "url"
                  ? "url"
                  : f.widget === "email"
                    ? "email"
                    : f.widget === "relation"
                      ? "relation"
                      : f.widget === "number"
                        ? f.format === "currency"
                          ? "currency"
                          : f.format === "rating"
                            ? "rating"
                            : f.format === "progress"
                              ? "progress"
                              : "number"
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
      add(f.name, kind, fieldType, f.choices ?? [], {
        relationTarget: f.relation_model,
        computed: isComputedField(f),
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
  onAddItem,
}: CollectionViewProps) {
  const { theme } = useTheme();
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
  const [renderedRowLimit, setRenderedRowLimit] = useState(() => (compact ? 50 : 100));
  const [query, setQuery] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [activeFilterVal, setActiveFilterVal] = useState<string | null>(null);
  const [activeBoardTab, setActiveBoardTab] = useState<string>("");
  const [sort, setSort] = useState<SortSpec>(() => sortFromSavedView(activeSavedView));
  const [sortSheetOpen, setSortSheetOpen] = useState(false);
  const [bulkPropSheetOpen, setBulkPropSheetOpen] = useState(false);
  const [bulkPropField, setBulkPropField] = useState<string>("");
  const [bulkPropValue, setBulkPropValue] = useState<string>("");
  const [bulkMoveSheetOpen, setBulkMoveSheetOpen] = useState(false);
  const [rowTemplateSheetOpen, setRowTemplateSheetOpen] = useState(false);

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
      setSort(sortFromSavedView(target));
    } else if (blockChanged) {
      setActiveSavedViewId(null);
      setViewMode(resolveDefaultView(block));
      setSort({ field: "__updated__", dir: "desc" });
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
    setOptimisticLabels(next);
    if (!block || !onUpdateBlock) return;
    const nextCfg: Record<string, string> = { ...blockCfg };
    const encoded = encodeCollectionLabels(next);
    if (encoded) nextCfg.labels_json = encoded;
    else delete nextCfg.labels_json;
    void onUpdateBlock({
      ...block,
      config_dcf: encodeFlatDcf(nextCfg),
    });
  };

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

  const canEditNodeRow = (row: TrackrNode): boolean =>
    canUserEditRow(containerPolicy, row, {
      isVaultOwner: Boolean(isVaultOwner),
      username: effectiveUsername,
    }).allowed;

  const safeUpdateRowProps = (row: TrackrNode, patch: Record<string, PropValue | null>) => {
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
          isViewer: false,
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
  }, [allBlocks, blockCfg.row_actions, containerPolicy, effectiveUsername, isVaultOwner]);

  const automationMatchesRow = (a: Automation, row: TrackrNode): boolean => {
    const filters = a.trigger.filters;
    if (!filters || filters.length === 0) return true;
    return matchesSavedFilters(row, filters, {
      allNodes: effectiveAllNodes,
      nodesById,
      currentUsername: effectiveUsername,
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

  const fields = useMemo(
    () => deriveSchemaFields(block, modelForm, rows, optimisticFieldSpecs, effectiveAllNodes, allBlocks),
    [block, modelForm, rows, optimisticFieldSpecs, effectiveAllNodes, allBlocks],
  );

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
      const v = String(r.props?.[boardGroupField.name] ?? "").trim();
      if (v) set.add(v);
    }
    return Array.from(set);
  }, [boardGroupField, rows]);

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
          currentUsername: effectiveUsername,
        })
      ) {
        return false;
      }
      if (compiledFilterScript) {
        return compiledFilterScript(r, {
          allNodes: effectiveAllNodes,
          nodesById,
          currentUsername: effectiveUsername,
        });
      }
      return true;
    });
  }, [rows, activeSavedView?.filters, compiledFilterScript, effectiveAllNodes, nodesById, effectiveUsername]);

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

    const dirMul = sort.dir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      if (sort.field === "__title__") {
        return (a.title || "").localeCompare(b.title || "") * dirMul;
      }
      if (sort.field === "__updated__") {
        return (a.updated_at || "").localeCompare(b.updated_at || "") * dirMul;
      }
      const av = a.props?.[sort.field];
      const bv = b.props?.[sort.field];
      if (typeof av === "number" && typeof bv === "number") {
        return (av - bv) * dirMul;
      }
      return String(av ?? "").localeCompare(String(bv ?? "")) * dirMul;
    });
  }, [viewFilteredRows, debouncedQuery, activeFilterVal, primarySelectField, sort]);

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
      const rawVal = String(r.props?.[boardGroupField.name] ?? "").trim();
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
  }, [filteredAndSortedRows, boardGroupField, boardChoices, boardDateBucket]);

  const currentBoardKey =
    activeBoardTab && boardGroups.some((g) => g.key === activeBoardTab)
      ? activeBoardTab
      : boardGroups[0]?.key ?? "";
  const activeBoardGroup =
    boardGroups.find((g) => g.key === currentBoardKey) ?? boardGroups[0];

  // Calendar grid & items by date (with basic recurrence expansion: daily/weekly/monthly)
  const itemsByDate = useMemo(() => {
    const map = new Map<string, TrackrNode[]>();
    const addDate = (iso: string, r: TrackrNode) => {
      const arr = map.get(iso) ?? [];
      if (!arr.some((x) => x.id === r.id)) arr.push(r);
      map.set(iso, arr);
    };
    const monthStart = new Date(calYear, calMonth, 1);
    const monthEnd = new Date(calYear, calMonth + 1, 0);
    for (const r of filteredAndSortedRows) {
      const iso =
        primaryDateField === "updated_at"
          ? extractIsoDate(r.updated_at)
          : extractIsoDate(r.props?.[primaryDateField]);
      if (!iso) continue;
      addDate(iso, r);
      const recRaw = String(r.props?.recurrence ?? r.props?.repeat ?? "").trim().toLowerCase();
      if (recRaw === "daily" || recRaw === "weekly" || recRaw === "monthly") {
        const [sy, sm, sd] = iso.split("-").map(Number);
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
    return map;
  }, [filteredAndSortedRows, primaryDateField, calYear, calMonth]);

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

  const selectedDayItems = itemsByDate.get(selectedIso) ?? [];

  const activeStatusLabels = useMemo(
    () =>
      activeCollectionLabels(collectionLabels, filteredAndSortedRows, {
        allNodes: allNodes ?? rows,
        currentUsername: effectiveUsername,
      }),
    [collectionLabels, filteredAndSortedRows, allNodes, rows, effectiveUsername],
  );

  const selectedRows = useMemo(() => {
    if (selectedRowIdSet.size === 0) return [];
    return filteredAndSortedRows.filter((r) => selectedRowIdSet.has(r.id));
  }, [filteredAndSortedRows, selectedRowIdSet]);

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

  const calendarSpan: "month" | "week" | "day" =
    activeSavedView?.calendarSpan === "week" || activeSavedView?.calendarSpan === "day"
      ? activeSavedView.calendarSpan
      : "month";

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
    const out: TrackrNode[] = [];
    for (const iso of isos) {
      const list = itemsByDate.get(iso);
      if (list) out.push(...list);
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
      const raw = r.props?.[calendarSummaryCol];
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
  }, [calendarSummaryCol, calendarSummaryAgg, calendarPeriodRows]);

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
    const entries: Array<{ key: string; val: string; field: DerivedField }> = [];
    for (const f of orderedFields) {
      if (f.name === primaryCheckboxField) continue;
      if (hiddenColsSet.has(f.name)) continue;
      const raw = getCellValue(node, f);
      if (raw === undefined || raw === null || raw === "") continue;
      const val = typeof raw === "boolean" ? (raw ? f.name : "") : String(raw);
      if (!val) continue;
      entries.push({ key: f.name, val, field: f });
      if (entries.length >= limit) break;
    }
    return entries;
  };

  const visibleTableCols = useMemo(() => {
    return orderedFields.filter((f) => !hiddenColsSet.has(f.name)).slice(0, 12);
  }, [orderedFields, hiddenColsSet]);

  // PERF-06: Cap initial rendered rows for BOTH inline (50) and full-page (100) collections
  // so large vaults never render unbounded rows inside a ScrollView; expand incrementally via "Load more".
  const basePageSize =
    extActiveView?.pageLimit && extActiveView.pageLimit > 0
      ? extActiveView.pageLimit
      : compact
        ? 50
        : 100;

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
        currentUsername: effectiveUsername,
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
  }, [displayedRows, extActiveView?.highlightRules, effectiveAllNodes, nodesById, effectiveUsername, theme.mode]);

  const highlightStyleFor = (node: TrackrNode) => highlightStyleById.get(node.id) ?? null;

  const summaryByCol = useMemo(() => {
    const map: Record<string, string> = {};
    const specs = extActiveView?.colSummaries;
    if (!specs) return map;
    for (const col of visibleTableCols) {
      const agg = specs[col.name];
      if (agg && agg !== "none") {
        map[col.name] = computeColumnSummary(filteredAndSortedRows, col.name, agg);
      }
    }
    return map;
  }, [extActiveView?.colSummaries, visibleTableCols, filteredAndSortedRows]);

  const sortLabel =
    sort.field === "__title__"
      ? sort.dir === "asc"
        ? "Title A-Z"
        : "Title Z-A"
      : sort.field === "__updated__"
        ? sort.dir === "desc"
          ? "Updated"
          : "Oldest"
        : `${sort.field} (${sort.dir})`;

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
    const snippet = showSnippet ? extractBodySnippet(node.body_md) : "";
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
              const isSel = p.field.kind === "select";
              const displayVal = p.val.includes("[[")
                ? p.val.replace(/\[\[([^\[\]\n]+)\]\]/g, (_m, inner: string) => {
                    const pipeIdx = inner.indexOf("|");
                    const label = (pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : inner.split("#")[0]).trim();
                    return label ? `${label} ↗` : inner;
                  })
                : p.val;
              return (
                <Pressable
                  key={p.key}
                  disabled={!isSel}
                  onPress={() => isSel && openStatusPicker(node, p.field)}
                  style={[styles.pill, { backgroundColor: c.bg, borderColor: c.border }]}
                >
                  <Text style={[styles.pillTxt, { color: c.fg }]} numberOfLines={1}>
                    {isSel ? displayVal : `${p.key}: ${displayVal}`}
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
    setOptimisticViews(nextViews);
    if (picked) {
      const switchedView = picked.id !== (baseActiveSavedView?.id ?? "default");
      setActiveSavedViewId(picked.id);
      setViewMode(mapDesktopViewType(picked.type));
      setSort(sortFromSavedView(picked));
      setLocalViewOverrides(picked);
      if (switchedView) {
        setActiveFilterVal(null);
        setActiveBoardTab("");
      }
    }
    if (block && onUpdateBlock) {
      lastRemoteActiveViewRef.current = nextActiveId;
      const nextCfg = {
        ...blockCfg,
        views_json: JSON.stringify(nextViews),
        active_view: nextActiveId,
      };
      void onUpdateBlock({
        ...block,
        config_dcf: encodeFlatDcf(nextCfg),
      });
    }
  };

  const persistPatchActiveView = (patch: Partial<SavedBaseView>) => {
    setLocalViewOverrides((prev) => ({ ...prev, ...patch }));
    if (!block || !onUpdateBlock) return;
    if (savedViews.length === 0 || !baseActiveSavedView) {
      const nextId = `v_${viewMode}_${Date.now().toString(36)}`;
      const created: SavedBaseView = {
        id: nextId,
        name: VIEW_TABS.find((v) => v.id === viewMode)?.label ?? viewMode,
        type: viewMode,
        filters: [],
        sortField: "title",
        sortDir: "asc",
        ...localViewOverrides,
        ...patch,
      };
      lastRemoteActiveViewRef.current = nextId;
      const nextCfg = {
        ...blockCfg,
        views_json: JSON.stringify([created]),
        active_view: nextId,
      };
      setActiveSavedViewId(nextId);
      void onUpdateBlock({
        ...block,
        config_dcf: encodeFlatDcf(nextCfg),
      });
      return;
    }
    const nextViews = savedViews.map((v) =>
      v.id === baseActiveSavedView.id ? { ...v, type: viewMode, ...patch } : v,
    );
    lastRemoteActiveViewRef.current = baseActiveSavedView.id;
    const nextCfg = {
      ...blockCfg,
      views_json: JSON.stringify(nextViews),
      active_view: baseActiveSavedView.id,
    };
    void onUpdateBlock({
      ...block,
      config_dcf: encodeFlatDcf(nextCfg),
    });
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
    if (!cleanName || !block || !onUpdateBlock) return;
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
    const idx = effectiveFieldSpecs.findIndex(
      (f) => f.name === matchName || f.name === cleanName,
    );
    const nextSpecs =
      idx >= 0
        ? effectiveFieldSpecs.map((f, i) => (i === idx ? cleanSpec : f))
        : [...effectiveFieldSpecs, cleanSpec];

    setOptimisticFieldSpecs(nextSpecs);

    const nextCfg: Record<string, string> = {
      ...blockCfg,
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

    // Keep saved views aligned on rename
    const hasPropRename = Boolean(prevName && prevName !== cleanName);
    if (hasPropRename && prevName && savedViews.length > 0) {
      const migratedViews = renameFieldInSavedViews(savedViews, prevName, cleanName);
      setOptimisticViews(migratedViews);
      nextCfg.views_json = JSON.stringify(migratedViews);
    }

    void onUpdateBlock({
      ...block,
      config_dcf: encodeFlatDcf(nextCfg),
    });

    // Migrate row property values when property or select options were renamed
    const renameEntries = Object.entries(choiceRenames ?? {}).filter(
      ([oldOpt, newOpt]) => oldOpt && oldOpt !== newOpt,
    );
    const hasChoiceRenames = renameEntries.length > 0;
    if (hasPropRename || hasChoiceRenames) {
      const renameMap = new Map(renameEntries);
      const sourceKey = hasPropRename && prevName ? prevName : cleanName;
      for (const r of rows) {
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
    if (!fieldName || !block || !onUpdateBlock) return;
    const remainingSpecs = effectiveFieldSpecs.filter((f) => f.name !== fieldName);
    setOptimisticFieldSpecs(remainingSpecs);

    const nextCfg: Record<string, string> = { ...blockCfg };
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

    if (savedViews.length > 0) {
      const migratedViews = removeFieldFromSavedViews(savedViews, fieldName);
      setOptimisticViews(migratedViews);
      nextCfg.views_json = JSON.stringify(migratedViews);
    }

    void onUpdateBlock({
      ...block,
      config_dcf: encodeFlatDcf(nextCfg),
    });

    for (const r of rows) {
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
        {/* Left: Desktop-style View Switcher Button (opens Views manager & switcher) */}
        <Pressable
          accessibilityLabel="Switch, edit, or add views"
          style={({ pressed }) => [
            styles.viewTriggerBtn,
            {
              backgroundColor: viewsSheetOpen ? theme.accentBg : theme.bgElevated,
              borderColor: viewsSheetOpen ? theme.accentBorder : theme.borderStrong,
              opacity: pressed ? 0.8 : 1,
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
          accessibilityLabel="Filter, sort, columns, highlights, and layout settings"
          style={[
            styles.layoutSwitchBtn,
            {
              backgroundColor:
                activeFilterBadgeCount > 0 ? theme.accentBg : theme.bgInput,
              borderColor:
                activeFilterBadgeCount > 0 ? theme.accentBorder : theme.border,
            },
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            setConfigSheetOpen(true);
          }}
        >
          <IconSliders
            size={14}
            color={activeFilterBadgeCount > 0 ? theme.accent : theme.textSoft}
          />
          {activeFilterBadgeCount > 0 && (
            <Text style={[styles.filterBadgeTxt, { color: theme.accent }]}>
              {activeFilterBadgeCount}
            </Text>
          )}
        </Pressable>

        {((filteredAndSortedRows.length > 0 &&
          (onRunBulkAutomation || onTrashRow || onBulkUpdateRowProps || onBulkMoveRows || onBulkTrashRows)) ||
          (compact && block && onPromoteBlock) ||
          (block && onUpdateBlock) ||
          (block && onEditBlock)) && (
          <Pressable
            accessibilityLabel="Collection tools"
            style={[
              styles.layoutSwitchBtn,
              {
                backgroundColor:
                  selectMode || activeStatusLabels.length > 0 ? theme.accentBg : theme.bgInput,
                borderColor:
                  selectMode || activeStatusLabels.length > 0 ? theme.accentBorder : theme.border,
              },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              setToolsSheetOpen(true);
            }}
          >
            <IconMoreHorizontal
              size={15}
              color={selectMode || activeStatusLabels.length > 0 ? theme.accent : theme.textSoft}
            />
          </Pressable>
        )}

        {createPolicy.allowed ? (
          <Pressable
            style={[styles.newBtn, { backgroundColor: theme.accent }]}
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
            <IconPlus size={13} color={theme.accentText} strokeWidth={2.3} />
            <Text style={[styles.newBtnTxt, { color: theme.accentText }]}>New</Text>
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
                  if (block && onUpdateBlock) {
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
      {selectMode && (
        <View
          style={[
            styles.bulkBar,
            { backgroundColor: theme.bgElevated, borderColor: theme.accentBorder },
          ]}
        >
          <View style={styles.bulkBarTop}>
            <Text style={[styles.bulkCountTxt, { color: theme.text }]}>
              {selectedRows.length} selected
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
              {fields.filter((f) => !f.computed).length > 0 && (
                <Pressable
                  style={[
                    styles.bulkAutoBtn,
                    { backgroundColor: theme.bgInput, borderColor: theme.border },
                  ]}
                  onPress={() => {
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
              {onBulkMoveRows && (
                <Pressable
                  style={[
                    styles.bulkAutoBtn,
                    { backgroundColor: theme.bgInput, borderColor: theme.border },
                  ]}
                  onPress={() => setBulkMoveSheetOpen(true)}
                >
                  <IconExternalLink size={11} color={theme.textSoft} />
                  <Text style={[styles.bulkAutoTxt, { color: theme.text }]}>Move</Text>
                </Pressable>
              )}
              {(onBulkTrashRows || onTrashRow) && (
                <Pressable
                  style={[
                    styles.bulkAutoBtn,
                    { backgroundColor: theme.errBg, borderColor: theme.err },
                  ]}
                  onPress={() => {
                    Alert.alert(
                      "Trash selected items?",
                      `Move ${selectedRows.length} item${selectedRows.length === 1 ? "" : "s"} to Trash?`,
                      [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Trash",
                          style: "destructive",
                          onPress: () => {
                            const ids = selectedRows.map((r) => r.id);
                            if (onBulkTrashRows) {
                              onBulkTrashRows(ids);
                            } else if (onTrashRow) {
                              for (const r of selectedRows) onTrashRow(r);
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

      {/* Compact Filter Search + Properties + Sort Row */}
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
            placeholder="Filter..."
            placeholderTextColor={theme.textMuted}
            value={query}
            onChangeText={setQuery}
          />
          {query ? (
            <Pressable onPress={() => setQuery("")} hitSlop={8}>
              <IconX size={13} color={theme.textMuted} />
            </Pressable>
          ) : null}
        </View>

        <Pressable
          accessibilityLabel="View, add, or edit collection properties"
          style={[
            styles.sortBtn,
            {
              backgroundColor:
                (activeSavedView?.hiddenCols?.length ?? 0) > 0
                  ? theme.accentBg
                  : theme.bgInput,
              borderColor:
                (activeSavedView?.hiddenCols?.length ?? 0) > 0
                  ? theme.accentBorder
                  : theme.border,
            },
          ]}
          onPress={() => openPropertiesSheet("list")}
        >
          <IconTag
            size={12}
            color={
              (activeSavedView?.hiddenCols?.length ?? 0) > 0
                ? theme.accent
                : theme.textSoft
            }
          />
          <Text
            style={[
              styles.sortBtnTxt,
              {
                color:
                  (activeSavedView?.hiddenCols?.length ?? 0) > 0
                    ? theme.accent
                    : theme.textSoft,
              },
            ]}
            numberOfLines={1}
          >
            Properties
          </Text>
          {fields.length > 0 && (
            <Text style={[styles.propCountPillTxt, { color: theme.textMuted }]}>
              {fields.length}
            </Text>
          )}
        </Pressable>

        <Pressable
          style={[
            styles.sortBtn,
            { backgroundColor: theme.bgInput, borderColor: theme.border },
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            setSortSheetOpen(true);
          }}
        >
          <IconArrowUpDown size={13} color={theme.textSoft} />
          <Text style={[styles.sortBtnTxt, { color: theme.textSoft }]} numberOfLines={1}>
            {sortLabel}
          </Text>
        </Pressable>
      </View>

      {/* Quick Status Filter Chips */}
      {viewMode !== "board" && statusChoices.length > 0 && (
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
                  {ch}
                </Text>
              </Pressable>
            );
          })}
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
                            ? pillColorsForValue(statusVal, theme.mode).fg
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
                          {pills.length > 0 && (
                            <View style={styles.pillWrap}>
                              {pills.map((p) => {
                                const c = pillColorsForOption(p.val, theme.mode, p.field.choiceColors);
                                return (
                                  <View
                                    key={p.key}
                                    style={[
                                      styles.pill,
                                      { backgroundColor: c.bg, borderColor: c.border },
                                    ]}
                                  >
                                    <Text style={[styles.pillTxt, { color: c.fg }]}>
                                      {p.val}
                                    </Text>
                                  </View>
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
        /* 1. List View: Virtualized FlatList for full-page, compact list for inline */
        <FlatList
          data={displayedRows}
          keyExtractor={(item) => String(item.id)}
          scrollEnabled={false}
          initialNumToRender={25}
          maxToRenderPerBatch={20}
          windowSize={5}
          style={styles.listWrap}
          renderItem={({ item: node }) => {
            const done = primaryCheckboxField
              ? parseCheckboxValue(node.props?.[primaryCheckboxField])
              : false;
            const pills = getRowPills(node, 3);
            const hlStyle = highlightStyleFor(node);
            return (
              <Pressable
                style={[
                  styles.listRow,
                  {
                    borderBottomColor: theme.rowSep,
                    backgroundColor:
                      selectMode && selectedRowIdSet.has(node.id)
                        ? theme.accentBg
                        : undefined,
                  },
                  hlStyle,
                ]}
                onPress={() => openOrSelectRow(node)}
              >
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
                  <Text
                    style={[
                      styles.rowTitle,
                      {
                        color: done ? theme.textMuted : theme.text,
                        textDecorationLine: done ? "line-through" : "none",
                      },
                    ]}
                    numberOfLines={1}
                  >
                    {node.title || "Untitled"}
                  </Text>
                  {pills.length > 0 && (
                    <View style={styles.pillWrap}>
                      {pills.map((p) => {
                        const c = pillColorsForOption(p.val, theme.mode, p.field.choiceColors);
                        const isSel = p.field.kind === "select" && !p.field.computed;
                        return (
                          <Pressable
                            key={p.key}
                            disabled={!isSel}
                            onPress={() => isSel && openStatusPicker(node, p.field)}
                            style={[
                              styles.pill,
                              { backgroundColor: c.bg, borderColor: c.border },
                            ]}
                          >
                            <Text style={[styles.pillTxt, { color: c.fg }]} numberOfLines={1}>
                              {isSel ? p.val : `${p.key}: ${p.val}`}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  )}
                  {renderRowActionPills(node)}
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
            );
          }}
        />
      ) : viewMode === "table" ? (
        /* 2. Table View: Horizontal-scrolling spreadsheet table with tappable cells */
        <ScrollView
          horizontal
          nestedScrollEnabled
          showsHorizontalScrollIndicator={false}
          style={[styles.tableOuter, { borderColor: theme.border }]}
        >
          <View>
            {/* Header Row */}
            <View
              style={[
                styles.tableRow,
                {
                  backgroundColor: theme.bgElevated,
                  borderBottomColor: theme.borderStrong,
                },
              ]}
            >
              <View style={[styles.tableTitleCell, { borderRightColor: theme.border }]}>
                <Text style={[styles.tableHeadTxt, { color: theme.textMuted }]}>Name</Text>
              </View>
              {visibleTableCols.map((col) => {
                const canEditCol = Boolean(
                  block && onUpdateBlock && !sharedModelFieldSet.has(col.name),
                );
                return (
                  <Pressable
                    key={col.name}
                    disabled={!canEditCol}
                    style={[styles.tablePropCell, { borderRightColor: theme.border }]}
                    onPress={() => canEditCol && openPropertiesSheet({ editCol: col.name })}
                  >
                    <Text
                      style={[styles.tableHeadTxt, { color: theme.textMuted }]}
                      numberOfLines={1}
                    >
                      {col.name}
                    </Text>
                  </Pressable>
                );
              })}
              {block && onUpdateBlock && (
                <Pressable
                  accessibilityLabel="Add property column"
                  style={[styles.tableAddColCell, { borderRightColor: theme.border }]}
                  onPress={() => openPropertiesSheet("add")}
                >
                  <IconPlus size={14} color={theme.accent} strokeWidth={2.4} />
                </Pressable>
              )}
              {hasTableRowActions && (
                <View style={[styles.tableActionCell, { borderRightColor: theme.border }]}>
                  <Text style={[styles.tableHeadTxt, { color: theme.textMuted }]}>Actions</Text>
                </View>
              )}
            </View>

            {/* Data Rows */}
            {displayedRows.map((node) => {
              const hlStyle = highlightStyleFor(node);
              return (
              <View
                key={node.id}
                style={[styles.tableRow, { borderBottomColor: theme.rowSep }, hlStyle]}
              >
                <View style={[styles.tableTitleCell, { borderRightColor: theme.border }]}>
                  <Pressable
                    style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}
                    onPress={() => openOrSelectRow(node)}
                  >
                    {selectMode && (
                      selectedRowIdSet.has(node.id) ? (
                        <IconCheckSquare size={15} color={theme.accent} />
                      ) : (
                        <IconSquare size={15} color={theme.textMuted} />
                      )
                    )}
                    <Text
                      style={[styles.tableTitleTxt, { color: theme.text }]}
                      numberOfLines={1}
                    >
                      {node.title || "Untitled"}
                    </Text>
                  </Pressable>
                  <Pressable
                    hitSlop={6}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setActionRow(node);
                    }}
                  >
                    <IconMoreHorizontal size={14} color={theme.textMuted} />
                  </Pressable>
                </View>

                {visibleTableCols.map((col) => {
                  const raw = getCellValue(node, col);
                  if (col.computed) {
                    const displayVal =
                      raw !== undefined && raw !== null && raw !== "" ? String(raw) : "—";
                    return (
                      <View
                        key={col.name}
                        style={[styles.tablePropCell, { borderRightColor: theme.border }]}
                      >
                        <Text
                          style={[
                            styles.tableCellTxt,
                            { color: displayVal === "—" ? theme.textDim : theme.accent, fontStyle: "italic" },
                          ]}
                          numberOfLines={1}
                        >
                          {displayVal}
                        </Text>
                      </View>
                    );
                  }
                  if (col.kind === "checkbox") {
                    const checked = parseCheckboxValue(raw);
                    return (
                      <Pressable
                        key={col.name}
                        style={[styles.tablePropCell, { borderRightColor: theme.border }]}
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
                        style={[styles.tablePropCell, { borderRightColor: theme.border }]}
                        onPress={() => openStatusPicker(node, col)}
                      >
                        {tokens.length > 0 ? (
                          <View style={{ flexDirection: "row", flexWrap: "nowrap", gap: 4 }}>
                            {tokens.slice(0, 2).map((tok) => {
                              const c = pillColorsForOption(tok, theme.mode, col.choiceColors);
                              return (
                                <View
                                  key={tok}
                                  style={[
                                    styles.pill,
                                    { backgroundColor: c.bg, borderColor: c.border },
                                  ]}
                                >
                                  <Text style={[styles.pillTxt, { color: c.fg }]} numberOfLines={1}>
                                    {tok}
                                  </Text>
                                </View>
                              );
                            })}
                          </View>
                        ) : (
                          <Text style={{ fontSize: 12, color: theme.textDim }}>—</Text>
                        )}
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
                            : String(raw)
                      : "—";
                  return (
                    <Pressable
                      key={col.name}
                      style={[styles.tablePropCell, { borderRightColor: theme.border }]}
                      onPress={() => openCellEditor(node, col)}
                    >
                      <Text
                        style={[
                          styles.tableCellTxt,
                          { color: displayVal === "—" ? theme.textDim : theme.textSoft },
                        ]}
                        numberOfLines={1}
                      >
                        {displayVal}
                      </Text>
                    </Pressable>
                  );
                })}
                {block && onUpdateBlock && (
                  <View style={[styles.tableAddColCell, { borderRightColor: theme.border }]} />
                )}
                {hasTableRowActions && (
                  <View style={[styles.tableActionCell, { borderRightColor: theme.border }]}>
                    {renderRowActionPills(node) ?? (
                      <Text style={{ fontSize: 12, color: theme.textDim }}>—</Text>
                    )}
                  </View>
                )}
              </View>
              );
            })}
            {/* Optional Column Summaries Footer Row */}
            {extActiveView?.colSummaries &&
              Object.values(extActiveView.colSummaries).some((a) => a && a !== "none") && (
                <View
                  style={[
                    styles.tableRow,
                    {
                      backgroundColor: theme.bgElevated,
                      borderTopWidth: StyleSheet.hairlineWidth,
                      borderTopColor: theme.borderStrong,
                    },
                  ]}
                >
                  <View style={[styles.tableTitleCell, { borderRightColor: theme.border }]}>
                    <Text style={[styles.tableHeadTxt, { color: theme.textMuted }]}>
                      Summary ({filteredAndSortedRows.length})
                    </Text>
                  </View>
                  {visibleTableCols.map((col) => {
                    const label = summaryByCol[col.name] ?? "";
                    return (
                      <View
                        key={`sum-${col.name}`}
                        style={[styles.tablePropCell, { borderRightColor: theme.border }]}
                      >
                        <Text style={[styles.tableHeadTxt, { color: theme.accent }]} numberOfLines={1}>
                          {label || "—"}
                        </Text>
                      </View>
                    );
                  })}
                  {hasTableRowActions && (
                    <View style={[styles.tableActionCell, { borderRightColor: theme.border }]} />
                  )}
                </View>
              )}
          </View>
        </ScrollView>
      ) : viewMode === "cards" ? (
        /* 3. Cards View */
        <FlatList
          data={displayedRows}
          keyExtractor={(item) => String(item.id)}
          scrollEnabled={false}
          initialNumToRender={20}
          maxToRenderPerBatch={16}
          windowSize={5}
          contentContainerStyle={styles.cardsGrid}
          renderItem={({ item: node }) => renderCard(node, true)}
        />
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
                    {g.label}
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
                  No cards in {activeBoardGroup?.label}.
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
          allNodes={allNodes}
          fields={fields}
          activeSavedView={activeSavedView}
          primaryDateField={primaryDateField}
          primarySelectField={primarySelectField}
          server={server}
          block={block}
          onOpenRow={onOpenRow}
          onOpenActionMenu={(r) => setActionRow(r)}
          onUpdateRowProps={onUpdateRowProps}
          onPatchActiveView={persistPatchActiveView}
          onAddItem={onAddItem}
          renderRowActionPills={renderRowActionPills}
        />
      ) : (
        /* 6. Feed View: Journal/Feed cards with rendered MarkdownView preview */
        <View style={{ gap: 10 }}>
          {filteredAndSortedRows.map((node) => {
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
                        <View
                          key={p.key}
                          style={[styles.pill, { backgroundColor: c.bg, borderColor: c.border }]}
                        >
                          <Text style={[styles.pillTxt, { color: c.fg }]}>
                            {p.field.kind === "select" ? p.val : `${p.key}: ${p.val}`}
                          </Text>
                        </View>
                      );
                    })}
                  </View>
                )}

                {renderRowActionPills(node)}

                {previewMd ? (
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
        canManageViews={Boolean(block && onUpdateBlock)}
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
        availableModels={availableModels}
        canMutateSchema={Boolean(block && onUpdateBlock)}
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
              setPropsSheetInitialMode("list");
              setPropsSheetOpen(true);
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

          {block && onUpdateBlock && (
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsSheetOpen(false);
                setLabelsSheetOpen(true);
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

          {compact && block && onPromoteBlock && (
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsSheetOpen(false);
                Alert.alert(
                  "Promote to page?",
                  "Convert this inline collection into a full standalone page linked here?",
                  [
                    { text: "Cancel", style: "cancel" },
                    { text: "Promote", onPress: () => onPromoteBlock(block) },
                  ],
                );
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

          {block && onEditBlock && (
            <Pressable
              style={styles.sheetRow}
              onPress={() => {
                void Haptics.selectionAsync();
                setToolsSheetOpen(false);
                onEditBlock(block);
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
            const active = sort.field === opt.field && sort.dir === opt.dir;
            return (
              <Pressable
                key={`${opt.field}:${opt.dir}`}
                style={[
                  styles.sheetRow,
                  active && { backgroundColor: theme.accentBg },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setSort({ field: opt.field, dir: opt.dir });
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

            {primaryCheckboxField && (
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

            {primarySelectField && (
              <Pressable
                style={styles.sheetRow}
                onPress={() => {
                  const r = actionRow;
                  setActionRow(null);
                  if (statusChoices.length > 0) {
                    setStatusPickerRow({
                      row: r,
                      field: { ...primarySelectField, choices: statusChoices },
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
                    onRunRowAutomation(auto.id, r);
                  }}
                >
                  <IconPlay size={14} color={theme.accent} filled />
                  <Text style={[styles.sheetRowTxt, { color: theme.accent }]}>{auto.name}</Text>
                </Pressable>
              ))}

            {onTrashRow && (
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
                  Alert.alert("Move to Trash", `Move "${r.title || "Untitled"}" to Trash?`, [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Move to Trash",
                      style: "destructive",
                      onPress: () => onTrashRow(r),
                    },
                  ]);
                }}
              >
                <IconTrash size={16} color={theme.err} />
                <Text style={[styles.sheetRowTxt, { color: theme.err }]}>Move to Trash</Text>
              </Pressable>
            )}
          </View>
        )}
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
                          void Haptics.selectionAsync();
                          if (isMulti) {
                            const next = active
                              ? currentList.filter((x) => x !== opt)
                              : [...currentList, opt];
                            onUpdateRowProps(statusPickerRow.row, {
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
                            onUpdateRowProps(statusPickerRow.row, {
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
                          <Text style={[styles.pillTxt, { color: c.fg }]}>{opt}</Text>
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
                        void Haptics.selectionAsync();
                        onUpdateRowProps(statusPickerRow.row, {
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
                onChange={(nextVal) => {
                  onUpdateRowProps(editingCell.row, {
                    [editingCell.field.name]: nextVal,
                  });
                  setEditingCell({
                    ...editingCell,
                    row: {
                      ...editingCell.row,
                      props: {
                        ...editingCell.row.props,
                        ...(nextVal === null ? {} : { [editingCell.field.name]: nextVal }),
                      },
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
                    onUpdateRowProps(editingCell.row, {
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
                      onUpdateRowProps(editingCell.row, {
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
                      onUpdateRowProps(editingCell.row, {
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
        title={`Set Property (${selectedRows.length} items)`}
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
            style={[styles.cellEditorBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
            onPress={() => {
              if (!bulkPropField) return;
              const f = fields.find((x) => x.name === bulkPropField);
              const trimmed = bulkPropValue.trim();
              let val: PropValue | null = trimmed || null;
              if (f?.kind === "checkbox") {
                val = trimmed.toLowerCase() === "true" || trimmed === "1" || trimmed.toLowerCase() === "yes";
              } else if (f?.kind === "number" && trimmed && !Number.isNaN(Number(trimmed))) {
                val = Number(trimmed);
              }
              const ids = selectedRows.map((r) => r.id);
              if (onBulkUpdateRowProps) {
                onBulkUpdateRowProps(ids, { [bulkPropField]: val });
              } else {
                for (const r of selectedRows) safeUpdateRowProps(r, { [bulkPropField]: val });
              }
              setBulkPropSheetOpen(false);
            }}
          >
            <Text style={{ fontSize: 13.5, fontWeight: "700", color: theme.accentText }}>
              Apply to {selectedRows.length} items
            </Text>
          </Pressable>
        </View>
      </BottomSheet>

      {/* Bulk Move BottomSheet */}
      <BottomSheet
        visible={bulkMoveSheetOpen}
        onClose={() => setBulkMoveSheetOpen(false)}
        title={`Move ${selectedRows.length} items to...`}
      >
        <ScrollView style={{ maxHeight: 380 }} contentContainerStyle={styles.sheetList}>
          <Pressable
            style={styles.sheetRow}
            onPress={() => {
              if (onBulkMoveRows) onBulkMoveRows(selectedRows.map((r) => r.id), null);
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
            .filter((n) => !selectedRowIdSet.has(n.id))
            .slice(0, 60)
            .map((target) => (
              <Pressable
                key={target.id}
                style={styles.sheetRow}
                onPress={() => {
                  if (onBulkMoveRows) onBulkMoveRows(selectedRows.map((r) => r.id), target.id);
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
                onAddItem(block, initProps);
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
    gap: 6,
    height: 32,
    paddingHorizontal: 10,
    borderRadius: 7,
    borderWidth: 1,
    maxWidth: "56%",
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
    gap: 3,
    height: 32,
    paddingHorizontal: 8,
    borderRadius: 7,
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
    gap: 6,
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
    paddingHorizontal: 11,
    borderRadius: 7,
  },
  newBtnTxt: {
    fontSize: 12.5,
    fontWeight: "600",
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
    borderWidth: 1,
    borderRadius: 9,
    overflow: "hidden",
  },
  tableRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 40,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tableTitleCell: {
    width: 172,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  tablePropCell: {
    width: 122,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRightWidth: StyleSheet.hairlineWidth,
    justifyContent: "center",
  },
  tableHeadTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  tableTitleTxt: {
    fontSize: 13.5,
    fontWeight: "500",
  },
  tableCellTxt: {
    fontSize: 13,
  },
  cardsGrid: { gap: 8 },
  cardItem: {
    borderRadius: 10,
    borderWidth: 1,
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
});
