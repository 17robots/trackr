import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { BottomSheet } from "./BottomSheet";
import {
  IconCalendar,
  IconCanvas,
  IconChart,
  IconCheck,
  IconCheckSquare,
  IconChevronDown,
  IconChronicle,
  IconColumns,
  IconDatabase,
  IconFeed,
  IconFileText,
  IconGraph,
  IconHash,
  IconHeatmap,
  IconImage,
  IconLayoutGrid,
  IconList,
  IconLock,
  IconMapPin,
  IconMatrix,
  IconPlay,
  IconPlus,
  IconSearch,
  IconSplit,
  IconSquare,
  IconTable,
  IconTimeline,
  IconTracker,
  IconTrash,
  IconTree,
  IconX,
  IconZap,
} from "./Icons";
import { useTheme } from "./theme";
import {
  encodeFlatDcf,
  isBackingList,
  isCollectionBlock,
  isPageTile,
  isTemplateNode,
  isTrashedNode,
  pageTileDisplay,
  pageTileTargetId,
  parseAutomationBlock,
  parseCsvIds,
  parseCsvStrings,
  parseFlatDcf,
  parseReportBlock,
  resolvePagePolicy,
  type Automation,
  type BaseFilterOp,
  type BaseViewStyle,
  type Model,
  type PageBlock,
  type ReportSummary,
  type SavedBaseView,
  type TrackrNode,
} from "./types";

export type StudioBlockKind =
  | "collection"
  | "button"
  | "page"
  | "metric"
  | "query"
  | "canvas"
  | "tasks"
  | "form";

type CollectionScopeChoice = "local" | "subtree" | "global" | "custom";
type ButtonActionChoice = "create" | "automation" | "open" | "daily" | "report";
type ButtonStyleChoice = "default" | "primary";
type TileDisplayChoice = "link" | "card" | "seamless";
type MetricAggChoice = "count" | "sum" | "avg" | "min" | "max" | "pct_done" | "filled";
type MetricAccentChoice = "accent" | "green" | "blue" | "amber" | "red" | "purple";
type QuerySortChoice = "updated_desc" | "title_asc" | "title_desc";
type PermModeChoice = "inherit" | "custom";
type PermLevelChoice = "editors" | "owners" | "automations";
type LockScopeChoice = "non_owners" | "all";

const BLOCK_KIND_TABS: Array<{
  kind: StudioBlockKind;
  label: string;
  subtitle: string;
  Icon: React.ComponentType<{ size?: number; color?: string }>;
}> = [
  {
    kind: "collection",
    label: "Collection",
    subtitle: "Table, Board, Cards, Calendar, Chart, and more",
    Icon: IconDatabase,
  },
  {
    kind: "button",
    label: "Button",
    subtitle: "Create a page, run an automation, or jump to daily note",
    Icon: IconPlay,
  },
  {
    kind: "page",
    label: "Page Tile",
    subtitle: "Embed a link, card, or seamless sub-page",
    Icon: IconFileText,
  },
  {
    kind: "metric",
    label: "KPI Metric",
    subtitle: "Live count, sum, average, min/max, or % done card",
    Icon: IconHash,
  },
  {
    kind: "query",
    label: "Saved Query",
    subtitle: "Live filtered search feed embedded on the page",
    Icon: IconSearch,
  },
  {
    kind: "canvas",
    label: "Canvas Diagram",
    subtitle: "Create a new infinite canvas diagram sub-page",
    Icon: IconCanvas,
  },
];

