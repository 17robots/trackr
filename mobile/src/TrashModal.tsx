import * as Haptics from "expo-haptics";
import React from "react";
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { BottomSheet } from "./BottomSheet";
import { IconFileText, IconRestore, IconTrash } from "./Icons";
import { useTheme } from "./theme";
import { formatRelativeDate, type TrackrNode } from "./types";

export interface TrashModalProps {
  visible: boolean;
  trashedNodes: TrackrNode[];
  onClose: () => void;
  onRestore: (node: TrackrNode) => void;
  onPurge: (node: TrackrNode) => void;
  onEmptyTrash: () => void;
}

export function TrashModal({
  visible,
  trashedNodes,
  onClose,
  onRestore,
  onPurge,
  onEmptyTrash,
}: TrashModalProps) {
  const { theme } = useTheme();

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Trash (${trashedNodes.length})`}
      heightFraction={0.72}
      headerRight={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
          {trashedNodes.length > 0 && (
            <Pressable
              onPress={() => {
                Alert.alert(
                  "Empty Trash",
                  "Permanently delete every page in Trash? This cannot be undone.",
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Empty Trash",
                      style: "destructive",
                      onPress: () => {
                        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                        onEmptyTrash();
                      },
                    },
                  ],
                );
              }}
            >
              <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.err }}>Empty</Text>
            </Pressable>
          )}
          <Pressable onPress={onClose} hitSlop={10}>
            <Text style={{ fontSize: 14.5, fontWeight: "600", color: theme.accent }}>Done</Text>
          </Pressable>
        </View>
      }
    >
      <FlatList
        data={trashedNodes}
        keyExtractor={(item) => String(item.id)}
        contentContainerStyle={{ paddingBottom: 16 }}
        ListEmptyComponent={
          <View style={styles.emptyWrap}>
            <IconTrash size={26} color={theme.textDim} />
            <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>Trash is empty.</Text>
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
            <Pressable
              style={[styles.btn, { borderColor: theme.border, backgroundColor: theme.bg }]}
              onPress={() => {
                void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                onRestore(item);
              }}
            >
              <IconRestore size={14} color={theme.ok} />
              <Text style={{ fontSize: 12, fontWeight: "600", color: theme.ok }}>Restore</Text>
            </Pressable>
            <Pressable
              style={[styles.iconBtn, { borderColor: theme.border, backgroundColor: theme.bg }]}
              onPress={() => {
                Alert.alert(
                  "Delete Permanently",
                  `Permanently delete "${item.title || "Untitled"}"?`,
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Delete",
                      style: "destructive",
                      onPress: () => onPurge(item),
                    },
                  ],
                );
              }}
            >
              <IconTrash size={14} color={theme.err} />
            </Pressable>
          </View>
        )}
      />
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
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
    borderWidth: 1,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 7,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
