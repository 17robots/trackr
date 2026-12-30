import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { BottomSheet } from "./BottomSheet";
import { isNodeDone } from "./filterEval";
import {
  IconCheckSquare,
  IconFileText,
  IconFilter,
  IconPlus,
  IconRestore,
  IconSearch,
  IconSquare,
  IconTag,
  IconX,
} from "./Icons";
import { resolveEffectiveNodeBody } from "./nodeBodyStore";
import { useTheme } from "./theme";
import {
  extractIsoDate,
  isTrashedNode,
  shiftIsoDate,
  todayIso,
  type PropValue,
  type TrackrNode,
} from "./types";

export interface OpenTaskItem {
  key: string;
  kind: "checkbox" | "node";
  node: TrackrNode;
  lineIdx?: number;
  text: string;
  dueIso: string;
  priority: "urgent" | "high" | "medium" | "low" | "";
  tags: string[];
  completed?: boolean;
}

export interface OpenTasksModalProps {
  visible: boolean;
  nodes: TrackrNode[];
  onClose: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onToggleCheckboxTask: (node: TrackrNode, lineIdx: number) => void;
  onCompleteNodeTask: (node: TrackrNode) => void;
  onReopenNodeTask?: (node: TrackrNode, restoreProps?: Record<string, PropValue>) => void;
  onQuickAddTask?: (text: string) => Promise<void> | void;
  quickAddTargetLabel?: string;
  isViewer?: boolean;
}

type TaskStatusView = "open" | "completed";
type DateFilter = "all" | "today" | "overdue" | "week";
type PriorityFilter = "all" | "urgent" | "high" | "medium" | "low";

const PRIORITY_LABELS: Record<Exclude<PriorityFilter, "all">, string> = {
  urgent: "Urgent",
  high: "High",
  medium: "Medium",
  low: "Low",
};

const VISIBLE_TAG_CAP = 6;
const UNDO_TIMEOUT_MS = 4000;

interface UndoCompleteEntry {
  item: OpenTaskItem;
  restoreProps?: Record<string, PropValue>;
}

function extractPriority(text: string, propVal?: unknown): OpenTaskItem["priority"] {
  const raw = String(propVal ?? "").toLowerCase().trim();
  if (raw === "urgent" || raw === "p0" || raw === "critical") return "urgent";
  if (raw === "high" || raw === "p1") return "high";
  if (raw === "medium" || raw === "med" || raw === "p2") return "medium";
  if (raw === "low" || raw === "p3") return "low";
  const m = text.match(/!(urgent|high|medium|low)\b/i);
  if (m) return m[1].toLowerCase() as OpenTaskItem["priority"];
  return "";
}

function extractTaskDueIso(text: string, props?: Record<string, unknown>): string {
  const propCandidates = ["Due", "due", "Due Date", "due_date", "Date", "date"];
  if (props) {
    for (const k of propCandidates) {
      const v = props[k];
      if (typeof v === "string") {
        const iso = extractIsoDate(v);
        if (iso) return iso;
      }
    }
  }
  const inline = text.match(/(?:@due\(|📅\s*|due:\s*)?(\d{4}-\d{2}-\d{2})\)?/i);
  return inline ? inline[1] : "";
}

