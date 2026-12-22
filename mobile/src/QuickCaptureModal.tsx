import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { BottomSheet } from "./BottomSheet";
import {
  IconCheckSquare,
  IconDatabase,
  IconFileText,
  IconSquare,
  IconX,
} from "./Icons";
import { useTheme } from "./theme";
import {
  isBackingList,
  isCollectionBlock,
  isCollectionPage,
  isCollectionRow,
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

export interface QuickCaptureModalProps {
  visible: boolean;
  nodes: TrackrNode[];
  blocks: PageBlock[];
  models: Model[];
  formsByModelId: Record<string, ModelForm>;
  defaultParentId?: number | null;
  defaultCollectionBlock?: PageBlock | null;
  defaultModel?: string | null;
  defaultInitialProps?: Record<string, PropValue> | null;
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
  defaultModel,
  defaultInitialProps,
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
  const wasVisibleRef = useRef(false);
  const titleInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);
  const bodyInputRef = useRef<React.ComponentRef<typeof TextInput> | null>(null);

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      titleInputRef.current?.focus();
    }, 120);
    return () => clearTimeout(timer);
  }, [visible]);

  // UX-10: Only reset capture form on false -> true visibility transitions so background
  // live-sync refreshes of `blocks` never erase text the user is actively typing.
  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!justOpened) return;
    setTitle("");
    setBody("");
    setErr("");
    setPropValues(defaultInitialProps ? { ...defaultInitialProps } : {});
    if (defaultCollectionBlock) {
      setKind("item");
      setSelectedBlockId(defaultCollectionBlock.id);
      setSelectedParentId(defaultCollectionBlock.container_id);
    } else if (defaultModel) {
      const matchingBlock =
        blocks.find(
          (b) =>
            isCollectionBlock(b) &&
            b.container_id === defaultParentId &&
            parseFlatDcf(b.config_dcf).model === defaultModel,
        ) ??
        blocks.find(
          (b) => isCollectionBlock(b) && parseFlatDcf(b.config_dcf).model === defaultModel,
        ) ??
        null;
      if (matchingBlock) {
        setKind("item");
        setSelectedBlockId(matchingBlock.id);
        setSelectedParentId(matchingBlock.container_id);
      } else {
        setKind("note");
        setSelectedBlockId(null);
        setSelectedParentId(defaultParentId ?? null);
      }
    } else {
      setKind("note");
      setSelectedBlockId(null);
      setSelectedParentId(defaultParentId ?? null);
    }
  }, [visible, defaultParentId, defaultCollectionBlock, defaultModel, defaultInitialProps, blocks]);

  const liveHostNodes = useMemo(
    () =>
      nodes.filter(
        (n) => !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n),
      ),
    [nodes],
  );

  const activeNodes = useMemo(
    () => liveHostNodes.filter((n) => !isCollectionRow(n)),
    [liveHostNodes],
  );

  const collectionTargets = useMemo(() => {
    // Allow collections hosted inside collection-row pages (e.g. inline Tasks inside a Project row)
    // while continuing to exclude trashed pages, templates, and backing lists.
    const byId = new Map(liveHostNodes.map((n) => [n.id, n]));
    const items: Array<{ block: PageBlock; label: string; modelName: string }> = [];
    const seenIds = new Set<number>();
    const addBlockTarget = (blk: PageBlock) => {
      if (!isCollectionBlock(blk) || seenIds.has(blk.id)) return;
      const host = byId.get(blk.container_id);
      if (!host) return;
      const cfg = parseFlatDcf(blk.config_dcf);
      const label =
        cfg.title && host.title && isCollectionRow(host)
          ? `${cfg.title} · ${host.title}`
          : cfg.title || host.title || `Collection #${blk.id}`;
      seenIds.add(blk.id);
      items.push({ block: blk, label, modelName: cfg.model || "" });
    };
    if (defaultCollectionBlock) addBlockTarget(defaultCollectionBlock);
    for (const blk of blocks) addBlockTarget(blk);
    return items;
  }, [blocks, liveHostNodes, defaultCollectionBlock]);

  const parentChoices = useMemo(() => {
    const eligible = activeNodes.filter((n) => !isCollectionPage(n));
    const base = eligible.slice(0, 30);
    if (defaultParentId && !base.some((n) => n.id === defaultParentId)) {
      const def =
        eligible.find((n) => n.id === defaultParentId) ??
        liveHostNodes.find((n) => n.id === defaultParentId && !isCollectionPage(n));
      if (def) return [def, ...base];
    }
    return base;
  }, [activeNodes, liveHostNodes, defaultParentId]);

  const activeBlock = useMemo(
    () =>
      collectionTargets.find((c) => c.block.id === selectedBlockId)?.block ??
      (defaultCollectionBlock && defaultCollectionBlock.id === selectedBlockId
        ? defaultCollectionBlock
        : null),
    [collectionTargets, selectedBlockId, defaultCollectionBlock],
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
                : f.type === "number" ||
                    f.type === "currency" ||
                    f.type === "rating" ||
                    f.type === "progress"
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

  const createDisabled = saving || (kind === "item" && !activeBlock);

  const handleCreate = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErr("Enter a title.");
      return;
    }
    if (kind === "item" && !activeBlock) {
      setErr("No collection available. Switch to Note or Task, or add a collection first.");
      return;
    }
    setSaving(true);
    setErr("");
    try {
      const input: NewPageInput = { title: cleanTitle };
      if (kind === "item" && activeBlock) {
        input.collection_block = activeBlock.id;
        if (body.trim()) input.body_md = body.trim();
        const numberFields = new Set(
          activeFields.filter((f) => f.widget === "number").map((f) => f.name),
        );
        const cleanedProps: Record<string, PropValue> = {};
        for (const [k, v] of Object.entries(propValues)) {
          if (v === "" || v === undefined) continue;
          if (numberFields.has(k) && typeof v === "string") {
            const trimmed = v.trim();
            if (!trimmed) continue;
            const parsed = Number(trimmed);
            cleanedProps[k] = Number.isNaN(parsed) ? trimmed : parsed;
          } else {
            cleanedProps[k] = v;
          }
        }
        if (Object.keys(cleanedProps).length > 0) input.props = cleanedProps;
      } else if (kind === "task") {
        input.parent_id = selectedParentId;
        input.props = { done: false, Date: todayIso(), ...(defaultInitialProps ?? {}) };
        input.body_md = body.trim()
          ? `- [ ] ${cleanTitle}\n\n${body.trim()}`
          : `- [ ] ${cleanTitle}`;
      } else {
        input.parent_id = selectedParentId;
        if (defaultModel) {
          input.models = [defaultModel];
        }
        if (defaultInitialProps && Object.keys(defaultInitialProps).length > 0) {
          input.props = { ...defaultInitialProps };
        }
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
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Quick Capture"
      maxHeightFraction={0.88}
      headerLeft={
        <Pressable onPress={onClose} hitSlop={10} style={styles.closeBtn}>
          <IconX size={18} color={theme.textMuted} />
        </Pressable>
      }
      headerRight={
        <Pressable
          onPress={() => void handleCreate()}
          disabled={createDisabled}
          style={[
            styles.saveChip,
            { backgroundColor: theme.accent, opacity: createDisabled ? 0.45 : 1 },
          ]}
        >
          {saving ? (
            <ActivityIndicator size="small" color={theme.accentText} />
          ) : (
            <Text style={[styles.saveChipTxt, { color: theme.accentText }]}>Create</Text>
          )}
        </Pressable>
      }
    >
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        {/* Capture type switcher */}
        <View
          style={[
            styles.segmented,
            { backgroundColor: theme.bg, borderColor: theme.border },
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
                style={[
                  styles.segBtn,
                  active && { backgroundColor: theme.bgElevated },
                ]}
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
          ref={titleInputRef}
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
          placeholderTextColor={theme.textMuted}
          value={title}
          onChangeText={setTitle}
          returnKeyType="next"
          onSubmitEditing={() => bodyInputRef.current?.focus()}
        />

        {/* Target selector */}
        {kind === "item" ? (
          <View style={{ gap: 6 }}>
            <Text style={[styles.label, { color: theme.textMuted }]}>COLLECTION</Text>
            {collectionTargets.length === 0 ? (
              <Text style={{ fontSize: 13, color: theme.textMuted }}>
                No collections in this workspace yet. Switch to Note or Task, or create a collection block on a page first.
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
                          borderColor: active ? theme.accentBorder : theme.border,
                          backgroundColor: active ? theme.accentBg : theme.bg,
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSelectedBlockId(t.block.id);
                        setPropValues(defaultInitialProps ? { ...defaultInitialProps } : {});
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
            <Text style={[styles.label, { color: theme.textMuted }]}>LOCATION</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipsRow}
            >
              <Pressable
                style={[
                  styles.chip,
                  {
                    borderColor: selectedParentId === null ? theme.accentBorder : theme.border,
                    backgroundColor: selectedParentId === null ? theme.accentBg : theme.bg,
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
                  Top level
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
                        borderColor: active ? theme.accentBorder : theme.border,
                        backgroundColor: active ? theme.accentBg : theme.bg,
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
                      { backgroundColor: theme.bg, borderColor: theme.border },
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
                    <Text style={[styles.fieldSub, { color: theme.textSoft }]}>{field.name}</Text>
                    <View style={styles.wrapChips}>
                      {field.choices.map((ch) => {
                        const active = val === ch;
                        return (
                          <Pressable
                            key={ch}
                            style={[
                              styles.chip,
                              {
                                borderColor: active ? theme.accentBorder : theme.border,
                                backgroundColor: active ? theme.accentBg : theme.bg,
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
                    placeholderTextColor={theme.textMuted}
                    value={val !== undefined ? String(val) : ""}
                    keyboardType={
                      field.widget === "number"
                        ? Platform.OS === "ios"
                          ? "numbers-and-punctuation"
                          : "numeric"
                        : "default"
                    }
                    onChangeText={(t) =>
                      setPropValues((prev) => ({
                        ...prev,
                        [field.name]: t,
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
          <Text style={[styles.label, { color: theme.textMuted }]}>NOTES</Text>
          <TextInput
            ref={bodyInputRef}
            style={[
              styles.bodyInput,
              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
            ]}
            placeholder="Write markdown notes..."
            placeholderTextColor={theme.textMuted}
            value={body}
            onChangeText={setBody}
            multiline
            textAlignVertical="top"
          />
        </View>

        {err ? <Text style={[styles.errTxt, { color: theme.err }]}>{err}</Text> : null}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  closeBtn: {
    width: 30,
    height: 30,
    borderRadius: 7,
    alignItems: "center",
    justifyContent: "center",
  },
  saveChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 7,
    minWidth: 66,
    alignItems: "center",
  },
  saveChipTxt: { fontSize: 13.5, fontWeight: "600" },
  scroll: { padding: 14, gap: 14, paddingBottom: 24 },
  segmented: {
    flexDirection: "row",
    padding: 3,
    borderRadius: 9,
    borderWidth: 1,
    gap: 3,
  },
  segBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 8,
    borderRadius: 7,
  },
  segTxt: { fontSize: 13, fontWeight: "600" },
  titleInput: {
    height: 44,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 12,
    fontSize: 16,
    fontWeight: "600",
  },
  label: { fontSize: 11, fontWeight: "600", letterSpacing: 0.6 },
  fieldSub: { fontSize: 12.5, fontWeight: "600" },
  chipsRow: { flexDirection: "row", gap: 6, paddingVertical: 2 },
  wrapChips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 7,
    borderWidth: 1,
    maxWidth: 180,
  },
  chipTxt: { fontSize: 12.5, fontWeight: "500" },
  propRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 8,
    borderWidth: 1,
  },
  propLabel: { fontSize: 13.5, fontWeight: "500" },
  input: {
    height: 40,
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 11,
    fontSize: 14,
  },
  bodyInput: {
    minHeight: 96,
    borderRadius: 8,
    borderWidth: 1,
    padding: 11,
    fontSize: 14.5,
    lineHeight: 21,
  },
  errTxt: { fontSize: 13 },
});
