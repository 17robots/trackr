import * as Haptics from "expo-haptics";
import React, { useMemo, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  IconCheckSquare,
  IconColumns,
  IconLayoutGrid,
  IconList,
  IconPlus,
  IconSearch,
  IconSquare,
  IconX,
} from "./Icons";
import { useTheme } from "./theme";
import {
  isInternalPropKey,
  parseCheckboxValue,
  parseCollectionFields,
  parseFlatDcf,
  pillColorsForValue,
  type FormField,
  type ModelForm,
  type PageBlock,
  type PropValue,
  type TrackrNode,
} from "./types";

type CollectionViewMode = "list" | "cards" | "board";

interface CollectionViewProps {
  title?: string;
  block?: PageBlock | null;
  rows: TrackrNode[];
  modelForm?: ModelForm | null;
  compact?: boolean;
  onOpenRow: (node: TrackrNode) => void;
  onUpdateRowProps: (node: TrackrNode, propsPatch: Record<string, PropValue | null>) => void;
  onAddItem: (block?: PageBlock | null) => void;
}

function deriveSchemaFields(
  block: PageBlock | null | undefined,
  modelForm: ModelForm | null | undefined,
  rows: TrackrNode[],
): Array<{ name: string; kind: "select" | "checkbox" | "date" | "text"; choices: string[] }> {
  const out: Array<{ name: string; kind: "select" | "checkbox" | "date" | "text"; choices: string[] }> = [];
  const seen = new Set<string>();

  const add = (name: string, kind: "select" | "checkbox" | "date" | "text", choices: string[] = []) => {
    const clean = name.trim();
    if (!clean || isInternalPropKey(clean) || seen.has(clean)) return;
    seen.add(clean);
    out.push({ name: clean, kind, choices });
  };

  if (modelForm) {
    for (const f of modelForm.fields) {
      const kind =
        f.widget === "select"
          ? "select"
          : f.widget === "checkbox"
            ? "checkbox"
            : f.widget === "date" || f.widget === "datetime"
              ? "date"
              : "text";
      add(f.name, kind, f.choices ?? []);
    }
  }

  if (block?.config_dcf) {
    const cfg = parseFlatDcf(block.config_dcf);
    for (const f of parseCollectionFields(cfg)) {
      const kind =
        f.type === "select"
          ? "select"
          : f.type === "checkbox"
            ? "checkbox"
            : f.type === "date"
              ? "date"
              : "text";
      add(f.name, kind, f.choices ?? []);
    }
  }

  for (const r of rows) {
    for (const [k, v] of Object.entries(r.props ?? {})) {
      if (isInternalPropKey(k) || seen.has(k)) continue;
      if (typeof v === "boolean") {
        add(k, "checkbox");
      } else if (/status|state|stage|priority/i.test(k)) {
        const vals = Array.from(
          new Set(
            rows
              .map((x) => String(x.props?.[k] ?? "").trim())
              .filter(Boolean),
          ),
        );
        add(k, "select", vals);
      } else {
        add(k, "text");
      }
    }
  }

  return out;
}

