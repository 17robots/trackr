import * as Haptics from "expo-haptics";
import React, { useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { BottomSheet } from "./BottomSheet";
import { isNodeDone } from "./filterEval";
import { IconCheckSquare, IconFileText, IconSearch, IconSquare, IconX } from "./Icons";
import { resolveEffectiveNodeBody } from "./nodeBodyStore";
import { useTheme } from "./theme";
import { extractIsoDate, isTrashedNode, shiftIsoDate, todayIso, type TrackrNode } from "./types";

export interface OpenTaskItem {
  key: string;
  kind: "checkbox" | "node";
  node: TrackrNode;
  lineIdx?: number;
  text: string;
  dueIso: string;
  priority: "urgent" | "high" | "medium" | "low" | "";
  tags: string[];
}

export interface OpenTasksModalProps {
  visible: boolean;
  nodes: TrackrNode[];
  onClose: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onToggleCheckboxTask: (node: TrackrNode, lineIdx: number) => void;
  onCompleteNodeTask: (node: TrackrNode) => void;
  isViewer?: boolean;
}

type DateFilter = "all" | "today" | "overdue" | "week";
type PriorityFilter = "all" | "urgent" | "high" | "medium" | "low";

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

export function OpenTasksModal({
  visible,
  nodes,
  onClose,
  onOpenNode,
  onToggleCheckboxTask,
  onCompleteNodeTask,
  isViewer = false,
}: OpenTasksModalProps) {
  const { theme } = useTheme();
  const [query, setQuery] = useState("");
  const [dateFilter, setDateFilter] = useState<DateFilter>("all");
  const [prioFilter, setPrioFilter] = useState<PriorityFilter>("all");
  const [tagFilter, setTagFilter] = useState<string>("");

  const today = useMemo(() => todayIso(), [visible]);
  const weekEnd = useMemo(() => shiftIsoDate(today, 7), [today]);

  const allTasks = useMemo(() => (visible ? collectOpenTasks(nodes) : []), [visible, nodes]);

  const topTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of allTasks) {
      for (const tag of t.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([tag]) => tag);
  }, [allTasks]);

  const counts = useMemo(() => {
    let overdue = 0;
    let dueToday = 0;
    let week = 0;
    for (const t of allTasks) {
      if (!t.dueIso) continue;
      if (t.dueIso < today) overdue += 1;
      if (t.dueIso === today) dueToday += 1;
      if (t.dueIso >= today && t.dueIso <= weekEnd) week += 1;
    }
    return { overdue, dueToday, week };
  }, [allTasks, today, weekEnd]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allTasks.filter((t) => {
      if (dateFilter === "today" && t.dueIso !== today) return false;
      if (dateFilter === "overdue" && !(t.dueIso && t.dueIso < today)) return false;
      if (dateFilter === "week" && !(t.dueIso && t.dueIso >= today && t.dueIso <= weekEnd)) return false;
      if (prioFilter !== "all" && t.priority !== prioFilter) return false;
      if (tagFilter && !t.tags.includes(tagFilter)) return false;
      if (q) {
        const hay = `${t.text} ${t.node.title || ""} ${t.tags.join(" ")}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allTasks, dateFilter, prioFilter, tagFilter, query, today, weekEnd]);

  const prioColor = (p: OpenTaskItem["priority"]): string => {
    if (p === "urgent") return theme.err;
    if (p === "high") return theme.warn;
    if (p === "medium") return theme.accent;
    return theme.textMuted;
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Open Tasks (${filtered.length})`}
      heightFraction={0.86}
      headerRight={
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close Open Tasks"
          onPress={onClose}
          hitSlop={10}
        >
          <Text style={{ fontSize: 14.5, fontWeight: "600", color: theme.accent }}>Done</Text>
        </Pressable>
      }
    >
      {/* Search bar */}
      <View style={[styles.searchRow, { borderBottomColor: theme.border }]}>
        <View style={[styles.searchBox, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
          <IconSearch size={15} color={theme.textMuted} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder="Filter tasks, pages, or #tags…"
            placeholderTextColor={theme.textDim}
            keyboardAppearance={theme.mode}
            accessibilityLabel="Filter open tasks"
            style={[styles.searchInput, { color: theme.text }]}
            returnKeyType="search"
          />
          {query.length > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear filter"
              onPress={() => setQuery("")}
              hitSlop={8}
            >
              <IconX size={14} color={theme.textMuted} />
            </Pressable>
          )}
        </View>
      </View>

      {/* Filter pills */}
      <View style={[styles.filtersWrap, { borderBottomColor: theme.border }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          {(
            [
              { id: "all", label: `All (${allTasks.length})` },
              { id: "today", label: `@today${counts.dueToday ? ` (${counts.dueToday})` : ""}` },
              { id: "overdue", label: `@overdue${counts.overdue ? ` (${counts.overdue})` : ""}` },
              { id: "week", label: `@week${counts.week ? ` (${counts.week})` : ""}` },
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
                    { color: active ? theme.accent : c.id === "overdue" && counts.overdue > 0 ? theme.err : theme.textSoft },
                  ]}
                >
                  {c.label}
                </Text>
              </Pressable>
            );
          })}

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
                  !{p}
                </Text>
              </Pressable>
            );
          })}

          {topTags.map((tag) => {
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
                  {
                    backgroundColor: active ? theme.accentBg : theme.pillBg,
                    borderColor: active ? theme.accentBorder : "transparent",
                  },
                ]}
              >
                <Text style={[styles.chipTxt, { color: active ? theme.accent : theme.textSoft }]}>
                  #{tag}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      {/* Task list */}
      <FlatList
        data={filtered}
        keyExtractor={(item) => item.key}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingBottom: 24 }}
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <IconCheckSquare size={28} color={theme.ok} />
            <Text style={[styles.emptyTitle, { color: theme.text }]}>
              {allTasks.length === 0 ? "All caught up!" : "No tasks match these filters"}
            </Text>
            <Text style={[styles.emptySub, { color: theme.textMuted }]}>
              {allTasks.length === 0
                ? "Unchecked - [ ] checkboxes and open Task items appear here."
                : "Try clearing a filter chip or search term."}
            </Text>
          </View>
        }
        renderItem={({ item }) => {
          const isOverdue = Boolean(item.dueIso && item.dueIso < today);
          const isToday = item.dueIso === today;
          return (
            <View style={[styles.row, { borderBottomColor: theme.rowSep }]}>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityLabel={`Complete task ${item.text}`}
                accessibilityState={{ checked: false }}
                disabled={isViewer}
                hitSlop={10}
                style={styles.checkBtn}
                onPress={() => {
                  if (isViewer) return;
                  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                  if (item.kind === "checkbox" && typeof item.lineIdx === "number") {
                    onToggleCheckboxTask(item.node, item.lineIdx);
                  } else {
                    onCompleteNodeTask(item.node);
                  }
                }}
              >
                <IconSquare size={18} color={isOverdue ? theme.err : theme.accent} />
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
                <Text style={[styles.taskText, { color: theme.text }]} numberOfLines={2}>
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
                    <Text style={{ fontSize: 10.5, fontWeight: "700", color: prioColor(item.priority) }}>
                      !{item.priority}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
            </View>
          );
        }}
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  searchRow: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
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
  chipTxt: {
    fontSize: 12,
    fontWeight: "600",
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
    alignItems: "flex-start",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  checkBtn: {
    width: 32,
    height: 32,
    alignItems: "center",
    justifyContent: "center",
    marginTop: -2,
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  taskText: {
    fontSize: 14.5,
    lineHeight: 20,
    fontWeight: "500",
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
});