function extractTagsFromTask(text: string, props?: Record<string, unknown>): string[] {
  const out = new Set<string>();
  const re = /(?:^|\s)#([a-zA-Z0-9_/-]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.add(m[1].toLowerCase());
  }
  const pTags = props?.Tags ?? props?.tags;
  if (Array.isArray(pTags)) {
    for (const t of pTags) {
      const s = String(t).replace(/^#/, "").trim().toLowerCase();
      if (s) out.add(s);
    }
  } else if (typeof pTags === "string") {
    for (const t of pTags.split(",")) {
      const s = t.replace(/^#/, "").trim().toLowerCase();
      if (s) out.add(s);
    }
  }
  return Array.from(out);
}

function isTaskNode(node: TrackrNode): boolean {
  if (isTrashedNode(node)) return false;
  if (node.models?.some((m) => m.toLowerCase() === "task" || m.toLowerCase() === "todo")) {
    return true;
  }
  if (node.props && ("Done" in node.props || "done" in node.props)) {
    return true;
  }
  return false;
}

function captureNodeRestoreProps(node: TrackrNode): Record<string, PropValue> {
  const p = node.props ?? {};
  if ("Done" in p) return { Done: (p.Done as PropValue) ?? false };
  if ("done" in p) return { done: (p.done as PropValue) ?? false };
  if ("Status" in p) return { Status: (p.Status as PropValue) ?? "Todo" };
  if ("status" in p) return { status: (p.status as PropValue) ?? "Todo" };
  return { Done: false };
}

export function collectOpenTasks(nodes: TrackrNode[]): OpenTaskItem[] {
  const items: OpenTaskItem[] = [];
  for (const node of nodes) {
    if (isTrashedNode(node)) continue;
    // 1. Task-typed collection nodes
    if (isTaskNode(node) && !isNodeDone(node)) {
      const title = (node.title || "Untitled task").trim();
      items.push({
        key: `node-${node.id}`,
        kind: "node",
        node,
        text: title,
        dueIso: extractTaskDueIso(title, node.props),
        priority: extractPriority(title, node.props?.Priority ?? node.props?.priority),
        tags: extractTagsFromTask(title, node.props),
        completed: false,
      });
    }
    // 2. Unchecked markdown checkboxes inside page bodies
    const body = resolveEffectiveNodeBody(node);
    if (body) {
      const lines = body.replace(/\r\n/g, "\n").split("\n");
      let inFence = false;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\s*(`{3,}|~{3,})/.test(line)) {
          inFence = !inFence;
          continue;
        }
        if (inFence) continue;
        const m = line.match(/^\s*[-*+]\s+\[\s\]\s+(.+)$/);
        if (m) {
          const text = m[1].trim();
          if (!text) continue;
          items.push({
            key: `cb-${node.id}-${i}`,
            kind: "checkbox",
            node,
            lineIdx: i,
            text,
            dueIso: extractTaskDueIso(text, node.props),
            priority: extractPriority(text),
            tags: extractTagsFromTask(text),
            completed: false,
          });
        }
      }
    }
  }
  const prioRank: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3, "": 4 };
  items.sort((a, b) => {
    if (a.dueIso && b.dueIso && a.dueIso !== b.dueIso) return a.dueIso.localeCompare(b.dueIso);
    if (a.dueIso && !b.dueIso) return -1;
    if (!a.dueIso && b.dueIso) return 1;
    const pa = prioRank[a.priority] ?? 4;
    const pb = prioRank[b.priority] ?? 4;
    if (pa !== pb) return pa - pb;
    return (b.node.updated_at || "").localeCompare(a.node.updated_at || "");
  });
  return items;
}

export function collectCompletedTasks(nodes: TrackrNode[]): OpenTaskItem[] {
  const items: OpenTaskItem[] = [];
  for (const node of nodes) {
    if (isTrashedNode(node)) continue;
    // 1. Completed Task-typed collection nodes
    if (isTaskNode(node) && isNodeDone(node)) {
      const title = (node.title || "Untitled task").trim();
      items.push({
        key: `node-done-${node.id}`,
        kind: "node",
        node,
        text: title,
        dueIso: extractTaskDueIso(title, node.props),
        priority: extractPriority(title, node.props?.Priority ?? node.props?.priority),
        tags: extractTagsFromTask(title, node.props),
        completed: true,
      });
    }
    // 2. Checked markdown checkboxes inside page bodies
    const body = resolveEffectiveNodeBody(node);
    if (body) {
      const lines = body.replace(/\r\n/g, "\n").split("\n");
      let inFence = false;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (/^\s*(`{3,}|~{3,})/.test(line)) {
          inFence = !inFence;
          continue;
        }
        if (inFence) continue;
        const m = line.match(/^\s*[-*+]\s+\[[xX]\]\s+(.+)$/);
        if (m) {
          const text = m[1].trim();
          if (!text) continue;
          items.push({
            key: `cb-done-${node.id}-${i}`,
            kind: "checkbox",
            node,
            lineIdx: i,
            text,
            dueIso: extractTaskDueIso(text, node.props),
            priority: extractPriority(text),
            tags: extractTagsFromTask(text),
            completed: true,
          });
        }
      }
    }
  }
  items.sort((a, b) => (b.node.updated_at || "").localeCompare(a.node.updated_at || ""));
  return items;
}

