import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  IconArrowLeft,
  IconLayers,
  IconPlus,
  IconSearch,
  IconTrash,
  IconX,
} from "../Icons";
import {
  ModelEditorModal,
  type ModelEditorSavePayload,
} from "../ModelEditorModal";
import { useTheme } from "../theme";
import {
  isTemplateNode,
  isTrashedNode,
  splitModelName,
  type Model,
  type ModelForm,
  type TrackrNode,
} from "../types";

export interface ModelsManagerModalProps {
  visible: boolean;
  models: Model[];
  formsByModelId: Record<string, ModelForm>;
  allNodes: TrackrNode[];
  isViewer?: boolean;
  initialOpenNew?: boolean;
  initialEditModelName?: string | null;
  onClose: () => void;
  onSaveModel: (payload: ModelEditorSavePayload) => Promise<void>;
  onDeleteModel: (model: Model) => Promise<void>;
}

/**
 * Workspace-global Models manager for Mobile, mirroring Web's `ModelsManagerModal`:
 * lists every schema grouped by optional `/` namespace (`work/task`, `personal/task`),
 * filterable by name, namespace, or field, with an inline ModelEditorModal to avoid
 * iOS stacked-Modal freezes.
 */
export function ModelsManagerModal({
  visible,
  models,
  formsByModelId,
  allNodes,
  isViewer = false,
  initialOpenNew = false,
  initialEditModelName = null,
  onClose,
  onSaveModel,
  onDeleteModel,
}: ModelsManagerModalProps) {
  const { theme } = useTheme();
  const [query, setQuery] = useState("");
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingModel, setEditingModel] = useState<Model | null>(null);

  useEffect(() => {
    if (!visible) {
      setEditorOpen(false);
      setEditingModel(null);
      setQuery("");
      return;
    }
    if (initialOpenNew && !isViewer) {
      setEditingModel(null);
      setEditorOpen(true);
    } else if (initialEditModelName) {
      const found = models.find((m) => m.name === initialEditModelName) ?? null;
      if (found) {
        setEditingModel(found);
        setEditorOpen(true);
      }
    }
  }, [visible, initialOpenNew, initialEditModelName, isViewer, models]);

  const itemCountByModel = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of allNodes) {
      if (isTrashedNode(n) || isTemplateNode(n)) continue;
      for (const mName of n.models ?? []) {
        counts.set(mName, (counts.get(mName) ?? 0) + 1);
      }
    }
    return counts;
  }, [allNodes]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const sorted = models
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    if (!q) return sorted;
    return sorted.filter((m) => {
      if (m.name.toLowerCase().includes(q)) return true;
      const fields = formsByModelId[String(m.id)]?.fields ?? [];
      return fields.some((f) => f.name.toLowerCase().includes(q));
    });
  }, [models, formsByModelId, query]);

  const grouped = useMemo(() => {
    const buckets = new Map<string, Model[]>();
    for (const m of filtered) {
      const { namespace } = splitModelName(m.name);
      const arr = buckets.get(namespace) ?? [];
      arr.push(m);
      buckets.set(namespace, arr);
    }
    const keys = Array.from(buckets.keys()).sort((a, b) => {
      if (!a) return -1;
      if (!b) return 1;
      return a.localeCompare(b, undefined, { sensitivity: "base" });
    });
    return keys.map((ns) => ({ namespace: ns, items: buckets.get(ns)! }));
  }, [filtered]);

  const confirmDelete = (m: Model) => {
    Alert.alert(
      `Delete "${m.name}"?`,
      "Existing pages keep their properties, but this schema definition will be removed.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void onDeleteModel(m).catch((err) =>
              Alert.alert("Delete failed", err instanceof Error ? err.message : "Error"),
            );
          },
        },
      ],
    );
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={() => {
        if (editorOpen) {
          setEditorOpen(false);
          setEditingModel(null);
        } else {
          onClose();
        }
      }}
    >
      {editorOpen ? (
        <ModelEditorModal
          visible
          inline
          initial={editingModel}
          initialForm={editingModel ? (formsByModelId[String(editingModel.id)] ?? null) : null}
          existingModels={models}
          allNodes={allNodes}
          onClose={() => {
            setEditorOpen(false);
            setEditingModel(null);
          }}
          onSave={onSaveModel}
          onDelete={
            !isViewer
              ? async (m) => {
                  await onDeleteModel(m);
                }
              : undefined
          }
        />
      ) : (
        <SafeAreaView
          style={[styles.root, { backgroundColor: theme.bg }]}
          edges={["top", "bottom", "left", "right"]}
        >
          <View style={[styles.header, { borderBottomColor: theme.border }]}>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              style={styles.headerBackBtn}
              accessibilityLabel="Close Models"
            >
              <IconArrowLeft size={20} color={theme.text} />
            </Pressable>
            <View style={{ flex: 1, minWidth: 0 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <IconLayers size={16} color={theme.accent} />
                <Text style={[styles.title, { color: theme.text }]}>Models</Text>
              </View>
              <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
                Workspace-global schemas · optional / namespaces
              </Text>
            </View>
            {!isViewer ? (
              <Pressable
                style={[styles.newBtn, { backgroundColor: theme.accent }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setEditingModel(null);
                  setEditorOpen(true);
                }}
              >
                <IconPlus size={14} color={theme.accentText} />
                <Text style={[styles.newBtnTxt, { color: theme.accentText }]}>New</Text>
              </Pressable>
            ) : null}
          </View>

          <View style={[styles.searchWrap, { borderBottomColor: theme.border }]}>
            <View
              style={[
                styles.searchBar,
                { backgroundColor: theme.bgInput, borderColor: theme.border },
              ]}
            >
              <IconSearch size={15} color={theme.textMuted} />
              <TextInput
                style={[styles.searchInput, { color: theme.text }]}
                value={query}
                onChangeText={setQuery}
                placeholder="Filter by name, namespace, or field…"
                placeholderTextColor={theme.textDim}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardAppearance={theme.mode}
              />
              {query.length > 0 ? (
                <Pressable onPress={() => setQuery("")} hitSlop={8}>
                  <IconX size={15} color={theme.textMuted} />
                </Pressable>
              ) : null}
            </View>
          </View>

          <ScrollView contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled">
            {filtered.length === 0 ? (
              <View style={[styles.emptyCard, { borderColor: theme.border }]}>
                <Text style={{ fontSize: 13.5, color: theme.textMuted, textAlign: "center" }}>
                  {models.length === 0
                    ? "No models yet. Create a workspace-global schema (like task or work/task) to give pages typed properties."
                    : "No matching models."}
                </Text>
                {models.length === 0 && !isViewer ? (
                  <Pressable
                    style={[styles.newBtn, { backgroundColor: theme.accent, marginTop: 12 }]}
                    onPress={() => {
                      setEditingModel(null);
                      setEditorOpen(true);
                    }}
                  >
                    <IconPlus size={14} color={theme.accentText} />
                    <Text style={[styles.newBtnTxt, { color: theme.accentText }]}>
                      Create Model
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            ) : (
              grouped.map((group) => (
                <View key={group.namespace || "__global__"} style={styles.groupWrap}>
                  {grouped.length > 1 || group.namespace ? (
                    <Text style={[styles.groupTitle, { color: theme.textMuted }]}>
                      {group.namespace ? `${group.namespace}/` : "GLOBAL"}
                    </Text>
                  ) : null}
                  {group.items.map((m) => {
                    const { namespace, shortName } = splitModelName(m.name);
                    const form = formsByModelId[String(m.id)];
                    const count = itemCountByModel.get(m.name) ?? 0;
                    return (
                      <Pressable
                        key={m.id}
                        style={[
                          styles.card,
                          { backgroundColor: theme.bgCard, borderColor: theme.border },
                        ]}
                        onPress={() => {
                          if (isViewer) return;
                          void Haptics.selectionAsync();
                          setEditingModel(m);
                          setEditorOpen(true);
                        }}
                      >
                        <View style={styles.cardHead}>
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flex: 1, minWidth: 0 }}>
                            <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                              {shortName}
                            </Text>
                            {namespace ? (
                              <View
                                style={[
                                  styles.nsPill,
                                  {
                                    backgroundColor: theme.accentBg,
                                    borderColor: theme.accentBorder,
                                  },
                                ]}
                              >
                                <Text style={[styles.nsPillTxt, { color: theme.accent }]}>
                                  {namespace}
                                </Text>
                              </View>
                            ) : null}
                          </View>
                          <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
                            v{m.version} · {count} {count === 1 ? "page" : "pages"}
                          </Text>
                          {!isViewer ? (
                            <Pressable
                              hitSlop={8}
                              onPress={() => confirmDelete(m)}
                              style={{ padding: 4 }}
                            >
                              <IconTrash size={14} color={theme.err} />
                            </Pressable>
                          ) : null}
                        </View>
                        {(form?.fields ?? []).length > 0 ? (
                          <View style={styles.pillWrap}>
                            {form.fields.map((f) => (
                              <View
                                key={f.name}
                                style={[
                                  styles.fieldPill,
                                  { backgroundColor: theme.bgElevated, borderColor: theme.border },
                                ]}
                              >
                                <Text style={[styles.fieldPillTxt, { color: theme.textSoft }]}>
                                  {f.name}: {f.widget}
                                </Text>
                              </View>
                            ))}
                          </View>
                        ) : (
                          <Text style={{ fontSize: 12, color: theme.textDim }}>
                            No fields defined yet
                          </Text>
                        )}
                      </Pressable>
                    );
                  })}
                </View>
              ))
            )}
          </ScrollView>
        </SafeAreaView>
      )}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerBackBtn: {
    padding: 4,
  },
  title: {
    fontSize: 17,
    fontWeight: "700",
  },
  newBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
  },
  newBtnTxt: {
    fontSize: 13,
    fontWeight: "700",
  },
  searchWrap: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 0,
  },
  listContent: {
    padding: 14,
    gap: 14,
  },
  emptyCard: {
    padding: 24,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: "dashed",
    alignItems: "center",
  },
  groupWrap: {
    gap: 8,
  },
  groupTitle: {
    fontSize: 11,
    fontWeight: "700",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  card: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  cardHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: "700",
  },
  nsPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  nsPillTxt: {
    fontSize: 11,
    fontWeight: "600",
  },
  pillWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  fieldPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  fieldPillTxt: {
    fontSize: 11.5,
  },
});
