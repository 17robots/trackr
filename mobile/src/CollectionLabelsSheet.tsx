import * as Haptics from "expo-haptics";
import React, { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { BottomSheet } from "./BottomSheet";
import {
  describeCollectionLabelRule,
  LABEL_CONDITION_OPTIONS,
  LABEL_FILTER_OPS,
  type CollectionLabelCondition,
  type CollectionLabelSpec,
  type ViewHighlightColor,
} from "./collectionLabels";
import { HIGHLIGHT_COLOR_META } from "./formulas";
import { IconPlus, IconTrash } from "./Icons";
import { useTheme } from "./theme";
import type { BaseFilterOp } from "./types";

const LABEL_COLORS: ViewHighlightColor[] = ["green", "amber", "red", "blue", "purple", "gray"];

export interface CollectionLabelsSheetProps {
  visible: boolean;
  labels: CollectionLabelSpec[];
  fieldNames: string[];
  onClose: () => void;
  onSave: (next: CollectionLabelSpec[]) => void;
}

export function CollectionLabelsSheet({
  visible,
  labels,
  fieldNames,
  onClose,
  onSave,
}: CollectionLabelsSheetProps) {
  const { theme } = useTheme();
  const [text, setText] = useState("");
  const [color, setColor] = useState<ViewHighlightColor>("green");
  const [condition, setCondition] = useState<CollectionLabelCondition>("always");
  const [field, setField] = useState(fieldNames[0] ?? "Status");
  const [op, setOp] = useState<BaseFilterOp>("is");
  const [value, setValue] = useState("");

  const needsField =
    condition === "all_match" ||
    condition === "any_match" ||
    condition === "none_match" ||
    condition === "sum_lt" ||
    condition === "sum_gte";
  const needsOp = condition === "all_match" || condition === "any_match" || condition === "none_match";
  const needsValue =
    condition !== "always" &&
    !(needsOp && (op === "is_empty" || op === "is_not_empty"));

  const handleAdd = () => {
    const clean = text.trim();
    if (!clean) return;
    if (needsField && !field.trim()) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const nextItem: CollectionLabelSpec = {
      id: `lbl_${Date.now().toString(36)}`,
      text: clean,
      color,
      condition,
      ...(needsField ? { field: field.trim() } : {}),
      ...(needsOp ? { op } : {}),
      ...(needsValue ? { value: value.trim() } : {}),
    };
    onSave([...labels, nextItem]);
    setText("");
    setValue("");
  };

  const handleRemove = (id: string) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onSave(labels.filter((l) => l.id !== id));
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Status Labels"
      maxHeightFraction={0.86}
    >
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <Text style={[styles.hint, { color: theme.textMuted }]}>
          Show manual stamps or live status pills in this collection&apos;s header (e.g. &ldquo;Submitted&rdquo;, &ldquo;All Approved&rdquo;, or &ldquo;Under 40h&rdquo;).
        </Text>

        {labels.length > 0 ? (
          <View style={styles.list}>
            {labels.map((lbl) => {
              const meta = HIGHLIGHT_COLOR_META[lbl.color] ?? HIGHLIGHT_COLOR_META.blue;
              const isLight = theme.mode === "light";
              return (
                <View
                  key={lbl.id}
                  style={[
                    styles.existingRow,
                    { backgroundColor: theme.bgCard, borderColor: theme.border },
                  ]}
                >
                  <View style={{ flex: 1, gap: 3 }}>
                    <View
                      style={[
                        styles.pill,
                        {
                          backgroundColor: isLight ? meta.lightBg : meta.darkBg,
                          borderColor: isLight ? meta.lightBorder : meta.darkBorder,
                        },
                      ]}
                    >
                      <Text style={[styles.pillTxt, { color: meta.dot }]} numberOfLines={1}>
                        {lbl.text}
                      </Text>
                    </View>
                    <Text style={[styles.ruleTxt, { color: theme.textMuted }]}>
                      {describeCollectionLabelRule(lbl)}
                    </Text>
                  </View>
                  <Pressable
                    hitSlop={8}
                    onPress={() => handleRemove(lbl.id)}
                    style={[styles.delBtn, { borderColor: theme.border }]}
                  >
                    <IconTrash size={14} color={theme.err} />
                  </Pressable>
                </View>
              );
            })}
          </View>
        ) : null}

        <View style={[styles.formCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
          <Text style={[styles.secTitle, { color: theme.text }]}>Add status label</Text>

          <Text style={[styles.label, { color: theme.textMuted }]}>LABEL TEXT</Text>
          <TextInput
            style={[
              styles.input,
              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
            ]}
            value={text}
            onChangeText={setText}
            placeholder="e.g. Approved, Submitted, Under 40h"
            placeholderTextColor={theme.textDim}
            keyboardAppearance={theme.mode}
          />

          <Text style={[styles.label, { color: theme.textMuted }]}>COLOR</Text>
          <View style={styles.chipsWrap}>
            {LABEL_COLORS.map((c) => {
              const meta = HIGHLIGHT_COLOR_META[c];
              const isLight = theme.mode === "light";
              const active = color === c;
              return (
                <Pressable
                  key={c}
                  style={[
                    styles.colorChip,
                    {
                      backgroundColor: isLight ? meta.lightBg : meta.darkBg,
                      borderColor: active ? meta.dot : isLight ? meta.lightBorder : meta.darkBorder,
                      borderWidth: active ? 2 : 1,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setColor(c);
                  }}
                >
                  <Text style={[styles.colorChipTxt, { color: meta.dot }]}>{meta.label}</Text>
                </Pressable>
              );
            })}
          </View>

          <Text style={[styles.label, { color: theme.textMuted }]}>WHEN TO SHOW</Text>
          <View style={styles.chipsWrap}>
            {LABEL_CONDITION_OPTIONS.map((opt) => {
              const active = condition === opt.value;
              return (
                <Pressable
                  key={opt.value}
                  style={[
                    styles.condChip,
                    {
                      backgroundColor: active ? theme.accentBg : theme.bgInput,
                      borderColor: active ? theme.accentBorder : theme.border,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setCondition(opt.value);
                  }}
                >
                  <Text
                    style={[
                      styles.condChipTxt,
                      { color: active ? theme.accent : theme.textSoft },
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {needsField ? (
            <>
              <Text style={[styles.label, { color: theme.textMuted }]}>PROPERTY</Text>
              <TextInput
                style={[
                  styles.input,
                  { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                ]}
                value={field}
                onChangeText={setField}
                placeholder="Status or Hours"
                placeholderTextColor={theme.textDim}
                keyboardAppearance={theme.mode}
              />
              {fieldNames.length > 0 ? (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.quickFields}
                >
                  {fieldNames.slice(0, 10).map((f) => (
                    <Pressable
                      key={f}
                      style={[
                        styles.miniChip,
                        {
                          backgroundColor: field === f ? theme.accentBg : theme.bgInput,
                          borderColor: field === f ? theme.accentBorder : theme.border,
                        },
                      ]}
                      onPress={() => setField(f)}
                    >
                      <Text
                        style={[
                          styles.miniChipTxt,
                          { color: field === f ? theme.accent : theme.textSoft },
                        ]}
                      >
                        {f}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              ) : null}
            </>
          ) : null}

          {needsOp ? (
            <>
              <Text style={[styles.label, { color: theme.textMuted }]}>OPERATOR</Text>
              <View style={styles.chipsWrap}>
                {LABEL_FILTER_OPS.map((o) => {
                  const active = op === o.value;
                  return (
                    <Pressable
                      key={o.value}
                      style={[
                        styles.miniChip,
                        {
                          backgroundColor: active ? theme.accentBg : theme.bgInput,
                          borderColor: active ? theme.accentBorder : theme.border,
                        },
                      ]}
                      onPress={() => setOp(o.value)}
                    >
                      <Text
                        style={[
                          styles.miniChipTxt,
                          { color: active ? theme.accent : theme.textSoft },
                        ]}
                      >
                        {o.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </>
          ) : null}

          {needsValue ? (
            <>
              <Text style={[styles.label, { color: theme.textMuted }]}>
                {condition.startsWith("sum_") || condition.startsWith("count_") ? "THRESHOLD" : "VALUE"}
              </Text>
              <TextInput
                style={[
                  styles.input,
                  { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                ]}
                value={value}
                onChangeText={setValue}
                placeholder={
                  condition.startsWith("sum_") || condition.startsWith("count_")
                    ? "e.g. 40"
                    : "e.g. Approved"
                }
                placeholderTextColor={theme.textDim}
                keyboardAppearance={theme.mode}
              />
            </>
          ) : null}

          <Pressable
            disabled={!text.trim() || (needsField && !field.trim())}
            style={[
              styles.addBtn,
              {
                backgroundColor:
                  text.trim() && (!needsField || field.trim()) ? theme.accent : theme.borderStrong,
              },
            ]}
            onPress={handleAdd}
          >
            <IconPlus size={14} color={theme.accentText} />
            <Text style={[styles.addBtnTxt, { color: theme.accentText }]}>Add label</Text>
          </Pressable>
        </View>
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  scroll: {
    padding: 14,
    paddingBottom: 32,
    gap: 12,
  },
  hint: {
    fontSize: 12.5,
    lineHeight: 18,
  },
  list: {
    gap: 8,
  },
  existingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  pill: {
    alignSelf: "flex-start",
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  pillTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  ruleTxt: {
    fontSize: 11.5,
  },
  delBtn: {
    padding: 7,
    borderRadius: 8,
    borderWidth: 1,
  },
  formCard: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    gap: 8,
  },
  secTitle: {
    fontSize: 14,
    fontWeight: "700",
  },
  label: {
    fontSize: 10.5,
    fontWeight: "700",
    letterSpacing: 0.4,
    marginTop: 4,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13.5,
  },
  chipsWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
  },
  colorChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  colorChipTxt: {
    fontSize: 12,
    fontWeight: "600",
  },
  condChip: {
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  condChipTxt: {
    fontSize: 12,
    fontWeight: "500",
  },
  quickFields: {
    gap: 6,
    paddingVertical: 2,
  },
  miniChip: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  miniChipTxt: {
    fontSize: 11.5,
    fontWeight: "500",
  },
  addBtn: {
    marginTop: 8,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    borderRadius: 9,
  },
  addBtnTxt: {
    fontSize: 13.5,
    fontWeight: "600",
  },
});