export function OpenTasksModal({
  visible,
  nodes,
  onClose,
  onOpenNode,
  onToggleCheckboxTask,
  onCompleteNodeTask,
  onReopenNodeTask,
  onQuickAddTask,
  quickAddTargetLabel,
  isViewer = false,
}: OpenTasksModalProps) {
  const { theme } = useTheme();
  const [statusView, setStatusView] = useState<TaskStatusView>("open");
  const [query, setQuery] = useState("");
  const [dateFilter, setDateFilter] = useState<DateFilter>("all");
  const [prioFilter, setPrioFilter] = useState<PriorityFilter>("all");
  const [tagFilter, setTagFilter] = useState<string>("");
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const [showAllTags, setShowAllTags] = useState(false);
  const [quickTaskText, setQuickTaskText] = useState("");
  const [addingTask, setAddingTask] = useState(false);
  const [undoEntry, setUndoEntry] = useState<UndoCompleteEntry | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearUndoTimer = () => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
  };

  useEffect(() => {
    if (!visible) {
      clearUndoTimer();
      setUndoEntry(null);
      setQuickTaskText("");
      setAddingTask(false);
    }
    return () => clearUndoTimer();
  }, [visible]);

  const today = useMemo(() => todayIso(), [visible]);
  const weekEnd = useMemo(() => shiftIsoDate(today, 7), [today]);

  const openTasks = useMemo(() => (visible ? collectOpenTasks(nodes) : []), [visible, nodes]);
  const completedTasks = useMemo(
    () => (visible ? collectCompletedTasks(nodes) : []),
    [visible, nodes],
  );
  const activePool = statusView === "open" ? openTasks : completedTasks;

  const topTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of activePool) {
      for (const tag of t.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([tag]) => tag);
  }, [activePool]);

  const counts = useMemo(() => {
    let overdue = 0;
    let dueToday = 0;
    let week = 0;
    for (const t of openTasks) {
      if (!t.dueIso) continue;
      if (t.dueIso < today) overdue += 1;
      if (t.dueIso === today) dueToday += 1;
      if (t.dueIso >= today && t.dueIso <= weekEnd) week += 1;
    }
    return { overdue, dueToday, week };
  }, [openTasks, today, weekEnd]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return activePool.filter((t) => {
      if (statusView === "open") {
        if (dateFilter === "today" && t.dueIso !== today) return false;
        if (dateFilter === "overdue" && !(t.dueIso && t.dueIso < today)) return false;
        if (dateFilter === "week" && !(t.dueIso && t.dueIso >= today && t.dueIso <= weekEnd)) return false;
      }
      if (prioFilter !== "all" && t.priority !== prioFilter) return false;
      if (tagFilter && !t.tags.includes(tagFilter)) return false;
      if (q) {
        const hay = `${t.text} ${t.node.title || ""} ${t.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [activePool, statusView, dateFilter, prioFilter, tagFilter, query, today, weekEnd]);

  const extraFilterCount = (prioFilter !== "all" ? 1 : 0) + (tagFilter ? 1 : 0);
  const visibleTags = showAllTags ? topTags : topTags.slice(0, VISIBLE_TAG_CAP);
  const hiddenTagCount = Math.max(0, topTags.length - visibleTags.length);

  const prioColor = (p: OpenTaskItem["priority"]): string => {
    if (p === "urgent") return theme.err;
    if (p === "high") return theme.warn;
    if (p === "medium") return theme.accent;
    return theme.textMuted;
  };

  const handleToggleItem = (item: OpenTaskItem) => {
    if (isViewer) return;
    if (item.completed) {
      void Haptics.selectionAsync();
      if (item.kind === "checkbox" && typeof item.lineIdx === "number") {
        onToggleCheckboxTask(item.node, item.lineIdx);
      } else {
        onReopenNodeTask?.(item.node);
      }
      return;
    }

    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const restoreProps = item.kind === "node" ? captureNodeRestoreProps(item.node) : undefined;
    if (item.kind === "checkbox" && typeof item.lineIdx === "number") {
      onToggleCheckboxTask(item.node, item.lineIdx);
    } else {
      onCompleteNodeTask(item.node);
    }

    clearUndoTimer();
    setUndoEntry({ item, restoreProps });
    undoTimerRef.current = setTimeout(() => {
      undoTimerRef.current = null;
      setUndoEntry(null);
    }, UNDO_TIMEOUT_MS);
  };

  const handleUndoComplete = () => {
    if (!undoEntry) return;
    const entry = undoEntry;
    clearUndoTimer();
    setUndoEntry(null);
    void Haptics.selectionAsync();
    if (entry.item.kind === "checkbox" && typeof entry.item.lineIdx === "number") {
      onToggleCheckboxTask(entry.item.node, entry.item.lineIdx);
    } else {
      onReopenNodeTask?.(entry.item.node, entry.restoreProps);
    }
  };

  const handleQuickAdd = async () => {
    const clean = quickTaskText.trim();
    if (!clean || !onQuickAddTask || addingTask || isViewer) return;
    setAddingTask(true);
    try {
      await onQuickAddTask(clean);
      setQuickTaskText("");
      if (statusView !== "open") setStatusView("open");
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } finally {
      setAddingTask(false);
    }
  };

  const sheetTitle =
    statusView === "open"
      ? `Tasks (${filtered.length})`
      : `Completed Tasks (${filtered.length})`;

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={sheetTitle}
      heightFraction={0.86}
      headerRight={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close Tasks"
          onPress={onClose}
          hitSlop={10}
        >
          <Text style={{ fontSize: 14.5, fontWeight: "600", color: theme.accent }}>Done</Text>
        </Pressable>
      }
    >
      {/* Quick-add task bar */}
      {!isViewer && onQuickAddTask ? (
        <View style={[styles.quickAddRow, { borderBottomColor: theme.border, backgroundColor: theme.surface }]}>
          <View style={[styles.quickAddBox, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
            <IconPlus size={15} color={theme.accent} />
            <TextInput
              value={quickTaskText}
              onChangeText={setQuickTaskText}
              placeholder={
                quickAddTargetLabel
                  ? `Quick add task to ${quickAddTargetLabel}…`
                  : "Quick add a new task…"
              }
              placeholderTextColor={theme.textDim}
              keyboardAppearance={theme.mode}
              accessibilityLabel="Quick add task"
              style={[styles.searchInput, { color: theme.text }]}
              returnKeyType="done"
              onSubmitEditing={() => void handleQuickAdd()}
              editable={!addingTask}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Add task"
              disabled={addingTask || !quickTaskText.trim()}
              onPress={() => void handleQuickAdd()}
              style={[
                styles.quickAddBtn,
                {
                  backgroundColor: quickTaskText.trim() ? theme.accent : theme.pillBg,
                  opacity: addingTask ? 0.6 : 1,
                },
              ]}
            >
              {addingTask ? (
                <ActivityIndicator size="small" color={theme.accentText} />
              ) : (
                <Text
                  style={{
                    fontSize: 12.5,
                    fontWeight: "600",
                    color: quickTaskText.trim() ? theme.accentText : theme.textMuted,
                  }}
                >
                  Add
                </Text>
              )}
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Open / Completed segmented toggle + Search */}
      <View style={[styles.searchRow, { borderBottomColor: theme.border }]}>
        <View style={[styles.statusSegmented, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
          {(
            [
              { id: "open", label: `Open (${openTasks.length})` },
              { id: "completed", label: `Completed (${completedTasks.length})` },
            ] as const
          ).map((seg) => {
            const active = statusView === seg.id;
            return (
              <Pressable
                key={seg.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setStatusView(seg.id);
                }}
                style={[
                  styles.statusSegBtn,
                  active && { backgroundColor: theme.accent },
                ]}
              >
                <Text
                  style={[
                    styles.statusSegTxt,
                    { color: active ? theme.accentText : theme.textSoft },
                  ]}
                >
                  {seg.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <View style={[styles.searchBox, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
          <IconSearch size={15} color={theme.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Search tasks, pages, or tags…"
            placeholderTextColor={theme.textDim}
            keyboardAppearance={theme.mode}
            accessibilityLabel="Filter tasks"
            style={[styles.searchInput, { color: theme.text }]}
            returnKeyType="search"
          />
          {query.length > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              onPress={() => setQuery("")}
              hitSlop={8}
            >
              <IconX size={14} color={theme.textMuted} />
            </Pressable>
          )}
        </View>
      </View>

      {/* Plain-English filter bar (grouped & capped) */}
      <View style={[styles.filtersWrap, { borderBottomColor: theme.border }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          {statusView === "open" &&
            (
              [
                { id: "all", label: `All (${openTasks.length})` },
                { id: "today", label: `Today${counts.dueToday ? ` (${counts.dueToday})` : ""}` },
                { id: "overdue", label: `Overdue${counts.overdue ? ` (${counts.overdue})` : ""}` },
                { id: "week", label: `This Week${counts.week ? ` (${counts.week})` : ""}` },
              ] as const
            ).map((c) => {
              const active = dateFilter === c.id;
              return (
                <Pressable
                  key={c.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setDateFilter(c.id);
                  }}
                  style={[
                    styles.chip,
                    {
                      backgroundColor: active ? theme.accentBg : theme.pillBg,
                      borderColor: active ? theme.accentBorder : "transparent",
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.chipTxt,
                      {
                        color: active
                          ? theme.accent
                          : c.id === "overdue" && counts.overdue > 0
                            ? theme.err
                            : theme.textSoft,
                      },
                    ]}
                  >
                    {c.label}
                  </Text>
                </Pressable>
              );
            })}

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: filtersExpanded }}
            accessibilityLabel="Toggle priority and tag filters"
            onPress={() => {
              void Haptics.selectionAsync();
              setFiltersExpanded((prev) => !prev);
            }}
            style={[
              styles.chip,
              styles.chipRowInner,
              {
                backgroundColor: filtersExpanded || extraFilterCount > 0 ? theme.accentBg : theme.pillBg,
                borderColor: filtersExpanded || extraFilterCount > 0 ? theme.accentBorder : "transparent",
              },
            ]}
          >
            <IconFilter
              size={12}
              color={filtersExpanded || extraFilterCount > 0 ? theme.accent : theme.textSoft}
            />
            <Text
              style={[
                styles.chipTxt,
                { color: filtersExpanded || extraFilterCount > 0 ? theme.accent : theme.textSoft },
              ]}
            >
              {extraFilterCount > 0 ? `Priority & Tags (${extraFilterCount})` : "Priority & Tags"}
            </Text>
          </Pressable>

          {prioFilter !== "all" && !filtersExpanded ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Clear priority filter ${PRIORITY_LABELS[prioFilter]}`}
              onPress={() => setPrioFilter("all")}
              style={[
                styles.chip,
                styles.chipRowInner,
                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
              ]}
            >
              <Text style={[styles.chipTxt, { color: theme.accent }]}>
                {PRIORITY_LABELS[prioFilter]}
              </Text>
              <IconX size={11} color={theme.accent} />
            </Pressable>
          ) : null}

          {tagFilter && !filtersExpanded ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Clear tag filter ${tagFilter}`}
              onPress={() => setTagFilter("")}
              style={[
                styles.chip,
                styles.chipRowInner,
                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
              ]}
            >
              <IconTag size={11} color={theme.accent} />
              <Text style={[styles.chipTxt, { color: theme.accent }]}>{tagFilter}</Text>
              <IconX size={11} color={theme.accent} />
            </Pressable>
          ) : null}
        </ScrollView>

        {filtersExpanded ? (
          <View style={[styles.expandedFilters, { borderTopColor: theme.rowSep, backgroundColor: theme.surface }]}>
            <View style={styles.filterGroup}>
              <Text style={[styles.filterGroupLabel, { color: theme.textMuted }]}>PRIORITY</Text>
              <View style={styles.wrapChips}>
                {(["urgent", "high", "medium", "low"] as const).map((p) => {
                  const active = prioFilter === p;
                  return (
                    <Pressable
                      key={p}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setPrioFilter(active ? "all" : p);
                      }}
                      style={[
                        styles.chip,
                        {
                          backgroundColor: active ? theme.accentBg : theme.pillBg,
                          borderColor: active ? theme.accentBorder : "transparent",
                        },
                      ]}
                    >
                      <Text style={[styles.chipTxt, { color: active ? theme.accent : prioColor(p) }]}>
                        {PRIORITY_LABELS[p]}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {topTags.length > 0 ? (
              <View style={styles.filterGroup}>
                <Text style={[styles.filterGroupLabel, { color: theme.textMuted }]}>TAGS</Text>
                <View style={styles.wrapChips}>
                  {visibleTags.map((tag) => {
                    const active = tagFilter === tag;
                    return (
                      <Pressable
                        key={tag}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setTagFilter(active ? "" : tag);
                        }}
                        style={[
                          styles.chip,
                          styles.chipRowInner,
                          {
                            backgroundColor: active ? theme.accentBg : theme.pillBg,
                            borderColor: active ? theme.accentBorder : "transparent",
                          },
                        ]}
                      >
                        <IconTag size={11} color={active ? theme.accent : theme.textMuted} />
                        <Text style={[styles.chipTxt, { color: active ? theme.accent : theme.textSoft }]}>
                          {tag}
                        </Text>
                      </Pressable>
                    );
                  })}
                  {hiddenTagCount > 0 ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setShowAllTags(true)}
                      style={[styles.chip, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                    >
                      <Text style={[styles.chipTxt, { color: theme.textMuted }]}>
                        +{hiddenTagCount} more
                      </Text>
                    </Pressable>
                  ) : showAllTags && topTags.length > VISIBLE_TAG_CAP ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setShowAllTags(false)}
                      style={[styles.chip, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                    >
                      <Text style={[styles.chipTxt, { color: theme.textMuted }]}>Show fewer</Text>
                    </Pressable>
                  ) : null}
                </View>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      {/* Task list */}
      <FlatList
        data={filtered}
        keyExtractor={(item) => item.key}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: undoEntry ? 76 : 24 }}
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <IconCheckSquare size={28} color={theme.ok} />
            <Text style={[styles.emptyTitle, { color: theme.text }]}>
              {statusView === "completed"
                ? completedTasks.length === 0
                  ? "No completed tasks yet"
                  : "No completed tasks match these filters"
                : openTasks.length === 0
                  ? "All caught up!"
                  : "No tasks match these filters"}
            </Text>
            <Text style={[styles.emptySub, { color: theme.textMuted }]}>
              {statusView === "completed"
                ? "Checked checkboxes and completed Task items appear here so you can review or reopen them."
                : openTasks.length === 0
                  ? "Add a task above, or create checkboxes in any note to track them here."
                  : "Try clearing a filter chip or search term."}
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const isDone = Boolean(item.completed);
          const isOverdue = !isDone && Boolean(item.dueIso && item.dueIso < today);
          const isToday = !isDone && item.dueIso === today;
          const canToggle = !isViewer && (!isDone || item.kind === "checkbox" || Boolean(onReopenNodeTask));
          return (
            <View style={[styles.row, { borderBottomColor: theme.rowSep }]}>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityLabel={isDone ? `Reopen task ${item.text}` : `Complete task ${item.text}`}
                accessibilityState={{ checked: isDone }}
                disabled={!canToggle}
                hitSlop={6}
                style={({ pressed }) => [
                  styles.checkBtn,
                  { opacity: !canToggle ? 0.5 : pressed ? 0.65 : 1 },
                ]}
                onPress={() => handleToggleItem(item)}
              >
                {isDone ? (
                  <IconCheckSquare size={20} color={theme.ok} />
                ) : (
                  <IconSquare size={20} color={isOverdue ? theme.err : theme.accent} />
                )}
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open page ${item.node.title || "Untitled"}`}
                style={styles.rowBody}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onOpenNode(item.node);
                  onClose();
                }}
              >
                <Text
                  style={[
                    styles.taskText,
                    { color: isDone ? theme.textMuted : theme.text },
                    isDone && styles.taskTextDone,
                  ]}
                  numberOfLines={2}
                >
                  {item.text}
                </Text>
                <View style={styles.metaLine}>
                  <IconFileText size={11} color={theme.textMuted} />
                  <Text style={[styles.sourceTitle, { color: theme.textMuted }]} numberOfLines={1}>
                    {item.node.title || "Untitled"}
                  </Text>
                  {item.dueIso ? (
                    <View
                      style={[
                        styles.duePill,
                        {
                          backgroundColor: isOverdue
                            ? theme.errBg
                            : isToday
                              ? theme.accentBg
                              : theme.pillBg,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 10.5,
                          fontWeight: "600",
                          color: isOverdue ? theme.err : isToday ? theme.accent : theme.textSoft,
                        }}
                      >
                        {isOverdue ? `Overdue · ${item.dueIso}` : isToday ? "Today" : item.dueIso}
                      </Text>
                    </View>
                  ) : null}
                  {item.priority ? (
                    <View style={[styles.duePill, { backgroundColor: theme.pillBg }]}>
                      <Text style={{ fontSize: 10.5, fontWeight: "700", color: prioColor(item.priority) }}>
                        {PRIORITY_LABELS[item.priority]}
                      </Text>
                    </View>
                  ) : null}
                </View>
              </Pressable>
            </View>
          );
        }}
      />

      {/* 4-second inline Undo banner after completing a task */}
      {undoEntry ? (
        <View
          style={[
            styles.undoBanner,
            { backgroundColor: theme.bgElevated, borderColor: theme.accentBorder },
          ]}
        >
          <IconCheckSquare size={16} color={theme.ok} />
          <Text style={[styles.undoTxt, { color: theme.text }]} numberOfLines={1}>
            Completed "{undoEntry.item.text}"
          </Text>
          {(undoEntry.item.kind === "checkbox" || Boolean(onReopenNodeTask)) && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Undo complete task"
              onPress={handleUndoComplete}
              style={[styles.undoBtn, { backgroundColor: theme.accent }]}
            >
              <IconRestore size={13} color={theme.accentText} />
              <Text style={[styles.undoBtnTxt, { color: theme.accentText }]}>Undo</Text>
            </Pressable>
          )}
        </View>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  quickAddRow: {
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  quickAddBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 40,
    paddingLeft: 10,
    paddingRight: 5,
    borderRadius: 10,
    borderWidth: 1,
  },
  quickAddBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 7,
    minHeight: 30,
    justifyContent: "center",
    alignItems: "center",
  },
  searchRow: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  statusSegmented: {
    flexDirection: "row",
    padding: 3,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  statusSegBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  statusSegTxt: {
    fontSize: 12.5,
    fontWeight: "600",
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 38,
    paddingHorizontal: 10,
    borderRadius: 9,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 6,
  },
  filtersWrap: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  chipsRow: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 6,
    alignItems: "center",
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    minHeight: 30,
    justifyContent: "center",
  },
  chipRowInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  chipTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  expandedFilters: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  filterGroup: {
    gap: 6,
  },
  filterGroupLabel: {
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 0.6,
  },
  wrapChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  emptyWrap: {
    padding: 40,
    alignItems: "center",
    gap: 8,
  },
  emptyTitle: {
    fontSize: 15,
    fontWeight: "600",
  },
  emptySub: {
    fontSize: 13,
    textAlign: "center",
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 6,
    paddingRight: 14,
    paddingVertical: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  checkBtn: {
    width: 44,
    height: 44,
    minWidth: 44,
    minHeight: 44,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
    gap: 4,
    paddingVertical: 3,
  },
  taskText: {
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: "500",
  },
  taskTextDone: {
    textDecorationLine: "line-through",
  },
  metaLine: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
  },
  sourceTitle: {
    fontSize: 11.5,
    maxWidth: 160,
  },
  duePill: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
  },
  undoBanner: {
    position: "absolute",
    left: 12,
    right: 12,
    bottom: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    shadowColor: "#000",
    shadowOpacity: 0.16,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  undoTxt: {
    flex: 1,
    fontSize: 13,
    fontWeight: "500",
  },
  undoBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
  },
  undoBtnTxt: {
    fontSize: 12.5,
    fontWeight: "700",
  },
});
