import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, Text, View } from "react-native";
import { BottomSheet } from "../BottomSheet";
import { IconAlertCircle, IconClock, IconEdit, IconLayoutGrid, IconPlus, IconRefresh, IconRestore, IconTrash, IconX, IconZap } from "../Icons";
import { fetchRecentEvents, type EventRecord } from "../syncEngine";
import { useTheme, type ThemePalette } from "../theme";
import { formatRelativeDate, isTrashedNode, type SavedServer, type TrackrNode } from "../types";
import { styles } from "./workspaceToolsStyles";

// ---------------------------------------------------------------------------
// 2. ActivityFeedModal
// ---------------------------------------------------------------------------

export interface ActivityFeedModalProps {
  visible: boolean;
  onClose: () => void;
  server: SavedServer | null;
  wsId: number | null;
  nodes: TrackrNode[];
  onOpenNode: (node: TrackrNode) => void;
}

function describeEvent(
  ev: EventRecord,
  nodesById: Map<number, TrackrNode>,
  theme: ThemePalette,
): {
  label: string;
  targetTitle: string;
  targetNode: TrackrNode | null;
  icon: React.ReactNode;
  tintBg: string;
} {
  let payload: Record<string, unknown> = {};
  if (ev.payload_json) {
    try {
      const parsed = JSON.parse(ev.payload_json) as unknown;
      if (parsed && typeof parsed === "object") {
        payload = parsed as Record<string, unknown>;
      }
    } catch {
      // ignore malformed payload json
    }
  }

  const nodeId =
    ev.node_id ??
    (typeof payload.node_id === "number" ? payload.node_id : null) ??
    (typeof payload.container_id === "number" ? payload.container_id : null);
  const foundNode = nodeId ? nodesById.get(nodeId) ?? null : null;
  const targetNode = foundNode && !isTrashedNode(foundNode) ? foundNode : null;

  const targetTitle =
    foundNode?.title ||
    (typeof payload.title === "string" && payload.title.trim()) ||
    (typeof payload.automation_name === "string" && payload.automation_name.trim()) ||
    (typeof payload.name === "string" && payload.name.trim()) ||
    (nodeId ? `Page #${nodeId}` : "Workspace");

  const t = (ev.event_type || "").toLowerCase();
  if (t.includes("trash")) {
    return {
      label: "Moved to trash",
      targetTitle,
      targetNode,
      icon: <IconTrash size={15} color={theme.err} />,
      tintBg: theme.errBg,
    };
  }
  if (t.includes("restore")) {
    return {
      label: "Restored from trash",
      targetTitle,
      targetNode,
      icon: <IconRestore size={15} color={theme.ok} />,
      tintBg: theme.okBg,
    };
  }
  if (t.includes("purge") || t.includes("delete")) {
    return {
      label: t.includes("block") ? "Block removed" : "Deleted",
      targetTitle,
      targetNode,
      icon: <IconTrash size={15} color={theme.err} />,
      tintBg: theme.errBg,
    };
  }
  if (t.includes("automation")) {
    return {
      label: "Automation ran",
      targetTitle,
      targetNode,
      icon: <IconZap size={15} color={theme.warn} />,
      tintBg: theme.warnBg,
    };
  }
  if (t.includes("block")) {
    return {
      label: t.includes("create") || t.includes("add") ? "Block added" : "Block updated",
      targetTitle,
      targetNode,
      icon: <IconLayoutGrid size={15} color={theme.accent} />,
      tintBg: theme.accentBg,
    };
  }
  if (t.includes("create")) {
    return {
      label: "Page created",
      targetTitle,
      targetNode,
      icon: <IconPlus size={15} color={theme.ok} />,
      tintBg: theme.okBg,
    };
  }
  if (t.includes("update") || t.includes("patch") || t.includes("edit")) {
    return {
      label: "Page updated",
      targetTitle,
      targetNode,
      icon: <IconEdit size={15} color={theme.accent} />,
      tintBg: theme.accentBg,
    };
  }

  const pretty = (ev.event_type || "event")
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
  return {
    label: pretty,
    targetTitle,
    targetNode,
    icon: <IconClock size={15} color={theme.textSoft} />,
    tintBg: theme.pillBg,
  };
}

