import * as Haptics from "expo-haptics";
import React, { memo, useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { trackrApi } from "./api";
import { BottomSheet } from "./BottomSheet";
import { IconBell, IconCheck, IconX } from "./Icons";
import { useTheme } from "./theme";
import { formatRelativeDate, type SavedServer, type TrackrNode } from "./types";

export interface MobileNotificationItem {
  id: number;
  workspace_id: number;
  recipient: string;
  kind: string;
  node_id: number | null;
  actor: string;
  title: string;
  body: string;
  read_at: string;
  created_at: string;
}

interface NotificationsModalProps {
  visible: boolean;
  server: SavedServer | null;
  wsId: number;
  allNodes: TrackrNode[];
  onClose: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onUnreadCountChange: (count: number) => void;
}

export const NotificationsModal = memo(function NotificationsModal({
  visible,
  server,
  wsId,
  allNodes,
  onClose,
  onOpenNode,
  onUnreadCountChange,
}: NotificationsModalProps) {
  const { theme } = useTheme();
  const [items, setItems] = useState<MobileNotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setItems([]);
    setUnreadCount(0);
    setErrorMsg(null);
  }, [server?.id, server?.activeVault, wsId]);

  const refresh = useCallback(async () => {
    if (!server || wsId <= 0) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await trackrApi.listNotifications(server, wsId, false);
      const list = res.notifications ?? [];
      const totalUnread = res.unread_count ?? list.filter((n) => !n.read_at).length;
      setItems(list);
      setUnreadCount(totalUnread);
      onUnreadCountChange(totalUnread);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load notifications");
    } finally {
      setLoading(false);
    }
  }, [server, wsId, onUnreadCountChange]);

  useEffect(() => {
    if (visible) void refresh();
  }, [visible, refresh]);

  const markRead = async (item: MobileNotificationItem) => {
    if (!server || wsId <= 0) return;
    if (!item.read_at) {
      try {
        await trackrApi.markNotificationRead(server, wsId, item.id);
        const nowIso = new Date().toISOString();
        setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, read_at: nowIso } : n)));
        const nextUnread = Math.max(0, unreadCount - 1);
        setUnreadCount(nextUnread);
        onUnreadCountChange(nextUnread);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Could not mark notification read");
      }
    }
    if (item.node_id) {
      const target = allNodes.find((n) => n.id === item.node_id);
      if (target) {
        onClose();
        onOpenNode(target);
      } else {
        setErrorMsg("That page is no longer available in this workspace.");
      }
    }
  };

  const markAllRead = async () => {
    if (!server || wsId <= 0) return;
    void Haptics.selectionAsync();
    try {
      await trackrApi.markAllNotificationsRead(server, wsId);
      const nowIso = new Date().toISOString();
      setItems((prev) => prev.map((n) => (n.read_at ? n : { ...n, read_at: nowIso })));
      setUnreadCount(0);
      onUnreadCountChange(0);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not mark all notifications read");
    }
  };

  const unread = unreadCount;

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      maxHeightFraction={0.78}
      headerLeft={
        <View style={styles.headerLeft}>
          <IconBell size={16} color={theme.accent} />
          <Text style={[styles.title, { color: theme.text }]}>Inbox</Text>
          {unread > 0 && (
            <View style={[styles.pill, { backgroundColor: theme.accentBg }]}>
              <Text style={[styles.pillTxt, { color: theme.accent }]}>{unread} unread</Text>
            </View>
          )}
        </View>
      }
      headerRight={
        <View style={styles.headerRight}>
          {unread > 0 && (
            <Pressable
              onPress={() => void markAllRead()}
              accessibilityRole="button"
              accessibilityLabel="Mark all notifications read"
              style={({ pressed }) => [
                styles.markAllBtn,
                { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
              ]}
            >
              <IconCheck size={13} color={theme.accent} />
              <Text style={[styles.markAllTxt, { color: theme.accent }]}>Mark all</Text>
            </Pressable>
          )}
          <Pressable
            onPress={onClose}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Close"
            style={({ pressed }) => [
              styles.closeBtn,
              { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
            ]}
          >
            <IconX size={16} color={theme.textSoft} />
          </Pressable>
        </View>
      }
    >
      {errorMsg && (
        <View
          style={{
            marginHorizontal: 16,
            marginTop: 10,
            marginBottom: 4,
            paddingHorizontal: 10,
            paddingVertical: 8,
            borderRadius: 8,
            backgroundColor: theme.errBg,
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: theme.err,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
          }}
        >
          <Text style={{ fontSize: 12, color: theme.err, flex: 1 }}>{errorMsg}</Text>
          <Pressable
            onPress={() => void refresh()}
            hitSlop={8}
            style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
          >
            <Text style={{ fontSize: 12, fontWeight: "700", color: theme.accent }}>Retry</Text>
          </Pressable>
        </View>
      )}

      {loading && items.length === 0 ? (
        <View style={styles.emptyBox}>
          <ActivityIndicator size="small" color={theme.accent} />
        </View>
      ) : items.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
            No notifications yet. @mentions and reminders appear here in real time.
          </Text>
        </View>
      ) : (
        <ScrollView style={styles.list} contentContainerStyle={{ gap: 8, paddingTop: 10, paddingBottom: 8 }}>
          {items.map((item) => {
            const isUnread = !item.read_at;
            return (
              <Pressable
                key={item.id}
                onPress={() => void markRead(item)}
                style={({ pressed }) => [
                  styles.card,
                  {
                    backgroundColor: isUnread ? theme.accentBg : theme.bgCard,
                    borderColor: isUnread ? theme.accentBorder : theme.border,
                  },
                  pressed && { opacity: 0.75 },
                ]}
              >
                <View style={styles.cardTop}>
                  <View style={styles.cardTitleRow}>
                    {isUnread && <View style={[styles.dot, { backgroundColor: theme.accent }]} />}
                    <Text
                      style={[styles.cardTitle, { color: theme.text }]}
                      numberOfLines={1}
                    >
                      {item.title || "Notification"}
                    </Text>
                  </View>
                  <Text style={[styles.timeTxt, { color: theme.textMuted }]}>
                    {formatRelativeDate(item.created_at)}
                  </Text>
                </View>
                {!!item.body && (
                  <Text style={[styles.cardBody, { color: theme.textSoft }]} numberOfLines={2}>
                    {item.body}
                  </Text>
                )}
                {!!item.actor && (
                  <Text style={[styles.actorTxt, { color: theme.textMuted }]}>
                    by @{item.actor}
                  </Text>
                )}
              </Pressable>
            );
          })}
        </ScrollView>
      )}
    </BottomSheet>
  );
});

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  title: {
    fontSize: 15.5,
    fontWeight: "600",
  },
  pill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  pillTxt: {
    fontSize: 11,
    fontWeight: "600",
  },
  markAllBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 7,
  },
  markAllTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  list: {
    paddingHorizontal: 16,
  },
  emptyBox: {
    padding: 28,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyTxt: {
    fontSize: 13,
    textAlign: "center",
    lineHeight: 19,
  },
  card: {
    padding: 12,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
  },
  cardTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  cardTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flex: 1,
  },
  dot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  cardTitle: {
    fontSize: 13.5,
    fontWeight: "600",
    flex: 1,
  },
  timeTxt: {
    fontSize: 11,
  },
  cardBody: {
    fontSize: 12.5,
    lineHeight: 17,
  },
  actorTxt: {
    fontSize: 11,
  },
});
