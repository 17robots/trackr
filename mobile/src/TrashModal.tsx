import * as Haptics from "expo-haptics";
import React from "react";
import {
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { IconFileText, IconRestore, IconTrash } from "./Icons";
import { useTheme } from "./theme";
import { formatRelativeDate, type TrackrNode } from "./types";

interface TrashModalProps {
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
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View style={[styles.wrap, { backgroundColor: theme.bg }]}>
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <Text style={[styles.title, { color: theme.text }]}>
            Trash ({trashedNodes.length})
          </Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}>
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
                          void Haptics.notificationAsync(
                            Haptics.NotificationFeedbackType.Warning,
                          );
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
        </View>

        <FlatList
          data={trashedNodes}
          keyExtractor={(item) => String(item.id)}
          ListEmptyComponent={
            <View style={styles.emptyWrap}>
              <IconTrash size={28} color={theme.textDim} />
              <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>Trash is empty.</Text>
            </View>
          }
          renderItem={({ item }) => (
            <View style={[styles.row, { borderBottomColor: theme.border }]}>
              <IconFileText size={16} color={theme.textMuted} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.rowTitle, { color: theme.text }]} numberOfLines={1}>
                  {item.title || "Untitled"}
                </Text>
                <Text style={[styles.rowSub, { color: theme.textDim }]}>
                  {formatRelativeDate(item.updated_at)}
                </Text>
              </View>
              <Pressable
                style={[styles.btn, { borderColor: theme.border }]}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                  onRestore(item);
                }}
              >
                <IconRestore size={14} color={theme.ok} />
                <Text style={{ fontSize: 12, fontWeight: "600", color: theme.ok }}>Restore</Text>
              </Pressable>
              <Pressable
                style={[styles.iconBtn, { borderColor: theme.border }]}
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
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { fontSize: 16, fontWeight: "600" },
  emptyWrap: { padding: 56, alignItems: "center", gap: 10 },
  emptyTxt: { fontSize: 14 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowTitle: { fontSize: 14.5, fontWeight: "600" },
  rowSub: { fontSize: 11.5, marginTop: 1 },
  btn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
