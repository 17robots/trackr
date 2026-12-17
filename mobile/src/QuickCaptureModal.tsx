import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  IconCheckSquare,
  IconDatabase,
  IconFileText,
  IconSquare,
  IconX,
  IconZap,
} from "./Icons";
import { useTheme } from "./theme";
import {
  isCollectionBlock,
  isCollectionPage,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  parseCollectionFields,
  parseFlatDcf,
  todayIso,
  type FormField,
  type Model,
  type ModelForm,
  type NewPageInput,
  type PageBlock,
  type PropValue,
  type TrackrNode,
} from "./types";

type CaptureKind = "note" | "task" | "item";

interface QuickCaptureModalProps {
  visible: boolean;
  nodes: TrackrNode[];
  blocks: PageBlock[];
  models: Model[];
  formsByModelId: Record<string, ModelForm>;
  defaultParentId?: number | null;
  defaultCollectionBlock?: PageBlock | null;
  onClose: () => void;
  onSubmit: (input: NewPageInput) => Promise<TrackrNode | null>;
}

export function QuickCaptureModal({
  visible,
  nodes,
  blocks,
  models,
  formsByModelId,
  defaultParentId,
  defaultCollectionBlock,
  onClose,
  onSubmit,
}: QuickCaptureModalProps) {
  const { theme } = useTheme();
  const [kind, setKind] = useState<CaptureKind>("note");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [selectedParentId, setSelectedParentId] = useState<number | null>(null);
  const [selectedBlockId, setSelectedBlockId] = useState<number | null>(null);
  const [propValues, setPropValues] = useState<Record<string, PropValue>>({});
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!visible) return;
    setTitle("");
    setBody("");
    setErr("");
    setPropValues({});
    if (defaultCollectionBlock) {
      setKind("item");
      setSelectedBlockId(defaultCollectionBlock.id);
      setSelectedParentId(defaultCollectionBlock.container_id);
    } else {
      setKind("note");
      setSelectedBlockId(null);
      setSelectedParentId(defaultParentId ?? null);
    }
  }, [visible, defaultParentId, defaultCollectionBlock]);

  const activeNodes = useMemo(
    () => nodes.filter((n) => !isTrashedNode(n) && !isTemplateNode(n)),
    [nodes],
  );

  const collectionTargets = useMemo(() => {
    const byId = new Map(activeNodes.map((n) => [n.id, n]));
    const items: Array<{ block: PageBlock; label: string; modelName: string }> = [];
    for (const blk of blocks) {
      if (!isCollectionBlock(blk)) continue;
      const host = byId.get(blk.container_id);
      if (!host) continue;
      const cfg = parseFlatDcf(blk.config_dcf);
      const label = cfg.title || host.title || `Collection #${blk.id}`;
      items.push({ block: blk, label, modelName: cfg.model || "" });
    }
    return items;
  }, [blocks, activeNodes]);

  const parentChoices = useMemo(
    () => activeNodes.filter((n) => !isCollectionPage(n)).slice(0, 30),
    [activeNodes],
  );

  const activeBlock = useMemo(
    () => collectionTargets.find((c) => c.block.id === selectedBlockId)?.block ?? null,
    [collectionTargets, selectedBlockId],
  );

  const activeFields: FormField[] = useMemo(() => {
    if (kind !== "item" || !activeBlock) return [];
    const cfg = parseFlatDcf(activeBlock.config_dcf);
    const out: FormField[] = [];
    const seen = new Set<string>();

    if (cfg.model) {
      const m = models.find((x) => x.name === cfg.model);
      const form = m ? formsByModelId[String(m.id)] : undefined;
      if (form) {
        for (const f of form.fields) {
          if (!isInternalPropKey(f.name) && !seen.has(f.name)) {
            seen.add(f.name);
            out.push(f);
          }
        }
      }
    }

    for (const f of parseCollectionFields(cfg)) {
      if (isInternalPropKey(f.name) || seen.has(f.name)) continue;
      seen.add(f.name);
      out.push({
        name: f.name,
        widget:
          f.type === "select"
            ? "select"
            : f.type === "checkbox"
              ? "checkbox"
              : f.type === "date"
                ? "date"
                : f.type === "number" || f.type === "currency" || f.type === "rating" || f.type === "progress"
                  ? "number"
                  : f.type === "url"
                    ? "url"
                    : "text",
        dcf_type: "string",
        format: "",
        doc: "",
        required: false,
        default: f.defaultValue ?? "",
        min: "",
        max: "",
        choices: f.choices ?? [],
      });
    }
    return out;
  }, [kind, activeBlock, models, formsByModelId]);

  const handleCreate = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErr("Enter a title.");
      return;
    }
    setSaving(true);
    setErr("");
    try {
      const input: NewPageInput = {
        title: cleanTitle,
      };
      if (kind === "item" && activeBlock) {
        input.collection_block = activeBlock.id;
        if (body.trim()) input.body_md = body.trim();
        const cleanedProps: Record<string, PropValue> = {};
        for (const [k, v] of Object.entries(propValues)) {
          if (v !== "" && v !== undefined) cleanedProps[k] = v;
        }
        if (Object.keys(cleanedProps).length > 0) input.props = cleanedProps;
      } else if (kind === "task") {
        input.parent_id = selectedParentId;
        input.props = { done: false, Date: todayIso() };
        input.body_md = body.trim()
          ? `- [ ] ${cleanTitle}\n\n${body.trim()}`
          : `- [ ] ${cleanTitle}`;
      } else {
        input.parent_id = selectedParentId;
        if (body.trim()) input.body_md = body.trim();
      }

      const created = await onSubmit(input);
      if (created) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        onClose();
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to create page");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={[styles.wrap, { backgroundColor: theme.bg }]}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <View style={[styles.header, { borderBottomColor: theme.border }]}>
          <Pressable onPress={onClose} hitSlop={10}>
            <IconX size={20} color={theme.textMuted} />
          </Pressable>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <IconZap size={16} color={theme.accent} />
            <Text style={[styles.headerTitle, { color: theme.text }]}>Quick Capture</Text>
          </View>
          <Pressable
            onPress={() => void handleCreate()}
            disabled={saving}
            style={[styles.saveChip, { backgroundColor: theme.accent }]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={theme.accentText} />
            ) : (
              <Text style={[styles.saveChipTxt, { color: theme.accentText }]}>Create</Text>
            )}
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          {/* Capture type switcher */}
          <View
            style={[
              styles.segmented,
              { backgroundColor: theme.bgElevated, borderColor: theme.border },
            ]}
          >
            {(
              [
                { id: "note", label: "Note", Icon: IconFileText },
                { id: "task", label: "Task", Icon: IconCheckSquare },
                { id: "item", label: "Collection", Icon: IconDatabase },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = kind === id;
              return (
                <Pressable
                  key={id}
                  style={[styles.segBtn, active && { backgroundColor: theme.bgCard }]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setKind(id);
                    if (id === "item" && !selectedBlockId && collectionTargets[0]) {
                      setSelectedBlockId(collectionTargets[0].block.id);
                    }
                  }}
                >
                  <Icon size={14} color={active ? theme.text : theme.textMuted} />
                  <Text
                    style={[styles.segTxt, { color: active ? theme.text : theme.textMuted }]}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Title */}
          <TextInput
            style={[
              styles.titleInput,
              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
            ]}
            placeholder={
              kind === "task"
                ? "Task title..."
                : kind === "item"
                  ? "Item name..."
                  : "Page title..."
            }
            placeholderTextColor={theme.textDim}
            value={title}
            onChangeText={setTitle}
            autoFocus
          />

          {/* Target selector */}
          {kind === "item" ? (
            <View style={{ gap: 6 }}>
              <Text style={[styles.label, { color: theme.textMuted }]}>COLLECTION</Text>
              {collectionTargets.length === 0 ? (
                <Text style={{ fontSize: 13, color: theme.textMuted }}>
                  No collections in this workspace yet.
                </Text>
              ) : (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.chipsRow}
                >
                  {collectionTargets.map((t) => {
                    const active = selectedBlockId === t.block.id;
                    return (
                      <Pressable
                        key={t.block.id}
                        style={[
                          styles.chip,
                          {
                            borderColor: active ? theme.accent : theme.border,
                            backgroundColor: active ? theme.accentBg : theme.bgCard,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setSelectedBlockId(t.block.id);
                          setPropValues({});
                        }}
                      >
                        <Text
                          style={[
                            styles.chipTxt,
                            { color: active ? theme.accent : theme.textSoft },
                          ]}
                        >
                          {t.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}
            </View>
          ) : (
            <View style={{ gap: 6 }}>
              <Text style={[styles.label, { color: theme.textMuted }]}>PARENT PAGE</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipsRow}
              >
                <Pressable
                  style={[
                    styles.chip,
                    {
                      borderColor: selectedParentId === null ? theme.accent : theme.border,
                      backgroundColor: selectedParentId === null ? theme.accentBg : theme.bgCard,
                    },
                  ]}
                  onPress={() => setSelectedParentId(null)}
                >
                  <Text
                    style={[
                      styles.chipTxt,
                      { color: selectedParentId === null ? theme.accent : theme.textSoft },
                    ]}
                  >
                    Root
                  </Text>
                </Pressable>
                {parentChoices.map((p) => {
                  const active = selectedParentId === p.id;
                  return (
                    <Pressable
                      key={p.id}
                      style={[
                        styles.chip,
                        {
                          borderColor: active ? theme.accent : theme.border,
                          backgroundColor: active ? theme.accentBg : theme.bgCard,
                        },
                      ]}
                      onPress={() => setSelectedParentId(p.id)}
                    >
                      <Text
                        style={[
                          styles.chipTxt,
                          { color: active ? theme.accent : theme.textSoft },
                        ]}
                        numberOfLines={1}
                      >
                        {p.title || "Untitled"}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          )}

          {/* Dynamic Model Fields for Collection Items */}
          {kind === "item" && activeFields.length > 0 && (
            <View style={{ gap: 10 }}>
              <Text style={[styles.label, { color: theme.textMuted }]}>PROPERTIES</Text>
              {activeFields.map((field) => {
                const val = propValues[field.name];
                if (field.widget === "checkbox") {
                  const checked = val === true;
                  return (
                    <Pressable
                      key={field.name}
                      style={[
                        styles.propRow,
                        { backgroundColor: theme.bgCard, borderColor: theme.border },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setPropValues((prev) => ({ ...prev, [field.name]: !checked }));
                      }}
                    >
                      {checked ? (
                        <IconCheckSquare size={18} color={theme.ok} />
                      ) : (
                        <IconSquare size={18} color={theme.textMuted} />
                      )}
                      <Text style={[styles.propLabel, { color: theme.text }]}>{field.name}</Text>
                    </Pressable>
                  );
                }

                if (field.widget === "select" && field.choices.length > 0) {
                  return (
                    <View key={field.name} style={{ gap: 6 }}>
                      <Text style={[styles.fieldSub, { color: theme.textSoft }]}>
                        {field.name}
                      </Text>
                      <View style={styles.wrapChips}>
                        {field.choices.map((ch) => {
                          const active = val === ch;
                          return (
                            <Pressable
                              key={ch}
                              style={[
                                styles.chip,
                                {
                                  borderColor: active ? theme.accent : theme.border,
                                  backgroundColor: active ? theme.accentBg : theme.bgCard,
                                },
                              ]}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                setPropValues((prev) => ({
                                  ...prev,
                                  [field.name]: active ? "" : ch,
                                }));
                              }}
                            >
                              <Text
                                style={[
                                  styles.chipTxt,
                                  { color: active ? theme.accent : theme.textSoft },
                                ]}
                              >
                                {ch}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>
                  );
                }

                return (
                  <View key={field.name} style={{ gap: 5 }}>
                    <Text style={[styles.fieldSub, { color: theme.textSoft }]}>{field.name}</Text>
                    <TextInput
                      style={[
                        styles.input,
                        {
                          backgroundColor: theme.bgInput,
                          borderColor: theme.border,
                          color: theme.text,
                        },
                      ]}
                      placeholder={
                        field.widget === "date"
                          ? todayIso()
                          : field.default || `Enter ${field.name}`
                      }
                      placeholderTextColor={theme.textDim}
                      value={val !== undefined ? String(val) : ""}
                      keyboardType={field.widget === "number" ? "numeric" : "default"}
                      onChangeText={(t) =>
                        setPropValues((prev) => ({
                          ...prev,
                          [field.name]: field.widget === "number" && t !== "" && !Number.isNaN(Number(t)) ? Number(t) : t,
                        }))
                      }
                    />
                  </View>
                );
              })}
            </View>
          )}

          {/* Notes body */}
          <View style={{ gap: 6 }}>
            <Text style={[styles.label, { color: theme.textMuted }]}>NOTES (OPTIONAL)</Text>
            <TextInput
              style={[
                styles.bodyInput,
                { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
              ]}
              placeholder="Write markdown notes..."
              placeholderTextColor={theme.textDim}
              value={body}
              onChangeText={setBody}
              multiline
              textAlignVertical="top"
            />
          </View>

          {err ? <Text style={[styles.errTxt, { color: theme.err }]}>{err}</Text> : null}
        </ScrollView>
      </KeyboardAvoidingView>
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
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: { fontSize: 16, fontWeight: "600" },
  saveChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 9,
    minWidth: 68,
    alignItems: "center",
  },
  saveChipTxt: { fontSize: 13.5, fontWeight: "600" },
  scroll: { padding: 16, gap: 16, paddingBottom: 40 },
  segmented: {
    flexDirection: "row",
    padding: 3,
    borderRadius: 10,
    borderWidth: 1,
    gap: 4,
  },
  segBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
    borderRadius: 8,
  },
  segTxt: { fontSize: 13, fontWeight: "600" },
  titleInput: {
    height: 46,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 13,
    fontSize: 16,
    fontWeight: "600",
  },
  label: { fontSize: 11, fontWeight: "600", letterSpacing: 0.7 },
  fieldSub: { fontSize: 12.5, fontWeight: "600" },
  chipsRow: { flexDirection: "row", gap: 6, paddingVertical: 2 },
  wrapChips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    maxWidth: 180,
  },
  chipTxt: { fontSize: 12.5, fontWeight: "600" },
  propRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 9,
    borderWidth: 1,
  },
  propLabel: { fontSize: 13.5, fontWeight: "500" },
  input: {
    height: 40,
    borderRadius: 9,
    borderWidth: 1,
    paddingHorizontal: 11,
    fontSize: 13.5,
  },
  bodyInput: {
    minHeight: 110,
    borderRadius: 10,
    borderWidth: 1,
    padding: 12,
    fontSize: 14,
    lineHeight: 21,
  },
  errTxt: { fontSize: 13 },
});
