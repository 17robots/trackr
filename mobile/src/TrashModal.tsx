import * as Haptics from "expo-haptics";
import React, { useEffect, useState } from "react";
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from "react-native";
import { trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import { IconDatabase, IconFileText, IconRestore, IconTrash } from "./Icons";
import { ListSkeleton } from "./Skeleton";
import { useTheme } from "./theme";
import {
  formatRelativeDate,
  parseFlatDcf,
  type SavedServer,
  type TrackrNode,
  type TrashedBlock,
} from "./types";

export interface TrashModalProps {
  visible: boolean;
  trashedNodes: TrackrNode[];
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
  const [refreshing, setRefreshing] = useState(false);

  const handlePullRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([loadBlocks(), onRefresh ? onRefresh() : Promise.resolve()]);
    } finally {
      setRefreshing(false);
    }
  };

  const loadBlocks = async () => {
    if (!server || !wsId) return;
    setLoadingBlocks(true);
    try {
      const res = await trackrApi.listTrashBlocks(server, wsId);
      setTrashedBlocks(Array.isArray(res.blocks) ? res.blocks : []);
    } catch {
      // Preserve existing trashedBlocks on transient/network fetch errors instead of clearing them
    } finally {
      setLoadingBlocks(false);
    }
  };

  useEffect(() => {
    setTrashedBlocks([]);
    setTab("pages");
  }, [server?.id, server?.activeVault, wsId]);

  useEffect(() => {
    if (visible && server && wsId) {
      void loadBlocks();
    }
  }, [visible, server?.id, server?.activeVault, wsId]);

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

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Trash (${totalCount})`}
      heightFraction={0.76}
      headerRight={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          {!isViewer && isVaultOwner && totalCount > 0 && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Empty Trash permanently"
              hitSlop={10}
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
          )}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close Trash"
            onPress={onClose}
            hitSlop={10}
          >
            <Text style={{ fontSize: 14.5, fontWeight: "600", color: theme.accent }}>Done</Text>
          </Pressable>
        </View>
      }
    >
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
          <Text style={{ fontSize: 12.5, fontWeight: "600", color: tab === "pages" ? theme.accent : theme.textSoft }}>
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
          <Text style={{ fontSize: 12.5, fontWeight: "600", color: tab === "blocks" ? theme.accent : theme.textSoft }}>
            Blocks ({trashedBlocks.length})
          </Text>
        </Pressable>
      </View>

      {tab === "pages" ? (
        <FlatList
          data={trashedNodes}
          keyExtractor={(item) => String(item.id)}
          contentContainerStyle={{ paddingBottom: 8 }}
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
          renderItem={({ item }) => (
            <View style={[styles.row, { borderBottomColor: theme.rowSep }]}>
              <IconFileText size={15} color={theme.textMuted} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                  {item.title || "Untitled"}
                </Text>
                <Text style={[styles.rowSub, { color: theme.textMuted }]}>
                  {formatRelativeDate(item.updated_at)}
                </Text>
              </View>
              {!isViewer && (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Restore ${item.title || "Untitled"}`}
                    hitSlop={6}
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
                    <Text style={{ fontSize: 12, fontWeight: "600", color: theme.ok }}>Restore</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${item.title || "Untitled"} permanently`}
                    hitSlop={6}
                    style={({ pressed }) => [
                      styles.iconBtn,
                      { backgroundColor: pressed ? theme.errBg : "transparent" },
                    ]}
                    onPress={() => {
                      Alert.alert(
                        "Delete Permanently",
                        `Permanently delete "${item.title || "Untitled"}"?`,
                        [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Delete",
                            style: "destructive",
                            onPress: () => {
                              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                              onPurge(item);
                            },
                          },
                        ],
                      );
                    }}
                  >
                    <IconTrash size={14} color={theme.err} />
                  </Pressable>
                </>
              )}
            </View>
          )}
        />
      ) : loadingBlocks ? (
        <ListSkeleton rows={4} />
      ) : (
        <FlatList
          data={trashedBlocks}
          keyExtractor={(item) => `blk-${item.id}`}
          contentContainerStyle={{ paddingBottom: 8 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void handlePullRefresh()}
              tintColor={theme.accent}
            />
          }
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <IconDatabase size={26} color={theme.textDim} />
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>No trashed blocks.</Text>
            </View>
          }
          renderItem={({ item }) => (
            <View style={[styles.row, { borderBottomColor: theme.rowSep }]}>
              <IconDatabase size={15} color={theme.textMuted} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                  {blockTitleOf(item)}
                </Text>
                <Text style={[styles.rowSub, { color: theme.textMuted }]} numberOfLines={1}>
                  {item.kind} · on {item.host_title || `Page #${item.container_id}`}
                  {item.trashed_at ? ` · ${formatRelativeDate(item.trashed_at)}` : ""}
                </Text>
              </View>
              {!isViewer && (
                <>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Restore block ${blockTitleOf(item)}`}
                    hitSlop={6}
                    style={({ pressed }) => [
                      styles.btn,
                      {
                        backgroundColor: theme.okBg,
                        opacity: pressed ? 0.72 : 1,
                      },
                    ]}
                    onPress={() => {
                      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      void (async () => {
                        try {
                          if (onRestoreBlock) {
                            await onRestoreBlock(item);
                          } else if (server && wsId) {
                            await trackrApi.restoreBlock(server, wsId, item.id);
                          }
                          setTrashedBlocks((prev) => prev.filter((b) => b.id !== item.id));
                        } catch (err) {
                          Alert.alert("Restore failed", err instanceof Error ? err.message : String(err));
                        }
                      })();
                    }}
                  >
                    <IconRestore size={14} color={theme.ok} />
                    <Text style={{ fontSize: 12, fontWeight: "600", color: theme.ok }}>Restore</Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Delete block ${blockTitleOf(item)} permanently`}
                    hitSlop={6}
                    style={({ pressed }) => [
                      styles.iconBtn,
                      { backgroundColor: pressed ? theme.errBg : "transparent" },
                    ]}
                    onPress={() => {
                      Alert.alert(
                        "Delete Block Permanently",
                        `Permanently delete "${blockTitleOf(item)}"?`,
                        [
                          { text: "Cancel", style: "cancel" },
                          {
                            text: "Delete",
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
                                } catch (err) {
                                  Alert.alert("Delete failed", err instanceof Error ? err.message : String(err));
                                }
                              })();
                            },
                          },
                        ],
                      );
                    }}
                  >
                    <IconTrash size={14} color={theme.err} />
                  </Pressable>
                </>
              )}
            </View>
          )}
        />
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  tabRow: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "transparent",
    alignItems: "center",
  },
  emptyWrap: { padding: 48, alignItems: "center", gap: 10 },
  emptyTxt: { fontSize: 14 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowTitle: { fontSize: 14.5, fontWeight: "500" },
  rowSub: { fontSize: 11.5, marginTop: 1 },
  btn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 7,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
});