export function CollectionView({
  title,
  block,
  rows,
  modelForm,
  compact,
  onOpenRow,
  onUpdateRowProps,
  onAddItem,
}: CollectionViewProps) {
  const { theme } = useTheme();
  const [viewMode, setViewMode] = useState<CollectionViewMode>("list");
  const [query, setQuery] = useState("");
  const [activeFilterVal, setActiveFilterVal] = useState<string | null>(null);
  const [activeBoardTab, setActiveBoardTab] = useState<string>("");

  const fields = useMemo(
    () => deriveSchemaFields(block, modelForm, rows),
    [block, modelForm, rows],
  );

  const primaryCheckboxField = useMemo(
    () =>
      fields.find((f) => f.kind === "checkbox" || /^done$|^completed$/i.test(f.name))?.name ??
      null,
    [fields],
  );

  const primarySelectField = useMemo(
    () =>
      fields.find((f) => f.kind === "select" && f.choices.length > 0) ??
      fields.find((f) => /^status$|^stage$|^state$/i.test(f.name)) ??
      null,
    [fields],
  );

  const statusChoices = useMemo(() => {
    if (!primarySelectField) return [];
    const set = new Set<string>(primarySelectField.choices);
    for (const r of rows) {
      const v = String(r.props?.[primarySelectField.name] ?? "").trim();
      if (v) set.add(v);
    }
    return Array.from(set);
  }, [primarySelectField, rows]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (activeFilterVal && primarySelectField) {
        const val = String(r.props?.[primarySelectField.name] ?? "").trim();
        if (val !== activeFilterVal) return false;
      }
      if (!q) return true;
      if (r.title.toLowerCase().includes(q)) return true;
      for (const [k, v] of Object.entries(r.props ?? {})) {
        if (isInternalPropKey(k)) continue;
        if (String(v ?? "").toLowerCase().includes(q)) return true;
      }
      return false;
    });
  }, [rows, query, activeFilterVal, primarySelectField]);

  const boardGroups = useMemo(() => {
    const groups: Array<{ key: string; label: string; items: TrackrNode[] }> = [];
    if (!primarySelectField) {
      return [{ key: "__all__", label: "All Items", items: filteredRows }];
    }
    const buckets = new Map<string, TrackrNode[]>();
    for (const c of statusChoices) buckets.set(c, []);
    const unassigned: TrackrNode[] = [];
    for (const r of filteredRows) {
      const val = String(r.props?.[primarySelectField.name] ?? "").trim();
      if (!val) {
        unassigned.push(r);
      } else {
        const arr = buckets.get(val) ?? [];
        arr.push(r);
        buckets.set(val, arr);
      }
    }
    for (const [k, items] of buckets.entries()) {
      groups.push({ key: k, label: k, items });
    }
    if (unassigned.length > 0) {
      groups.push({ key: "__none__", label: "Unassigned", items: unassigned });
    }
    return groups;
  }, [filteredRows, primarySelectField, statusChoices]);

  const currentBoardKey =
    activeBoardTab && boardGroups.some((g) => g.key === activeBoardKeySafe(activeBoardTab))
      ? activeBoardTab
      : boardGroups[0]?.key ?? "";

  function activeBoardKeySafe(k: string): string {
    return k;
  }

  const cycleStatus = (node: TrackrNode) => {
    if (!primarySelectField || statusChoices.length === 0) return;
    const current = String(node.props?.[primarySelectField.name] ?? "").trim();
    const idx = statusChoices.indexOf(current);
    const next = statusChoices[(idx + 1) % statusChoices.length];
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onUpdateRowProps(node, { [primarySelectField.name]: next });
  };

  const toggleDone = (node: TrackrNode) => {
    if (!primaryCheckboxField) return;
    const cur = parseCheckboxValue(node.props?.[primaryCheckboxField]);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onUpdateRowProps(node, { [primaryCheckboxField]: !cur });
  };

  const renderVisibleProps = (node: TrackrNode, limit = 3) => {
    const entries: Array<{ key: string; val: string; isStatus: boolean }> = [];
    for (const f of fields) {
      if (f.name === primaryCheckboxField) continue;
      const raw = node.props?.[f.name];
      if (raw === undefined || raw === null || raw === "") continue;
      entries.push({
        key: f.name,
        val: typeof raw === "boolean" ? (raw ? f.name : "") : String(raw),
        isStatus: primarySelectField?.name === f.name,
      });
      if (entries.length >= limit) break;
    }
    return entries.filter((e) => e.val);
  };

  const renderRowItem = (node: TrackrNode, asCard: boolean) => {
    const done = primaryCheckboxField
      ? parseCheckboxValue(node.props?.[primaryCheckboxField])
      : false;
    const pills = renderVisibleProps(node, asCard ? 4 : 2);

    if (asCard) {
      return (
        <Pressable
          key={node.id}
          style={[
            styles.cardItem,
            { backgroundColor: theme.bgCard, borderColor: theme.border },
          ]}
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenRow(node);
          }}
        >
          <View style={styles.cardTopRow}>
            {primaryCheckboxField && (
              <Pressable hitSlop={8} onPress={() => toggleDone(node)}>
                {done ? (
                  <IconCheckSquare size={17} color={theme.ok} />
                ) : (
                  <IconSquare size={17} color={theme.textMuted} />
                )}
              </Pressable>
            )}
            <Text
              style={[
                styles.cardTitle,
                {
                  color: done ? theme.textMuted : theme.text,
                  textDecorationLine: done ? "line-through" : "none",
                },
              ]}
              numberOfLines={2}
            >
              {node.title || "Untitled"}
            </Text>
          </View>
          {pills.length > 0 && (
            <View style={styles.pillWrap}>
              {pills.map((p) => {
                const c = pillColorsForValue(p.val, theme.mode);
                return (
                  <Pressable
                    key={p.key}
                    disabled={!p.isStatus}
                    onPress={() => p.isStatus && cycleStatus(node)}
                    style={[
                      styles.pill,
                      { backgroundColor: c.bg, borderColor: c.border },
                    ]}
                  >
                    <Text style={[styles.pillTxt, { color: c.fg }]} numberOfLines={1}>
                      {p.isStatus ? p.val : `${p.key}: ${p.val}`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </Pressable>
      );
    }

    return (
      <Pressable
        key={node.id}
        style={[styles.listRow, { borderBottomColor: theme.border }]}
        onPress={() => {
          void Haptics.selectionAsync();
          onOpenRow(node);
        }}
      >
        {primaryCheckboxField && (
          <Pressable hitSlop={8} onPress={() => toggleDone(node)}>
            {done ? (
              <IconCheckSquare size={17} color={theme.ok} />
            ) : (
              <IconSquare size={17} color={theme.textMuted} />
            )}
          </Pressable>
        )}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text
            style={[
              styles.rowTitle,
              {
                color: done ? theme.textMuted : theme.text,
                textDecorationLine: done ? "line-through" : "none",
              },
            ]}
            numberOfLines={1}
          >
            {node.title || "Untitled"}
          </Text>
          {pills.length > 0 && (
            <View style={[styles.pillWrap, { marginTop: 4 }]}>
              {pills.map((p) => {
                const c = pillColorsForValue(p.val, theme.mode);
                return (
                  <Pressable
                    key={p.key}
                    disabled={!p.isStatus}
                    onPress={() => p.isStatus && cycleStatus(node)}
                    style={[
                      styles.pill,
                      { backgroundColor: c.bg, borderColor: c.border },
                    ]}
                  >
                    <Text style={[styles.pillTxt, { color: c.fg }]} numberOfLines={1}>
                      {p.isStatus ? p.val : `${p.key}: ${p.val}`}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      </Pressable>
    );
  };

  const activeBoardGroup =
    boardGroups.find((g) => g.key === currentBoardKey) ?? boardGroups[0];

  return (
    <View
      style={[
        styles.container,
        compact && {
          borderWidth: 1,
          borderColor: theme.border,
          borderRadius: 13,
          backgroundColor: theme.bgCard,
          padding: 12,
        },
      ]}
    >
      {/* Toolbar: title + view switcher + add */}
      <View style={styles.toolbar}>
        <View style={{ flex: 1, minWidth: 0 }}>
          {title ? (
            <Text style={[styles.collTitle, { color: theme.text }]} numberOfLines={1}>
              {title}
            </Text>
          ) : null}
          <Text style={[styles.countTxt, { color: theme.textMuted }]}>
            {filteredRows.length} {filteredRows.length === 1 ? "item" : "items"}
          </Text>
        </View>

        <View
          style={[
            styles.modeGroup,
            { backgroundColor: theme.bgElevated, borderColor: theme.border },
          ]}
        >
          {(
            [
              { id: "list", Icon: IconList },
              { id: "cards", Icon: IconLayoutGrid },
              { id: "board", Icon: IconColumns },
            ] as const
          ).map(({ id, Icon }) => {
            const active = viewMode === id;
            return (
              <Pressable
                key={id}
                style={[styles.modeBtn, active && { backgroundColor: theme.bgCard }]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setViewMode(id);
                }}
              >
                <Icon size={14} color={active ? theme.text : theme.textMuted} />
              </Pressable>
            );
          })}
        </View>

        <Pressable
          style={[styles.addBtn, { backgroundColor: theme.accent }]}
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
            onAddItem(block);
          }}
        >
          <IconPlus size={14} color={theme.accentText} />
          <Text style={[styles.addTxt, { color: theme.accentText }]}>Add</Text>
        </Pressable>
      </View>

      {/* Search + quick status filter pills */}
      <View style={[styles.searchBar, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
        <IconSearch size={14} color={theme.textMuted} />
        <TextInput
          style={[styles.searchInput, { color: theme.text }]}
          placeholder="Filter items..."
          placeholderTextColor={theme.textDim}
          value={query}
          onChangeText={setQuery}
        />
        {query ? (
          <Pressable onPress={() => setQuery("")} hitSlop={8}>
            <IconX size={14} color={theme.textMuted} />
          </Pressable>
        ) : null}
      </View>

      {viewMode !== "board" && statusChoices.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterRow}
        >
          <Pressable
            style={[
              styles.filterPill,
              {
                borderColor: !activeFilterVal ? theme.accent : theme.border,
                backgroundColor: !activeFilterVal ? theme.accentBg : theme.bgElevated,
              },
            ]}
            onPress={() => {
              void Haptics.selectionAsync();
              setActiveFilterVal(null);
            }}
          >
            <Text
              style={[
                styles.filterPillTxt,
                { color: !activeFilterVal ? theme.accent : theme.textSoft },
              ]}
            >
              All
            </Text>
          </Pressable>
          {statusChoices.map((ch) => {
            const active = activeFilterVal === ch;
            return (
              <Pressable
                key={ch}
                style={[
                  styles.filterPill,
                  {
                    borderColor: active ? theme.accent : theme.border,
                    backgroundColor: active ? theme.accentBg : theme.bgElevated,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setActiveFilterVal(active ? null : ch);
                }}
              >
                <Text
                  style={[
                    styles.filterPillTxt,
                    { color: active ? theme.accent : theme.textSoft },
                  ]}
                >
                  {ch}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Body */}
      {filteredRows.length === 0 ? (
        <View style={[styles.emptyBox, { borderColor: theme.border }]}>
          <Text style={[styles.emptyTxt, { color: theme.textMuted }]}>
            {rows.length === 0 ? "No items yet." : "No items match this filter."}
          </Text>
        </View>
      ) : viewMode === "list" ? (
        <View
          style={[
            styles.listCard,
            { backgroundColor: theme.bgCard, borderColor: theme.border },
          ]}
        >
          {filteredRows.map((node) => renderRowItem(node, false))}
        </View>
      ) : viewMode === "cards" ? (
        <View style={styles.cardsGrid}>
          {filteredRows.map((node) => renderRowItem(node, true))}
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
          >
            {boardGroups.map((g) => {
              const active = g.key === activeBoardGroup?.key;
              return (
                <Pressable
                  key={g.key}
                  style={[
                    styles.boardTab,
                    {
                      borderColor: active ? theme.accent : theme.border,
                      backgroundColor: active ? theme.accentBg : theme.bgElevated,
                    },
                  ]}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setActiveBoardTab(g.key);
                  }}
                >
                  <Text
                    style={[
                      styles.boardTabTxt,
                      { color: active ? theme.accent : theme.textSoft },
                    ]}
                  >
                    {g.label}
                  </Text>
                  <Text style={[styles.boardTabCount, { color: theme.textMuted }]}>
                    {g.items.length}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.cardsGrid}>
            {(activeBoardGroup?.items ?? []).map((node) => renderRowItem(node, true))}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { gap: 10 },
  toolbar: { flexDirection: "row", alignItems: "center", gap: 8 },
  collTitle: { fontSize: 15, fontWeight: "700" },
  countTxt: { fontSize: 11.5 },
  modeGroup: {
    flexDirection: "row",
    padding: 2,
    borderRadius: 8,
    borderWidth: 1,
    gap: 2,
  },
  modeBtn: {
    width: 30,
    height: 28,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
  },
  addBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 8,
  },
  addTxt: { fontSize: 12.5, fontWeight: "600" },
  searchBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    height: 36,
    paddingHorizontal: 10,
    borderRadius: 9,
    borderWidth: 1,
  },
  searchInput: { flex: 1, fontSize: 13.5, paddingVertical: 0 },
  filterRow: { flexDirection: "row", gap: 6, paddingVertical: 2 },
  filterPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  filterPillTxt: { fontSize: 12, fontWeight: "600" },
  listCard: {
    borderRadius: 12,
    borderWidth: 1,
    overflow: "hidden",
  },
  listRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowTitle: { fontSize: 14.5, fontWeight: "500" },
  cardsGrid: { gap: 8 },
  cardItem: {
    borderRadius: 11,
    borderWidth: 1,
    padding: 12,
    gap: 8,
  },
  cardTopRow: { flexDirection: "row", alignItems: "flex-start", gap: 9 },
  cardTitle: { flex: 1, fontSize: 14.5, fontWeight: "600", lineHeight: 20 },
  pillWrap: { flexDirection: "row", flexWrap: "wrap", gap: 5 },
  pill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  pillTxt: { fontSize: 11.5, fontWeight: "600" },
  boardTab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 9,
    borderWidth: 1,
  },
  boardTabTxt: { fontSize: 12.5, fontWeight: "600" },
  boardTabCount: { fontSize: 11.5, fontFamily: "monospace" },
  emptyBox: {
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: 11,
    padding: 20,
    alignItems: "center",
  },
  emptyTxt: { fontSize: 13 },
});
