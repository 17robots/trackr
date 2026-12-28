import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useState } from "react";
import { Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { pillColorsForOption, stripWikilinkBrackets } from "../../CollectionPropertiesSheet";
import { evaluateComputedField, evaluateLocalFieldSpec, resolveFieldValueForFilter, type LocalComputedFieldSpecLike } from "../../formulas";
import { IconCheck, IconCheckSquare, IconExternalLink, IconMoreHorizontal, IconSquare } from "../../Icons";
import { MarkdownView } from "../../MarkdownView";
import { useTheme } from "../../theme";
import { formatRelativeDate, parseCheckboxValue, parseRelationIds, type CollectionFieldSpec, type TrackrNode } from "../../types";
import { type DerivedCollectionField, type ExtraViewProps, styles } from "./shared";

/* ============================================================================
 * 1. SPLIT VIEW (Master-Detail list + expandable inline preview)
 * ============================================================================ */
const SPLIT_PAGE_SIZE = 30;

export function SplitCollectionView({
  rows,
  allNodes,
  fields,
  fieldSpecs,
  activeSavedView,
  server,
  modelForm,
  formsByModel,
  currentUsername,
  collectionNameByNodeId,
  resolveFieldValue,
  onOpenRow,
  onOpenActionMenu,
  onUpdateRowProps,
  onPatchProps,
  onEditCell,
  onEnsureNodeBody,
  renderRowActionPills,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const [selectedId, setSelectedId] = useState<number | null>(rows[0]?.id ?? null);
  const [visibleCount, setVisibleCount] = useState(SPLIT_PAGE_SIZE);
  const [editingFieldName, setEditingFieldName] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const visibleRows = useMemo(() => rows.slice(0, visibleCount), [rows, visibleCount]);
  const selected = rows.find((r) => r.id === selectedId) ?? rows[0] ?? null;
  const applyPatch = onPatchProps ?? onUpdateRowProps;

  useEffect(() => {
    setEditingFieldName(null);
  }, [selected?.id]);

  useEffect(() => {
    if (selected?.body_omitted) {
      onEnsureNodeBody?.(selected.id);
    }
  }, [selected?.id, selected?.body_omitted, onEnsureNodeBody]);

  const effectiveAllNodes = useMemo(() => allNodes ?? rows, [allNodes, rows]);
  const nodesById = useMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of effectiveAllNodes) m.set(n.id, n);
    return m;
  }, [effectiveAllNodes]);

  const specByName = useMemo(() => {
    const m = new Map<string, CollectionFieldSpec>();
    for (const s of fieldSpecs ?? []) m.set(s.name, s);
    return m;
  }, [fieldSpecs]);

  const visibleFields = useMemo(() => {
    const hidden = new Set(activeSavedView?.hiddenCols ?? []);
    const order = activeSavedView?.colOrder ?? [];
    const byName = new Map(fields.map((f) => [f.name, f]));
    const ordered: DerivedCollectionField[] = [];
    const seen = new Set<string>();
    for (const col of order) {
      const f = byName.get(col);
      if (f && !hidden.has(f.name) && !seen.has(f.name)) {
        seen.add(f.name);
        ordered.push(f);
      }
    }
    for (const f of fields) {
      if (!hidden.has(f.name) && !seen.has(f.name)) {
        seen.add(f.name);
        ordered.push(f);
      }
    }
    return ordered;
  }, [fields, activeSavedView?.colOrder, activeSavedView?.hiddenCols]);

  return (
    <View style={{ gap: 10 }}>
      {/* Horizontal pill strip of items for rapid switching */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipRow}
      >
        {visibleRows.map((r) => {
          const active = selected?.id === r.id;
          const isChecked = Boolean(selectMode && selectedRowIds?.has(r.id));
          return (
            <Pressable
              key={r.id}
              style={[
                styles.splitTabChip,
                {
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 5,
                  backgroundColor: isChecked
                    ? theme.accentBg
                    : active
                      ? theme.accentBg
                      : theme.bgCard,
                  borderColor: isChecked || active ? theme.accent : theme.border,
                },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                if (selectMode && onToggleSelectRow) {
                  onToggleSelectRow(r.id);
                } else {
                  setSelectedId(r.id);
                }
              }}
            >
              {selectMode &&
                (isChecked ? (
                  <IconCheckSquare size={13} color={theme.accent} />
                ) : (
                  <IconSquare size={13} color={theme.textDim} />
                ))}
              <Text
                style={[
                  styles.splitTabTxt,
                  { color: isChecked || active ? theme.accent : theme.text },
                ]}
                numberOfLines={1}
              >
                {r.title || "Untitled"}
              </Text>
            </Pressable>
          );
        })}
        {rows.length > visibleRows.length && (
          <Pressable
            style={[
              styles.splitTabChip,
              {
                backgroundColor: theme.accentBg,
                borderColor: theme.accentBorder,
              },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              setVisibleCount((prev) => prev + SPLIT_PAGE_SIZE);
            }}
          >
            <Text style={[styles.splitTabTxt, { color: theme.accent }]}>
              +{Math.min(SPLIT_PAGE_SIZE, rows.length - visibleRows.length)} more ({visibleRows.length}/{rows.length})
            </Text>
          </Pressable>
        )}
      </ScrollView>

      {/* Active Detail Pane */}
      {selected && (
        <View
          style={[
            styles.detailCard,
            {
              backgroundColor: theme.bgCard,
              borderColor:
                selectMode && selectedRowIds?.has(selected.id) ? theme.accent : theme.border,
            },
          ]}
        >
          <View style={styles.detailHeader}>
            {selectMode && onToggleSelectRow && (
              <Pressable
                hitSlop={6}
                onPress={() => {
                  void Haptics.selectionAsync();
                  onToggleSelectRow(selected.id);
                }}
              >
                {selectedRowIds?.has(selected.id) ? (
                  <IconCheckSquare size={18} color={theme.accent} />
                ) : (
                  <IconSquare size={18} color={theme.textDim} />
                )}
              </Pressable>
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[styles.detailTitle, { color: theme.text }]}>
                {selected.title || "Untitled"}
              </Text>
              <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
                Updated {formatRelativeDate(selected.updated_at)}
              </Text>
            </View>
            <Pressable
              style={[
                styles.openBtn,
                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
              ]}
              onPress={() => {
                void Haptics.selectionAsync();
                if (selectMode && onToggleSelectRow) onToggleSelectRow(selected.id);
                else onOpenRow(selected);
              }}
            >
              <IconExternalLink size={13} color={theme.accent} />
              <Text style={[styles.openBtnTxt, { color: theme.accent }]}>
                {selectMode ? (selectedRowIds?.has(selected.id) ? "Selected" : "Select") : "Open"}
              </Text>
            </Pressable>
            <Pressable
              hitSlop={8}
              onPress={() => onOpenActionMenu(selected)}
              style={{ padding: 4 }}
            >
              <IconMoreHorizontal size={16} color={theme.textMuted} />
            </Pressable>
          </View>

          {/* Properties (respects colOrder/hiddenCols, computed formulas/rollups, tappable relations, inline edit) */}
          {visibleFields.length > 0 && (
            <View style={[styles.propGrid, { borderTopColor: theme.rowSep }]}>
              {visibleFields.map((f) => {
                const rawProp = selected.props?.[f.name];
                const localSpec = specByName.get(f.name) as
                  | (CollectionFieldSpec & LocalComputedFieldSpecLike)
                  | undefined;
                const isLocalComputed =
                  f.fieldType === "formula" ||
                  f.fieldType === "rollup" ||
                  (localSpec?.type as string) === "formula" ||
                  (localSpec?.type as string) === "rollup";
                const isComp = Boolean(f.computed || isLocalComputed);

                if (isComp) {
                  let display = "";
                  if (f.modelField) {
                    const res = evaluateComputedField(
                      selected,
                      f.modelField,
                      effectiveAllNodes,
                      formsByModel,
                      currentUsername,
                    );
                    display = res?.display ?? "";
                  } else if (localSpec && isLocalComputed) {
                    const res = evaluateLocalFieldSpec(
                      selected,
                      localSpec,
                      effectiveAllNodes,
                      formsByModel,
                      currentUsername,
                    );
                    display = res?.display ?? "";
                  } else {
                    const resolved =
                      resolveFieldValue?.(selected, f.name) ??
                      resolveFieldValueForFilter(selected, f.name, {
                        allNodes: effectiveAllNodes,
                        nodesById,
                        modelForm,
                        formsByModel,
                        collectionNameByNodeId,
                        currentUsername,
                      });
                    display = resolved?.raw ?? "";
                  }
                  return (
                    <View key={f.name} style={styles.propPair}>
                      <Text style={[styles.propKey, { color: theme.textMuted }]}>{f.name}</Text>
                      <Text style={[styles.propVal, { color: theme.accent }]} numberOfLines={1}>
                        {display || "—"}
                      </Text>
                    </View>
                  );
                }

                const isRelation =
                  f.fieldType === "relation" ||
                  localSpec?.type === "relation" ||
                  Boolean(f.modelField?.relation_model) ||
                  Boolean(f.modelField && /@relation\b/i.test(f.modelField.doc || ""));

                if (isRelation) {
                  const relIds = parseRelationIds(rawProp);
                  const linkedNodes = relIds
                    .map((id) => nodesById.get(id))
                    .filter((n): n is TrackrNode => Boolean(n));
                  return (
                    <View key={f.name} style={styles.propPair}>
                      <Text style={[styles.propKey, { color: theme.textMuted }]}>{f.name}</Text>
                      {linkedNodes.length > 0 ? (
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
                          {linkedNodes.map((target) => (
                            <Pressable
                              key={target.id}
                              style={[
                                styles.splitRelChip,
                                { backgroundColor: theme.accentBg, borderColor: theme.accentBorder },
                              ]}
                              onPress={() => {
                                void Haptics.selectionAsync();
                                onOpenRow(target);
                              }}
                            >
                              <Text
                                style={{ fontSize: 11.5, fontWeight: "600", color: theme.accent }}
                                numberOfLines={1}
                              >
                                {target.title || `#${target.id}`}
                              </Text>
                            </Pressable>
                          ))}
                        </View>
                      ) : (
                        <Pressable
                          disabled={!onEditCell}
                          onPress={() => onEditCell?.(selected, f)}
                        >
                          <Text style={[styles.propVal, { color: theme.textDim }]}>
                            {rawProp !== undefined && rawProp !== null && String(rawProp).trim()
                              ? stripWikilinkBrackets(String(rawProp))
                              : onEditCell
                                ? "+ Link"
                                : "—"}
                          </Text>
                        </Pressable>
                      )}
                    </View>
                  );
                }

                if (f.kind === "checkbox") {
                  const checked = parseCheckboxValue(rawProp);
                  return (
                    <Pressable
                      key={f.name}
                      style={styles.propPair}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        if (onEditCell) onEditCell(selected, f);
                        else applyPatch(selected, { [f.name]: !checked });
                      }}
                    >
                      <Text style={[styles.propKey, { color: theme.textMuted }]}>{f.name}</Text>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 5 }}>
                        {checked ? (
                          <IconCheckSquare size={14} color={theme.accent} />
                        ) : (
                          <IconSquare size={14} color={theme.textDim} />
                        )}
                        <Text style={[styles.propVal, { color: theme.text }]}>
                          {checked ? "Yes" : "No"}
                        </Text>
                      </View>
                    </Pressable>
                  );
                }

                const isInlineEditing = editingFieldName === f.name;
                const valStr =
                  rawProp === undefined || rawProp === null ? "" : String(rawProp).trim();

                if (isInlineEditing) {
                  return (
                    <View key={f.name} style={[styles.propPair, { width: "100%" }]}>
                      <Text style={[styles.propKey, { color: theme.textMuted }]}>{f.name}</Text>
                      {f.kind === "select" && f.choices.length > 0 ? (
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5, marginTop: 2 }}>
                          {f.choices.map((ch) => {
                            const active = ch === valStr;
                            const c = pillColorsForOption(ch, theme.mode, f.choiceColors);
                            return (
                              <Pressable
                                key={ch}
                                style={[
                                  styles.splitRelChip,
                                  {
                                    backgroundColor: active ? c.bg : theme.bgElevated,
                                    borderColor: active ? c.border : theme.border,
                                  },
                                ]}
                                onPress={() => {
                                  void Haptics.selectionAsync();
                                  applyPatch(selected, { [f.name]: active ? null : ch });
                                  setEditingFieldName(null);
                                }}
                              >
                                <Text style={{ fontSize: 11.5, fontWeight: "600", color: active ? c.fg : theme.textSoft }}>
                                  {ch}
                                </Text>
                              </Pressable>
                            );
                          })}
                        </View>
                      ) : (
                        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                          <TextInput
                            style={[
                              styles.schedInput,
                              {
                                flex: 1,
                                color: theme.text,
                                backgroundColor: theme.bgInput,
                                borderColor: theme.accentBorder,
                                paddingVertical: 5,
                              },
                            ]}
                            autoFocus
                            value={editDraft}
                            onChangeText={setEditDraft}
                            keyboardType={
                              f.kind === "number"
                                ? Platform.OS === "ios"
                                  ? "numbers-and-punctuation"
                                  : "numeric"
                                : "default"
                            }
                            keyboardAppearance={theme.mode}
                            returnKeyType="done"
                            onSubmitEditing={() => {
                              const cleaned = editDraft.trim();
                              const nextVal =
                                !cleaned
                                  ? null
                                  : f.kind === "number" && Number.isFinite(Number(cleaned))
                                    ? Number(cleaned)
                                    : cleaned;
                              applyPatch(selected, { [f.name]: nextVal });
                              setEditingFieldName(null);
                            }}
                          />
                          <Pressable
                            style={[
                              styles.tinyBtn,
                              { backgroundColor: theme.accent, borderColor: theme.accent },
                            ]}
                            onPress={() => {
                              const cleaned = editDraft.trim();
                              const nextVal =
                                !cleaned
                                  ? null
                                  : f.kind === "number" && Number.isFinite(Number(cleaned))
                                    ? Number(cleaned)
                                    : cleaned;
                              applyPatch(selected, { [f.name]: nextVal });
                              setEditingFieldName(null);
                            }}
                          >
                            <IconCheck size={12} color={theme.accentText} />
                          </Pressable>
                        </View>
                      )}
                    </View>
                  );
                }

                return (
                  <Pressable
                    key={f.name}
                    style={styles.propPair}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      if (onEditCell) {
                        onEditCell(selected, f);
                      } else {
                        setEditDraft(valStr);
                        setEditingFieldName(f.name);
                      }
                    }}
                  >
                    <Text style={[styles.propKey, { color: theme.textMuted }]}>{f.name}</Text>
                    <Text
                      style={[styles.propVal, { color: valStr ? theme.text : theme.textDim }]}
                      numberOfLines={1}
                    >
                      {valStr || "—"}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          {renderRowActionPills?.(selected)}

          {/* Markdown preview */}
          {selected.body_omitted ? (
            <Text style={[styles.emptySmall, { color: theme.textDim }]}>Loading page…</Text>
          ) : selected.body_md?.trim() ? (
            <View style={[styles.detailBody, { borderTopColor: theme.rowSep }]}>
              <MarkdownView
                text={selected.body_md.split("\n").slice(0, 24).join("\n")}
                server={server}
              />
            </View>
          ) : (
            <Text style={[styles.emptySmall, { color: theme.textDim }]}>No page body yet.</Text>
          )}
        </View>
      )}
    </View>
  );
}

