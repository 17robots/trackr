import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Animated,
  Dimensions,
  FlatList,
  PanResponder,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BottomSheet } from "./BottomSheet";
import {
  IconCalendar,
  IconChevronDown,
  IconChevronRight,
  IconChevronsUpDown,
  IconDatabase,
  IconEdit,
  IconExternalLink,
  IconFileText,
  IconFolderPlus,
  IconMapPin,
  IconMoreHorizontal,
  IconPlus,
  IconSearch,
  IconSettings,
  IconStar,
  IconTrash,
  IconX,
} from "./Icons";
import { useTheme } from "./theme";
import {
  isBackingList,
  isCollectionPage,
  isCollectionRow,
  isSidebarHidden,
  isTemplateNode,
  isTrashedNode,
  type SavedServer,
  type TrackrNode,
  type Workspace,
} from "./types";

export const DRAWER_WIDTH = Math.min(320, Math.round(Dimensions.get("window").width * 0.85));

type SidebarRow =
  | { kind: "fav-head"; key: string }
  | { kind: "fav"; key: string; node: TrackrNode }
  | { kind: "recent-head"; key: string; collapsed: boolean }
  | { kind: "recent"; key: string; node: TrackrNode }
  | { kind: "pages-head"; key: string }
  | { kind: "empty-pages"; key: string }
  | {
      kind: "tree";
      key: string;
      node: TrackrNode;
      depth: number;
      hasChildren: boolean;
      expanded: boolean;
    }
  | { kind: "match-head"; key: string; count: number }
  | { kind: "match-empty"; key: string }
  | { kind: "match"; key: string; node: TrackrNode }
  | { kind: "hidden-head"; key: string; count: number; collapsed: boolean }
  | { kind: "hidden"; key: string; node: TrackrNode };

export interface SidebarDrawerProps {
  visible: boolean;
  drawerAnim: Animated.Value;
  nodes: TrackrNode[];
  currentPageId: number | null;
  favoriteIds: number[];
  recentIds: number[];
  expandedIds: Record<number, boolean>;
  trashCount: number;
  connected: boolean;
  activeServer: SavedServer;
  activeWorkspace: Workspace | null;
  onClose: () => void;
  onSnapOpen: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab: (node: TrackrNode) => void;
  onToggleFavorite: (nodeId: number) => void;
  onDismissRecent: (nodeId: number) => void;
  onToggleExpanded: (nodeId: number) => void;
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  onRevealActivePage?: () => void;
  dailyNotesEnabled?: boolean;
  onOpenDailyNote?: () => void;
  onOpenWeeklyNote?: () => void;
  onOpenMonthlyNote?: () => void;
  onOpenBookmarks?: () => void;
  bookmarksCount?: number;
  onNewPage: (parent: TrackrNode | null) => void;
  onOpenPageSettings: (node: TrackrNode) => void;
  onRenamePage: (node: TrackrNode, nextTitle: string) => Promise<void>;
  onTrashPage: (node: TrackrNode) => void;
  onOpenTrash: () => void;
  onOpenVaultSwitcher: () => void;
  isViewer?: boolean;
}

