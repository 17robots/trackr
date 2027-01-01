import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Alert, FlatList, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import {
  IconAlertCircle,
  IconArrowLeft,
  IconDatabase,
  IconFileText,
  IconFolder,
  IconRefresh,
  IconRestore,
  IconTrash,
} from "./Icons";
import { resolveEffectiveNodeBody } from "./nodeBodyStore";
import { ListSkeleton } from "./Skeleton";
import { useTheme } from "./theme";
import {
  formatRelativeDate,
  parseFlatDcf,
  type SavedServer,
  type TrackrNode,
  type TrashedBlock,
} from "./types";

/**
 * Resolves a human-readable original parent path for a trashed page.
 * Prefers explicit trashed-path metadata if present, otherwise walks `parent_id` ancestors.
 */
export function resolveTrashedNodePath(
  node: TrackrNode,
  nodesById: ReadonlyMap<number, TrackrNode>,
): string {
  const explicit =
    node.props?._trashed_from ??
    node.props?.original_path ??
    node.props?.path;
  if (typeof explicit === "string" && explicit.trim()) {
    return explicit.trim();
  }
  const segs: string[] = [];
  const seen = new Set<number>([node.id]);
  let cur = node.parent_id;
  let guard = 0;
  while (cur !== null && cur !== undefined && !seen.has(cur) && guard < 16) {
    seen.add(cur);
    const parent = nodesById.get(cur);
    if (!parent) break;
    segs.unshift(parent.title || "Untitled");
    cur = parent.parent_id;
    guard += 1;
  }
  return segs.length > 0 ? segs.join(" / ") : "Workspace root";
}

