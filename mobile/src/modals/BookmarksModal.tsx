import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { BottomSheet } from "../BottomSheet";
import { IconCheck, IconChevronDown, IconChevronRight, IconEdit, IconFolder, IconPlus, IconRestore, IconSearch, IconStar, IconTrash, IconX } from "../Icons";
import { extractNoteBlocks, extractNoteHeadings } from "../markdownUtils";
import { useTheme } from "../theme";
import { isBackingList, isTemplateNode, isTrashedNode, type TrackrNode } from "../types";
import { styles } from "./workspaceToolsStyles";

// ---------------------------------------------------------------------------
// 6. BookmarksModal (Bookmark Folders & Typed Bookmarks)
// ---------------------------------------------------------------------------

export type BookmarkItemKind = "node" | "heading" | "block" | "search" | "folder";

export interface BookmarkItem {
  id: string;
  kind: BookmarkItemKind;
  title: string;
  nodeId?: number;
  subpath?: string;
  query?: string;
  folderId?: string | null;
  collapsed?: boolean;
}

export type LegacyOrTypedBookmark = string | number | BookmarkItem;

/**
 * Normalizes mixed legacy string/number node-ID bookmarks and structured `BookmarkItem`
 * records into a clean, deduplicated `BookmarkItem[]` list.
 */
export function normalizeBookmarks(
  input: ReadonlyArray<LegacyOrTypedBookmark> | undefined,
  nodesById?: ReadonlyMap<number, TrackrNode>,
): BookmarkItem[] {
  if (!Array.isArray(input)) return [];
  const out: BookmarkItem[] = [];
  const seenIds = new Set<string>();

  for (const raw of input) {
    if (typeof raw === "number" || typeof raw === "string") {
      const numId = typeof raw === "number" ? raw : Number(String(raw).trim());
      if (!Number.isFinite(numId) || numId <= 0) continue;
      const id = `bm_node_${numId}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      const node = nodesById?.get(numId);
      out.push({
        id,
        kind: "node",
        title: node?.title || `Page #${numId}`,
        nodeId: numId,
        folderId: null,
      });
      continue;
    }

    if (!raw || typeof raw !== "object" || typeof raw.id !== "string") continue;
    if (seenIds.has(raw.id)) continue;
    const validKind: BookmarkItemKind =
      raw.kind === "node" ||
      raw.kind === "heading" ||
      raw.kind === "block" ||
      raw.kind === "search" ||
      raw.kind === "folder"
        ? raw.kind
        : "node";
    seenIds.add(raw.id);
    const resolvedTitle =
      raw.title?.trim() ||
      (raw.nodeId !== undefined ? nodesById?.get(raw.nodeId)?.title : "") ||
      (raw.query ? `search: ${raw.query}` : "Bookmark");
    out.push({
      id: raw.id,
      kind: validKind,
      title: resolvedTitle,
      nodeId: raw.nodeId,
      subpath: raw.subpath,
      query: raw.query,
      folderId: validKind === "folder" ? null : (raw.folderId ?? null),
      collapsed: validKind === "folder" ? Boolean(raw.collapsed) : undefined,
    });
  }

  return out;
}

function makeBookmarkId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export interface BookmarksModalProps {
  visible: boolean;
  onClose: () => void;
  bookmarks?: ReadonlyArray<LegacyOrTypedBookmark>;
  onChangeBookmarks?: (next: BookmarkItem[]) => void;
  nodes: TrackrNode[];
  activeNode?: TrackrNode | null;
  onOpenNode?: (node: TrackrNode) => void;
  onOpenBookmarkHeading?: (nodeId: number, subpath: string) => void;
  onOpenBookmarkSearch?: (query: string) => void;
  isViewer?: boolean;
}