export function SidebarDrawer({
  visible,
  drawerAnim,
  nodes,
  currentPageId,
  favoriteIds,
  recentIds,
  expandedIds,
  trashCount,
  connected,
  activeServer,
  activeWorkspace,
  onClose,
  onSnapOpen,
  onOpenNode,
  onOpenNodeNewTab,
  onToggleFavorite,
  onDismissRecent,
  onToggleExpanded,
  onExpandAll,
  onCollapseAll,
  onRevealActivePage,
  dailyNotesEnabled = true,
  onOpenDailyNote,
  onOpenWeeklyNote,
  onOpenMonthlyNote,
  onOpenBookmarks,
  bookmarksCount = 0,
  onNewPage,
  onOpenPageSettings,
  onRenamePage,
  onTrashPage,
  onOpenTrash,
  onOpenVaultSwitcher,
  isViewer = false,
}: SidebarDrawerProps) {
  const { theme, sidebarSort, setSidebarSort } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winWidth } = useWindowDimensions();
  const drawerWidth = Math.min(320, Math.round(winWidth * 0.85));
  const [filterText, setFilterText] = useState("");
  const [recentCollapsed, setRecentCollapsed] = useState(false);
  const [hiddenCollapsed, setHiddenCollapsed] = useState(true);
  const [menuNode, setMenuNode] = useState<TrackrNode | null>(null);
  const [renameNode, setRenameNode] = useState<TrackrNode | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const deferTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flatListRef = useRef<FlatList<SidebarRow> | null>(null);
  const pendingRevealRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  useEffect(() => {
    if (!visible) {
      setFilterText("");
      setMenuNode(null);
      setRenameNode(null);
      setRenameDraft("");
    }
  }, [visible]);

  useEffect(
    () => () => {
      if (deferTimerRef.current) clearTimeout(deferTimerRef.current);
    },
    [],
  );

  const deferAfterMenuClose = (fn: () => void) => {
    setMenuNode(null);
    if (deferTimerRef.current) clearTimeout(deferTimerRef.current);
    deferTimerRef.current = setTimeout(() => {
      deferTimerRef.current = null;
      fn();
    }, 260);
  };

  const commitRename = (target: TrackrNode, rawNext: string) => {
    const next = rawNext.trim();
    setRenameNode(null);
    if (!next || next === target.title) return;
    void (async () => {
      try {
        await onRenamePage(target, next);
      } catch (err) {
        Alert.alert("Rename failed", err instanceof Error ? err.message : String(err));
      }
    })();
  };

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, g) =>
          g.dx < -10 && Math.abs(g.dx) > Math.abs(g.dy) * 1.35,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          drawerAnim.stopAnimation();
        },
        onPanResponderMove: (_evt, g) => {
          const progress = Math.max(0, Math.min(1, 1 + g.dx / drawerWidth));
          drawerAnim.setValue(progress);
        },
        onPanResponderRelease: (_evt, g) => {
          if (g.dx < -drawerWidth * 0.25 || g.vx < -0.45) {
            onClose();
          } else {
            onSnapOpen();
          }
        },
        onPanResponderTerminate: (_evt, g) => {
          if (g.dx < -drawerWidth * 0.25 || g.vx < -0.45) {
            onClose();
          } else {
            onSnapOpen();
          }
        },
      }),
    [drawerAnim, drawerWidth, onClose, onSnapOpen],
  );

  const filterTerm = filterText.trim().toLowerCase();

  const rows: SidebarRow[] = useMemo(() => {
    if (!visible) return [];
    const active = nodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n));
    const byId = new Map(active.map((n) => [n.id, n]));

    if (filterTerm) {
      const hits = active
        .filter((n) => !isBackingList(n) && (n.title || "").toLowerCase().includes(filterTerm))
        .slice(0, 60);
      const out: SidebarRow[] = [{ kind: "match-head", key: "match-head", count: hits.length }];
      if (hits.length === 0) {
        out.push({ kind: "match-empty", key: "match-empty" });
      } else {
        for (const h of hits) out.push({ kind: "match", key: `match-${h.id}`, node: h });
      }
      return out;
    }

    const out: SidebarRow[] = [];

    // 1. Favorites
    const favNodes = favoriteIds
      .map((id) => byId.get(id))
      .filter((x): x is TrackrNode => x !== undefined && !isBackingList(x));
    if (favNodes.length > 0) {
      out.push({ kind: "fav-head", key: "fav-head" });
      for (const f of favNodes) {
        out.push({ kind: "fav", key: `fav-${f.id}`, node: f });
      }
    }

    // 2. Recent (up to 5)
    const recNodes = recentIds
      .map((id) => byId.get(id))
      .filter((x): x is TrackrNode => x !== undefined && !isBackingList(x))
      .slice(0, 5);
    if (recNodes.length > 0) {
      out.push({ kind: "recent-head", key: "recent-head", collapsed: recentCollapsed });
      if (!recentCollapsed) {
        for (const r of recNodes) {
          out.push({ kind: "recent", key: `rec-${r.id}`, node: r });
        }
      }
    }

    // 3. Hierarchical Page Tree (excludes collection rows, sidebar-hidden pages, and private backing lists)
    const isTreeExcluded = (n: TrackrNode) =>
      isCollectionRow(n) || isSidebarHidden(n) || isBackingList(n);
    const treeChildren = new Map<number | null, TrackrNode[]>();
    for (const n of active) {
      if (isTreeExcluded(n)) continue;
      let underExcluded = false;
      let walkId = n.parent_id;
      let guard = 0;
      while (walkId !== null && guard < 32) {
        const anc = byId.get(walkId);
        if (!anc) break;
        if (isTreeExcluded(anc)) {
          underExcluded = true;
          break;
        }
        walkId = anc.parent_id;
        guard++;
      }
      if (underExcluded) continue;
      const pid = n.parent_id !== null && byId.has(n.parent_id) ? n.parent_id : null;
      const arr = treeChildren.get(pid) ?? [];
      arr.push(n);
      treeChildren.set(pid, arr);
    }
    for (const arr of treeChildren.values()) {
      arr.sort((a, b) => {
        if (sidebarSort === "alpha") {
          return (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" });
        }
        if (sidebarSort === "recent") {
          const cmp = (b.updated_at || "").localeCompare(a.updated_at || "");
          if (cmp !== 0) return cmp;
          return (a.title || "").localeCompare(b.title || "", undefined, { sensitivity: "base" });
        }
        const rawA = a.props?._order;
        const rawB = b.props?._order;
        const hasA = rawA !== undefined && rawA !== null && rawA !== "";
        const hasB = rawB !== undefined && rawB !== null && rawB !== "";
        if (hasA || hasB) {
          const na = hasA ? Number(rawA) : Number.MAX_SAFE_INTEGER;
          const nb = hasB ? Number(rawB) : Number.MAX_SAFE_INTEGER;
          if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb;
        }
        return a.id - b.id;
      });
    }

    out.push({ kind: "pages-head", key: "pages-head" });
    const roots = treeChildren.get(null) ?? [];
    if (roots.length === 0) {
      out.push({ kind: "empty-pages", key: "empty-pages" });
    } else {
      const visited = new Set<number>();
      const walk = (parentId: number | null, depth: number) => {
        const list = treeChildren.get(parentId) ?? [];
        for (const n of list) {
          if (visited.has(n.id)) continue;
          visited.add(n.id);
          const kids = treeChildren.get(n.id) ?? [];
          const isExp = Boolean(expandedIds[n.id]);
          out.push({
            kind: "tree",
            key: `tree-${n.id}`,
            node: n,
            depth,
            hasChildren: kids.length > 0 && depth < 6,
            expanded: isExp,
          });
          if (kids.length > 0 && isExp && depth < 6) {
            walk(n.id, depth + 1);
          }
        }
      };
      walk(null, 0);
    }

    // 4. Collapsible Hidden drawer (manually hidden standalone pages/collections, excluding private backing lists)
    const hiddenNodes = active
      .filter((n) => !isCollectionRow(n) && isSidebarHidden(n) && !isBackingList(n))
      .sort((a, b) => (a.title || "").localeCompare(b.title || ""));
    if (hiddenNodes.length > 0) {
      out.push({
        kind: "hidden-head",
        key: "hidden-head",
        count: hiddenNodes.length,
        collapsed: hiddenCollapsed,
      });
      if (!hiddenCollapsed) {
        for (const hn of hiddenNodes) {
          out.push({ kind: "hidden", key: `hidden-${hn.id}`, node: hn });
        }
      }
    }

    return out;
  }, [visible, nodes, filterTerm, favoriteIds, recentIds, recentCollapsed, hiddenCollapsed, expandedIds, sidebarSort]);

  const hasParentFolders = useMemo(
    () => rows.some((r) => r.kind === "tree" && r.hasChildren),
    [rows],
  );
  const hasCollapsedFolders = useMemo(
    () => rows.some((r) => r.kind === "tree" && r.hasChildren && !r.expanded),
    [rows],
  );

  // Scroll to active page row once Reveal Active Page finishes expanding ancestors
  useEffect(() => {
    if (!pendingRevealRef.current || !visible || currentPageId === null) return;
    const idx = rows.findIndex((r) => r.kind === "tree" && r.node.id === currentPageId);
    if (idx >= 0) {
      pendingRevealRef.current = false;
      const timer = setTimeout(() => {
        try {
          flatListRef.current?.scrollToIndex({ index: idx, animated: true, viewPosition: 0.35 });
        } catch {
          flatListRef.current?.scrollToOffset({ offset: Math.max(0, idx * 40 - 80), animated: true });
        }
      }, 40);
      return () => clearTimeout(timer);
    }
  }, [rows, visible, currentPageId]);

  const renderNodeIcon = (node: TrackrNode, active: boolean) => {
    const color = active ? theme.accent : theme.textMuted;
    if (isCollectionPage(node)) return <IconDatabase size={14} color={color} />;
    if (/^\d{4}-\d{2}-\d{2}$/.test((node.title || "").trim())) {
      return <IconCalendar size={14} color={color} />;
    }
    return <IconFileText size={14} color={color} />;
  };

  const drawerTranslateX = drawerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [-drawerWidth - 12, 0],
  });

  const backdropOpacity = drawerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0.54],
  });

  const vaultDisplayName =
    activeWorkspace?.name || activeServer.activeVaultTitle || activeServer.name;
  const serverLabel = activeServer.name;

  if (!visible) return null;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View
        style={[styles.backdrop, { opacity: backdropOpacity }]}
        pointerEvents="auto"
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
      </Animated.View>

      <Animated.View
        {...panResponder.panHandlers}
        style={[
          styles.drawer,
          {
            width: drawerWidth,
            backgroundColor: theme.sidebar,
            borderRightColor: theme.border,
            paddingTop: insets.top,
            paddingBottom: insets.bottom,
            transform: [{ translateX: drawerTranslateX }],
          },
        ]}
      >
        {/* Top Filter Input (matches Trackr Sidebar) */}
        <View style={[styles.filterWrap, { borderBottomColor: theme.border }]}>
          <View
            style={[
              styles.filterBox,
              { backgroundColor: theme.bgInput, borderColor: theme.border },
            ]}
          >
            <IconSearch size={14} color={theme.textMuted} />
            <TextInput
              style={[styles.filterInput, { color: theme.text }]}
              placeholder="Filter pages..."
              placeholderTextColor={theme.textMuted}
              value={filterText}
              onChangeText={setFilterText}
              returnKeyType="search"
              autoCorrect={false}
            />
            {filterText ? (
              <Pressable onPress={() => setFilterText("")} hitSlop={8}>
                <IconX size={14} color={theme.textMuted} />
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* Periodic Notes Quick Strip (Daily / Weekly / Monthly) */}
        {!filterTerm &&
          dailyNotesEnabled &&
          (onOpenDailyNote || onOpenWeeklyNote || onOpenMonthlyNote) && (
            <View style={[styles.periodicBar, { borderBottomColor: theme.border }]}>
              {onOpenDailyNote && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open daily note"
                  style={({ pressed }) => [
                    styles.periodicChip,
                    {
                      backgroundColor: pressed ? theme.surfaceHover : theme.bgInput,
                      borderColor: theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onClose();
                    onOpenDailyNote();
                  }}
                >
                  <IconCalendar size={12} color={theme.accent} />
                  <Text style={[styles.periodicChipTxt, { color: theme.textSoft }]}>Daily</Text>
                </Pressable>
              )}
              {onOpenWeeklyNote && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open weekly note"
                  style={({ pressed }) => [
                    styles.periodicChip,
                    {
                      backgroundColor: pressed ? theme.surfaceHover : theme.bgInput,
                      borderColor: theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onClose();
                    onOpenWeeklyNote();
                  }}
                >
                  <Text style={[styles.periodicChipTxt, { color: theme.textSoft }]}>Weekly</Text>
                </Pressable>
              )}
              {onOpenMonthlyNote && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Open monthly note"
                  style={({ pressed }) => [
                    styles.periodicChip,
                    {
                      backgroundColor: pressed ? theme.surfaceHover : theme.bgInput,
                      borderColor: theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onClose();
                    onOpenMonthlyNote();
                  }}
                >
                  <Text style={[styles.periodicChipTxt, { color: theme.textSoft }]}>Monthly</Text>
                </Pressable>
              )}
            </View>
          )}

        {/* Scrollable Sections & Virtualized Tree */}
        <FlatList
          ref={flatListRef}
          data={rows}
          keyExtractor={(item) => item.key}
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listContent}
          onScrollToIndexFailed={(info) => {
            flatListRef.current?.scrollToOffset({
              offset: Math.max(0, info.averageItemLength * info.index - 80),
              animated: true,
            });
          }}
          renderItem={({ item }) => {
            if (item.kind === "fav-head") {
              return (
                <View style={styles.sectionHead}>
                  <View style={styles.sectionHeadLeft}>
                    <IconStar size={11} color={theme.textMuted} filled />
                    <Text style={[styles.sectionHeadTxt, { color: theme.textMuted }]}>
                      Favorites
                    </Text>
                  </View>
                </View>
              );
            }

            if (item.kind === "fav") {
              const active = item.node.id === currentPageId;
              return (
                <View
                  style={[
                    styles.treeRow,
                    active && { backgroundColor: theme.surfaceHover },
                  ]}
                >
                  <Pressable
                    style={styles.treeMainTap}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onOpenNode(item.node);
                      onClose();
                    }}
                    onLongPress={() => {
                      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                      setMenuNode(item.node);
                    }}
                  >
                    {renderNodeIcon(item.node, active)}
                    <Text
                      style={[
                        styles.treeLabel,
                        { color: active ? theme.text : theme.textSoft },
                        active && { fontWeight: "600" },
                      ]}
                      numberOfLines={1}
                    >
                      {item.node.title || "Untitled"}
                    </Text>
                  </Pressable>
                  <Pressable
                    hitSlop={8}
                    style={styles.rowActionBtn}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onToggleFavorite(item.node.id);
                    }}
                  >
                    <IconStar size={13} color={theme.warn} filled />
                  </Pressable>
                </View>
              );
            }

            if (item.kind === "recent-head") {
              return (
                <Pressable
                  style={styles.sectionHead}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setRecentCollapsed((c) => !c);
                  }}
                >
                  <View style={styles.sectionHeadLeft}>
                    {item.collapsed ? (
                      <IconChevronRight size={12} color={theme.textMuted} />
                    ) : (
                      <IconChevronDown size={12} color={theme.textMuted} />
                    )}
                    <Text style={[styles.sectionHeadTxt, { color: theme.textMuted }]}>
                      Recent
                    </Text>
                  </View>
                </Pressable>
              );
            }

            if (item.kind === "hidden-head") {
              return (
                <Pressable
                  style={styles.sectionHead}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setHiddenCollapsed((c) => !c);
                  }}
                >
                  <View style={styles.sectionHeadLeft}>
                    {item.collapsed ? (
                      <IconChevronRight size={12} color={theme.textMuted} />
                    ) : (
                      <IconChevronDown size={12} color={theme.textMuted} />
                    )}
                    <Text style={[styles.sectionHeadTxt, { color: theme.textMuted }]}>
                      ◌ Hidden ({item.count})
                    </Text>
                  </View>
                </Pressable>
              );
            }

            if (item.kind === "hidden") {
              const active = item.node.id === currentPageId;
              return (
                <View
                  style={[
                    styles.treeRow,
                    active && { backgroundColor: theme.surfaceHover },
                  ]}
                >
                  <Pressable
                    style={styles.treeMainTap}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onOpenNode(item.node);
                      onClose();
                    }}
                    onLongPress={() => {
                      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                      setMenuNode(item.node);
                    }}
                  >
                    {renderNodeIcon(item.node, active)}
                    <Text
                      style={[
                        styles.treeLabel,
                        { color: active ? theme.text : theme.textMuted },
                        active && { fontWeight: "600" },
                      ]}
                      numberOfLines={1}
                    >
                      {item.node.title || "Untitled"}
                    </Text>
                  </Pressable>
                </View>
              );
            }

            if (item.kind === "recent") {
              const active = item.node.id === currentPageId;
              const pinned = favoriteIds.includes(item.node.id);
              return (
                <View
                  style={[
                    styles.treeRow,
                    active && { backgroundColor: theme.surfaceHover },
                  ]}
                >
                  <Pressable
                    style={styles.treeMainTap}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onOpenNode(item.node);
                      onClose();
                    }}
                    onLongPress={() => {
                      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                      setMenuNode(item.node);
                    }}
                  >
                    {renderNodeIcon(item.node, active)}
                    <Text
                      style={[
                        styles.treeLabel,
                        { color: active ? theme.text : theme.textSoft },
                        active && { fontWeight: "600" },
                      ]}
                      numberOfLines={1}
                    >
                      {item.node.title || "Untitled"}
                    </Text>
                  </Pressable>
                  <Pressable
                    hitSlop={6}
                    style={styles.rowActionBtn}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onToggleFavorite(item.node.id);
                    }}
                  >
                    <IconStar
                      size={13}
                      color={pinned ? theme.warn : theme.textDim}
                      filled={pinned}
                    />
                  </Pressable>
                  <Pressable
                    hitSlop={6}
                    style={styles.rowActionBtn}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onDismissRecent(item.node.id);
                    }}
                  >
                    <IconX size={13} color={theme.textDim} />
                  </Pressable>
                </View>
              );
            }

            if (item.kind === "pages-head") {
              const sortLabel =
                sidebarSort === "manual" ? "Manual" : sidebarSort === "alpha" ? "A–Z" : "Recent";
              const cycleSort = () => {
                void Haptics.selectionAsync();
                setSidebarSort(
                  sidebarSort === "manual"
                    ? "alpha"
                    : sidebarSort === "alpha"
                      ? "recent"
                      : "manual",
                );
              };
              const hasExpanded = Object.values(expandedIds).some(Boolean);
              return (
                <View style={styles.sectionHead}>
                  <Text style={[styles.sectionHeadTxt, { color: theme.textMuted }]}>Pages</Text>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Sort pages: ${sortLabel}`}
                      hitSlop={6}
                      onPress={cycleSort}
                      style={{
                        paddingHorizontal: 6,
                        paddingVertical: 2,
                        borderRadius: 5,
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor: theme.border,
                        backgroundColor: theme.bgInput,
                      }}
                    >
                      <Text style={{ fontSize: 10.5, fontWeight: "600", color: theme.textSoft }}>
                        {sortLabel}
                      </Text>
                    </Pressable>
                    {onExpandAll && hasParentFolders && hasCollapsedFolders && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Expand all folders"
                        hitSlop={6}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onExpandAll();
                        }}
                        style={{
                          paddingHorizontal: 5,
                          paddingVertical: 2,
                          borderRadius: 5,
                          borderWidth: StyleSheet.hairlineWidth,
                          borderColor: theme.border,
                          backgroundColor: theme.bgInput,
                        }}
                      >
                        <Text style={{ fontSize: 10.5, fontWeight: "600", color: theme.textMuted }}>
                          Expand
                        </Text>
                      </Pressable>
                    )}
                    {onCollapseAll && hasExpanded && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Collapse all folders"
                        hitSlop={6}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onCollapseAll();
                        }}
                        style={{
                          paddingHorizontal: 5,
                          paddingVertical: 2,
                          borderRadius: 5,
                          borderWidth: StyleSheet.hairlineWidth,
                          borderColor: theme.border,
                          backgroundColor: theme.bgInput,
                        }}
                      >
                        <Text style={{ fontSize: 10.5, fontWeight: "600", color: theme.textMuted }}>
                          Collapse
                        </Text>
                      </Pressable>
                    )}
                    {onRevealActivePage && currentPageId !== null && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Reveal active page"
                        hitSlop={6}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          pendingRevealRef.current = true;
                          onRevealActivePage();
                          // Also scroll immediately if active page is already visible in rows
                          const idx = rows.findIndex(
                            (r) => r.kind === "tree" && r.node.id === currentPageId,
                          );
                          if (idx >= 0) {
                            pendingRevealRef.current = false;
                            setTimeout(() => {
                              try {
                                flatListRef.current?.scrollToIndex({
                                  index: idx,
                                  animated: true,
                                  viewPosition: 0.35,
                                });
                              } catch {
                                flatListRef.current?.scrollToOffset({
                                  offset: Math.max(0, idx * 40 - 80),
                                  animated: true,
                                });
                              }
                            }, 40);
                          }
                        }}
                        style={{
                          paddingHorizontal: 5,
                          paddingVertical: 2,
                          borderRadius: 5,
                          borderWidth: StyleSheet.hairlineWidth,
                          borderColor: theme.border,
                          backgroundColor: theme.bgInput,
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 3,
                        }}
                      >
                        <IconMapPin size={10} color={theme.accent} />
                      </Pressable>
                    )}
                    {!isViewer && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="New page"
                        hitSlop={8}
                        style={styles.headAddBtn}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onClose();
                          onNewPage(null);
                        }}
                      >
                        <IconPlus size={14} color={theme.textMuted} />
                      </Pressable>
                    )}
                  </View>
                </View>
              );
            }

            if (item.kind === "empty-pages") {
              return (
                <Text style={[styles.emptyHint, { color: theme.textMuted }]}>
                  {isViewer ? "No pages yet" : "Tap + to add a page"}
                </Text>
              );
            }

            if (item.kind === "match-head") {
              return (
                <View style={styles.sectionHead}>
                  <Text style={[styles.sectionHeadTxt, { color: theme.textMuted }]}>
                    Matching pages ({item.count})
                  </Text>
                </View>
              );
            }

            if (item.kind === "match-empty") {
              return (
                <Text style={[styles.emptyHint, { color: theme.textMuted }]}>
                  No matching pages
                </Text>
              );
            }

            if (item.kind === "match") {
              const active = item.node.id === currentPageId;
              return (
                <View
                  style={[
                    styles.treeRow,
                    active && { backgroundColor: theme.surfaceHover },
                  ]}
                >
                  <Pressable
                    style={styles.treeMainTap}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onOpenNode(item.node);
                      onClose();
                    }}
                    onLongPress={() => {
                      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                      setMenuNode(item.node);
                    }}
                  >
                    {renderNodeIcon(item.node, active)}
                    <Text
                      style={[
                        styles.treeLabel,
                        { color: active ? theme.text : theme.textSoft },
                        active && { fontWeight: "600" },
                      ]}
                      numberOfLines={1}
                    >
                      {item.node.title || "Untitled"}
                    </Text>
                  </Pressable>
                  <Pressable
                    hitSlop={6}
                    style={styles.rowActionBtn}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setMenuNode(item.node);
                    }}
                  >
                    <IconMoreHorizontal size={15} color={theme.textMuted} />
                  </Pressable>
                </View>
              );
            }

            // Hierarchical page tree row
            const active = item.node.id === currentPageId;
            return (
              <View
                style={[
                  styles.treeRow,
                  { paddingLeft: 6 + item.depth * 14 },
                  active && { backgroundColor: theme.surfaceHover },
                ]}
              >
                {item.hasChildren ? (
                  <Pressable
                    hitSlop={8}
                    style={styles.chevBtn}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      onToggleExpanded(item.node.id);
                    }}
                  >
                    {item.expanded ? (
                      <IconChevronDown size={13} color={theme.textMuted} />
                    ) : (
                      <IconChevronRight size={13} color={theme.textMuted} />
                    )}
                  </Pressable>
                ) : (
                  <View style={styles.chevBtn}>
                    <View style={[styles.leafDot, { backgroundColor: theme.textDim }]} />
                  </View>
                )}

                <Pressable
                  style={styles.treeMainTap}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    onOpenNode(item.node);
                    onClose();
                  }}
                  onLongPress={() => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                    setMenuNode(item.node);
                  }}
                >
                  {renderNodeIcon(item.node, active)}
                  <Text
                    style={[
                      styles.treeLabel,
                      { color: active ? theme.text : theme.textSoft },
                      active && { fontWeight: "600" },
                    ]}
                    numberOfLines={1}
                  >
                    {item.node.title || "Untitled"}
                  </Text>
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Options for ${item.node.title || "Untitled"}`}
                  hitSlop={6}
                  style={styles.rowActionBtn}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setMenuNode(item.node);
                  }}
                >
                  <IconMoreHorizontal size={15} color={theme.textMuted} />
                </Pressable>
              </View>
            );
          }}
        />

        {/* Pinned Bookmarks & Trash Bar */}
        <View style={[styles.trashBar, { borderTopColor: theme.border }]}>
          {onOpenBookmarks && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open bookmarks"
              style={({ pressed }) => [
                styles.trashBtn,
                pressed && { backgroundColor: theme.surfaceHover },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                onClose();
                onOpenBookmarks();
              }}
            >
              <IconStar size={14} color={theme.accent} />
              <Text style={[styles.trashTxt, { color: theme.textSoft }]}>Bookmarks</Text>
              {bookmarksCount > 0 && (
                <View style={[styles.trashBadge, { backgroundColor: theme.pillBg }]}>
                  <Text style={[styles.trashBadgeTxt, { color: theme.textMuted }]}>
                    {bookmarksCount}
                  </Text>
                </View>
              )}
            </Pressable>
          )}
          <Pressable
            style={({ pressed }) => [styles.trashBtn, pressed && { backgroundColor: theme.surfaceHover }]}
            onPress={() => {
              void Haptics.selectionAsync();
              onClose();
              onOpenTrash();
            }}
          >
            <IconTrash size={14} color={theme.textMuted} />
            <Text style={[styles.trashTxt, { color: theme.textSoft }]}>Trash</Text>
            {trashCount > 0 && (
              <View style={[styles.trashBadge, { backgroundColor: theme.pillBg }]}>
                <Text style={[styles.trashBadgeTxt, { color: theme.textMuted }]}>{trashCount}</Text>
              </View>
            )}
          </Pressable>
        </View>

        {/* Pinned Vault Footer */}
        <View style={[styles.vaultFooter, { borderTopColor: theme.border }]}>
          <Pressable
            style={({ pressed }) => [
              styles.vaultTrigger,
              pressed && { backgroundColor: theme.surfaceHover },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              onClose();
              onOpenVaultSwitcher();
            }}
          >
            <View
              style={[
                styles.statusDot,
                { backgroundColor: connected ? theme.ok : theme.textMuted },
              ]}
            />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.vaultName, { color: theme.text }]} numberOfLines={1}>
                {vaultDisplayName}
              </Text>
              <View style={styles.vaultSubRow}>
                <Text style={[styles.vaultServer, { color: theme.textMuted }]} numberOfLines={1}>
                  {serverLabel}
                </Text>
                <Text style={[styles.vaultSep, { color: theme.textDim }]}>·</Text>
                <Text
                  style={[
                    styles.vaultState,
                    { color: connected ? theme.textMuted : theme.err },
                  ]}
                  numberOfLines={1}
                >
                  {connected ? "Saved" : "Offline"}
                </Text>
              </View>
            </View>
            <IconChevronsUpDown size={14} color={theme.textMuted} />
          </Pressable>
        </View>
      </Animated.View>

      {/* Row Context Action Sheet (⋯) */}
      <BottomSheet
        visible={menuNode !== null}
        onClose={() => setMenuNode(null)}
        title={menuNode?.title || "Untitled"}
      >
        {menuNode && (
          <View style={styles.menuBody}>
            <Pressable
              style={styles.menuRow}
              onPress={() => {
                const target = menuNode;
                setMenuNode(null);
                void Haptics.selectionAsync();
                onOpenNodeNewTab(target);
                onClose();
              }}
            >
              <IconExternalLink size={16} color={theme.textSoft} />
              <Text style={[styles.menuRowTxt, { color: theme.text }]}>Open in new tab</Text>
            </Pressable>

            {!isViewer && (
              <Pressable
                style={styles.menuRow}
                onPress={() => {
                  const target = menuNode;
                  void Haptics.selectionAsync();
                  onClose();
                  deferAfterMenuClose(() => onNewPage(target));
                }}
              >
                <IconFolderPlus size={16} color={theme.textSoft} />
                <Text style={[styles.menuRowTxt, { color: theme.text }]}>New subpage</Text>
              </Pressable>
            )}

            <Pressable
              style={styles.menuRow}
              onPress={() => {
                const target = menuNode;
                setMenuNode(null);
                void Haptics.selectionAsync();
                onToggleFavorite(target.id);
              }}
            >
              <IconStar
                size={16}
                color={favoriteIds.includes(menuNode.id) ? theme.warn : theme.textSoft}
                filled={favoriteIds.includes(menuNode.id)}
              />
              <Text style={[styles.menuRowTxt, { color: theme.text }]}>
                {favoriteIds.includes(menuNode.id)
                  ? "Unpin from Favorites"
                  : "Pin to Favorites"}
              </Text>
            </Pressable>

            <Pressable
              style={styles.menuRow}
              onPress={() => {
                const target = menuNode;
                void Haptics.selectionAsync();
                onClose();
                deferAfterMenuClose(() => onOpenPageSettings(target));
              }}
            >
              <IconSettings size={16} color={theme.accent} />
              <Text style={[styles.menuRowTxt, { color: theme.text }]}>Page settings</Text>
            </Pressable>

            {!isViewer && (
              <>
                <Pressable
                  style={styles.menuRow}
                  onPress={() => {
                    const target = menuNode;
                    deferAfterMenuClose(() => {
                      if (!visibleRef.current) return;
                      setRenameDraft(target.title || "");
                      setRenameNode(target);
                    });
                  }}
                >
                  <IconEdit size={16} color={theme.textSoft} />
                  <Text style={[styles.menuRowTxt, { color: theme.text }]}>Rename</Text>
                </Pressable>

                <View style={[styles.menuSep, { backgroundColor: theme.border }]} />

                <Pressable
                  style={styles.menuRow}
                  onPress={() => {
                    const target = menuNode;
                    deferAfterMenuClose(() => {
                      Alert.alert("Move to Trash", `Move "${target.title || "Untitled"}" to Trash?`, [
                        { text: "Cancel", style: "cancel" },
                        {
                          text: "Move to Trash",
                          style: "destructive",
                          onPress: () => onTrashPage(target),
                        },
                      ]);
                    });
                  }}
                >
                  <IconTrash size={16} color={theme.err} />
                  <Text style={[styles.menuRowTxt, { color: theme.err }]}>Move to Trash</Text>
                </Pressable>
              </>
            )}
          </View>
        )}
      </BottomSheet>

      {/* Rename Bottom Sheet */}
      <BottomSheet
        visible={renameNode !== null}
        onClose={() => setRenameNode(null)}
        title="Rename page"
      >
        {renameNode && (
          <View style={styles.renameBody}>
            <TextInput
              style={[
                styles.renameInput,
                {
                  backgroundColor: theme.bgInput,
                  borderColor: theme.borderStrong,
                  color: theme.text,
                },
              ]}
              value={renameDraft}
              onChangeText={setRenameDraft}
              placeholder="Page title"
              placeholderTextColor={theme.textMuted}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={() => commitRename(renameNode, renameDraft)}
            />
            <View style={styles.renameActions}>
              <Pressable
                style={[styles.renameBtn, { borderColor: theme.border }]}
                onPress={() => setRenameNode(null)}
              >
                <Text style={{ color: theme.textSoft, fontWeight: "500" }}>Cancel</Text>
              </Pressable>
              <Pressable
                style={[styles.renameBtn, { backgroundColor: theme.accent, borderColor: theme.accent }]}
                onPress={() => commitRename(renameNode, renameDraft)}
              >
                <Text style={{ color: theme.accentText, fontWeight: "600" }}>Save</Text>
              </Pressable>
            </View>
          </View>
        )}
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: "#000",
  },
  drawer: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: 0,
    borderRightWidth: StyleSheet.hairlineWidth,
    shadowColor: "#000",
    shadowOpacity: 0.42,
    shadowRadius: 20,
    shadowOffset: { width: 8, height: 0 },
    elevation: 18,
  },
  filterWrap: {
    paddingHorizontal: 10,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  filterBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 34,
    paddingHorizontal: 10,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  filterInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  periodicBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  periodicChip: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 5,
    paddingHorizontal: 6,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
  },
  periodicChipTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  listContent: {
    paddingVertical: 6,
    paddingBottom: 16,
  },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingTop: 12,
    paddingBottom: 4,
  },
  sectionHeadLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  sectionHeadTxt: {
    fontSize: 11.5,
    fontWeight: "600",
    letterSpacing: 0.3,
  },
  headAddBtn: {
    width: 26,
    height: 26,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyHint: {
    fontSize: 12.5,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  treeRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 40,
    paddingHorizontal: 8,
    marginHorizontal: 6,
    borderRadius: 7,
    gap: 4,
  },
  chevBtn: {
    width: 22,
    height: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  leafDot: {
    width: 3.5,
    height: 3.5,
    borderRadius: 2,
    opacity: 0.55,
  },
  treeMainTap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 38,
    minWidth: 0,
  },
  treeLabel: {
    flex: 1,
    fontSize: 14,
  },
  rowActionBtn: {
    width: 28,
    height: 28,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  trashBar: {
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  trashBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 7,
  },
  trashTxt: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: "500",
  },
  trashBadge: {
    paddingHorizontal: 7,
    paddingVertical: 1,
    borderRadius: 999,
  },
  trashBadgeTxt: {
    fontSize: 11,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
  },
  vaultFooter: {
    paddingHorizontal: 8,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  vaultTrigger: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 8,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  vaultName: {
    fontSize: 13.5,
    fontWeight: "600",
  },
  vaultSubRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    marginTop: 1,
  },
  vaultServer: {
    fontSize: 11,
    flexShrink: 1,
  },
  vaultSep: {
    fontSize: 11,
  },
  vaultState: {
    fontSize: 11,
    fontWeight: "500",
  },
  menuBody: {
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  menuRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 44,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 10,
  },
  menuRowTxt: {
    fontSize: 15,
    fontWeight: "500",
  },
  menuSep: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 4,
    marginHorizontal: 12,
  },
  renameBody: {
    padding: 16,
    gap: 12,
  },
  renameInput: {
    height: 44,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 15.5,
  },
  renameActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
  },
  renameBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 8,
    borderWidth: 1,
  },
});