export function ActivityFeedModal({
  visible,
  onClose,
  server,
  wsId,
  nodes,
  onOpenNode,
}: ActivityFeedModalProps) {
  const { theme } = useTheme();
  const [events, setEvents] = useState<EventRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const nodesById = useMemo(() => {
    const map = new Map<number, TrackrNode>();
    for (const n of nodes) map.set(n.id, n);
    return map;
  }, [nodes]);

  const load = useCallback(async () => {
    if (!server || !wsId) return;
    setLoading(true);
    setError("");
    try {
      const list = await fetchRecentEvents(server, wsId, 80);
      setEvents(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load activity feed");
    } finally {
      setLoading(false);
    }
  }, [server, wsId]);

  useEffect(() => {
    if (visible) {
      void load();
    }
  }, [visible, load]);

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Activity Feed"
      heightFraction={0.82}
      avoidKeyboard={false}
      headerRight={
        <View style={styles.headerBtnGroup}>
          <Pressable
            onPress={() => void load()}
            disabled={loading}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Refresh activity"
            style={({ pressed }) => [
              styles.iconBtnSmall,
              { backgroundColor: pressed ? theme.surfaceHover : "transparent" },
            ]}
          >
            {loading ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <IconRefresh size={15} color={theme.textSoft} />
            )}
          </Pressable>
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
        </View>
      }
    >
      {error ? (
        <View style={[styles.banner, { backgroundColor: theme.errBg, borderColor: theme.err }]}>
          <IconAlertCircle size={15} color={theme.err} />
          <Text style={[styles.bannerText, { color: theme.err }]}>{error}</Text>
        </View>
      ) : null}

      <FlatList
        data={events}
        keyExtractor={(ev) => String(ev.seq)}
        contentContainerStyle={styles.listPad}
        ListEmptyComponent={
          loading ? (
            <View style={styles.emptyBox}>
              <ActivityIndicator size="small" color={theme.accent} />
              <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                Loading recent activity...
              </Text>
            </View>
          ) : (
            <View style={styles.emptyBox}>
              <IconClock size={24} color={theme.textDim} />
              <Text style={[styles.emptyTitle, { color: theme.textSoft }]}>
                No activity recorded yet
              </Text>
              <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                Page edits, block updates, and automation runs appear here.
              </Text>
            </View>
          )
        }
        renderItem={({ item }) => {
          const info = describeEvent(item, nodesById, theme);
          const clickable = Boolean(info.targetNode);
          return (
            <Pressable
              disabled={!clickable}
              onPress={() => {
                if (info.targetNode) {
                  onClose();
                  onOpenNode(info.targetNode);
                }
              }}
              style={({ pressed }) => [
                styles.activityRow,
                {
                  borderBottomColor: theme.rowSep,
                  backgroundColor: pressed && clickable ? theme.surfaceHover : "transparent",
                },
              ]}
            >
              <View style={[styles.paletteIconBox, { backgroundColor: info.tintBg }]}>
                {info.icon}
              </View>
              <View style={styles.flex1}>
                <View style={styles.rowTopLine}>
                  <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                    {info.targetTitle}
                  </Text>
                  <Text style={[styles.timeText, { color: theme.textDim }]}>
                    {formatRelativeDate(item.created_at)}
                  </Text>
                </View>
                <View style={styles.rowMetaLine}>
                  <Text style={[styles.rowSub, { color: theme.textSoft }]} numberOfLines={1}>
                    {info.label}
                  </Text>
                  {item.actor ? (
                    <Text style={[styles.actorBadge, { color: theme.textMuted, backgroundColor: theme.pillBg }]}>
                      {item.actor}
                    </Text>
                  ) : null}
                </View>
              </View>
            </Pressable>
          );
        }}
      />
    </BottomSheet>
  );
}