export const TOP_MOBILE_VIEW_STYLE_CHOICES: Array<{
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

export const MORE_VIEW_STYLE_CHOICES: Array<{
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

const VIEW_STYLE_CHOICES = [...TOP_MOBILE_VIEW_STYLE_CHOICES, ...MORE_VIEW_STYLE_CHOICES];

const METRIC_AGGS: Array<{ value: MetricAggChoice; label: string }> = [
  { value: "count", label: "Count" },
  { value: "sum", label: "Sum" },
  { value: "avg", label: "Avg" },
  { value: "min", label: "Min" },
  { value: "max", label: "Max" },
  { value: "pct_done", label: "% Done" },
  { value: "filled", label: "Filled" },
];

const METRIC_ACCENTS: Array<{ value: MetricAccentChoice; label: string; dot: string }> = [
  { value: "accent", label: "Default", dot: "#7aa2e3" },
  { value: "green", label: "Green", dot: "#4dab7a" },
  { value: "blue", label: "Blue", dot: "#6ca6f5" },
  { value: "amber", label: "Amber", dot: "#e09f5a" },
  { value: "red", label: "Red", dot: "#e06c75" },
  { value: "purple", label: "Purple", dot: "#b78bfa" },
];

const WIDGET_FILTER_OPS: Array<{ value: BaseFilterOp; label: string }> = [
  { value: "is", label: "is" },
  { value: "is_not", label: "is not" },
  { value: "is_any_of", label: "is any of" },
  { value: "is_none_of", label: "is none of" },
  { value: "contains", label: "contains" },
  { value: "gt", label: ">" },
  { value: "lt", label: "<" },
  { value: "is_overdue", label: "overdue" },
  { value: "is_today", label: "today" },
  { value: "is_today_or_overdue", label: "today or overdue" },
  { value: "this_week", label: "this week" },
  { value: "this_month", label: "this month" },
  { value: "last_week", label: "last week" },
  { value: "last_month", label: "last month" },
  { value: "is_empty", label: "empty" },
  { value: "is_not_empty", label: "filled" },
];

const PERM_LEVEL_OPTIONS: Array<{ value: PermLevelChoice; label: string }> = [
  { value: "editors", label: "Editors & Owners" },
  { value: "owners", label: "Owners Only" },
  { value: "automations", label: "Automations Only" },
];

function extractCollectionSources(allBlocks: PageBlock[], allNodes: TrackrNode[]) {
  const byId = new Map<number, TrackrNode>();
  for (const n of allNodes) byId.set(n.id, n);
  const out: Array<{ blockId: number; tag: string; title: string; containerTitle: string }> = [];
  const seenTags = new Set<string>();
  for (const b of allBlocks) {
    if (!isCollectionBlock(b)) continue;
    const cfg = parseFlatDcf(b.config_dcf);
    const tag = (cfg.collection_tag || "").trim();
    if (!tag || seenTags.has(tag)) continue;
    seenTags.add(tag);
    out.push({
      blockId: b.id,
      tag,
      title: (cfg.title || "Collection").trim(),
      containerTitle: byId.get(b.container_id)?.title || `Page #${b.container_id}`,
    });
  }
  return out;
}

function resolveAutomationsList(
  automations: Automation[] | undefined,
  allBlocks: PageBlock[] | undefined,
): Automation[] {
  if (automations && automations.length > 0) return automations;
  if (!allBlocks) return [];
  const out: Automation[] = [];
  for (const b of allBlocks) {
    const parsed = parseAutomationBlock(b);
    if (parsed) out.push(parsed);
  }
  return out;
}

function resolveReportsList(
  reports: ReportSummary[] | undefined,
  allBlocks: PageBlock[] | undefined,
): ReportSummary[] {
  if (reports && reports.length > 0) return reports;
  if (!allBlocks) return [];
  const out: ReportSummary[] = [];
  for (const b of allBlocks) {
    const parsed = parseReportBlock(b);
    if (parsed) out.push(parsed);
  }
  return out;
}

function normalizeBlockKind(block: PageBlock): StudioBlockKind {
  if (isCollectionBlock(block)) return "collection";
  if (isPageTile(block)) return "page";
  const k = (block.kind || "").toLowerCase();
  if (k === "button") return "button";
  if (k === "metric") return "metric";
  if (k === "query") return "query";
  if (k === "tasks") return "tasks";
  if (k === "form") return "form";
  return "collection";
}

/* ---------------- Reusable Page Picker List ---------------- */

function InlinePagePicker({
  allNodes,
  selectedIds,
  multi,
  excludeNodeId,
  placeholder = "Filter pages...",
  onChange,
}: {
  allNodes: TrackrNode[];
  selectedIds: number[];
  multi: boolean;
  excludeNodeId?: number;
  placeholder?: string;
  onChange: (ids: number[]) => void;
}) {
  const { theme } = useTheme();
  const [search, setSearch] = useState("");

  const pages = useMemo(() => {
    const q = search.trim().toLowerCase();
    const selSet = new Set(selectedIds);
    return allNodes
      .filter((n) => {
        if (isTrashedNode(n) || isTemplateNode(n) || isBackingList(n)) return false;
        if (excludeNodeId !== undefined && n.id === excludeNodeId) return false;
        if (q) {
          return (
            (n.title || "").toLowerCase().includes(q) ||
            String(n.id) === q ||
            n.models.some((m) => m.toLowerCase().includes(q))
          );
        }
        return true;
      })
      .sort((a, b) => {
        const as = selSet.has(a.id) ? 0 : 1;
        const bs = selSet.has(b.id) ? 0 : 1;
        if (as !== bs) return as - bs;
        return (a.title || "").localeCompare(b.title || "");
      })
      .slice(0, 40);
  }, [allNodes, search, selectedIds, excludeNodeId]);

  const toggle = (id: number) => {
    void Haptics.selectionAsync();
    if (!multi) {
      onChange(selectedIds.includes(id) ? [] : [id]);
      return;
    }
    onChange(
      selectedIds.includes(id)
        ? selectedIds.filter((x) => x !== id)
        : [...selectedIds, id],
    );
  };

  return (
    <View style={[styles.pickerBox, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
      <View style={[styles.pickerSearchRow, { borderBottomColor: theme.border }]}>
        <IconSearch size={14} color={theme.textMuted} />
        <TextInput
          style={[styles.pickerSearchInput, { color: theme.text }]}
          value={search}
          onChangeText={setSearch}
          placeholder={placeholder}
          placeholderTextColor={theme.textDim}
          keyboardAppearance={theme.mode}
        />
        {search.length > 0 && (
          <Pressable onPress={() => setSearch("")} hitSlop={8}>
            <IconX size={13} color={theme.textMuted} />
          </Pressable>
        )}
      </View>

      <ScrollView style={styles.pickerScroll} nestedScrollEnabled keyboardShouldPersistTaps="handled">
        {pages.length === 0 ? (
          <Text style={[styles.pickerEmptyText, { color: theme.textDim }]}>No matching pages</Text>
        ) : (
          pages.map((p) => {
            const active = selectedIds.includes(p.id);
            return (
              <Pressable
                key={p.id}
                style={[
                  styles.pickerItemRow,
                  {
                    backgroundColor: active ? theme.accentBg : "transparent",
                    borderBottomColor: theme.rowSep,
                  },
                ]}
                onPress={() => toggle(p.id)}
              >
                {active ? (
                  <IconCheckSquare size={15} color={theme.accent} />
                ) : (
                  <IconSquare size={15} color={theme.textDim} />
                )}
                <Text
                  style={[
                    styles.pickerItemText,
                    { color: active ? theme.accent : theme.text, fontWeight: active ? "600" : "400" },
                  ]}
                  numberOfLines={1}
                >
                  {p.title || `Untitled #${p.id}`}
                </Text>
                <Text style={[styles.pickerItemId, { color: theme.textDim }]}>#{p.id}</Text>
              </Pressable>
            );
          })
        )}
      </ScrollView>
    </View>
  );
}

/* ============================================================================
   1. AddBlockSheet
   ============================================================================ */

export interface AddBlockSheetProps {
  visible: boolean;
  initialKind?: StudioBlockKind;
  allNodes: TrackrNode[];
  allBlocks?: PageBlock[];
  models: Model[];
  automations?: Automation[];
  reports?: ReportSummary[];
  currentPageId?: number;
  onClose: () => void;
  onCreateBlock: (kind: string, configDcf: string) => Promise<void> | void;
  onCreateCanvasDiagram?: (title?: string) => Promise<void> | void;
}

export function AddBlockSheet({
  visible,
  initialKind = "collection",
  allNodes,
  allBlocks = [],
  models,
  automations,
  reports,
  currentPageId,
  onClose,
  onCreateBlock,
  onCreateCanvasDiagram,
}: AddBlockSheetProps) {
  const { theme } = useTheme();
  const [kind, setKind] = useState<StudioBlockKind>(initialKind);
  const [saving, setSaving] = useState(false);
  const [canvasTitle, setCanvasTitle] = useState("");

  // Collection state
  const [colTitle, setColTitle] = useState("");
  const [colScope, setColScope] = useState<"local" | "subtree" | "global">("local");
  const [colModel, setColModel] = useState("");
  const [colViewType, setColViewType] = useState<BaseViewStyle>("table");
  const [moreViewsOpen, setMoreViewsOpen] = useState(false);

  // Button state
  const [btnLabel, setBtnLabel] = useState("");
  const [btnAction, setBtnAction] = useState<ButtonActionChoice>("create");
  const [btnModel, setBtnModel] = useState("");
  const [btnAutoId, setBtnAutoId] = useState("");
  const [btnTargetPageId, setBtnTargetPageId] = useState<number[]>([]);
  const [btnStyle, setBtnStyle] = useState<ButtonStyleChoice>("default");

  // Page Tile state
  const [tileTargetId, setTileTargetId] = useState<number[]>([]);
  const [tileTitle, setTileTitle] = useState("");
  const [tileDisplay, setTileDisplay] = useState<TileDisplayChoice>("card");

  // KPI Metric state
  const [metricTitle, setMetricTitle] = useState("");
  const [metricAgg, setMetricAgg] = useState<MetricAggChoice>("count");
  const [metricField, setMetricField] = useState("");
  const [metricColTag, setMetricColTag] = useState("");
  const [metricModel, setMetricModel] = useState("");
  const [metricPrefix, setMetricPrefix] = useState("");
  const [metricSuffix, setMetricSuffix] = useState("");
  const [metricAccent, setMetricAccent] = useState<MetricAccentChoice>("accent");

  // Saved Query state
  const [queryTitle, setQueryTitle] = useState("");
  const [queryStr, setQueryStr] = useState("");
  const [queryLimit, setQueryLimit] = useState("8");
  const [queryModel, setQueryModel] = useState("");
  const [querySort, setQuerySort] = useState<QuerySortChoice>("updated_desc");

  const resolvedAutomations = useMemo(
    () => resolveAutomationsList(automations, allBlocks),
    [automations, allBlocks],
  );
  const resolvedAutomationsRef = useRef(resolvedAutomations);
  resolvedAutomationsRef.current = resolvedAutomations;
  const wasVisibleRef = useRef(false);

  const collectionSources = useMemo(
    () => extractCollectionSources(allBlocks, allNodes),
    [allBlocks, allNodes],
  );

  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!justOpened) return;
    setKind(initialKind);
    setSaving(false);
    setColTitle("");
    setColScope("local");
    setColModel("");
    setColViewType("table");
    setMoreViewsOpen(false);
    setBtnLabel("");
    setBtnAction("create");
    setBtnModel("");
    const firstAuto = resolvedAutomationsRef.current[0];
    setBtnAutoId(firstAuto ? String(firstAuto.id) : "");
    setBtnTargetPageId([]);
    setBtnStyle("default");
    setTileTargetId([]);
    setTileTitle("");
    setTileDisplay("card");
    setMetricTitle("");
    setMetricAgg("count");
    setMetricField("");
    setMetricColTag("");
    setMetricModel("");
    setMetricPrefix("");
    setMetricSuffix("");
    setMetricAccent("accent");
    setQueryTitle("");
    setQueryStr("");
    setQueryLimit("8");
    setQueryModel("");
    setQuerySort("updated_desc");
    setCanvasTitle("");
  }, [visible, initialKind]);

  const activeKindMeta = BLOCK_KIND_TABS.find((k) => k.kind === kind) ?? BLOCK_KIND_TABS[0];

  const handleCreate = async () => {
    if (saving) return;
    if (kind === "canvas") {
      if (!onCreateCanvasDiagram) return;
      setSaving(true);
      try {
        await onCreateCanvasDiagram(canvasTitle.trim() || "Canvas Diagram");
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onClose();
      } catch (e) {
        Alert.alert("Could not create canvas", e instanceof Error ? e.message : String(e));
      } finally {
        setSaving(false);
      }
      return;
    }
    let cfg: Record<string, string> = {};

    if (kind === "collection") {
      const title = colTitle.trim() || (colModel ? `${colModel}s` : "Collection");
      const viewLabel = VIEW_STYLE_CHOICES.find((v) => v.type === colViewType)?.label ?? "Table";
      const initialView: SavedBaseView = {
        id: "default",
        name: viewLabel,
        type: colViewType,
        filters: [],
        sortField: "title",
        sortDir: "asc",
      };
      const tag =
        colScope === "local"
          ? `col_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`
          : "";
      cfg = {
        title,
        scope: colScope,
        collection_tag: tag,
        model: colModel,
        models: colModel,
        view: colViewType,
        active_view: initialView.id,
        open_in: "center",
        views_json: JSON.stringify([initialView]),
      };
    } else if (kind === "button") {
      const pickedAuto = resolvedAutomations.find((a) => String(a.id) === btnAutoId);
      const pickedPage =
        btnTargetPageId[0] !== undefined
          ? allNodes.find((n) => n.id === btnTargetPageId[0])
          : undefined;
      let fallbackLabel = "New Page";
      if (btnAction === "automation") fallbackLabel = pickedAuto?.name || "Run Automation";
      else if (btnAction === "open") fallbackLabel = pickedPage?.title || "Open Page";
      else if (btnAction === "daily") fallbackLabel = "Today's Note";
      else if (btnModel) fallbackLabel = `New ${btnModel}`;

      cfg = {
        label: btnLabel.trim() || fallbackLabel,
        action: btnAction,
        style: btnStyle === "primary" ? "primary" : "",
        model: btnAction === "create" ? btnModel : "",
        automation_id: btnAction === "automation" ? btnAutoId : "",
        target_node_id: btnAction === "open" && btnTargetPageId[0] ? String(btnTargetPageId[0]) : "",
      };
    } else if (kind === "page") {
      const targetId = tileTargetId[0];
      if (!targetId) {
        Alert.alert("Select a page", "Choose a target page for this Page Tile.");
        return;
      }
      const targetNode = allNodes.find((n) => n.id === targetId);
      cfg = {
        title: tileTitle.trim() || targetNode?.title || "Page",
        node_id: String(targetId),
        display: tileDisplay === "link" ? "" : tileDisplay,
      };
    } else if (kind === "metric") {
      const aggLabel = METRIC_AGGS.find((a) => a.value === metricAgg)?.label ?? "Metric";
      cfg = {
        title: metricTitle.trim() || (metricField.trim() ? `${aggLabel} of ${metricField.trim()}` : `${aggLabel} KPI`),
        metric: metricAgg,
        field: metricAgg === "count" ? "" : metricField.trim(),
        collection_tag: metricColTag,
        model: metricModel,
        prefix: metricPrefix,
        suffix: metricSuffix,
        accent: metricAccent,
      };
    } else if (kind === "query") {
      const parsedLimit = Math.max(1, Math.min(100, Number(queryLimit) || 8));
      cfg = {
        title: queryTitle.trim() || "Saved Query",
        query: queryStr.trim(),
        model: queryModel,
        sort: querySort,
        limit: String(parsedLimit),
      };
    }

    setSaving(true);
    try {
      await onCreateBlock(kind, encodeFlatDcf(cfg));
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
    } catch (e) {
      Alert.alert("Could not add block", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Add Block"
      heightFraction={0.88}
      headerRight={
        <View style={styles.headerActions}>
          <Pressable
            disabled={saving}
            style={[styles.primaryBtn, { backgroundColor: theme.accent, opacity: saving ? 0.6 : 1 }]}
            onPress={() => void handleCreate()}
          >
            {saving ? (
              <ActivityIndicator size={13} color={theme.accentText} />
            ) : (
              <IconPlus size={14} color={theme.accentText} strokeWidth={2.4} />
            )}
            <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>Add</Text>
          </Pressable>
          <Pressable onPress={onClose} hitSlop={8} style={styles.iconBtn}>
            <IconX size={18} color={theme.textMuted} />
          </Pressable>
        </View>
      }
    >
      {/* 5 Block Kind Picker Strip */}
      <View style={[styles.kindStripWrap, { borderBottomColor: theme.border }]}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.kindStripContent}
        >
          {BLOCK_KIND_TABS.filter((t) => t.kind !== "canvas" || Boolean(onCreateCanvasDiagram)).map(
            ({ kind: k, label, Icon }) => {
            const active = kind === k;
            return (
              <Pressable
                key={k}
                style={[
                  styles.kindChip,
                  {
                    backgroundColor: active ? theme.accentBg : theme.bgInput,
                    borderColor: active ? theme.accentBorder : theme.border,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setKind(k);
                }}
              >
                <Icon size={14} color={active ? theme.accent : theme.textMuted} />
                <Text
                  style={[
                    styles.kindChipText,
                    { color: active ? theme.accent : theme.textSoft },
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <Text style={[styles.kindSubtitle, { color: theme.textMuted }]}>
          {activeKindMeta.subtitle}
        </Text>
      </View>

      <ScrollView
        style={styles.bodyScroll}
        contentContainerStyle={styles.bodyContent}
        keyboardShouldPersistTaps="handled"
      >
        {/* ---- CANVAS DIAGRAM ---- */}
        {kind === "canvas" && (
          <View style={styles.sectionStack}>
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                Canvas Diagram Title
              </Text>
              <TextInput
                style={[
                  styles.textInput,
                  { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text },
                ]}
                value={canvasTitle}
                onChangeText={setCanvasTitle}
                placeholder="e.g. System Architecture"
                placeholderTextColor={theme.textDim}
                keyboardAppearance={theme.mode}
              />
              <Text style={[styles.helperText, { color: theme.textMuted }]}>
                Creates a new Canvas diagram sub-page linked inside this page.
              </Text>
            </View>
          </View>
        )}

        {/* ---- COLLECTION ---- */}
        {kind === "collection" && (
          <View style={styles.sectionStack}>
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Collection Title</Text>
              <TextInput
                style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                value={colTitle}
                onChangeText={setColTitle}
                placeholder="e.g. Tasks, Contacts, Reading List..."
                placeholderTextColor={theme.textDim}
                keyboardAppearance={theme.mode}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Source Scope</Text>
              <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                {(["local", "subtree", "global"] as const).map((sc) => {
                  const active = colScope === sc;
                  return (
                    <Pressable
                      key={sc}
                      style={[
                        styles.segBtn,
                        active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setColScope(sc);
                      }}
                    >
                      <Text style={[styles.segBtnText, { color: active ? theme.accent : theme.textSoft }]}>
                        {sc === "local" ? "Local" : sc === "subtree" ? "Subtree" : "Global"}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {models.length > 0 && (
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Model (Optional)</Text>
                <View style={styles.chipWrap}>
                  <Pressable
                    style={[
                      styles.chip,
                      {
                        backgroundColor: !colModel ? theme.accentBg : theme.bgInput,
                        borderColor: !colModel ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setColModel("");
                    }}
                  >
                    <Text style={[styles.chipText, { color: !colModel ? theme.accent : theme.textSoft }]}>
                      Freeform
                    </Text>
                  </Pressable>
                  {models.map((m) => {
                    const active = colModel === m.name;
                    return (
                      <Pressable
                        key={m.id}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setColModel(m.name);
                        }}
                      >
                        <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                          {m.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Initial View Type</Text>
              <View style={styles.chipWrap}>
                {TOP_MOBILE_VIEW_STYLE_CHOICES.map(({ type, label, Icon }) => {
                  const active = colViewType === type;
                  return (
                    <Pressable
                      key={type}
                      style={[
                        styles.viewChip,
                        {
                          backgroundColor: active ? theme.accentBg : theme.bgInput,
                          borderColor: active ? theme.accentBorder : theme.border,
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setColViewType(type);
                      }}
                    >
                      <Icon size={13} color={active ? theme.accent : theme.textSoft} />
                      <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`More views (${MORE_VIEW_STYLE_CHOICES.length})`}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  paddingVertical: 8,
                  paddingHorizontal: 2,
                  marginTop: 4,
                  minHeight: 40,
                }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setMoreViewsOpen((v) => !v);
                }}
              >
                <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.accent }}>
                  More views ({MORE_VIEW_STYLE_CHOICES.length})
                </Text>
                <View style={{ transform: [{ rotate: moreViewsOpen ? "180deg" : "0deg" }] }}>
                  <IconChevronDown size={14} color={theme.accent} />
                </View>
              </Pressable>
              {(moreViewsOpen || MORE_VIEW_STYLE_CHOICES.some((v) => v.type === colViewType)) && (
                <View style={styles.chipWrap}>
                  {MORE_VIEW_STYLE_CHOICES.map(({ type, label, Icon }) => {
                    const active = colViewType === type;
                    return (
                      <Pressable
                        key={type}
                        style={[
                          styles.viewChip,
                          {
                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setColViewType(type);
                        }}
                      >
                        <Icon size={13} color={active ? theme.accent : theme.textSoft} />
                        <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
              <Text style={{ fontSize: 12, color: theme.textMuted, lineHeight: 17, marginTop: 4 }}>
                {VIEW_STYLE_CHOICES.find((v) => v.type === colViewType)?.description ?? ""}
              </Text>
            </View>
          </View>
        )}

        {/* ---- BUTTON ---- */}
        {kind === "button" && (
          <View style={styles.sectionStack}>
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Button Label</Text>
              <TextInput
                style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                value={btnLabel}
                onChangeText={setBtnLabel}
                placeholder="e.g. New Task, Run Sync, Open Dashboard..."
                placeholderTextColor={theme.textDim}
                keyboardAppearance={theme.mode}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Action</Text>
              <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                {(
                  [
                    { value: "create", label: "Create" },
                    { value: "automation", label: "Automation" },
                    { value: "open", label: "Open Page" },
                    { value: "daily", label: "Daily" },
                  ] as const
                ).map((a) => {
                  const active = btnAction === a.value;
                  return (
                    <Pressable
                      key={a.value}
                      style={[
                        styles.segBtn,
                        active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setBtnAction(a.value);
                      }}
                    >
                      <Text style={[styles.segBtnText, { color: active ? theme.accent : theme.textSoft }]}>
                        {a.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {btnAction === "create" && models.length > 0 && (
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Target Model (Optional)</Text>
                <View style={styles.chipWrap}>
                  <Pressable
                    style={[
                      styles.chip,
                      {
                        backgroundColor: !btnModel ? theme.accentBg : theme.bgInput,
                        borderColor: !btnModel ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() => setBtnModel("")}
                  >
                    <Text style={[styles.chipText, { color: !btnModel ? theme.accent : theme.textSoft }]}>
                      Blank Page
                    </Text>
                  </Pressable>
                  {models.map((m) => {
                    const active = btnModel === m.name;
                    return (
                      <Pressable
                        key={m.id}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => setBtnModel(m.name)}
                      >
                        <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                          {m.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            {btnAction === "automation" && (
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Target Automation</Text>
                {resolvedAutomations.length === 0 ? (
                  <Text style={[styles.helperText, { color: theme.textMuted }]}>
                    No automations available in this workspace.
                  </Text>
                ) : (
                  <View style={styles.chipWrap}>
                    {resolvedAutomations.map((a) => {
                      const active = btnAutoId === String(a.id);
                      return (
                        <Pressable
                          key={a.id}
                          style={[
                            styles.viewChip,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accentBorder : theme.border,
                            },
                          ]}
                          onPress={() => setBtnAutoId(String(a.id))}
                        >
                          <IconZap size={12} color={active ? theme.accent : theme.textSoft} />
                          <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                            {a.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </View>
            )}

            {btnAction === "open" && (
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Target Page</Text>
                <InlinePagePicker
                  allNodes={allNodes}
                  selectedIds={btnTargetPageId}
                  multi={false}
                  excludeNodeId={currentPageId}
                  onChange={setBtnTargetPageId}
                />
              </View>
            )}

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Button Style</Text>
              <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                {(["default", "primary"] as const).map((st) => {
                  const active = btnStyle === st;
                  return (
                    <Pressable
                      key={st}
                      style={[
                        styles.segBtn,
                        active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setBtnStyle(st);
                      }}
                    >
                      <Text style={[styles.segBtnText, { color: active ? theme.accent : theme.textSoft }]}>
                        {st === "primary" ? "Primary" : "Default"}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        )}

        {/* ---- PAGE TILE ---- */}
        {kind === "page" && (
          <View style={styles.sectionStack}>
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Target Page</Text>
              <InlinePagePicker
                allNodes={allNodes}
                selectedIds={tileTargetId}
                multi={false}
                excludeNodeId={currentPageId}
                placeholder="Search pages to embed..."
                onChange={setTileTargetId}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Display Style</Text>
              <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                {(
                  [
                    { value: "link", label: "Link" },
                    { value: "card", label: "Card" },
                    { value: "seamless", label: "Seamless" },
                  ] as const
                ).map((d) => {
                  const active = tileDisplay === d.value;
                  return (
                    <Pressable
                      key={d.value}
                      style={[
                        styles.segBtn,
                        active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setTileDisplay(d.value);
                      }}
                    >
                      <Text style={[styles.segBtnText, { color: active ? theme.accent : theme.textSoft }]}>
                        {d.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Custom Title (Optional)</Text>
              <TextInput
                style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                value={tileTitle}
                onChangeText={setTileTitle}
                placeholder="Defaults to target page title"
                placeholderTextColor={theme.textDim}
                keyboardAppearance={theme.mode}
              />
            </View>
          </View>
        )}

        {/* ---- KPI METRIC ---- */}
        {kind === "metric" && (
          <View style={styles.sectionStack}>
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Metric Title</Text>
              <TextInput
                style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                value={metricTitle}
                onChangeText={setMetricTitle}
                placeholder="e.g. Open Tasks, Sprint Progress, Total Budget"
                placeholderTextColor={theme.textDim}
                keyboardAppearance={theme.mode}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Aggregation</Text>
              <View style={styles.chipWrap}>
                {METRIC_AGGS.map((a) => {
                  const active = metricAgg === a.value;
                  return (
                    <Pressable
                      key={a.value}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? theme.accentBg : theme.bgInput,
                          borderColor: active ? theme.accentBorder : theme.border,
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setMetricAgg(a.value);
                      }}
                    >
                      <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                        {a.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {metricAgg !== "count" && (
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Property Field</Text>
                <TextInput
                  style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                  value={metricField}
                  onChangeText={setMetricField}
                  placeholder={metricAgg === "pct_done" ? "status (or leave blank for auto)" : "e.g. amount, hours, score"}
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  keyboardAppearance={theme.mode}
                />
              </View>
            )}

            {collectionSources.length > 0 && (
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Collection Scope</Text>
                <View style={styles.chipWrap}>
                  <Pressable
                    style={[
                      styles.chip,
                      {
                        backgroundColor: !metricColTag ? theme.accentBg : theme.bgInput,
                        borderColor: !metricColTag ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() => setMetricColTag("")}
                  >
                    <Text style={[styles.chipText, { color: !metricColTag ? theme.accent : theme.textSoft }]}>
                      All Collections
                    </Text>
                  </Pressable>
                  {collectionSources.map((src) => {
                    const active = metricColTag === src.tag;
                    return (
                      <Pressable
                        key={src.tag}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => setMetricColTag(src.tag)}
                      >
                        <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                          {src.title}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            {models.length > 0 && (
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Model Scope</Text>
                <View style={styles.chipWrap}>
                  <Pressable
                    style={[
                      styles.chip,
                      {
                        backgroundColor: !metricModel ? theme.accentBg : theme.bgInput,
                        borderColor: !metricModel ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() => setMetricModel("")}
                  >
                    <Text style={[styles.chipText, { color: !metricModel ? theme.accent : theme.textSoft }]}>
                      Any Model
                    </Text>
                  </Pressable>
                  {models.map((m) => {
                    const active = metricModel === m.name;
                    return (
                      <Pressable
                        key={m.id}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => setMetricModel(m.name)}
                      >
                        <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                          {m.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}

            <View style={styles.twoColRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Prefix</Text>
                <TextInput
                  style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                  value={metricPrefix}
                  onChangeText={setMetricPrefix}
                  placeholder="$"
                  placeholderTextColor={theme.textDim}
                  keyboardAppearance={theme.mode}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Suffix</Text>
                <TextInput
                  style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                  value={metricSuffix}
                  onChangeText={setMetricSuffix}
                  placeholder="% / hrs"
                  placeholderTextColor={theme.textDim}
                  keyboardAppearance={theme.mode}
                />
              </View>
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Accent Color</Text>
              <View style={styles.chipWrap}>
                {METRIC_ACCENTS.map((ac) => {
                  const active = metricAccent === ac.value;
                  return (
                    <Pressable
                      key={ac.value}
                      style={[
                        styles.viewChip,
                        {
                          backgroundColor: active ? theme.accentBg : theme.bgInput,
                          borderColor: active ? theme.accentBorder : theme.border,
                        },
                      ]}
                      onPress={() => setMetricAccent(ac.value)}
                    >
                      <View style={[styles.accentDot, { backgroundColor: ac.dot }]} />
                      <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                        {ac.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        )}

        {/* ---- SAVED QUERY ---- */}
        {kind === "query" && (
          <View style={styles.sectionStack}>
            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Query Title</Text>
              <TextInput
                style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                value={queryTitle}
                onChangeText={setQueryTitle}
                placeholder="e.g. Urgent Bugs, Recent Notes"
                placeholderTextColor={theme.textDim}
                keyboardAppearance={theme.mode}
              />
            </View>

            <View style={styles.fieldGroup}>
              <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Search Query</Text>
              <TextInput
                style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                value={queryStr}
                onChangeText={setQueryStr}
                placeholder="e.g. status:open #urgent model:Task"
                placeholderTextColor={theme.textDim}
                autoCapitalize="none"
                keyboardAppearance={theme.mode}
              />
            </View>

            <View style={styles.twoColRow}>
              <View style={{ flex: 1 }}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Limit (1-100)</Text>
                <TextInput
                  style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                  value={queryLimit}
                  onChangeText={setQueryLimit}
                  keyboardType="number-pad"
                  placeholder="8"
                  placeholderTextColor={theme.textDim}
                  keyboardAppearance={theme.mode}
                />
              </View>
              <View style={{ flex: 1.5 }}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Sort</Text>
                <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                  {(
                    [
                      { value: "updated_desc", label: "Recent" },
                      { value: "title_asc", label: "A-Z" },
                      { value: "title_desc", label: "Z-A" },
                    ] as const
                  ).map((s) => {
                    const active = querySort === s.value;
                    return (
                      <Pressable
                        key={s.value}
                        style={[
                          styles.segBtn,
                          active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                        ]}
                        onPress={() => setQuerySort(s.value)}
                      >
                        <Text style={[styles.segBtnText, { color: active ? theme.accent : theme.textSoft }]}>
                          {s.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </View>

            {models.length > 0 && (
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Model Scope</Text>
                <View style={styles.chipWrap}>
                  <Pressable
                    style={[
                      styles.chip,
                      {
                        backgroundColor: !queryModel ? theme.accentBg : theme.bgInput,
                        borderColor: !queryModel ? theme.accentBorder : theme.border,
                      },
                    ]}
                    onPress={() => setQueryModel("")}
                  >
                    <Text style={[styles.chipText, { color: !queryModel ? theme.accent : theme.textSoft }]}>
                      Any Model
                    </Text>
                  </Pressable>
                  {models.map((m) => {
                    const active = queryModel === m.name;
                    return (
                      <Pressable
                        key={m.id}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => setQueryModel(m.name)}
                      >
                        <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                          {m.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </BottomSheet>
  );
}

/* ============================================================================
   2. BlockSettingsModal
   ============================================================================ */

export interface BlockSettingsModalProps {
  visible: boolean;
  block: PageBlock | null;
  allNodes: TrackrNode[];
  allBlocks?: PageBlock[];
  models: Model[];
  automations?: Automation[];
  reports?: ReportSummary[];
  isVaultOwner?: boolean;
  onClose: () => void;
  onSaveBlock: (updatedBlock: PageBlock) => Promise<void> | void;
  onDeleteBlock: (block: PageBlock) => Promise<void> | void;
}

export function BlockSettingsModal({
  visible,
  block,
  allNodes,
  allBlocks = [],
  models,
  automations,
  reports,
  isVaultOwner = false,
  onClose,
  onSaveBlock,
  onDeleteBlock,
}: BlockSettingsModalProps) {
  const { theme } = useTheme();
  const [saving, setSaving] = useState(false);

  // Common
  const [title, setTitle] = useState("");

  // Collection fields
  const [scope, setScope] = useState<CollectionScopeChoice>("local");
  const [sourceContainers, setSourceContainers] = useState<number[]>([]);
  const [includeSubtrees, setIncludeSubtrees] = useState(false);
  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [collectionTag, setCollectionTag] = useState("");
  const [extraFields, setExtraFields] = useState("");
  const [openIn, setOpenIn] = useState<"center" | "side" | "full">("center");
  const [rowActions, setRowActions] = useState<number[]>([]);
  const [permMode, setPermMode] = useState<PermModeChoice>("inherit");
  const [permCreate, setPermCreate] = useState<PermLevelChoice>("editors");
  const [permEdit, setPermEdit] = useState<PermLevelChoice>("editors");
  const [ownerField, setOwnerField] = useState("");
  const [lockField, setLockField] = useState("");
  const [lockValues, setLockValues] = useState("");
  const [lockScope, setLockScope] = useState<LockScopeChoice>("non_owners");

  // Button fields
  const [btnAction, setBtnAction] = useState<ButtonActionChoice>("create");
  const [btnAutoId, setBtnAutoId] = useState("");
  const [btnReportId, setBtnReportId] = useState("");
  const [btnTargetPageId, setBtnTargetPageId] = useState<number[]>([]);
  const [btnStyle, setBtnStyle] = useState<ButtonStyleChoice>("default");

  // Page Tile fields
  const [tileNodeId, setTileNodeId] = useState<number[]>([]);
  const [tileDisplay, setTileDisplay] = useState<TileDisplayChoice>("link");

  // Metric / Query fields
  const [widgetMetric, setWidgetMetric] = useState<MetricAggChoice>("count");
  const [widgetField, setWidgetField] = useState("");
  const [widgetColTag, setWidgetColTag] = useState("");
  const [widgetModel, setWidgetModel] = useState("");
  const [widgetFilterField, setWidgetFilterField] = useState("");
  const [widgetFilterOp, setWidgetFilterOp] = useState<BaseFilterOp>("is");
  const [widgetFilterValue, setWidgetFilterValue] = useState("");
  const [widgetPrefix, setWidgetPrefix] = useState("");
  const [widgetSuffix, setWidgetSuffix] = useState("");
  const [widgetSubtitle, setWidgetSubtitle] = useState("");
  const [widgetAccent, setWidgetAccent] = useState<MetricAccentChoice>("accent");
  const [widgetQuery, setWidgetQuery] = useState("");
  const [widgetSort, setWidgetSort] = useState<QuerySortChoice>("updated_desc");
  const [widgetLimit, setWidgetLimit] = useState("8");

  // Tasks Rollup fields
  const [tasksScope, setTasksScope] = useState<"local" | "subtree" | "global">("subtree");
  const [tasksQuery, setTasksQuery] = useState("");
  const [tasksLimit, setTasksLimit] = useState("50");
  const [tasksShowCompleted, setTasksShowCompleted] = useState(false);

  // Quick Form fields
  const [formTargetKind, setFormTargetKind] = useState<"collection" | "automation">("collection");
  const [formColBlockId, setFormColBlockId] = useState("");
  const [formModel, setFormModel] = useState("");
  const [formAutoId, setFormAutoId] = useState("");
  const [formSubmitLabel, setFormSubmitLabel] = useState("");
  const [formIncludeBody, setFormIncludeBody] = useState(false);

  // Collapsible sections for collection
  const [containersOpen, setContainersOpen] = useState(false);
  const [rowActionsOpen, setRowActionsOpen] = useState(false);
  const [permsOpen, setPermsOpen] = useState(false);

  const resolvedAutomations = useMemo(
    () => resolveAutomationsList(automations, allBlocks),
    [automations, allBlocks],
  );
  const resolvedReports = useMemo(
    () => resolveReportsList(reports, allBlocks),
    [reports, allBlocks],
  );
  const resolvedAutomationsRef = useRef(resolvedAutomations);
  resolvedAutomationsRef.current = resolvedAutomations;
  const resolvedReportsRef = useRef(resolvedReports);
  resolvedReportsRef.current = resolvedReports;
  const blockRef = useRef(block);
  blockRef.current = block;
  const initKeyRef = useRef<string>("");

  const collectionSources = useMemo(
    () => extractCollectionSources(allBlocks, allNodes),
    [allBlocks, allNodes],
  );

  const kind: StudioBlockKind = block ? normalizeBlockKind(block) : "collection";

  const inheritedPolicy = useMemo(
    () => (block ? resolvePagePolicy(block.container_id, allNodes) : { policy: null, sourceNode: null, isDirect: false }),
    [block, allNodes],
  );

  useEffect(() => {
    if (!visible || !blockRef.current) {
      if (!visible) initKeyRef.current = "";
      return;
    }
    const curBlock = blockRef.current;
    const nextKey = String(curBlock.id);
    if (initKeyRef.current === nextKey) return;
    initKeyRef.current = nextKey;

    const cfg = parseFlatDcf(curBlock.config_dcf);
    setSaving(false);
    setTitle(cfg.title || cfg.label || "");

    // Collection init
    const initContainers = parseCsvIds(cfg.source_containers || cfg.source_ids);
    const initSourceCollections = parseCsvIds(cfg.source_collections);
    const isCustom =
      initContainers.length > 0 ||
      initSourceCollections.length > 0 ||
      cfg.scope === "none";
    const normScope: CollectionScopeChoice = isCustom
      ? "custom"
      : cfg.scope === "subtree" || cfg.scope === "global"
        ? cfg.scope
        : "local";
    setScope(normScope);
    setSourceContainers(initContainers);
    setIncludeSubtrees(cfg.include_subtrees === "true");
    setSelectedModels(parseCsvStrings(cfg.models || cfg.model));
    setCollectionTag(cfg.collection_tag || "");
    setExtraFields(cfg.extra_fields || "");
    setOpenIn(cfg.open_in === "side" || cfg.open_in === "full" ? cfg.open_in : "center");
    const initRowActions = parseCsvIds(cfg.row_actions);
    setRowActions(initRowActions);
    setRowActionsOpen(initRowActions.length > 0);
    setContainersOpen(initContainers.length > 0 || normScope === "custom");

    const hasCustomPerm =
      cfg.perm_mode === "custom" ||
      Boolean(cfg.perm_create || cfg.perm_edit || cfg.owner_field || cfg.lock_field);
    setPermMode(hasCustomPerm ? "custom" : "inherit");
    setPermsOpen(hasCustomPerm);
    setPermCreate(
      cfg.perm_create === "owners" || cfg.perm_create === "automations" ? cfg.perm_create : "editors",
    );
    setPermEdit(
      cfg.perm_edit === "owners" || cfg.perm_edit === "automations" ? cfg.perm_edit : "editors",
    );
    setOwnerField(cfg.owner_field || "");
    setLockField(cfg.lock_field || "");
    setLockValues(cfg.lock_values || "");
    setLockScope(cfg.lock_scope === "all" ? "all" : "non_owners");

    // Button init
    const act = (cfg.action || "create").trim();
    setBtnAction(
      act === "automation" || act === "open" || act === "daily" || act === "report" ? act : "create",
    );
    const curAutos = resolvedAutomationsRef.current;
    const curReports = resolvedReportsRef.current;
    setBtnAutoId(cfg.automation_id || (curAutos[0] ? String(curAutos[0].id) : ""));
    setBtnReportId(cfg.report_id || (curReports[0] ? String(curReports[0].id) : ""));
    const btnTarget = Number(cfg.target_node_id || cfg.node_id || 0);
    setBtnTargetPageId(Number.isFinite(btnTarget) && btnTarget > 0 ? [btnTarget] : []);
    setBtnStyle(cfg.style === "primary" ? "primary" : "default");

    // Page Tile init
    const targetId = pageTileTargetId(cfg);
    setTileNodeId(targetId > 0 ? [targetId] : []);
    setTileDisplay(pageTileDisplay(cfg));

    // Metric / Query init
    const met = (cfg.metric || "count").trim();
    setWidgetMetric(
      met === "sum" || met === "avg" || met === "min" || met === "max" || met === "pct_done" || met === "filled"
        ? met
        : "count",
    );
    setWidgetField(cfg.field || "");
    setWidgetColTag(cfg.collection_tag || "");
    setWidgetModel(cfg.model || "");
    setWidgetFilterField(cfg.filter_field || "");
    setWidgetFilterOp(((cfg.filter_op || "is").trim() || "is") as BaseFilterOp);
    setWidgetFilterValue(cfg.filter_value || "");
    setWidgetPrefix(cfg.prefix || "");
    setWidgetSuffix(cfg.suffix || "");
    setWidgetSubtitle(cfg.subtitle || "");
    const acc = (cfg.accent || "accent").trim();
    setWidgetAccent(
      acc === "green" || acc === "blue" || acc === "amber" || acc === "red" || acc === "purple"
        ? acc
        : "accent",
    );
    setWidgetQuery(cfg.query || "");
    const srt = (cfg.sort || "updated_desc").trim();
    setWidgetSort(srt === "title_asc" || srt === "title_desc" ? srt : "updated_desc");
    setWidgetLimit(cfg.limit || "8");

    // Tasks Rollup init
    const tScope = (cfg.scope || "subtree").trim();
    setTasksScope(tScope === "local" || tScope === "global" ? tScope : "subtree");
    setTasksQuery(cfg.query || "");
    setTasksLimit(cfg.limit || "50");
    setTasksShowCompleted(cfg.show_completed === "true");

    // Quick Form init
    const fKind = (cfg.target_kind || cfg.mode || "collection").trim();
    setFormTargetKind(fKind === "automation" ? "automation" : "collection");
    setFormColBlockId(cfg.collection_block_id || cfg.target_collection || "");
    setFormModel(cfg.model || "");
    setFormAutoId(cfg.automation_id || (curAutos[0] ? String(curAutos[0].id) : ""));
    setFormSubmitLabel(cfg.submit_label || "");
    setFormIncludeBody(cfg.include_body === "true" || cfg.show_notes === "true");
  }, [visible, block?.id]);

  const manualRowAutomations = useMemo(() => {
    const pickedSet = new Set(rowActions);
    return resolvedAutomations.filter(
      (a) => pickedSet.has(a.id) || a.trigger.kind === "manual",
    );
  }, [resolvedAutomations, rowActions]);

  if (!block) return null;

  const toggleModel = (name: string) => {
    void Haptics.selectionAsync();
    setSelectedModels((cur) =>
      cur.includes(name) ? cur.filter((x) => x !== name) : [...cur, name],
    );
  };

  const toggleRowAction = (id: number) => {
    void Haptics.selectionAsync();
    setRowActions((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  };

  const handleSave = async () => {
    if (saving) return;
    const initial = parseFlatDcf(block.config_dcf);
    const cfg: Record<string, string> = { ...initial };

    if (kind === "collection") {
      const useCustom = scope === "custom";
      cfg.title = title.trim() || "Collection";
      cfg.scope = useCustom ? "none" : scope;
      cfg.source_containers = useCustom ? sourceContainers.join(",") : "";
      cfg.source_ids = "";
      cfg.include_subtrees = useCustom && includeSubtrees && sourceContainers.length > 0 ? "true" : "";
      if (!useCustom) {
        cfg.source_collections = "";
        cfg.include_own = "";
      }
      cfg.model = selectedModels[0] ?? "";
      cfg.models = selectedModels.join(",");
      cfg.collection_tag = collectionTag.trim();
      cfg.extra_fields = extraFields.trim();
      cfg.open_in = openIn;
      cfg.row_actions = rowActions.join(",");

      if (isVaultOwner) {
        if (permMode === "inherit") {
          cfg.perm_mode = "";
          cfg.perm_create = "";
          cfg.perm_edit = "";
          cfg.owner_field = "";
          cfg.lock_field = "";
          cfg.lock_values = "";
          cfg.lock_scope = "";
        } else {
          cfg.perm_mode = "custom";
          cfg.perm_create = permCreate === "editors" ? "" : permCreate;
          cfg.perm_edit = permEdit === "editors" ? "" : permEdit;
          cfg.owner_field = ownerField.trim();
          cfg.lock_field = lockField.trim();
          cfg.lock_values = lockField.trim() ? lockValues.trim() : "";
          cfg.lock_scope = lockField.trim() && lockScope === "all" ? "all" : "";
        }
      }
    } else if (kind === "button") {
      cfg.label = title.trim() || "Action";
      cfg.action = btnAction;
      cfg.style = btnStyle === "primary" ? "primary" : "";
      cfg.model = btnAction === "create" ? selectedModels[0] ?? "" : "";
      cfg.automation_id = btnAction === "automation" ? btnAutoId : "";
      cfg.report_id = btnAction === "report" ? btnReportId : "";
      cfg.target_node_id = btnAction === "open" && btnTargetPageId[0] ? String(btnTargetPageId[0]) : "";
      cfg.node_id = "";
    } else if (kind === "page") {
      cfg.title = title.trim() || "Page";
      if (tileNodeId[0]) cfg.node_id = String(tileNodeId[0]);
      cfg.display = tileDisplay === "link" ? "" : tileDisplay;
    } else if (kind === "metric") {
      cfg.title = title.trim() || "KPI Metric";
      cfg.metric = widgetMetric;
      cfg.field = widgetMetric === "count" ? "" : widgetField.trim();
      cfg.collection_tag = widgetColTag.trim();
      cfg.model = widgetModel.trim();
      cfg.filter_field = widgetFilterField.trim();
      cfg.filter_op = widgetFilterField.trim() ? widgetFilterOp : "";
      cfg.filter_value = widgetFilterField.trim() ? widgetFilterValue : "";
      cfg.prefix = widgetPrefix;
      cfg.suffix = widgetSuffix;
      cfg.subtitle = widgetSubtitle.trim();
      cfg.accent = widgetAccent;
    } else if (kind === "query") {
      cfg.title = title.trim() || "Saved Query";
      cfg.query = widgetQuery.trim();
      cfg.collection_tag = widgetColTag.trim();
      cfg.model = widgetModel.trim();
      cfg.filter_field = widgetFilterField.trim();
      cfg.filter_op = widgetFilterField.trim() ? widgetFilterOp : "";
      cfg.filter_value = widgetFilterField.trim() ? widgetFilterValue : "";
      cfg.sort = widgetSort;
      cfg.limit = String(Math.max(1, Math.min(100, Number(widgetLimit) || 8)));
    } else if (kind === "tasks") {
      cfg.title = title.trim() || "Tasks";
      cfg.scope = tasksScope;
      cfg.query = tasksQuery.trim();
      cfg.limit = String(Math.max(1, Math.min(200, Number(tasksLimit) || 50)));
      cfg.show_completed = tasksShowCompleted ? "true" : "false";
    } else if (kind === "form") {
      cfg.title = title.trim() || "Quick Form";
      cfg.target_kind = formTargetKind;
      if (formTargetKind === "collection") {
        cfg.collection_block_id = formColBlockId.trim();
        cfg.model = formModel.trim();
        cfg.automation_id = "";
      } else {
        cfg.automation_id = formAutoId.trim();
        cfg.collection_block_id = "";
      }
      cfg.submit_label = formSubmitLabel.trim();
      cfg.include_body = formIncludeBody ? "true" : "false";
    }

    setSaving(true);
    try {
      await onSaveBlock({
        ...block,
        config_dcf: encodeFlatDcf(cfg),
      });
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
    } catch (e) {
      Alert.alert("Save failed", e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = () => {
    Alert.alert(
      "Delete Block",
      `Remove this ${kind} block from the page?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setSaving(true);
              try {
                await onDeleteBlock(block);
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                onClose();
              } catch (e) {
                Alert.alert("Delete failed", e instanceof Error ? e.message : String(e));
              } finally {
                setSaving(false);
              }
            })();
          },
        },
      ],
    );
  };

  const kindHeading =
    kind === "tasks"
      ? "Tasks Rollup"
      : kind === "form"
        ? "Quick Form"
        : BLOCK_KIND_TABS.find((k) => k.kind === kind)?.label ?? block.kind;

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`${kindHeading} Settings`}
      heightFraction={0.9}
      headerRight={
        <View style={styles.headerActions}>
          <Pressable
            disabled={saving}
            style={[styles.primaryBtn, { backgroundColor: theme.accent, opacity: saving ? 0.6 : 1 }]}
            onPress={() => void handleSave()}
          >
            {saving ? (
              <ActivityIndicator size={13} color={theme.accentText} />
            ) : (
              <IconCheck size={14} color={theme.accentText} strokeWidth={2.4} />
            )}
            <Text style={[styles.primaryBtnText, { color: theme.accentText }]}>Save</Text>
          </Pressable>
          <Pressable onPress={onClose} hitSlop={8} style={styles.iconBtn}>
            <IconX size={18} color={theme.textMuted} />
          </Pressable>
        </View>
      }
    >
      <ScrollView
        style={styles.bodyScroll}
        contentContainerStyle={styles.bodyContent}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.sectionStack}>
          {/* Title / Label */}
          <View style={styles.fieldGroup}>
            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
              {kind === "button" ? "Button Label" : "Block Title"}
            </Text>
            <TextInput
              style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
              value={title}
              onChangeText={setTitle}
              placeholder={kind === "button" ? "Button label" : "Block title"}
              placeholderTextColor={theme.textDim}
              keyboardAppearance={theme.mode}
            />
          </View>

          {/* ---- COLLECTION SETTINGS ---- */}
          {kind === "collection" && (
            <>
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Source Scope</Text>
                <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                  {(
                    [
                      { value: "local", label: "Local" },
                      { value: "subtree", label: "Subtree" },
                      { value: "global", label: "Global" },
                      { value: "custom", label: "Custom" },
                    ] as const
                  ).map((sc) => {
                    const active = scope === sc.value;
                    return (
                      <Pressable
                        key={sc.value}
                        style={[
                          styles.segBtn,
                          active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setScope(sc.value);
                          if (sc.value === "custom") setContainersOpen(true);
                        }}
                      >
                        <Text style={[styles.segBtnText, { color: active ? theme.accent : theme.textSoft }]}>
                          {sc.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* Source Containers Multi-Picker */}
              <View style={[styles.sectionCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
                <Pressable
                  style={styles.collapseHeader}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setContainersOpen((v) => !v);
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.sectionCardTitle, { color: theme.text }]}>
                      Source Containers ({sourceContainers.length})
                    </Text>
                    <Text style={[styles.helperText, { color: theme.textMuted }]}>
                      Gather rows from specific pages in addition to scope.
                    </Text>
                  </View>
                  <View style={{ transform: [{ rotate: containersOpen ? "180deg" : "0deg" }] }}>
                    <IconChevronDown size={15} color={theme.textMuted} />
                  </View>
                </Pressable>
                {containersOpen && (
                  <View style={{ gap: 8, marginTop: 8 }}>
                    <InlinePagePicker
                      allNodes={allNodes}
                      selectedIds={sourceContainers}
                      multi
                      placeholder="Select source pages..."
                      onChange={setSourceContainers}
                    />
                    {sourceContainers.length > 0 && (
                      <View style={styles.switchRow}>
                        <Text style={[styles.switchLabel, { color: theme.text }]}>
                          Include nested subpages
                        </Text>
                        <Switch
                          value={includeSubtrees}
                          onValueChange={setIncludeSubtrees}
                          trackColor={{ false: theme.borderStrong, true: theme.accent }}
                        />
                      </View>
                    )}
                  </View>
                )}
              </View>

              {/* Model Filter */}
              {models.length > 0 && (
                <View style={styles.fieldGroup}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>
                    Model Filter ({selectedModels.length === 0 ? "Freeform" : `${selectedModels.length} selected`})
                  </Text>
                  <View style={styles.chipWrap}>
                    {models.map((m) => {
                      const active = selectedModels.includes(m.name);
                      return (
                        <Pressable
                          key={m.id}
                          style={[
                            styles.viewChip,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accentBorder : theme.border,
                            },
                          ]}
                          onPress={() => toggleModel(m.name)}
                        >
                          {active ? (
                            <IconCheck size={12} color={theme.accent} strokeWidth={2.4} />
                          ) : (
                            <IconPlus size={12} color={theme.textDim} />
                          )}
                          <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                            {m.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}

              {/* Collection Tag & Extra Fields */}
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Collection Tag</Text>
                <TextInput
                  style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                  value={collectionTag}
                  onChangeText={setCollectionTag}
                  placeholder="e.g. col_tasks (isolates local items)"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  keyboardAppearance={theme.mode}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Extra Fields (comma-separated)</Text>
                <TextInput
                  style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                  value={extraFields}
                  onChangeText={setExtraFields}
                  placeholder="e.g. owner, priority, estimate"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  keyboardAppearance={theme.mode}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Open Entries In</Text>
                <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                  {(
                    [
                      { value: "center", label: "Card" },
                      { value: "side", label: "Side" },
                      { value: "full", label: "Full Page" },
                    ] as const
                  ).map((opt) => {
                    const active = openIn === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        style={[
                          styles.segBtn,
                          active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                        ]}
                        onPress={() => setOpenIn(opt.value)}
                      >
                        <Text style={[styles.segBtnText, { color: active ? theme.accent : theme.textSoft }]}>
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {/* Inline Row Actions */}
              <View style={[styles.sectionCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
                <Pressable
                  style={styles.collapseHeader}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setRowActionsOpen((v) => !v);
                  }}
                >
                  <View style={styles.collapseTitleRow}>
                    <IconZap size={14} color={theme.accent} />
                    <Text style={[styles.sectionCardTitle, { color: theme.text }]}>
                      Inline Row Actions ({rowActions.length})
                    </Text>
                  </View>
                  <View style={{ transform: [{ rotate: rowActionsOpen ? "180deg" : "0deg" }] }}>
                    <IconChevronDown size={15} color={theme.textMuted} />
                  </View>
                </Pressable>
                {rowActionsOpen && (
                  <View style={{ gap: 8, marginTop: 8 }}>
                    {manualRowAutomations.length === 0 ? (
                      <Text style={[styles.helperText, { color: theme.textMuted }]}>
                        No manual automations found in this workspace.
                      </Text>
                    ) : (
                      <View style={styles.chipWrap}>
                        {manualRowAutomations.map((a) => {
                          const active = rowActions.includes(a.id);
                          return (
                            <Pressable
                              key={a.id}
                              style={[
                                styles.viewChip,
                                {
                                  backgroundColor: active ? theme.accentBg : theme.bgInput,
                                  borderColor: active ? theme.accentBorder : theme.border,
                                },
                              ]}
                              onPress={() => toggleRowAction(a.id)}
                            >
                              {active ? (
                                <IconCheck size={12} color={theme.accent} strokeWidth={2.4} />
                              ) : (
                                <IconPlus size={12} color={theme.textDim} />
                              )}
                              <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                                {a.name}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    )}
                  </View>
                )}
              </View>

              {/* Collection-Level Permissions */}
              <View style={[styles.sectionCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
                <Pressable
                  style={styles.collapseHeader}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setPermsOpen((v) => !v);
                  }}
                >
                  <View style={styles.collapseTitleRow}>
                    <IconLock size={14} color={permMode === "custom" ? theme.accent : theme.textMuted} />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.sectionCardTitle, { color: theme.text }]}>
                        Permissions ({permMode === "custom" ? "Custom" : "Inherit"})
                      </Text>
                      <Text style={[styles.helperText, { color: theme.textMuted }]} numberOfLines={1}>
                        {permMode === "custom"
                          ? "Overrides page policy for this collection"
                          : inheritedPolicy.sourceNode
                            ? `Inheriting from ${inheritedPolicy.sourceNode.title}`
                            : "Default (editors & owners)"}
                      </Text>
                    </View>
                  </View>
                  <View style={{ transform: [{ rotate: permsOpen ? "180deg" : "0deg" }] }}>
                    <IconChevronDown size={15} color={theme.textMuted} />
                  </View>
                </Pressable>

                {permsOpen && (
                  <View style={{ gap: 10, marginTop: 10 }}>
                    {!isVaultOwner && (
                      <Text style={[styles.helperText, { color: theme.textMuted }]}>
                        Only vault owners can change collection permissions.
                      </Text>
                    )}
                    <View
                      style={[
                        styles.segRow,
                        {
                          backgroundColor: theme.bgInput,
                          borderColor: theme.border,
                          opacity: isVaultOwner ? 1 : 0.6,
                        },
                      ]}
                    >
                      {(
                        [
                          { value: "inherit", label: "Inherit Page Policy" },
                          { value: "custom", label: "Custom Override" },
                        ] as const
                      ).map((pm) => {
                        const active = permMode === pm.value;
                        return (
                          <Pressable
                            key={pm.value}
                            disabled={!isVaultOwner}
                            style={[
                              styles.segBtn,
                              active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                            ]}
                            onPress={() => {
                              if (!isVaultOwner) return;
                              void Haptics.selectionAsync();
                              setPermMode(pm.value);
                            }}
                          >
                            <Text style={[styles.segBtnText, { color: active ? theme.accent : theme.textSoft }]}>
                              {pm.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    {permMode === "custom" && (
                      <>
                        <View style={styles.fieldGroup}>
                          <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Who Can Create Items</Text>
                          <View
                            style={[
                              styles.segRow,
                              {
                                backgroundColor: theme.bgInput,
                                borderColor: theme.border,
                                opacity: isVaultOwner ? 1 : 0.6,
                              },
                            ]}
                          >
                            {PERM_LEVEL_OPTIONS.map((opt) => {
                              const active = permCreate === opt.value;
                              return (
                                <Pressable
                                  key={opt.value}
                                  disabled={!isVaultOwner}
                                  style={[
                                    styles.segBtn,
                                    active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                                  ]}
                                  onPress={() => {
                                    if (!isVaultOwner) return;
                                    setPermCreate(opt.value);
                                  }}
                                >
                                  <Text style={[styles.segBtnTextSmall, { color: active ? theme.accent : theme.textSoft }]}>
                                    {opt.label}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        </View>

                        <View style={styles.fieldGroup}>
                          <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Who Can Edit & Delete</Text>
                          <View
                            style={[
                              styles.segRow,
                              {
                                backgroundColor: theme.bgInput,
                                borderColor: theme.border,
                                opacity: isVaultOwner ? 1 : 0.6,
                              },
                            ]}
                          >
                            {PERM_LEVEL_OPTIONS.map((opt) => {
                              const active = permEdit === opt.value;
                              return (
                                <Pressable
                                  key={opt.value}
                                  disabled={!isVaultOwner}
                                  style={[
                                    styles.segBtn,
                                    active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                                  ]}
                                  onPress={() => {
                                    if (!isVaultOwner) return;
                                    setPermEdit(opt.value);
                                  }}
                                >
                                  <Text style={[styles.segBtnTextSmall, { color: active ? theme.accent : theme.textSoft }]}>
                                    {opt.label}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        </View>

                        <View style={styles.fieldGroup}>
                          <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Row Owner Field</Text>
                          <TextInput
                            style={[
                              styles.textInput,
                              {
                                backgroundColor: theme.bgInput,
                                borderColor: theme.borderStrong,
                                color: theme.text,
                                opacity: isVaultOwner ? 1 : 0.6,
                              },
                            ]}
                            editable={isVaultOwner}
                            value={ownerField}
                            onChangeText={setOwnerField}
                            placeholder="e.g. Owner, Assignee, Employee"
                            placeholderTextColor={theme.textDim}
                            keyboardAppearance={theme.mode}
                          />
                        </View>

                        <View style={styles.twoColRow}>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Lock Field</Text>
                            <TextInput
                              style={[
                                styles.textInput,
                                {
                                  backgroundColor: theme.bgInput,
                                  borderColor: theme.borderStrong,
                                  color: theme.text,
                                  opacity: isVaultOwner ? 1 : 0.6,
                                },
                              ]}
                              editable={isVaultOwner}
                              value={lockField}
                              onChangeText={setLockField}
                              placeholder="e.g. status"
                              placeholderTextColor={theme.textDim}
                              keyboardAppearance={theme.mode}
                            />
                          </View>
                          <View style={{ flex: 1 }}>
                            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Lock Values</Text>
                            <TextInput
                              style={[
                                styles.textInput,
                                {
                                  backgroundColor: theme.bgInput,
                                  borderColor: theme.borderStrong,
                                  color: theme.text,
                                  opacity: isVaultOwner ? 1 : 0.6,
                                },
                              ]}
                              editable={isVaultOwner && lockField.trim().length > 0}
                              value={lockValues}
                              onChangeText={setLockValues}
                              placeholder="Approved, Closed"
                              placeholderTextColor={theme.textDim}
                              keyboardAppearance={theme.mode}
                            />
                          </View>
                        </View>

                        {lockField.trim().length > 0 && (
                          <View style={styles.fieldGroup}>
                            <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Lock Scope</Text>
                            <View
                              style={[
                                styles.segRow,
                                {
                                  backgroundColor: theme.bgInput,
                                  borderColor: theme.border,
                                  opacity: isVaultOwner ? 1 : 0.6,
                                },
                              ]}
                            >
                              {(
                                [
                                  { value: "non_owners", label: "Non-Owners" },
                                  { value: "all", label: "Everyone" },
                                ] as const
                              ).map((ls) => {
                                const active = lockScope === ls.value;
                                return (
                                  <Pressable
                                    key={ls.value}
                                    disabled={!isVaultOwner}
                                    style={[
                                      styles.segBtn,
                                      active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                                    ]}
                                    onPress={() => {
                                      if (!isVaultOwner) return;
                                      setLockScope(ls.value);
                                    }}
                                  >
                                    <Text style={[styles.segBtnText, { color: active ? theme.accent : theme.textSoft }]}>
                                      {ls.label}
                                    </Text>
                                  </Pressable>
                                );
                              })}
                            </View>
                          </View>
                        )}
                      </>
                    )}
                  </View>
                )}
              </View>
            </>
          )}

          {/* ---- BUTTON SETTINGS ---- */}
          {kind === "button" && (
            <>
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>When Pressed</Text>
                <View style={styles.chipWrap}>
                  {(
                    [
                      { value: "create", label: "Create Page" },
                      { value: "automation", label: "Run Automation" },
                      { value: "open", label: "Open Page" },
                      { value: "daily", label: "Daily Note" },
                      { value: "report", label: "Run Report" },
                    ] as const
                  ).map((act) => {
                    const active = btnAction === act.value;
                    return (
                      <Pressable
                        key={act.value}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => setBtnAction(act.value)}
                      >
                        <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                          {act.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {btnAction === "create" && models.length > 0 && (
                <View style={styles.fieldGroup}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Model</Text>
                  <View style={styles.chipWrap}>
                    <Pressable
                      style={[
                        styles.chip,
                        {
                          backgroundColor: selectedModels.length === 0 ? theme.accentBg : theme.bgInput,
                          borderColor: selectedModels.length === 0 ? theme.accentBorder : theme.border,
                        },
                      ]}
                      onPress={() => setSelectedModels([])}
                    >
                      <Text style={[styles.chipText, { color: selectedModels.length === 0 ? theme.accent : theme.textSoft }]}>
                        None
                      </Text>
                    </Pressable>
                    {models.map((m) => {
                      const active = selectedModels[0] === m.name;
                      return (
                        <Pressable
                          key={m.id}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accentBorder : theme.border,
                            },
                          ]}
                          onPress={() => setSelectedModels([m.name])}
                        >
                          <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                            {m.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}

              {btnAction === "automation" && (
                <View style={styles.fieldGroup}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Automation</Text>
                  <View style={styles.chipWrap}>
                    {resolvedAutomations.map((a) => {
                      const active = btnAutoId === String(a.id);
                      return (
                        <Pressable
                          key={a.id}
                          style={[
                            styles.viewChip,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accentBorder : theme.border,
                            },
                          ]}
                          onPress={() => setBtnAutoId(String(a.id))}
                        >
                          <IconZap size={12} color={active ? theme.accent : theme.textSoft} />
                          <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                            {a.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}

              {btnAction === "report" && (
                <View style={styles.fieldGroup}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Report</Text>
                  <View style={styles.chipWrap}>
                    {resolvedReports.map((r) => {
                      const active = btnReportId === String(r.id);
                      return (
                        <Pressable
                          key={r.id}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accentBorder : theme.border,
                            },
                          ]}
                          onPress={() => setBtnReportId(String(r.id))}
                        >
                          <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                            {r.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}

              {btnAction === "open" && (
                <View style={styles.fieldGroup}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Target Page</Text>
                  <InlinePagePicker
                    allNodes={allNodes}
                    selectedIds={btnTargetPageId}
                    multi={false}
                    onChange={setBtnTargetPageId}
                  />
                </View>
              )}

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Style</Text>
                <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                  {(["default", "primary"] as const).map((st) => {
                    const active = btnStyle === st;
                    return (
                      <Pressable
                        key={st}
                        style={[
                          styles.segBtn,
                          active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                        ]}
                        onPress={() => setBtnStyle(st)}
                      >
                        <Text style={[styles.segBtnText, { color: active ? theme.accent : theme.textSoft }]}>
                          {st === "primary" ? "Primary" : "Default"}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </>
          )}

          {/* ---- PAGE TILE SETTINGS ---- */}
          {kind === "page" && (
            <>
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Target Page</Text>
                <InlinePagePicker
                  allNodes={allNodes}
                  selectedIds={tileNodeId}
                  multi={false}
                  excludeNodeId={block.container_id}
                  onChange={setTileNodeId}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Display Mode</Text>
                <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                  {(
                    [
                      { value: "link", label: "Link" },
                      { value: "card", label: "Card" },
                      { value: "seamless", label: "Seamless" },
                    ] as const
                  ).map((d) => {
                    const active = tileDisplay === d.value;
                    return (
                      <Pressable
                        key={d.value}
                        style={[
                          styles.segBtn,
                          active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                        ]}
                        onPress={() => setTileDisplay(d.value)}
                      >
                        <Text style={[styles.segBtnText, { color: active ? theme.accent : theme.textSoft }]}>
                          {d.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </>
          )}

          {/* ---- KPI METRIC SETTINGS ---- */}
          {kind === "metric" && (
            <>
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Aggregation</Text>
                <View style={styles.chipWrap}>
                  {METRIC_AGGS.map((a) => {
                    const active = widgetMetric === a.value;
                    return (
                      <Pressable
                        key={a.value}
                        style={[
                          styles.chip,
                          {
                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => setWidgetMetric(a.value)}
                      >
                        <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                          {a.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {widgetMetric !== "count" && (
                <View style={styles.fieldGroup}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Property Field</Text>
                  <TextInput
                    style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                    value={widgetField}
                    onChangeText={setWidgetField}
                    placeholder="e.g. amount, hours, status"
                    placeholderTextColor={theme.textDim}
                    autoCapitalize="none"
                    keyboardAppearance={theme.mode}
                  />
                </View>
              )}

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Collection Tag Scope</Text>
                {collectionSources.length > 0 && (
                  <View style={[styles.chipWrap, { marginBottom: 4 }]}>
                    <Pressable
                      style={[
                        styles.chip,
                        {
                          backgroundColor: !widgetColTag ? theme.accentBg : theme.bgInput,
                          borderColor: !widgetColTag ? theme.accentBorder : theme.border,
                        },
                      ]}
                      onPress={() => setWidgetColTag("")}
                    >
                      <Text style={[styles.chipText, { color: !widgetColTag ? theme.accent : theme.textSoft }]}>
                        All
                      </Text>
                    </Pressable>
                    {collectionSources.map((src) => {
                      const active = widgetColTag === src.tag;
                      return (
                        <Pressable
                          key={src.tag}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accentBorder : theme.border,
                            },
                          ]}
                          onPress={() => setWidgetColTag(src.tag)}
                        >
                          <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                            {src.title}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
                <TextInput
                  style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                  value={widgetColTag}
                  onChangeText={setWidgetColTag}
                  placeholder="Optional collection_tag"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  keyboardAppearance={theme.mode}
                />
              </View>

              {models.length > 0 && (
                <View style={styles.fieldGroup}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Model Scope</Text>
                  <View style={styles.chipWrap}>
                    <Pressable
                      style={[
                        styles.chip,
                        {
                          backgroundColor: !widgetModel ? theme.accentBg : theme.bgInput,
                          borderColor: !widgetModel ? theme.accentBorder : theme.border,
                        },
                      ]}
                      onPress={() => setWidgetModel("")}
                    >
                      <Text style={[styles.chipText, { color: !widgetModel ? theme.accent : theme.textSoft }]}>
                        Any
                      </Text>
                    </Pressable>
                    {models.map((m) => {
                      const active = widgetModel === m.name;
                      return (
                        <Pressable
                          key={m.id}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accentBorder : theme.border,
                            },
                          ]}
                          onPress={() => setWidgetModel(m.name)}
                        >
                          <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                            {m.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}

              {/* Structured Filter */}
              <View style={[styles.sectionCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
                <Text style={[styles.sectionCardTitle, { color: theme.text }]}>Filter (Optional)</Text>
                <TextInput
                  style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                  value={widgetFilterField}
                  onChangeText={setWidgetFilterField}
                  placeholder="Filter field (e.g. status, priority)"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  keyboardAppearance={theme.mode}
                />
                {widgetFilterField.trim().length > 0 && (
                  <>
                    <View style={styles.chipWrap}>
                      {WIDGET_FILTER_OPS.map((op) => {
                        const active = widgetFilterOp === op.value;
                        return (
                          <Pressable
                            key={op.value}
                            style={[
                              styles.chip,
                              {
                                backgroundColor: active ? theme.accentBg : theme.bgInput,
                                borderColor: active ? theme.accentBorder : theme.border,
                              },
                            ]}
                            onPress={() => setWidgetFilterOp(op.value)}
                          >
                            <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                              {op.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                    <TextInput
                      style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                      value={widgetFilterValue}
                      onChangeText={setWidgetFilterValue}
                      placeholder="Filter value"
                      placeholderTextColor={theme.textDim}
                      keyboardAppearance={theme.mode}
                    />
                  </>
                )}
              </View>

              <View style={styles.twoColRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Prefix</Text>
                  <TextInput
                    style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                    value={widgetPrefix}
                    onChangeText={setWidgetPrefix}
                    placeholder="$"
                    placeholderTextColor={theme.textDim}
                    keyboardAppearance={theme.mode}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Suffix</Text>
                  <TextInput
                    style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                    value={widgetSuffix}
                    onChangeText={setWidgetSuffix}
                    placeholder="% / hrs"
                    placeholderTextColor={theme.textDim}
                    keyboardAppearance={theme.mode}
                  />
                </View>
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Subtitle</Text>
                <TextInput
                  style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                  value={widgetSubtitle}
                  onChangeText={setWidgetSubtitle}
                  placeholder="e.g. this sprint"
                  placeholderTextColor={theme.textDim}
                  keyboardAppearance={theme.mode}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Accent</Text>
                <View style={styles.chipWrap}>
                  {METRIC_ACCENTS.map((ac) => {
                    const active = widgetAccent === ac.value;
                    return (
                      <Pressable
                        key={ac.value}
                        style={[
                          styles.viewChip,
                          {
                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => setWidgetAccent(ac.value)}
                      >
                        <View style={[styles.accentDot, { backgroundColor: ac.dot }]} />
                        <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                          {ac.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </>
          )}

          {/* ---- SAVED QUERY SETTINGS ---- */}
          {kind === "query" && (
            <>
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Search Query</Text>
                <TextInput
                  style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                  value={widgetQuery}
                  onChangeText={setWidgetQuery}
                  placeholder="e.g. status:open #urgent"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  keyboardAppearance={theme.mode}
                />
              </View>

              {collectionSources.length > 0 && (
                <View style={styles.fieldGroup}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Collection Scope</Text>
                  <View style={styles.chipWrap}>
                    <Pressable
                      style={[
                        styles.chip,
                        {
                          backgroundColor: !widgetColTag ? theme.accentBg : theme.bgInput,
                          borderColor: !widgetColTag ? theme.accentBorder : theme.border,
                        },
                      ]}
                      onPress={() => setWidgetColTag("")}
                    >
                      <Text style={[styles.chipText, { color: !widgetColTag ? theme.accent : theme.textSoft }]}>
                        Entire Workspace
                      </Text>
                    </Pressable>
                    {collectionSources.map((src) => {
                      const active = widgetColTag === src.tag;
                      return (
                        <Pressable
                          key={src.tag}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accentBorder : theme.border,
                            },
                          ]}
                          onPress={() => setWidgetColTag(src.tag)}
                        >
                          <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                            {src.title}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}

              {models.length > 0 && (
                <View style={styles.fieldGroup}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Model Scope</Text>
                  <View style={styles.chipWrap}>
                    <Pressable
                      style={[
                        styles.chip,
                        {
                          backgroundColor: !widgetModel ? theme.accentBg : theme.bgInput,
                          borderColor: !widgetModel ? theme.accentBorder : theme.border,
                        },
                      ]}
                      onPress={() => setWidgetModel("")}
                    >
                      <Text style={[styles.chipText, { color: !widgetModel ? theme.accent : theme.textSoft }]}>
                        Any Model
                      </Text>
                    </Pressable>
                    {models.map((m) => {
                      const active = widgetModel === m.name;
                      return (
                        <Pressable
                          key={m.id}
                          style={[
                            styles.chip,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accentBorder : theme.border,
                            },
                          ]}
                          onPress={() => setWidgetModel(m.name)}
                        >
                          <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                            {m.name}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}

              <View style={styles.twoColRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Max Items</Text>
                  <TextInput
                    style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                    value={widgetLimit}
                    onChangeText={setWidgetLimit}
                    keyboardType="number-pad"
                    placeholder="8"
                    placeholderTextColor={theme.textDim}
                    keyboardAppearance={theme.mode}
                  />
                </View>
                <View style={{ flex: 1.5 }}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Sort By</Text>
                  <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                    {(
                      [
                        { value: "updated_desc", label: "Recent" },
                        { value: "title_asc", label: "A-Z" },
                        { value: "title_desc", label: "Z-A" },
                      ] as const
                    ).map((s) => {
                      const active = widgetSort === s.value;
                      return (
                        <Pressable
                          key={s.value}
                          style={[
                            styles.segBtn,
                            active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                          ]}
                          onPress={() => setWidgetSort(s.value)}
                        >
                          <Text style={[styles.segBtnText, { color: active ? theme.accent : theme.textSoft }]}>
                            {s.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </View>
            </>
          )}

          {/* ---- TASKS ROLLUP SETTINGS ---- */}
          {kind === "tasks" && (
            <>
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Task Scope</Text>
                <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                  {(
                    [
                      { value: "local", label: "This Page" },
                      { value: "subtree", label: "Subtree" },
                      { value: "global", label: "Workspace" },
                    ] as const
                  ).map((sc) => {
                    const active = tasksScope === sc.value;
                    return (
                      <Pressable
                        key={sc.value}
                        style={[
                          styles.segBtn,
                          active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setTasksScope(sc.value);
                        }}
                      >
                        <Text style={[styles.segBtnText, { color: active ? theme.accent : theme.textSoft }]}>
                          {sc.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Filter Query</Text>
                <TextInput
                  style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                  value={tasksQuery}
                  onChangeText={setTasksQuery}
                  placeholder="Optional filter (e.g. #urgent, @today)"
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                  keyboardAppearance={theme.mode}
                />
              </View>

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Max Tasks</Text>
                <TextInput
                  style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                  value={tasksLimit}
                  onChangeText={setTasksLimit}
                  keyboardType="number-pad"
                  keyboardAppearance={theme.mode}
                  placeholder="50"
                  placeholderTextColor={theme.textDim}
                />
              </View>

              <View style={[styles.sectionCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
                <View style={styles.switchRow}>
                  <Text style={[styles.switchLabel, { color: theme.text }]}>
                    Show completed tasks
                  </Text>
                  <Switch
                    value={tasksShowCompleted}
                    onValueChange={setTasksShowCompleted}
                    trackColor={{ false: theme.borderStrong, true: theme.accent }}
                  />
                </View>
              </View>
            </>
          )}

          {/* ---- QUICK FORM SETTINGS ---- */}
          {kind === "form" && (
            <>
              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Form Target</Text>
                <View style={[styles.segRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                  {(
                    [
                      { value: "collection", label: "Collection" },
                      { value: "automation", label: "Automation" },
                    ] as const
                  ).map((tk) => {
                    const active = formTargetKind === tk.value;
                    return (
                      <Pressable
                        key={tk.value}
                        style={[
                          styles.segBtn,
                          active && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setFormTargetKind(tk.value);
                        }}
                      >
                        <Text style={[styles.segBtnText, { color: active ? theme.accent : theme.textSoft }]}>
                          {tk.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {formTargetKind === "collection" ? (
                <>
                  {collectionSources.length > 0 && (
                    <View style={styles.fieldGroup}>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Target Collection</Text>
                      <View style={styles.chipWrap}>
                        {collectionSources.map((src) => {
                          const active = formColBlockId === String(src.blockId);
                          return (
                            <Pressable
                              key={src.blockId}
                              style={[
                                styles.chip,
                                {
                                  backgroundColor: active ? theme.accentBg : theme.bgInput,
                                  borderColor: active ? theme.accentBorder : theme.border,
                                },
                              ]}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                setFormColBlockId(active ? "" : String(src.blockId));
                              }}
                            >
                              <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                                {src.title}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  )}

                  {models.length > 0 && (
                    <View style={styles.fieldGroup}>
                      <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Target Model (Optional)</Text>
                      <View style={styles.chipWrap}>
                        <Pressable
                          style={[
                            styles.chip,
                            {
                              backgroundColor: !formModel ? theme.accentBg : theme.bgInput,
                              borderColor: !formModel ? theme.accentBorder : theme.border,
                            },
                          ]}
                          onPress={() => setFormModel("")}
                        >
                          <Text style={[styles.chipText, { color: !formModel ? theme.accent : theme.textSoft }]}>
                            From Collection
                          </Text>
                        </Pressable>
                        {models.map((m) => {
                          const active = formModel === m.name;
                          return (
                            <Pressable
                              key={m.id}
                              style={[
                                styles.chip,
                                {
                                  backgroundColor: active ? theme.accentBg : theme.bgInput,
                                  borderColor: active ? theme.accentBorder : theme.border,
                                },
                              ]}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                setFormModel(m.name);
                              }}
                            >
                              <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                                {m.name}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  )}

                  <View style={[styles.sectionCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
                    <View style={styles.switchRow}>
                      <Text style={[styles.switchLabel, { color: theme.text }]}>
                        Include notes body field
                      </Text>
                      <Switch
                        value={formIncludeBody}
                        onValueChange={setFormIncludeBody}
                        trackColor={{ false: theme.borderStrong, true: theme.accent }}
                      />
                    </View>
                  </View>
                </>
              ) : (
                <View style={styles.fieldGroup}>
                  <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Target Automation</Text>
                  <View style={styles.chipWrap}>
                    {resolvedAutomations.length === 0 ? (
                      <Text style={[styles.helperText, { color: theme.textMuted }]}>
                        No automations available in this workspace.
                      </Text>
                    ) : (
                      resolvedAutomations.map((auto) => {
                        const active = formAutoId === String(auto.id);
                        return (
                          <Pressable
                            key={auto.id}
                            style={[
                              styles.chip,
                              {
                                backgroundColor: active ? theme.accentBg : theme.bgInput,
                                borderColor: active ? theme.accentBorder : theme.border,
                              },
                            ]}
                            onPress={() => {
                              void Haptics.selectionAsync();
                              setFormAutoId(String(auto.id));
                            }}
                          >
                            <Text style={[styles.chipText, { color: active ? theme.accent : theme.textSoft }]}>
                              {auto.name}
                            </Text>
                          </Pressable>
                        );
                      })
                    )}
                  </View>
                </View>
              )}

              <View style={styles.fieldGroup}>
                <Text style={[styles.fieldLabel, { color: theme.textMuted }]}>Submit Button Label</Text>
                <TextInput
                  style={[styles.textInput, { backgroundColor: theme.bgInput, borderColor: theme.borderStrong, color: theme.text }]}
                  value={formSubmitLabel}
                  onChangeText={setFormSubmitLabel}
                  placeholder={formTargetKind === "automation" ? "Run" : "Submit"}
                  placeholderTextColor={theme.textDim}
                  keyboardAppearance={theme.mode}
                />
              </View>
            </>
          )}

          {/* Danger Zone: Delete Block */}
          <View style={[styles.dangerZone, { borderTopColor: theme.border }]}>
            <Pressable
              disabled={saving}
              style={({ pressed }) => [
                styles.deleteBtn,
                {
                  backgroundColor: theme.errBg,
                  borderColor: theme.err,
                  opacity: pressed || saving ? 0.72 : 1,
                },
              ]}
              onPress={confirmDelete}
            >
              <IconTrash size={15} color={theme.err} />
              <Text style={[styles.deleteBtnText, { color: theme.err }]}>Delete Block</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </BottomSheet>
  );
}

/* ---------------- Styles ---------------- */

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  primaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
  },
  primaryBtnText: {
    fontSize: 13,
    fontWeight: "600",
  },
  iconBtn: {
    padding: 4,
  },
  kindStripWrap: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingBottom: 10,
  },
  kindStripContent: {
    paddingHorizontal: 14,
    paddingTop: 10,
    gap: 8,
    flexDirection: "row",
  },
  kindChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
  },
  kindChipText: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  kindSubtitle: {
    fontSize: 12,
    paddingHorizontal: 16,
    marginTop: 7,
  },
  bodyScroll: {
    flex: 1,
  },
  bodyContent: {
    padding: 16,
    paddingBottom: 34,
  },
  sectionStack: {
    gap: 14,
  },
  fieldGroup: {
    gap: 6,
  },
  fieldLabel: {
    fontSize: 11.5,
    fontWeight: "600",
    textTransform: "uppercase",
    letterSpacing: 0.3,
  },
  helperText: {
    fontSize: 12,
    lineHeight: 17,
  },
  textInput: {
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 14,
  },
  segRow: {
    flexDirection: "row",
    borderRadius: 9,
    borderWidth: 1,
    padding: 2,
    gap: 2,
  },
  segBtn: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 8,
    paddingHorizontal: 4,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: "transparent",
  },
  segBtnText: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  segBtnTextSmall: {
    fontSize: 11,
    fontWeight: "600",
    textAlign: "center",
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  viewChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 12.5,
    fontWeight: "500",
  },
  accentDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  twoColRow: {
    flexDirection: "row",
    gap: 10,
    alignItems: "flex-end",
  },
  sectionCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  sectionCardTitle: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  collapseHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  collapseTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    flex: 1,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 2,
  },
  switchLabel: {
    fontSize: 13.5,
    fontWeight: "500",
  },
  pickerBox: {
    borderRadius: 10,
    borderWidth: 1,
    overflow: "hidden",
  },
  pickerSearchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerSearchInput: {
    flex: 1,
    fontSize: 13.5,
    padding: 0,
  },
  pickerScroll: {
    maxHeight: 190,
  },
  pickerItemRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerItemText: {
    flex: 1,
    fontSize: 13.5,
  },
  pickerItemId: {
    fontSize: 11,
  },
  pickerEmptyText: {
    fontSize: 12.5,
    textAlign: "center",
    paddingVertical: 16,
  },
  dangerZone: {
    marginTop: 8,
    paddingTop: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  deleteBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
  },
  deleteBtnText: {
    fontSize: 14,
    fontWeight: "600",
  },
});
