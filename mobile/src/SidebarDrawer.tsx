import * as Haptics from "expo-haptics";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Animated,
  FlatList,
  PanResponder,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BottomSheet, useSheetMounted } from "./BottomSheet";
import {
  IconBell,
  IconCalendar,
  IconCheckSquare,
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
import { scaledFont, useTheme } from "./theme";
import {
  isBackingList,
  isCollectionPage,
  isCollectionRow,
  isLegacyTemplateNode,
  isSidebarHidden,
  isTrashedNode,
  type SavedServer,
  type TrackrNode,
  type VaultMetaIndex,
  type Workspace,
} from "./types";

type SidebarRow =
  | { kind: "fav-head"; key: string }
  | { kind: "fav"; key: string; node: TrackrNode }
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

export const SIDEBAR_TREE_ROW_HEIGHT = 40;
export const SIDEBAR_SECTION_HEAD_HEIGHT = 42;
export const SIDEBAR_EMPTY_HINT_HEIGHT = 30;

export function sidebarRowHeightForKind(kind: SidebarRow["kind"]): number {
  switch (kind) {
    case "fav-head":
    case "pages-head":
    case "match-head":
    case "hidden-head":
      return SIDEBAR_SECTION_HEAD_HEIGHT;
    case "empty-pages":
    case "match-empty":
      return SIDEBAR_EMPTY_HINT_HEIGHT;
    default:
      return SIDEBAR_TREE_ROW_HEIGHT;
  }
}

export function computeSidebarRowLayouts(
  rows: ReadonlyArray<{ kind: SidebarRow["kind"] }>,
): Array<{ length: number; offset: number; index: number }> {
  const layouts = new Array<{ length: number; offset: number; index: number }>(rows.length);
  let offset = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const length = sidebarRowHeightForKind(rows[i].kind);
    layouts[i] = { length, offset, index: i };
    offset += length;
  }
  return layouts;
}

const sidebarKeyExtractor = (item: SidebarRow) => item.key;

export interface SidebarDrawerProps {
  visible: boolean;
  drawerAnim: Animated.Value;
  nodes: TrackrNode[];
  vaultMetaIndex?: VaultMetaIndex;
  currentPageId: number | null;
  favoriteIds: number[];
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
  onToggleExpanded: (nodeId: number) => void;
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  onRevealActivePage?: () => void;
  onOpenBookmarks?: () => void;
  bookmarksCount?: number;
  onOpenTasks?: () => void;
  onRefresh?: () => Promise<void> | void;
  onNewPage: (parent: TrackrNode | null) => void;
  onOpenPageSettings: (node: TrackrNode) => void;
  onRenamePage: (node: TrackrNode, nextTitle: string) => Promise<void>;
  onTrashPage: (node: TrackrNode) => void;
  onOpenTrash: () => void;
  onOpenVaultSwitcher: () => void;
  onOpenSettings?: () => void;
  onOpenNotifications?: () => void;
  unreadNotifications?: number;
  isViewer?: boolean;
}

interface SidebarRowThemeStyles {
  activeBg: { backgroundColor: string };
  labelActive: { color: string; fontWeight: "600"; fontSize: number };
  labelSoft: { color: string; fontSize: number };
  labelMuted: { color: string; fontSize: number };
  leafDot: { backgroundColor: string };
  sectionHeadTxt: { color: string; fontSize: number };
  emptyHint: { color: string; fontSize: number };
  iconActiveColor: string;
  iconMutedColor: string;
  accentColor: string;
  textDimColor: string;
}

const MAX_VISUAL_INDENT_DEPTH = 5;
const DEPTH_PAD_CACHE = new Map<number, { paddingLeft: number }>();
function depthPaddingStyle(depth: number): { paddingLeft: number } {
  const clamped = Math.min(Math.max(0, depth), MAX_VISUAL_INDENT_DEPTH);
  let hit = DEPTH_PAD_CACHE.get(clamped);
  if (!hit) {
    hit = { paddingLeft: 6 + clamped * 14 };
    DEPTH_PAD_CACHE.set(clamped, hit);
  }
  return hit;
}