export function BookmarksModal({
  visible,
  onClose,
  bookmarks,
  onChangeBookmarks,
  nodes,
  activeNode = null,
  onOpenNode,
  onOpenBookmarkHeading,
  onOpenBookmarkSearch,
  isViewer = false,
}: BookmarksModalProps) {
  const { theme } = useTheme();
  const [localItems, setLocalItems] = useState<BookmarkItem[]>([]);
  const [addPanel, setAddPanel] = useState<"none" | "folder" | "search" | "section">("none");
  const [folderDraft, setFolderDraft] = useState("");
  const [searchQueryDraft, setSearchQueryDraft] = useState("");
  const [searchTitleDraft, setSearchTitleDraft] = useState("");
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [movingItemId, setMovingItemId] = useState<string | null>(null);
  const [undoDelete, setUndoDelete] = useState<{ label: string; snapshot: BookmarkItem[] } | null>(null);
  const undoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearUndoTimer = useCallback(() => {
    if (undoTimerRef.current) {
      clearTimeout(undoTimerRef.current);
      undoTimerRef.current = null;
    }
  }, []);

  const nodesById = useMemo(() => {
    const map = new Map<number, TrackrNode>();
    for (const n of nodes) {
      if (!isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n)) {
        map.set(n.id, n);
      }
    }
    return map;
  }, [nodes]);

  const normalizedExternal = useMemo(
    () => normalizeBookmarks(bookmarks, nodesById),
    [bookmarks, nodesById],
  );

  const items = onChangeBookmarks ? normalizedExternal : localItems;

  useEffect(() => {
    if (visible && !onChangeBookmarks) {
      setLocalItems(normalizedExternal);
    }
  }, [visible, onChangeBookmarks, normalizedExternal]);

  useEffect(() => {
    if (!visible) {
      setAddPanel("none");
      setRenamingFolderId(null);
      setMovingItemId(null);
      clearUndoTimer();
      setUndoDelete(null);
    }
  }, [visible, clearUndoTimer]);

  useEffect(() => () => clearUndoTimer(), [clearUndoTimer]);

  const commit = useCallback(
    (updater: (prev: BookmarkItem[]) => BookmarkItem[]) => {
      const next = updater(items);
      if (onChangeBookmarks) {
        onChangeBookmarks(next);
      } else {
        setLocalItems(next);
      }
    },
    [items, onChangeBookmarks],
  );

  const folders = useMemo(
    () => items.filter((b) => b.kind === "folder"),
    [items],
  );

  const folderIdsSet = useMemo(
    () => new Set(folders.map((f) => f.id)),
    [folders],
  );

  const rootBookmarks = useMemo(
    () =>
      items.filter(
        (b) => b.kind !== "folder" && (!b.folderId || !folderIdsSet.has(b.folderId)),
      ),
    [items, folderIdsSet],
  );

  const bookmarksByFolder = useMemo(() => {
    const map = new Map<string, BookmarkItem[]>();
    for (const f of folders) map.set(f.id, []);
    for (const b of items) {
      if (b.kind !== "folder" && b.folderId && map.has(b.folderId)) {
        map.get(b.folderId)!.push(b);
      }
    }
    return map;
  }, [items, folders]);

  const activeSections = useMemo(() => {
    if (!visible || !activeNode) return { headings: [], blocks: [] };
    const body = activeNode.body_md || "";
    return {
      headings: extractNoteHeadings(body),
      blocks: extractNoteBlocks(body),
    };
  }, [visible, activeNode]);

  const activePageAlreadyBookmarked = useMemo(
    () =>
      Boolean(
        activeNode &&
          items.some((b) => b.kind === "node" && b.nodeId === activeNode.id),
      ),
    [activeNode, items],
  );

  const handleAddFolder = () => {
    const name = folderDraft.trim();
    if (!name) return;
    commit((prev) => [
      ...prev,
      { id: makeBookmarkId("bm_dir"), kind: "folder", title: name, folderId: null, collapsed: false },
    ]);
    setFolderDraft("");
    setAddPanel("none");
  };

  const handleRenameFolder = (folderId: string) => {
    const nextName = renameDraft.trim();
    if (!nextName) {
      setRenamingFolderId(null);
      return;
    }
    commit((prev) =>
      prev.map((b) => (b.id === folderId ? { ...b, title: nextName } : b)),
    );
    setRenamingFolderId(null);
    setRenameDraft("");
  };

  const scheduleUndo = (label: string, snapshot: BookmarkItem[]) => {
    clearUndoTimer();
    setUndoDelete({ label, snapshot });
    undoTimerRef.current = setTimeout(() => {
      undoTimerRef.current = null;
      setUndoDelete(null);
    }, 4000);
  };

  const handleUndoDelete = () => {
    if (!undoDelete) return;
    const prevSnapshot = undoDelete.snapshot;
    clearUndoTimer();
    setUndoDelete(null);
    commit(() => prevSnapshot);
  };

  const handleDeleteFolder = (folderId: string) => {
    const target = items.find((b) => b.id === folderId);
    const snapshot = items;
    commit((prev) =>
      prev
        .filter((b) => b.id !== folderId)
        .map((b) => (b.folderId === folderId ? { ...b, folderId: null } : b)),
    );
    scheduleUndo(`Removed folder "${target?.title || "Folder"}"`, snapshot);
  };

  const handleToggleFolderCollapse = (folderId: string) => {
    commit((prev) =>
      prev.map((b) => (b.id === folderId ? { ...b, collapsed: !b.collapsed } : b)),
    );
  };

  const handleBookmarkActivePage = () => {
    if (!activeNode || activePageAlreadyBookmarked) return;
    commit((prev) => [
      ...prev,
      {
        id: makeBookmarkId("bm_node"),
        kind: "node",
        title: activeNode.title || "Untitled",
        nodeId: activeNode.id,
        folderId: null,
      },
    ]);
  };

  const handleBookmarkSection = (kind: "heading" | "block", label: string, subpath: string) => {
    if (!activeNode) return;
    const dup = items.some(
      (b) => b.kind === kind && b.nodeId === activeNode.id && b.subpath === subpath,
    );
    if (dup) {
      setAddPanel("none");
      return;
    }
    commit((prev) => [
      ...prev,
      {
        id: makeBookmarkId(kind === "block" ? "bm_blk" : "bm_hdg"),
        kind,
        title: `${activeNode.title || "Untitled"}${subpath}`,
        nodeId: activeNode.id,
        subpath,
        query: label,
        folderId: null,
      },
    ]);
    setAddPanel("none");
  };

  const handleBookmarkSearch = () => {
    const q = searchQueryDraft.trim();
    if (!q) return;
    const title = searchTitleDraft.trim() || `search: ${q}`;
    commit((prev) => [
      ...prev,
      {
        id: makeBookmarkId("bm_srch"),
        kind: "search",
        title,
        query: q,
        folderId: null,
      },
    ]);
    setSearchQueryDraft("");
    setSearchTitleDraft("");
    setAddPanel("none");
  };

  const handleMoveBookmark = (itemId: string, targetFolderId: string | null) => {
    commit((prev) =>
      prev.map((b) => (b.id === itemId ? { ...b, folderId: targetFolderId } : b)),
    );
    setMovingItemId(null);
  };

  const handleDeleteBookmark = (itemId: string) => {
    const target = items.find((b) => b.id === itemId);
    const snapshot = items;
    commit((prev) => prev.filter((b) => b.id !== itemId));
    if (movingItemId === itemId) setMovingItemId(null);
    scheduleUndo(`Removed "${target?.title || "bookmark"}"`, snapshot);
  };

  const handleOpenBookmark = (bm: BookmarkItem) => {
    if (bm.kind === "search") {
      if (bm.query) {
        onClose();
        onOpenBookmarkSearch?.(bm.query);
      }
      return;
    }
    if ((bm.kind === "heading" || bm.kind === "block") && bm.nodeId !== undefined) {
      onClose();
      if (onOpenBookmarkHeading && bm.subpath) {
        onOpenBookmarkHeading(bm.nodeId, bm.subpath);
      } else {
        const target = nodesById.get(bm.nodeId);
        if (target) onOpenNode?.(target);
      }
      return;
    }
    if (bm.kind === "node" && bm.nodeId !== undefined) {
      const target = nodesById.get(bm.nodeId);
      if (target) {
        onClose();
        onOpenNode?.(target);
      }
    }
  };

  const renderBookmarkRow = (bm: BookmarkItem, indented = false) => {
    const isMoving = movingItemId === bm.id;
    const targetNode = bm.nodeId !== undefined ? nodesById.get(bm.nodeId) : undefined;
    const subtitle =
      bm.kind === "search"
        ? `search: ${bm.query || ""}`
        : bm.kind === "heading"
          ? `${targetNode?.title || "Page"}${bm.subpath || ""}`
          : bm.kind === "block"
            ? `${targetNode?.title || "Page"}${bm.subpath || ""}`
            : targetNode
              ? "Page"
              : "Missing page";

    const badge =
      bm.kind === "search"
        ? "Search"
        : bm.kind === "heading"
          ? "#Heading"
          : bm.kind === "block"
            ? "^Block"
            : null;

    return (
      <View key={bm.id} style={{ marginLeft: indented ? 14 : 0 }}>
        <Pressable
          onPress={() => handleOpenBookmark(bm)}
          style={({ pressed }) => [
            styles.paletteRow,
            {
              backgroundColor: pressed ? theme.surfaceHover : "transparent",
              borderColor: theme.border,
            },
          ]}
        >
          <View
            style={[
              styles.paletteIconBox,
              {
                backgroundColor:
                  bm.kind === "search"
                    ? theme.accentBg
                    : bm.kind === "heading" || bm.kind === "block"
                      ? theme.warnBg
                      : theme.pillBg,
              },
            ]}
          >
            {bm.kind === "search" ? (
              <IconSearch size={14} color={theme.accent} />
            ) : bm.kind === "heading" ? (
              <Text style={{ fontSize: 12, fontWeight: "700", color: theme.warn }}>#</Text>
            ) : bm.kind === "block" ? (
              <Text style={{ fontSize: 12, fontWeight: "700", color: theme.warn }}>^</Text>
            ) : (
              <IconStar size={14} color={theme.warn} filled />
            )}
          </View>
          <View style={styles.flex1}>
            <View style={styles.pageTitleAliasRow}>
              <Text
                style={[styles.rowTitle, { color: theme.text, flexShrink: 1 }]}
                numberOfLines={1}
              >
                {bm.title}
              </Text>
              {badge ? (
                <Text
                  style={[
                    styles.aliasPill,
                    { color: theme.textMuted, backgroundColor: theme.pillBg },
                  ]}
                >
                  {badge}
                </Text>
              ) : null}
            </View>
            <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
              {subtitle}
            </Text>
          </View>
          {!isViewer ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {folders.length > 0 ? (
                <Pressable
                  onPress={(e) => {
                    e.stopPropagation();
                    setMovingItemId(isMoving ? null : bm.id);
                  }}
                  hitSlop={6}
                  style={[
                    styles.iconBtnSmall,
                    { backgroundColor: isMoving ? theme.accentBg : theme.pillBg },
                  ]}
                >
                  <IconFolder size={13} color={isMoving ? theme.accent : theme.textSoft} />
                </Pressable>
              ) : null}
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  handleDeleteBookmark(bm.id);
                }}
                hitSlop={6}
                style={[styles.iconBtnSmall, { backgroundColor: theme.errBg }]}
              >
                <IconTrash size={13} color={theme.err} />
              </Pressable>
            </View>
          ) : null}
        </Pressable>

        {isMoving ? (
          <View
            style={[
              styles.movePickerBox,
              { backgroundColor: theme.bgElevated, borderColor: theme.border },
            ]}
          >
            <Text style={[styles.movePickerLabel, { color: theme.textMuted }]}>
              Move to folder:
            </Text>
            <View style={styles.movePickerChips}>
              <Pressable
                onPress={() => handleMoveBookmark(bm.id, null)}
                style={[
                  styles.paletteModeChip,
                  {
                    backgroundColor: !bm.folderId ? theme.accentBg : theme.pillBg,
                    borderColor: !bm.folderId ? theme.accentBorder : theme.border,
                  },
                ]}
              >
                <Text
                  style={[
                    styles.paletteModeChipText,
                    { color: !bm.folderId ? theme.accent : theme.textSoft },
                  ]}
                >
                  Root
                </Text>
              </Pressable>
              {folders.map((f) => {
                const active = bm.folderId === f.id;
                return (
                  <Pressable
                    key={f.id}
                    onPress={() => handleMoveBookmark(bm.id, f.id)}
                    style={[
                      styles.paletteModeChip,
                      {
                        backgroundColor: active ? theme.accentBg : theme.pillBg,
                        borderColor: active ? theme.accentBorder : theme.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.paletteModeChipText,
                        { color: active ? theme.accent : theme.textSoft },
                      ]}
                      numberOfLines={1}
                    >
                      {f.title}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : null}
      </View>
    );
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Bookmarks"
      heightFraction={0.82}
      avoidKeyboard
      headerRight={
        <Pressable
          onPress={onClose}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Close"
          style={({ pressed }) => [
            styles.iconBtnSmall,
            { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
          ]}
        >
          <IconX size={16} color={theme.textSoft} />
        </Pressable>
      }
    >
      {!isViewer ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={[styles.tabScroll, { borderBottomColor: theme.border }]}
          contentContainerStyle={styles.tabRow}
        >
          <Pressable
            onPress={() => setAddPanel(addPanel === "folder" ? "none" : "folder")}
            style={[
              styles.tabPill,
              {
                backgroundColor: addPanel === "folder" ? theme.accentBg : theme.pillBg,
                borderColor: addPanel === "folder" ? theme.accentBorder : "transparent",
              },
            ]}
          >
            <IconFolder size={13} color={addPanel === "folder" ? theme.accent : theme.textSoft} />
            <Text
              style={[
                styles.tabPillText,
                { color: addPanel === "folder" ? theme.accent : theme.textSoft },
              ]}
            >
              + Folder
            </Text>
          </Pressable>

          {activeNode ? (
            <Pressable
              disabled={activePageAlreadyBookmarked}
              onPress={handleBookmarkActivePage}
              style={[
                styles.tabPill,
                {
                  backgroundColor: activePageAlreadyBookmarked ? theme.okBg : theme.pillBg,
                  borderColor: activePageAlreadyBookmarked ? theme.ok : "transparent",
                },
              ]}
            >
              <IconStar
                size={13}
                color={activePageAlreadyBookmarked ? theme.ok : theme.warn}
                filled={activePageAlreadyBookmarked}
              />
              <Text
                style={[
                  styles.tabPillText,
                  { color: activePageAlreadyBookmarked ? theme.ok : theme.textSoft },
                ]}
              >
                {activePageAlreadyBookmarked ? "Page Bookmarked" : "+ This Page"}
              </Text>
            </Pressable>
          ) : null}

          {activeNode && (activeSections.headings.length > 0 || activeSections.blocks.length > 0) ? (
            <Pressable
              onPress={() => setAddPanel(addPanel === "section" ? "none" : "section")}
              style={[
                styles.tabPill,
                {
                  backgroundColor: addPanel === "section" ? theme.accentBg : theme.pillBg,
                  borderColor: addPanel === "section" ? theme.accentBorder : "transparent",
                },
              ]}
            >
              <Text
                style={[
                  styles.tabPillText,
                  { color: addPanel === "section" ? theme.accent : theme.textSoft },
                ]}
              >
                + Heading / Block
              </Text>
            </Pressable>
          ) : null}

          <Pressable
            onPress={() => setAddPanel(addPanel === "search" ? "none" : "search")}
            style={[
              styles.tabPill,
              {
                backgroundColor: addPanel === "search" ? theme.accentBg : theme.pillBg,
                borderColor: addPanel === "search" ? theme.accentBorder : "transparent",
              },
            ]}
          >
            <IconSearch size={13} color={addPanel === "search" ? theme.accent : theme.textSoft} />
            <Text
              style={[
                styles.tabPillText,
                { color: addPanel === "search" ? theme.accent : theme.textSoft },
              ]}
            >
              + Search
            </Text>
          </Pressable>
        </ScrollView>
      ) : null}

      {/* Inline Add Folder Form */}
      {addPanel === "folder" ? (
        <View style={[styles.bookmarkFormCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
          <TextInput
            value={folderDraft}
            onChangeText={setFolderDraft}
            onSubmitEditing={handleAddFolder}
            placeholder="New folder name..."
            placeholderTextColor={theme.textDim}
            autoFocus
            style={[styles.bookmarkFormInput, { color: theme.text, backgroundColor: theme.bgInput, borderColor: theme.border }]}
            keyboardAppearance={theme.mode}
          />
          <Pressable
            onPress={handleAddFolder}
            style={[styles.createStubBtn, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
          >
            <Text style={[styles.createStubText, { color: theme.accent }]}>Create</Text>
          </Pressable>
        </View>
      ) : null}

      {/* Inline Add Search Bookmark Form */}
      {addPanel === "search" ? (
        <View style={[styles.bookmarkFormCardCol, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
          <TextInput
            value={searchQueryDraft}
            onChangeText={setSearchQueryDraft}
            placeholder="Search query (e.g. #work status:open)..."
            placeholderTextColor={theme.textDim}
            autoFocus
            autoCapitalize="none"
            style={[styles.bookmarkFormInput, { color: theme.text, backgroundColor: theme.bgInput, borderColor: theme.border }]}
            keyboardAppearance={theme.mode}
          />
          <View style={{ flexDirection: "row", gap: 8 }}>
            <TextInput
              value={searchTitleDraft}
              onChangeText={setSearchTitleDraft}
              onSubmitEditing={handleBookmarkSearch}
              placeholder="Optional label..."
              placeholderTextColor={theme.textDim}
              style={[styles.bookmarkFormInput, { flex: 1, color: theme.text, backgroundColor: theme.bgInput, borderColor: theme.border }]}
              keyboardAppearance={theme.mode}
            />
            <Pressable
              onPress={handleBookmarkSearch}
              style={[styles.createStubBtn, { backgroundColor: theme.accentBg, borderColor: theme.accentBorder }]}
            >
              <Text style={[styles.createStubText, { color: theme.accent }]}>Save</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {/* Inline Add Heading / Block Picker */}
      {addPanel === "section" && activeNode ? (
        <View style={[styles.bookmarkFormCardCol, { backgroundColor: theme.bgElevated, borderColor: theme.border, maxHeight: 200 }]}>
          <Text style={[styles.movePickerLabel, { color: theme.textMuted }]}>
            Pick a heading or block in {activeNode.title || "current note"}:
          </Text>
          <ScrollView keyboardShouldPersistTaps="handled">
            {activeSections.headings.map((h) => (
              <Pressable
                key={`bmh_${h.lineIndex}`}
                onPress={() => handleBookmarkSection("heading", h.text, `#${h.text}`)}
                style={[styles.sourceRow, { backgroundColor: theme.bgCard, marginBottom: 4 }]}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.accent }}>
                  H{h.level}
                </Text>
                <Text style={[styles.sourceTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                  {h.text}
                </Text>
                <IconPlus size={13} color={theme.accent} />
              </Pressable>
            ))}
            {activeSections.blocks.map((b) => (
              <Pressable
                key={`bmb_${b.lineIndex}_${b.id}`}
                onPress={() => handleBookmarkSection("block", b.text, `#^${b.id}`)}
                style={[styles.sourceRow, { backgroundColor: theme.bgCard, marginBottom: 4 }]}
              >
                <Text style={{ fontSize: 11, fontWeight: "700", color: theme.warn }}>
                  ^{b.id}
                </Text>
                <Text style={[styles.sourceTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                  {b.text}
                </Text>
                <IconPlus size={13} color={theme.accent} />
              </Pressable>
            ))}
          </ScrollView>
        </View>
      ) : null}

      <ScrollView contentContainerStyle={styles.listPad} keyboardShouldPersistTaps="handled">
        {folders.length === 0 && rootBookmarks.length === 0 ? (
          <View style={styles.emptyBox}>
            <IconStar size={24} color={theme.textDim} />
            <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
              No bookmarks yet
            </Text>
            <Text style={[styles.emptySub, { color: theme.textMuted }]}>
              Organize favorite pages, headings, ^blocks, and saved searches into folders.
            </Text>
          </View>
        ) : (
          <>
            {folders.map((folder) => {
              const children = bookmarksByFolder.get(folder.id) ?? [];
              const isRenaming = renamingFolderId === folder.id;
              return (
                <View
                  key={folder.id}
                  style={[
                    styles.bookmarkFolderCard,
                    { backgroundColor: theme.bgCard, borderColor: theme.border },
                  ]}
                >
                  <View style={styles.bookmarkFolderHeader}>
                    <Pressable
                      onPress={() => handleToggleFolderCollapse(folder.id)}
                      style={styles.bookmarkFolderTitleBtn}
                    >
                      {folder.collapsed ? (
                        <IconChevronRight size={14} color={theme.textMuted} />
                      ) : (
                        <IconChevronDown size={14} color={theme.textMuted} />
                      )}
                      <IconFolder size={15} color={theme.accent} />
                      {isRenaming ? (
                        <TextInput
                          value={renameDraft}
                          onChangeText={setRenameDraft}
                          onSubmitEditing={() => handleRenameFolder(folder.id)}
                          autoFocus
                          style={[
                            styles.bookmarkRenameInput,
                            { color: theme.text, backgroundColor: theme.bgInput, borderColor: theme.border },
                          ]}
                          keyboardAppearance={theme.mode}
                        />
                      ) : (
                        <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                          {folder.title}
                        </Text>
                      )}
                      <Text style={[styles.sectionCount, { color: theme.textDim }]}>
                        {children.length}
                      </Text>
                    </Pressable>

                    {!isViewer ? (
                      <View style={{ flexDirection: "row", gap: 5 }}>
                        {isRenaming ? (
                          <Pressable
                            onPress={() => handleRenameFolder(folder.id)}
                            style={[styles.iconBtnSmall, { backgroundColor: theme.okBg }]}
                          >
                            <IconCheck size={13} color={theme.ok} />
                          </Pressable>
                        ) : (
                          <Pressable
                            onPress={() => {
                              setRenamingFolderId(folder.id);
                              setRenameDraft(folder.title);
                            }}
                            style={[styles.iconBtnSmall, { backgroundColor: theme.pillBg }]}
                          >
                            <IconEdit size={13} color={theme.textSoft} />
                          </Pressable>
                        )}
                        <Pressable
                          onPress={() => handleDeleteFolder(folder.id)}
                          style={[styles.iconBtnSmall, { backgroundColor: theme.errBg }]}
                        >
                          <IconTrash size={13} color={theme.err} />
                        </Pressable>
                      </View>
                    ) : null}
                  </View>

                  {!folder.collapsed ? (
                    children.length > 0 ? (
                      <View style={{ marginTop: 4 }}>
                        {children.map((child) => renderBookmarkRow(child, true))}
                      </View>
                    ) : (
                      <Text style={[styles.emptyFolderHint, { color: theme.textDim }]}>
                        Empty folder — tap the folder icon on any bookmark to move it here.
                      </Text>
                    )
                  ) : null}
                </View>
              );
            })}

            {rootBookmarks.length > 0 ? (
              <View style={{ marginTop: folders.length > 0 ? 6 : 0 }}>
                {folders.length > 0 ? (
                  <View style={styles.sectionHeaderRow}>
                    <Text style={[styles.sectionHeaderText, { color: theme.textMuted }]}>
                      UNFILED BOOKMARKS
                    </Text>
                    <Text style={[styles.sectionCount, { color: theme.textDim }]}>
                      {rootBookmarks.length}
                    </Text>
                  </View>
                ) : null}
                {rootBookmarks.map((bm) => renderBookmarkRow(bm, false))}
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      {undoDelete ? (
        <View
          style={{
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
            backgroundColor: theme.bgElevated,
            borderColor: theme.accentBorder,
            shadowColor: "#000",
            shadowOpacity: 0.16,
            shadowRadius: 8,
            shadowOffset: { width: 0, height: 3 },
            elevation: 6,
          }}
        >
          <Text style={{ flex: 1, fontSize: 13, fontWeight: "500", color: theme.text }} numberOfLines={1}>
            {undoDelete.label}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Undo delete bookmark"
            onPress={handleUndoDelete}
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 5,
              paddingHorizontal: 11,
              paddingVertical: 6,
              borderRadius: 8,
              backgroundColor: theme.accent,
            }}
          >
            <IconRestore size={13} color={theme.accentText} />
            <Text style={{ fontSize: 12.5, fontWeight: "700", color: theme.accentText }}>Undo</Text>
          </Pressable>
        </View>
      ) : null}
    </BottomSheet>
  );
}