/** Extracts a clean plain-text preview snippet for a trashed page body. */
export function extractTrashPreviewSnippet(body: string, maxChars = 600): string {
  const cleaned = (body || "")
    .replace(/:::trackr-[^:\n]+:::/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_`~]/g, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars).trimEnd()}…`;
}

export interface TrashModalProps {
  visible: boolean;
  trashedNodes: TrackrNode[];
  allNodes?: TrackrNode[];
  server?: SavedServer | null;
  wsId?: number | null;
  onClose: () => void;
  onRestore: (node: TrackrNode) => void;
  onPurge: (node: TrackrNode) => void;
  onRestoreBlock?: (block: TrashedBlock) => Promise<void>;
  onPurgeBlock?: (block: TrashedBlock) => Promise<void>;
  onEmptyTrash: () => void | boolean | Promise<void | boolean>;
  onRefresh?: () => void | Promise<void>;
  isViewer?: boolean;
  isVaultOwner?: boolean;
}

export function TrashModal({
  visible,
  trashedNodes,
  allNodes = [],
  server,
  wsId,
  onClose,
  onRestore,
  onPurge,
  onRestoreBlock,
  onPurgeBlock,
  onEmptyTrash,
  onRefresh,
  isViewer = false,
  isVaultOwner = true,
}: TrashModalProps) {
  const { theme } = useTheme();
  const [tab, setTab] = useState<"pages" | "blocks">("pages");
  const [trashedBlocks, setTrashedBlocks] = useState<TrashedBlock[]>([]);
  const [loadingBlocks, setLoadingBlocks] = useState(false);
  const [blocksError, setBlocksError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [previewNode, setPreviewNode] = useState<TrackrNode | null>(null);
  const [previewBlock, setPreviewBlock] = useState<TrashedBlock | null>(null);
  const loadSeqRef = useRef(0);

  useEffect(() => {
    return () => {
      loadSeqRef.current += 1;
    };
  }, []);

  const nodesById = useMemo(() => {
    const map = new Map<number, TrackrNode>();
    for (const n of allNodes) map.set(n.id, n);
    for (const n of trashedNodes) map.set(n.id, n);
    return map;
  }, [allNodes, trashedNodes]);

  const handlePullRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([loadBlocks(), onRefresh ? onRefresh() : Promise.resolve()]);
    } finally {
      setRefreshing(false);
    }
  };

  const loadBlocks = async () => {
    const seq = ++loadSeqRef.current;
    if (!server || !wsId) {
      setBlocksError(null);
      setLoadingBlocks(false);
      return;
    }
    setLoadingBlocks(true);
    setBlocksError(null);
    try {
      const res = await trackrApi.listTrashBlocks(server, wsId);
      if (seq !== loadSeqRef.current) return;
      setTrashedBlocks(Array.isArray(res.blocks) ? res.blocks : []);
      setBlocksError(null);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      // Preserve existing trashedBlocks on transient/network fetch errors,
      // and surface the error clearly so we never show a false "No trashed blocks."
      const msg =
        err instanceof Error && err.message.trim()
          ? err.message.trim()
          : "Could not load trashed blocks. Check your connection and try again.";
      setBlocksError(msg);
    } finally {
      if (seq === loadSeqRef.current) {
        setLoadingBlocks(false);
      }
    }
  };

  useEffect(() => {
    loadSeqRef.current += 1;
    setLoadingBlocks(false);
    setTrashedBlocks([]);
    setBlocksError(null);
    setPreviewNode(null);
    setPreviewBlock(null);
    setTab("pages");
  }, [server?.id, server?.activeVault, wsId]);

  useEffect(() => {
    if (visible) {
      setPreviewNode(null);
      setPreviewBlock(null);
      if (server && wsId) {
        void loadBlocks();
      }
    }
  }, [visible, server?.id, server?.activeVault, wsId]);

  // Clear preview if the underlying item was restored or permanently deleted
  useEffect(() => {
    if (previewNode && !trashedNodes.some((n) => n.id === previewNode.id)) {
      setPreviewNode(null);
    }
  }, [trashedNodes, previewNode]);

  useEffect(() => {
    if (previewBlock && !trashedBlocks.some((b) => b.id === previewBlock.id)) {
      setPreviewBlock(null);
    }
  }, [trashedBlocks, previewBlock]);

  const totalCount = trashedNodes.length + trashedBlocks.length;

  const blockTitleOf = (b: TrashedBlock): string => {
    const cfg = parseFlatDcf(b.config_dcf);
    if (b.kind === "automation" && cfg.automation_json) {
      try {
        const p = JSON.parse(cfg.automation_json) as { name?: string };
        if (p.name) return p.name;
      } catch {
        // ignore
      }
    }
    if (b.kind === "report" && cfg.report_json) {
      try {
        const p = JSON.parse(cfg.report_json) as { name?: string };
        if (p.name) return p.name;
      } catch {
        // ignore
      }
    }
    return cfg.title || `${b.kind} #${b.id}`;
  };

  const blockPreviewSnippetOf = (b: TrashedBlock): string => {
    const cfg = parseFlatDcf(b.config_dcf);
    const lines: string[] = [];
    if (cfg.description) lines.push(cfg.description);
    if (cfg.collection_tag) lines.push(`Collection: ${cfg.collection_tag}`);
    if (cfg.model) lines.push(`Model: ${cfg.model}`);
    if (cfg.query) lines.push(`Query: ${cfg.query}`);
    if (cfg.scope) lines.push(`Scope: ${cfg.scope}`);
    if (lines.length === 0) {
      const keys = Object.keys(cfg).filter((k) => !k.endsWith("_json") && cfg[k]);
      for (const k of keys.slice(0, 6)) {
        lines.push(`${k}: ${String(cfg[k]).slice(0, 80)}`);
      }
    }
    return lines.join("\n") || `Trashed ${b.kind} block.`;
  };

  const confirmPurgeNode = (item: TrackrNode) => {
    Alert.alert(
      "Delete Permanently",
      `Permanently delete "${item.title || "Untitled"}"? This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete Permanently",
          style: "destructive",
          onPress: () => {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            onPurge(item);
            if (previewNode?.id === item.id) setPreviewNode(null);
          },
        },
      ],
    );
  };

  const executeRestoreBlock = async (item: TrashedBlock) => {
    try {
      if (onRestoreBlock) {
        await onRestoreBlock(item);
      } else if (server && wsId) {
        await trackrApi.restoreBlock(server, wsId, item.id);
      }
      setTrashedBlocks((prev) => prev.filter((b) => b.id !== item.id));
      if (previewBlock?.id === item.id) setPreviewBlock(null);
    } catch (err) {
      Alert.alert("Restore failed", err instanceof Error ? err.message : String(err));
    }
  };

  const confirmPurgeBlock = (item: TrashedBlock) => {
    Alert.alert(
      "Delete Block Permanently",
      `Permanently delete "${blockTitleOf(item)}"? This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete Permanently",
          style: "destructive",
          onPress: () => {
            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
            void (async () => {
              try {
                if (onPurgeBlock) {
                  await onPurgeBlock(item);
                } else if (server && wsId) {
                  await trackrApi.purgeBlock(server, wsId, item.id);
                }
                setTrashedBlocks((prev) => prev.filter((b) => b.id !== item.id));
                if (previewBlock?.id === item.id) setPreviewBlock(null);
              } catch (err) {
                Alert.alert("Delete failed", err instanceof Error ? err.message : String(err));
              }
            })();
          },
        },
      ],
    );
  };

  const isPreviewing = previewNode !== null || previewBlock !== null;

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={isPreviewing ? "Trash Preview" : `Trash (${totalCount})`}
      heightFraction={0.78}
      headerRight={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          {isPreviewing ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to Trash list"
              hitSlop={10}
              style={styles.headerActionBtn}
              onPress={() => {
                void Haptics.selectionAsync();
                setPreviewNode(null);
                setPreviewBlock(null);
              }}
            >
              <IconArrowLeft size={14} color={theme.textSoft} />
              <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.textSoft }}>Back</Text>
            </Pressable>
          ) : (
            !isViewer &&
            isVaultOwner &&
            totalCount > 0 && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Empty Trash permanently"
                hitSlop={10}
                style={styles.headerActionBtn}
                onPress={() => {
                  Alert.alert(
                    "Empty Trash",
                    "Permanently delete every page and block in Trash? This cannot be undone.",
                    [
                      { text: "Cancel", style: "cancel" },
                      {
                        text: "Empty Trash",
                        style: "destructive",
                        onPress: () => {
                          void (async () => {
                            void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                            try {
                              const result = await onEmptyTrash();
                              if (result === false) return;
                              if (result === true) {
                                setTrashedBlocks([]);
                              } else if (server && wsId) {
                                // Re-query server trash blocks so a swallowed 403/network error in
                                // onEmptyTrash never wipes still-trashed blocks from the UI.
                                await loadBlocks();
                              } else {
                                setTrashedBlocks([]);
                              }
                            } catch (err) {
                              Alert.alert(
                                "Empty Trash Failed",
                                err instanceof Error ? err.message : String(err),
                              );
                            }
                          })();
                        },
                      },
                    ],
                  );
                }}
              >
                <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.err }}>Empty</Text>
              </Pressable>
            )
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close Trash"
            onPress={onClose}
            hitSlop={10}
            style={styles.headerActionBtn}
          >
            <Text style={{ fontSize: 14.5, fontWeight: "600", color: theme.accent }}>Done</Text>
          </Pressable>
        </View>
      }
    >
      {previewNode ? (
        <View style={{ flex: 1 }}>
          <ScrollView contentContainerStyle={styles.previewBody}>
            <View style={[styles.previewCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
              <View style={styles.previewTitleRow}>
                <IconFileText size={18} color={theme.accent} />
                <Text style={[styles.previewTitle, { color: theme.text }]}>
                  {previewNode.title || "Untitled"}
                </Text>
              </View>
              <View style={styles.previewMetaRow}>
                <IconFolder size={13} color={theme.textMuted} />
                <Text style={[styles.previewMetaTxt, { color: theme.textMuted }]} numberOfLines={2}>
                  {resolveTrashedNodePath(previewNode, nodesById)} · {formatRelativeDate(previewNode.updated_at)}
                </Text>
              </View>
              <View style={[styles.previewSnippetBox, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                {(() => {
                  const snippet = extractTrashPreviewSnippet(resolveEffectiveNodeBody(previewNode));
                  return (
                    <Text
                      style={[
                        styles.previewSnippetTxt,
                        { color: snippet ? theme.textSoft : theme.textDim },
                      ]}
                    >
                      {snippet || "This page has no body content."}
                    </Text>
                  );
                })()}
              </View>
            </View>

            {!isViewer && (
              <View style={styles.previewActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Restore ${previewNode.title || "Untitled"}`}
                  style={({ pressed }) => [
                    styles.previewActionBtn,
                    {
                      backgroundColor: theme.okBg,
                      borderColor: theme.ok,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    onRestore(previewNode);
                    setPreviewNode(null);
                  }}
                >
                  <IconRestore size={15} color={theme.ok} />
                  <Text style={[styles.previewActionTxt, { color: theme.ok }]}>Restore Page</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Delete ${previewNode.title || "Untitled"} permanently`}
                  style={({ pressed }) => [
                    styles.previewActionBtn,
                    {
                      backgroundColor: theme.errBg,
                      borderColor: theme.err,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                  onPress={() => confirmPurgeNode(previewNode)}
                >
                  <IconTrash size={15} color={theme.err} />
                  <Text style={[styles.previewActionTxt, { color: theme.err }]}>Delete Permanently</Text>
                </Pressable>
              </View>
            )}
          </ScrollView>
        </View>
      ) : previewBlock ? (
        <View style={{ flex: 1 }}>
          <ScrollView contentContainerStyle={styles.previewBody}>
            <View style={[styles.previewCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
              <View style={styles.previewTitleRow}>
                <IconDatabase size={18} color={theme.accent} />
                <Text style={[styles.previewTitle, { color: theme.text }]}>
                  {blockTitleOf(previewBlock)}
                </Text>
              </View>
              <View style={styles.previewMetaRow}>
                <IconFolder size={13} color={theme.textMuted} />
                <Text style={[styles.previewMetaTxt, { color: theme.textMuted }]} numberOfLines={2}>
                  {previewBlock.kind} · on {previewBlock.host_title || `Page #${previewBlock.container_id}`}
                  {previewBlock.trashed_at ? ` · ${formatRelativeDate(previewBlock.trashed_at)}` : ""}
                </Text>
              </View>
              <View style={[styles.previewSnippetBox, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                <Text style={[styles.previewSnippetTxt, { color: theme.textSoft }]}>
                  {blockPreviewSnippetOf(previewBlock)}
                </Text>
              </View>
            </View>

            {!isViewer && (
              <View style={styles.previewActions}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Restore block ${blockTitleOf(previewBlock)}`}
                  style={({ pressed }) => [
                    styles.previewActionBtn,
                    {
                      backgroundColor: theme.okBg,
                      borderColor: theme.ok,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    void executeRestoreBlock(previewBlock);
                  }}
                >
                  <IconRestore size={15} color={theme.ok} />
                  <Text style={[styles.previewActionTxt, { color: theme.ok }]}>Restore Block</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Delete block ${blockTitleOf(previewBlock)} permanently`}
                  style={({ pressed }) => [
                    styles.previewActionBtn,
                    {
                      backgroundColor: theme.errBg,
                      borderColor: theme.err,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                  onPress={() => confirmPurgeBlock(previewBlock)}
                >
                  <IconTrash size={15} color={theme.err} />
                  <Text style={[styles.previewActionTxt, { color: theme.err }]}>Delete Permanently</Text>
                </Pressable>
              </View>
            )}
          </ScrollView>
        </View>
      ) : (
        <>
          {/* Pages vs Blocks tabs */}
          <View style={[styles.tabRow, { borderBottomColor: theme.border }]}>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === "pages" }}
              style={[
                styles.tabBtn,
                tab === "pages" && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setTab("pages");
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: "600", color: tab === "pages" ? theme.accent : theme.textSoft }}>
                Pages ({trashedNodes.length})
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === "blocks" }}
              style={[
                styles.tabBtn,
                tab === "blocks" && { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                setTab("blocks");
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: "600", color: tab === "blocks" ? theme.accent : theme.textSoft }}>
                Blocks ({blocksError ? "!" : trashedBlocks.length})
              </Text>
            </Pressable>
          </View>

          {tab === "pages" ? (
            <FlatList
              data={trashedNodes}
              keyExtractor={(item) => String(item.id)}
              contentContainerStyle={{ paddingBottom: 12 }}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => void handlePullRefresh()}
                  tintColor={theme.accent}
                />
              }
              ListEmptyComponent={
                <View style={styles.emptyWrap}>
                  <IconTrash size={26} color={theme.textDim} />
                  <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>No trashed pages.</Text>
                </View>
              }
              renderItem={({ item }) => {
                const origPath = resolveTrashedNodePath(item, nodesById);
                return (
                  <View style={[styles.row, { borderBottomColor: theme.rowSep }]}>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Preview trashed page ${item.title || "Untitled"}`}
                      style={({ pressed }) => [styles.rowMainTouch, { opacity: pressed ? 0.72 : 1 }]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setPreviewNode(item);
                      }}
                    >
                      <IconFileText size={16} color={theme.textMuted} />
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                          {item.title || "Untitled"}
                        </Text>
                        <Text style={[styles.rowPath, { color: theme.textSoft }]} numberOfLines={1}>
                          {origPath}
                        </Text>
                        <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                          {formatRelativeDate(item.updated_at)} · Tap to preview
                        </Text>
                      </View>
                    </Pressable>
                    {!isViewer && (
                      <View style={styles.rowActions}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Restore ${item.title || "Untitled"}`}
                          hitSlop={4}
                          style={({ pressed }) => [
                            styles.btn,
                            {
                              backgroundColor: theme.okBg,
                              opacity: pressed ? 0.72 : 1,
                            },
                          ]}
                          onPress={() => {
                            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                            onRestore(item);
                          }}
                        >
                          <IconRestore size={14} color={theme.ok} />
                          <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.ok }}>Restore</Text>
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Delete ${item.title || "Untitled"} permanently`}
                          hitSlop={4}
                          style={({ pressed }) => [
                            styles.iconBtn,
                            { backgroundColor: pressed ? theme.errBg : "transparent" },
                          ]}
                          onPress={() => confirmPurgeNode(item)}
                        >
                          <IconTrash size={15} color={theme.err} />
                        </Pressable>
                      </View>
                    )}
                  </View>
                );
              }}
            />
          ) : loadingBlocks ? (
            <ListSkeleton rows={4} />
          ) : (
            <FlatList
              data={trashedBlocks}
              keyExtractor={(item) => `blk-${item.id}`}
              contentContainerStyle={{ paddingBottom: 12 }}
              refreshControl={
                <RefreshControl
                  refreshing={refreshing}
                  onRefresh={() => void handlePullRefresh()}
                  tintColor={theme.accent}
                />
              }
              ListHeaderComponent={
                blocksError ? (
                  <View
                    style={[
                      styles.errorBanner,
                      { backgroundColor: theme.errBg, borderColor: theme.err },
                    ]}
                  >
                    <IconAlertCircle size={17} color={theme.err} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={[styles.errorBannerTitle, { color: theme.err }]}>
                        Unable to load trashed blocks
                      </Text>
                      <Text style={[styles.errorBannerSub, { color: theme.textSoft }]}>
                        {blocksError}
                      </Text>
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Retry loading trashed blocks"
                      style={({ pressed }) => [
                        styles.retryBtn,
                        {
                          backgroundColor: theme.bgCard,
                          borderColor: theme.err,
                          opacity: pressed ? 0.75 : 1,
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        void loadBlocks();
                      }}
                    >
                      <IconRefresh size={13} color={theme.err} />
                      <Text style={[styles.retryBtnTxt, { color: theme.err }]}>Retry</Text>
                    </Pressable>
                  </View>
                ) : undefined
              }
              ListEmptyComponent={
                blocksError ? undefined : (
                  <View style={styles.emptyWrap}>
                    <IconDatabase size={26} color={theme.textDim} />
                    <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>No trashed blocks.</Text>
                  </View>
                )
              }
              renderItem={({ item }) => (
                <View style={[styles.row, { borderBottomColor: theme.rowSep }]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Preview trashed block ${blockTitleOf(item)}`}
                    style={({ pressed }) => [styles.rowMainTouch, { opacity: pressed ? 0.72 : 1 }]}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setPreviewBlock(item);
                    }}
                  >
                    <IconDatabase size={16} color={theme.textMuted} />
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                        {blockTitleOf(item)}
                      </Text>
                      <Text style={[styles.rowPath, { color: theme.textSoft }]} numberOfLines={1}>
                        {item.host_title || `Page #${item.container_id}`}
                      </Text>
                      <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                        {item.kind}
                        {item.trashed_at ? ` · ${formatRelativeDate(item.trashed_at)}` : ""} · Tap to preview
                      </Text>
                    </View>
                  </Pressable>
                  {!isViewer && (
                    <View style={styles.rowActions}>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Restore block ${blockTitleOf(item)}`}
                        hitSlop={4}
                        style={({ pressed }) => [
                          styles.btn,
                          {
                            backgroundColor: theme.okBg,
                            opacity: pressed ? 0.72 : 1,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          void executeRestoreBlock(item);
                        }}
                      >
                        <IconRestore size={14} color={theme.ok} />
                        <Text style={{ fontSize: 12.5, fontWeight: "600", color: theme.ok }}>Restore</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Delete block ${blockTitleOf(item)} permanently`}
                        hitSlop={4}
                        style={({ pressed }) => [
                          styles.iconBtn,
                          { backgroundColor: pressed ? theme.errBg : "transparent" },
                        ]}
                        onPress={() => confirmPurgeBlock(item)}
                      >
                        <IconTrash size={15} color={theme.err} />
                      </Pressable>
                    </View>
                  )}
                </View>
              )}
            />
          )}
        </>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  headerActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: 36,
    paddingHorizontal: 4,
    justifyContent: "center",
  },
  tabRow: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabBtn: {
    flex: 1,
    minHeight: 40,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "transparent",
    alignItems: "center",
    justifyContent: "center",
  },
  emptyWrap: { padding: 48, alignItems: "center", gap: 10 },
  emptyTxt: { fontSize: 14 },
  errorBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    margin: 12,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  errorBannerTitle: { fontSize: 13.5, fontWeight: "700" },
  errorBannerSub: { fontSize: 12.5, lineHeight: 17 },
  retryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    minHeight: 40,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
  },
  retryBtnTxt: { fontSize: 13, fontWeight: "600" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowMainTouch: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  rowActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  rowTitle: { fontSize: 14.5, fontWeight: "600" },
  rowPath: { fontSize: 12.5, marginTop: 1 },
  rowSub: { fontSize: 12, marginTop: 1 },
  btn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    minHeight: 40,
    paddingHorizontal: 11,
    borderRadius: 8,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  previewBody: {
    padding: 16,
    gap: 14,
    paddingBottom: 28,
  },
  previewCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    gap: 10,
  },
  previewTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  previewTitle: {
    flex: 1,
    fontSize: 16,
    fontWeight: "700",
  },
  previewMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  previewMetaTxt: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 17,
  },
  previewSnippetBox: {
    borderRadius: 9,
    borderWidth: 1,
    padding: 12,
  },
  previewSnippetTxt: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  previewActions: {
    flexDirection: "row",
    gap: 10,
  },
  previewActionBtn: {
    flex: 1,
    minHeight: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 7,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 1,
  },
  previewActionTxt: {
    fontSize: 13.5,
    fontWeight: "700",
  },
});
