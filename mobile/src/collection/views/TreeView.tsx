import * as Haptics from "expo-haptics";
import React, { useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { IconCheckSquare, IconChevronDown, IconChevronRight, IconSquare } from "../../Icons";
import { useTheme } from "../../theme";
import { type TrackrNode } from "../../types";
import { type ExtraViewProps, TREE_EMBEDDED_PAGE_SIZE, styles } from "./shared";

/* ============================================================================
 * 6. TREE VIEW (Hierarchical collapsible parent-child outline)
 * ============================================================================ */
export function TreeCollectionView({
  rows,
  activeSavedView,
  onOpenRow,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
  primaryScroll = false,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const parentField = activeSavedView?.treeParentField || "";
  const [collapsed, setCollapsed] = useState<Record<number, boolean>>({});
  const [embeddedLimit, setEmbeddedLimit] = useState(TREE_EMBEDDED_PAGE_SIZE);

  const { roots, childrenOf } = useMemo(() => {
    const idSet = new Set(rows.map((r) => r.id));
    const titleToId = new Map<string, number>();
    for (const r of rows) {
      const key = (r.title || "").trim().toLowerCase();
      if (key && !titleToId.has(key)) titleToId.set(key, r.id);
    }

    // Resolve raw parent within the visible collection set
    const parentOf = new Map<number, number | null>();
    for (const r of rows) {
      let pid: number | null = null;
      if (parentField) {
        const raw = r.props?.[parentField];
        if (typeof raw === "number" && idSet.has(raw)) {
          pid = raw;
        } else if (typeof raw === "string" && raw.trim()) {
          const first = raw.split(",")[0].trim();
          const clean = first.replace(/^\[\[|\]\]$/g, "").split("|")[0].trim();
          const asNum = Number(clean);
          if (Number.isFinite(asNum) && asNum > 0 && idSet.has(asNum)) pid = asNum;
          else pid = titleToId.get(clean.toLowerCase()) ?? null;
        }
      } else if (r.parent_id !== null && idSet.has(r.parent_id)) {
        pid = r.parent_id;
      }
      parentOf.set(r.id, pid !== null && pid !== r.id ? pid : null);
    }

    // Break cycles so every node is reachable from a root (matches web buildTreeHierarchy)
    for (const r of rows) {
      const seen = new Set<number>([r.id]);
      let cur = parentOf.get(r.id) ?? null;
      while (cur !== null) {
        if (seen.has(cur)) {
          parentOf.set(r.id, null);
          break;
        }
        seen.add(cur);
        cur = parentOf.get(cur) ?? null;
      }
    }

    const kids = new Map<number, TrackrNode[]>();
    const rootList: TrackrNode[] = [];
    for (const r of rows) {
      const pid = parentOf.get(r.id) ?? null;
      if (pid !== null) {
        const arr = kids.get(pid) ?? [];
        arr.push(r);
        kids.set(pid, arr);
      } else {
        rootList.push(r);
      }
    }
    return { roots: rootList, childrenOf: kids };
  }, [rows, parentField]);

  const flatRows = useMemo(() => {
    const out: Array<{ node: TrackrNode; depth: number; hasKids: boolean }> = [];
    const seen = new Set<number>();
    const walk = (list: TrackrNode[], depth: number) => {
      for (const n of list) {
        if (seen.has(n.id)) continue;
        seen.add(n.id);
        const kids = childrenOf.get(n.id) ?? [];
        out.push({ node: n, depth, hasKids: kids.length > 0 });
        if (kids.length > 0 && !collapsed[n.id]) {
          walk(kids, depth + 1);
        }
      }
    };
    walk(roots, 0);
    return out;
  }, [roots, childrenOf, collapsed]);

  const renderTreeRow = (
    { node, depth, hasKids }: { node: TrackrNode; depth: number; hasKids: boolean },
    idx: number,
  ) => {
    const isClosed = Boolean(collapsed[node.id]);
    const isSel = Boolean(selectMode && selectedRowIds?.has(node.id));
    return (
      <View
        key={node.id}
        style={[
          styles.treeRow,
          {
            paddingLeft: 10 + Math.min(depth, 5) * 18,
            borderTopWidth: idx > 0 ? StyleSheet.hairlineWidth : 0,
            borderTopColor: theme.rowSep,
            backgroundColor: isSel ? theme.accentBg : "transparent",
          },
        ]}
      >
        {hasKids ? (
          <Pressable
            hitSlop={8}
            style={styles.treeToggle}
            onPress={() => {
              void Haptics.selectionAsync();
              setCollapsed((prev) => ({ ...prev, [node.id]: !prev[node.id] }));
            }}
          >
            {isClosed ? (
              <IconChevronRight size={14} color={theme.textMuted} />
            ) : (
              <IconChevronDown size={14} color={theme.textMuted} />
            )}
          </Pressable>
        ) : (
          <View style={styles.treeToggle}>
            <View style={[styles.treeDot, { backgroundColor: theme.textDim }]} />
          </View>
        )}
        <Pressable
          style={{ flex: 1, paddingVertical: 9, flexDirection: "row", alignItems: "center", gap: 7 }}
          onPress={() => {
            if (selectMode && onToggleSelectRow) {
              void Haptics.selectionAsync();
              onToggleSelectRow(node.id);
            } else {
              onOpenRow(node);
            }
          }}
        >
          {selectMode &&
            (isSel ? (
              <IconCheckSquare size={15} color={theme.accent} />
            ) : (
              <IconSquare size={15} color={theme.textDim} />
            ))}
          <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
            {node.title || "Untitled"}
          </Text>
        </Pressable>
        <IconChevronRight size={13} color={theme.textDim} />
      </View>
    );
  };

  if (primaryScroll) {
    return (
      <View style={[styles.subCard, { flex: 1, backgroundColor: theme.bgCard, borderColor: theme.border }]}>
        <FlatList
          data={flatRows}
          keyExtractor={(item) => String(item.node.id)}
          renderItem={({ item, index }) => renderTreeRow(item, index)}
          windowSize={7}
          initialNumToRender={20}
          maxToRenderPerBatch={14}
          removeClippedSubviews
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
        />
      </View>
    );
  }

  const visibleRows = flatRows.slice(0, embeddedLimit);
  return (
    <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
      {visibleRows.map((entry, idx) => renderTreeRow(entry, idx))}
      {flatRows.length > visibleRows.length && (
        <Pressable
          style={[styles.unschedRow, { borderTopColor: theme.rowSep, justifyContent: "center" }]}
          onPress={() => setEmbeddedLimit((prev) => prev + TREE_EMBEDDED_PAGE_SIZE)}
        >
          <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
            Show {Math.min(TREE_EMBEDDED_PAGE_SIZE, flatRows.length - visibleRows.length)} more ({visibleRows.length} of {flatRows.length})
          </Text>
        </Pressable>
      )}
    </View>
  );
}