const SidebarTreeRow = memo(function SidebarTreeRow({
  node,
  kind,
  active,
  depth = 0,
  hasChildren = false,
  expanded = false,
  themeStyles,
  onPressNode,
  onLongPressNode,
  onToggleExpanded,
}: {
  node: TrackrNode;
  kind: "fav" | "hidden" | "match" | "tree";
  active: boolean;
  depth?: number;
  hasChildren?: boolean;
  expanded?: boolean;
  themeStyles: SidebarRowThemeStyles;
  onPressNode: (node: TrackrNode) => void;
  onLongPressNode: (node: TrackrNode) => void;
  onToggleExpanded: (nodeId: number) => void;
}) {
  const iconColor = active ? themeStyles.iconActiveColor : themeStyles.iconMutedColor;
  const title = node.title || "Untitled";
  const isDaily = /^\d{4}-\d{2}-\d{2}$/.test(title.trim());
  const icon = isCollectionPage(node) ? (
    <IconDatabase size={14} color={iconColor} />
  ) : isDaily ? (
    <IconCalendar size={14} color={iconColor} />
  ) : (
    <IconFileText size={14} color={iconColor} />
  );

  const labelStyle = active
    ? themeStyles.labelActive
    : kind === "hidden"
      ? themeStyles.labelMuted
      : themeStyles.labelSoft;

  return (
    <View
      style={[
        styles.treeRow,
        kind === "tree" ? depthPaddingStyle(depth) : undefined,
        active ? themeStyles.activeBg : undefined,
      ]}
    >
      {kind === "tree" ? (
        hasChildren ? (
          <Pressable
            hitSlop={8}
            style={styles.chevBtn}
            onPress={() => {
              void Haptics.selectionAsync();
              onToggleExpanded(node.id);
            }}
          >
            {expanded ? (
              <IconChevronDown size={13} color={themeStyles.iconMutedColor} />
            ) : (
              <IconChevronRight size={13} color={themeStyles.iconMutedColor} />
            )}
          </Pressable>
        ) : (
          <View style={styles.chevBtn}>
            <View style={[styles.leafDot, themeStyles.leafDot]} />
          </View>
        )
      ) : null}

      <Pressable
        style={styles.treeMainTap}
        onPress={() => onPressNode(node)}
        onLongPress={() => onLongPressNode(node)}
      >
        {icon}
        <Text style={[styles.treeLabel, labelStyle]} numberOfLines={1}>
          {title}
        </Text>
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Actions for ${title}`}
        style={({ pressed }) => [styles.rowMenuBtn, pressed && { opacity: 0.55 }]}
        onPress={() => onLongPressNode(node)}
      >
        <IconMoreHorizontal size={15} color={themeStyles.iconMutedColor} />
      </Pressable>
    </View>
  );
});

export const SidebarDrawer = memo(function SidebarDrawer({
  visible,
  drawerAnim,
  nodes,
  vaultMetaIndex,
  currentPageId,
  favoriteIds,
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
  onToggleExpanded,
  onExpandAll,
  onCollapseAll,
  onRevealActivePage,
  onOpenBookmarks,
  bookmarksCount = 0,
  onOpenTasks,
  onRefresh,
  onNewPage,
  onOpenPageSettings,
  onRenamePage,
  onTrashPage,
  onOpenTrash,
  onOpenVaultSwitcher,
  onOpenSettings,
  onOpenNotifications,
  unreadNotifications = 0,
  isViewer = false,
}: SidebarDrawerProps) {
  const { theme, scaleFactor, sidebarSort, setSidebarSort } = useTheme();
  const insets = useSafeAreaInsets();
  const { width: winWidth } = useWindowDimensions();
  const drawerWidth = Math.min(320, Math.round(winWidth * 0.85));
  const [filterText, setFilterText] = useState("");
  const [refreshing, setRefreshing] = useState(false);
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
    const active = nodes.filter((n) => !isTrashedNode(n) && !isLegacyTemplateNode(n));
    const sharedById = vaultMetaIndex?.byId;
    const byId = sharedById ?? new Map(active.map((n) => [n.id, n]));
    const getActiveById = (id: number): TrackrNode | undefined => {
      const hit = byId.get(id);
      if (!hit) return undefined;
      if (sharedById && (isTrashedNode(hit) || isLegacyTemplateNode(hit))) return undefined;
      return hit;
    };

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
      .map((id) => getActiveById(id))
      .filter((x): x is TrackrNode => x !== undefined && !isBackingList(x));
    if (favNodes.length > 0) {
      out.push({ kind: "fav-head", key: "fav-head" });
      for (const f of favNodes) {
        out.push({ kind: "fav", key: `fav-${f.id}`, node: f });
      }
    }

    // 2. Hierarchical Page Tree (excludes collection rows, sidebar-hidden pages, and private backing lists)
    const isTreeExcluded = (n: TrackrNode) =>
      isCollectionRow(n) || isSidebarHidden(n) || isBackingList(n);
    const treeChildren = new Map<number | null, TrackrNode[]>();
    for (const n of active) {
      if (isTreeExcluded(n)) continue;
      let underExcluded = false;
      let walkId = n.parent_id;
      let guard = 0;
      while (walkId !== null && guard < 32) {
        const anc = getActiveById(walkId);
        if (!anc) break;
        if (isTreeExcluded(anc)) {
          underExcluded = true;
          break;
        }
        walkId = anc.parent_id;
        guard++;
      }
      if (underExcluded) continue;
      const pid = n.parent_id !== null && getActiveById(n.parent_id) ? n.parent_id : null;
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
            hasChildren: kids.length > 0,
            expanded: isExp,
          });
          if (kids.length > 0 && isExp && depth < 32) {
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
  }, [visible, nodes, vaultMetaIndex, filterTerm, favoriteIds, hiddenCollapsed, expandedIds, sidebarSort]);

  const rowLayouts = useMemo(() => computeSidebarRowLayouts(rows), [rows]);
  const getSidebarItemLayout = useCallback(
    (_data: ArrayLike<SidebarRow> | null | undefined, index: number) =>
      rowLayouts[index] ?? {
        length: SIDEBAR_TREE_ROW_HEIGHT,
        offset: index * SIDEBAR_TREE_ROW_HEIGHT,
        index,
      },
    [rowLayouts],
  );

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

  const rowThemeStyles = useMemo<SidebarRowThemeStyles>(() => {
    const labelFs = scaledFont(14, scaleFactor);
    const headFs = scaledFont(11, scaleFactor);
    const hintFs = scaledFont(12.5, scaleFactor);
    return {
      activeBg: { backgroundColor: theme.surfaceHover },
      labelActive: { color: theme.text, fontWeight: "600", fontSize: labelFs },
      labelSoft: { color: theme.textSoft, fontSize: labelFs },
      labelMuted: { color: theme.textMuted, fontSize: labelFs },
      leafDot: { backgroundColor: theme.textDim },
      sectionHeadTxt: { color: theme.textMuted, fontSize: headFs },
      emptyHint: { color: theme.textMuted, fontSize: hintFs },
      iconActiveColor: theme.accent,
      iconMutedColor: theme.textMuted,
      accentColor: theme.accent,
      textDimColor: theme.textDim,
    };
  }, [theme, scaleFactor]);

  const handlePressRowNode = useCallback(
    (node: TrackrNode) => {
      void Haptics.selectionAsync();
      onOpenNode(node);
      onClose();
    },
    [onOpenNode, onClose],
  );

  const handleLongPressRowNode = useCallback((node: TrackrNode) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    setMenuNode(node);
  }, []);

  const menuSheetMounted = useSheetMounted(menuNode !== null);
  const renameSheetMounted = useSheetMounted(renameNode !== null);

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
            paddingLeft: insets.left,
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
              keyboardAppearance={theme.mode}
              accessibilityLabel="Filter sidebar pages"
              value={filterText}
              onChangeText={setFilterText}
              returnKeyType="search"
              autoCorrect={false}
            />
            {filterText ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear sidebar filter"
                onPress={() => setFilterText("")}
                hitSlop={8}
              >
                <IconX size={14} color={theme.textMuted} />
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* Scrollable Sections & Virtualized Tree */}
        <FlatList
          ref={flatListRef}
          data={rows}
          keyExtractor={sidebarKeyExtractor}
          getItemLayout={getSidebarItemLayout}
          style={{ flex: 1 }}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.listContent}
          initialNumToRender={18}
          maxToRenderPerBatch={14}
          windowSize={5}
          removeClippedSubviews
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => {
                  setRefreshing(true);
                  void Promise.resolve(onRefresh()).finally(() => setRefreshing(false));
                }}
                tintColor={theme.accent}
              />
            ) : undefined
          }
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
                    <IconStar size={11} color={rowThemeStyles.iconMutedColor} filled />
                    <Text style={[styles.sectionHeadTxt, rowThemeStyles.sectionHeadTxt]}>
                      Favorites
                    </Text>
                  </View>
                </View>
              );
            }

            if (item.kind === "fav" || item.kind === "hidden" || item.kind === "match") {
              return (
                <SidebarTreeRow
                  node={item.node}
                  kind={item.kind}
                  active={item.node.id === currentPageId}
                  themeStyles={rowThemeStyles}
                  onPressNode={handlePressRowNode}
                  onLongPressNode={handleLongPressRowNode}
                  onToggleExpanded={onToggleExpanded}
                />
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
                      <IconChevronRight size={12} color={rowThemeStyles.iconMutedColor} />
                    ) : (
                      <IconChevronDown size={12} color={rowThemeStyles.iconMutedColor} />
                    )}
                    <Text style={[styles.sectionHeadTxt, rowThemeStyles.sectionHeadTxt]}>
                      ◌ Hidden ({item.count})
                    </Text>
                  </View>
                </Pressable>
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
              const showExpand = Boolean(onExpandAll && hasParentFolders && hasCollapsedFolders);
              const showCollapse = !showExpand && Boolean(onCollapseAll && hasExpanded);
              return (
                <View style={styles.sectionHead}>
                  <Text style={[styles.sectionHeadTxt, rowThemeStyles.sectionHeadTxt]} numberOfLines={1}>
                    Pages
                  </Text>
                  <View style={styles.headActions}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Sort pages: ${sortLabel}`}
                      onPress={cycleSort}
                      style={({ pressed }) => [styles.headSortBtn, pressed && { opacity: 0.65 }]}
                    >
                      <View
                        style={[
                          styles.headSortPill,
                          {
                            backgroundColor:
                              sidebarSort === "manual" ? theme.bgInput : theme.accentBg,
                            borderColor:
                              sidebarSort === "manual" ? theme.border : theme.accentBorder,
                          },
                        ]}
                      >
                        <IconChevronsUpDown
                          size={11}
                          color={
                            sidebarSort === "manual"
                              ? rowThemeStyles.iconMutedColor
                              : rowThemeStyles.accentColor
                          }
                        />
                        <Text
                          style={[
                            styles.headSortTxt,
                            {
                              color:
                                sidebarSort === "manual"
                                  ? theme.textSoft
                                  : rowThemeStyles.accentColor,
                            },
                          ]}
                          numberOfLines={1}
                        >
                          {sortLabel}
                        </Text>
                      </View>
                    </Pressable>
                    {showExpand && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Expand all folders"
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onExpandAll?.();
                        }}
                        style={({ pressed }) => [styles.headIconBtn, pressed && { opacity: 0.6 }]}
                      >
                        <IconChevronDown size={15} color={rowThemeStyles.iconMutedColor} />
                      </Pressable>
                    )}
                    {showCollapse && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Collapse all folders"
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onCollapseAll?.();
                        }}
                        style={({ pressed }) => [styles.headIconBtn, pressed && { opacity: 0.6 }]}
                      >
                        <IconChevronRight size={15} color={rowThemeStyles.iconMutedColor} />
                      </Pressable>
                    )}
                    {onRevealActivePage && currentPageId !== null && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Reveal active page"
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
                        style={({ pressed }) => [styles.headIconBtn, pressed && { opacity: 0.6 }]}
                      >
                        <IconMapPin size={14} color={rowThemeStyles.iconMutedColor} />
                      </Pressable>
                    )}
                    {!isViewer && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="New page"
                        style={({ pressed }) => [styles.headIconBtn, pressed && { opacity: 0.6 }]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          onClose();
                          onNewPage(null);
                        }}
                      >
                        <IconPlus size={16} color={rowThemeStyles.iconMutedColor} />
                      </Pressable>
                    )}
                  </View>
                </View>
              );
            }

            if (item.kind === "empty-pages") {
              return (
                <Text style={[styles.emptyHint, rowThemeStyles.emptyHint]}>
                  {isViewer ? "No pages yet" : "Tap + to add a page"}
                </Text>
              );
            }

            if (item.kind === "match-head") {
              return (
                <View style={styles.sectionHead}>
                  <Text style={[styles.sectionHeadTxt, rowThemeStyles.sectionHeadTxt]}>
                    Matching pages ({item.count})
                  </Text>
                </View>
              );
            }

            if (item.kind === "match-empty") {
              return (
                <Text style={[styles.emptyHint, rowThemeStyles.emptyHint]}>
                  No matching pages
                </Text>
              );
            }

            // Hierarchical page tree row
            return (
              <SidebarTreeRow
                node={item.node}
                kind="tree"
                active={item.node.id === currentPageId}
                depth={item.depth}
                hasChildren={item.hasChildren}
                expanded={item.expanded}
                themeStyles={rowThemeStyles}
                onPressNode={handlePressRowNode}
                onLongPressNode={handleLongPressRowNode}
                onToggleExpanded={onToggleExpanded}
              />
            );
          }}
        />

        {/* Sidebar Footer: Quick Utility Strip + Vault Switcher & Direct Settings */}
        <View style={[styles.footerContainer, { borderTopColor: theme.border }]}>
          <View style={[styles.footerUtilityRow, { borderBottomColor: theme.border }]}>
            {onOpenTasks && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open Tasks Inbox"
                style={({ pressed }) => [
                  styles.footerUtilBtn,
                  pressed && { backgroundColor: theme.surfaceHover },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onClose();
                  onOpenTasks();
                }}
              >
                <IconCheckSquare size={16} color={theme.ok} />
              </Pressable>
            )}
            {onOpenNotifications && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  unreadNotifications > 0
                    ? `Notifications (${unreadNotifications} unread)`
                    : "Notifications inbox"
                }
                style={({ pressed }) => [
                  styles.footerUtilBtn,
                  pressed && { backgroundColor: theme.surfaceHover },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onClose();
                  onOpenNotifications();
                }}
              >
                <IconBell
                  size={16}
                  color={unreadNotifications > 0 ? theme.accent : theme.textMuted}
                />
                {unreadNotifications > 0 && (
                  <Text style={[styles.footerCountTxt, { color: theme.accent }]}>
                    {unreadNotifications > 99 ? "99+" : unreadNotifications}
                  </Text>
                )}
              </Pressable>
            )}
            {onOpenBookmarks && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  bookmarksCount > 0 ? `Bookmarks (${bookmarksCount})` : "Bookmarks"
                }
                style={({ pressed }) => [
                  styles.footerUtilBtn,
                  pressed && { backgroundColor: theme.surfaceHover },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onClose();
                  onOpenBookmarks();
                }}
              >
                <IconStar size={16} color={bookmarksCount > 0 ? theme.accent : theme.textMuted} />
                {bookmarksCount > 0 && (
                  <Text style={[styles.footerCountTxt, { color: theme.textMuted }]}>
                    {bookmarksCount}
                  </Text>
                )}
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={trashCount > 0 ? `Trash (${trashCount})` : "Trash"}
              style={({ pressed }) => [
                styles.footerUtilBtn,
                pressed && { backgroundColor: theme.surfaceHover },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                onClose();
                onOpenTrash();
              }}
            >
              <IconTrash size={16} color={theme.textMuted} />
              {trashCount > 0 && (
                <Text style={[styles.footerCountTxt, { color: theme.textMuted }]}>
                  {trashCount}
                </Text>
              )}
            </Pressable>
          </View>

          <View style={styles.vaultFooter}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Switch vault (${vaultDisplayName})`}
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
                  { backgroundColor: connected ? theme.ok : theme.err },
                ]}
              />
              <Text style={[styles.vaultName, { color: theme.text }]} numberOfLines={1}>
                {vaultDisplayName}
              </Text>
              <IconChevronsUpDown size={13} color={theme.textDim} />
            </Pressable>

            {onOpenSettings && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="App Settings"
                style={({ pressed }) => [
                  styles.footerSettingsBtn,
                  pressed && { backgroundColor: theme.surfaceHover },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onClose();
                  onOpenSettings();
                }}
              >
                <IconSettings size={17} color={theme.textSoft} />
              </Pressable>
            )}
          </View>
        </View>
      </Animated.View>

      {/* Row Context Action Sheet (⋯) */}
      {menuSheetMounted && (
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
                      Alert.alert(
                        "Move to Trash?",
                        `Move "${target.title || "Untitled"}" to Trash? You can restore it from Trash later.`,
                        [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Move to Trash",
                            style: "destructive",
                            onPress: () => onTrashPage(target),
                          },
                        ],
                      );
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
      )}

      {/* Rename Bottom Sheet */}
      {renameSheetMounted && (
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
              keyboardAppearance={theme.mode}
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
      )}
    </View>
  );
});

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
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
  },
  filterInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  listContent: {
    paddingVertical: 6,
    paddingBottom: 16,
  },
  sectionHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    height: SIDEBAR_SECTION_HEAD_HEIGHT,
    paddingHorizontal: 10,
    paddingVertical: 0,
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
    flexShrink: 1,
  },
  headActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  headSortBtn: {
    minHeight: 40,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 2,
  },
  headSortPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  headIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  headSortTxt: {
    fontSize: 11.5,
    fontWeight: "600",
  },
  emptyHint: {
    fontSize: 12.5,
    lineHeight: 18,
    height: SIDEBAR_EMPTY_HINT_HEIGHT,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  treeRow: {
    flexDirection: "row",
    alignItems: "center",
    height: SIDEBAR_TREE_ROW_HEIGHT,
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
  rowMenuBtn: {
    width: 36,
    height: 40,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  footerContainer: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footerUtilityRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 6,
    paddingVertical: 3,
    gap: 2,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  footerUtilBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    minHeight: 40,
    borderRadius: 8,
  },
  vaultFooter: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  vaultTrigger: {
    flex: 1,
    minWidth: 0,
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: 8,
  },
  footerSettingsBtn: {
    width: 40,
    height: 40,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    flexShrink: 0,
  },
  vaultName: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: "600",
  },
  footerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  footerIconBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    minHeight: 36,
    paddingHorizontal: 8,
    borderRadius: 7,
  },
  footerCountTxt: {
    fontSize: 11,
    fontWeight: "600",
    fontVariant: ["tabular-nums"],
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
