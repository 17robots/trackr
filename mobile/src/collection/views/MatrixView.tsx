import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useState } from "react";
import { FlatList, Pressable, ScrollView, Text, View } from "react-native";
import { BottomSheet } from "../../BottomSheet";
import { stripWikilinkBrackets } from "../../CollectionPropertiesSheet";
import { IconCheck, IconCheckSquare, IconMove, IconPlus, IconSquare } from "../../Icons";
import { useTheme } from "../../theme";
import { type ChartMetric, type PropValue, type TrackrNode } from "../../types";
import { type ExtraViewProps, MATRIX_COL_PAGE_SIZE, MATRIX_EMBEDDED_ROW_PAGE_SIZE, readNumericProp, formatMetricNumber, styles } from "./shared";

/* ============================================================================
 * 5. MATRIX VIEW (2D Cross-tab Grid / Pivot Table)
 * ============================================================================ */
export function MatrixCollectionView({
  rows,
  allNodes,
  fields,
  activeSavedView,
  block,
  onOpenRow,
  onUpdateRowProps,
  onAddItem,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
  primaryScroll = false,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const selectFields = fields.filter(
    (f) => (f.kind === "select" || f.kind === "text") && f.fieldType !== "relation",
  );
  const rowField = activeSavedView?.matrixRowField || selectFields[0]?.name || fields[0]?.name || "";
  const colField = activeSavedView?.matrixColField || selectFields[1]?.name || fields[1]?.name || "";
  const rowFieldSpec = fields.find((f) => f.name === rowField);
  const colFieldSpec = fields.find((f) => f.name === colField);
  const [movingCard, setMovingCard] = useState<TrackrNode | null>(null);
  const [moveTargetRow, setMoveTargetRow] = useState<string>("");
  const [moveTargetCol, setMoveTargetCol] = useState<string>("");
  const [colLimit, setColLimit] = useState(MATRIX_COL_PAGE_SIZE);
  const [embeddedRowLimit, setEmbeddedRowLimit] = useState(MATRIX_EMBEDDED_ROW_PAGE_SIZE);

  useEffect(() => {
    setColLimit(MATRIX_COL_PAGE_SIZE);
    setEmbeddedRowLimit(MATRIX_EMBEDDED_ROW_PAGE_SIZE);
  }, [rowField, colField]);
  const nodeTitleById = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of allNodes ?? []) m.set(String(n.id), n.title || "Untitled");
    return m;
  }, [allNodes]);
  const formatAxisVal = (raw: PropValue | undefined, isRel: boolean): string => {
    const cleaned = stripWikilinkBrackets(String(raw ?? "")).trim();
    if (!cleaned) return "None";
    if (isRel) {
      const firstId = cleaned.split(",")[0].trim();
      return nodeTitleById.get(firstId) ?? cleaned;
    }
    return cleaned;
  };
  const matrixMetric: ChartMetric = activeSavedView?.matrixMetric || "count";
  const matrixValueField =
    activeSavedView?.matrixValueField ||
    fields.find((f) => f.kind === "number")?.name ||
    "";
  const [pivotMode, setPivotMode] = useState(activeSavedView?.matrixMode === "pivot");

  useEffect(() => {
    setPivotMode(activeSavedView?.matrixMode === "pivot");
  }, [activeSavedView?.matrixMode]);

  const computePivotCell = (items: TrackrNode[]): { display: string; active: boolean } => {
    if (matrixMetric === "count" || !matrixValueField) {
      return { display: String(items.length), active: items.length > 0 };
    }
    const nums: number[] = [];
    for (const it of items) {
      const n = readNumericProp(it.props?.[matrixValueField]);
      if (n !== null) nums.push(n);
    }
    if (nums.length === 0) return { display: "—", active: false };
    let val = 0;
    if (matrixMetric === "sum") val = nums.reduce((a, b) => a + b, 0);
    else if (matrixMetric === "avg") val = nums.reduce((a, b) => a + b, 0) / nums.length;
    else if (matrixMetric === "min") val = Math.min(...nums);
    else if (matrixMetric === "max") val = Math.max(...nums);
    return { display: formatMetricNumber(val), active: true };
  };

  const { rowKeys, colKeys, cells } = useMemo(() => {
    const rSet = new Set<string>();
    const cSet = new Set<string>();
    const map = new Map<string, TrackrNode[]>();
    for (const r of rows) {
      const rv = rowField ? formatAxisVal(r.props?.[rowField], rowFieldSpec?.fieldType === "relation") : "All";
      const cv = colField ? formatAxisVal(r.props?.[colField], colFieldSpec?.fieldType === "relation") : "All";
      rSet.add(rv);
      cSet.add(cv);
      const k = `${rv}\u0000${cv}`;
      const arr = map.get(k) ?? [];
      arr.push(r);
      map.set(k, arr);
    }
    return {
      rowKeys: Array.from(rSet),
      colKeys: Array.from(cSet),
      cells: map,
    };
  }, [rows, rowField, colField, rowFieldSpec?.fieldType, colFieldSpec?.fieldType, nodeTitleById]);

  const visibleColKeys = useMemo(() => colKeys.slice(0, colLimit), [colKeys, colLimit]);
  const hiddenColCount = Math.max(0, colKeys.length - visibleColKeys.length);
  const embeddedRowKeys = useMemo(
    () => (primaryScroll ? rowKeys : rowKeys.slice(0, embeddedRowLimit)),
    [primaryScroll, rowKeys, embeddedRowLimit],
  );

  const renderMatrixRow = (rk: string) => (
    <View key={rk} style={[styles.matrixRow, { borderBottomColor: theme.rowSep }]}>
      <View style={[styles.matrixRowHead, { borderRightColor: theme.rowSep, backgroundColor: theme.surfaceHover }]}>
        <Text style={[styles.matrixHeadTxt, { color: theme.textSoft }]} numberOfLines={2}>
          {rk}
        </Text>
      </View>
      {visibleColKeys.map((ck) => {
        const items = cells.get(`${rk}\u0000${ck}`) ?? [];
        const pivotCell = pivotMode ? computePivotCell(items) : null;
        const handleCellAdd = () => {
          if (!onAddItem) return;
          void Haptics.selectionAsync();
          const initialProps: Record<string, PropValue> = {};
          if (rowField && rk !== "None" && rk !== "All") initialProps[rowField] = rk;
          if (colField && ck !== "None" && ck !== "All") initialProps[colField] = ck;
          onAddItem(block ?? null, initialProps);
        };
        return (
          <View key={ck} style={[styles.matrixCell, { borderRightColor: theme.rowSep }]}>
            {pivotCell ? (
              <Text
                style={[
                  styles.pivotNum,
                  { color: pivotCell.active ? theme.accent : theme.textDim },
                ]}
              >
                {pivotCell.display === "—" ? "" : pivotCell.display}
              </Text>
            ) : (
              <View style={{ gap: 4 }}>
                {items.slice(0, 4).map((it) => {
                  const isSel = Boolean(selectMode && selectedRowIds?.has(it.id));
                  return (
                    <View
                      key={it.id}
                      style={[
                        styles.matrixChip,
                        {
                          flexDirection: "row",
                          alignItems: "center",
                          gap: 4,
                          backgroundColor: isSel ? theme.accentBg : theme.bgCard,
                          borderColor: isSel ? theme.accent : theme.border,
                        },
                      ]}
                    >
                      <Pressable
                        style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 4 }}
                        onPress={() => {
                          if (selectMode && onToggleSelectRow) {
                            void Haptics.selectionAsync();
                            onToggleSelectRow(it.id);
                          } else {
                            onOpenRow(it);
                          }
                        }}
                        onLongPress={() => {
                          if (selectMode) return;
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                          setMovingCard(it);
                          setMoveTargetRow(rk);
                          setMoveTargetCol(ck);
                        }}
                      >
                        {selectMode &&
                          (isSel ? (
                            <IconCheckSquare size={12} color={theme.accent} />
                          ) : (
                            <IconSquare size={12} color={theme.textDim} />
                          ))}
                        <Text style={[styles.matrixChipTxt, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                          {it.title || "Untitled"}
                        </Text>
                      </Pressable>
                      {!selectMode && (rowKeys.length > 1 || colKeys.length > 1) && (
                        <Pressable
                          hitSlop={6}
                          accessibilityLabel={`Move ${it.title || "item"} to cell`}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setMovingCard(it);
                            setMoveTargetRow(rk);
                            setMoveTargetCol(ck);
                          }}
                        >
                          <IconMove size={11} color={theme.textDim} />
                        </Pressable>
                      )}
                    </View>
                  );
                })}
                {items.length > 4 && (
                  <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
                    +{items.length - 4} more
                  </Text>
                )}
                {onAddItem && !selectMode && (
                  <Pressable
                    style={[
                      styles.matrixAddCellBtn,
                      { borderColor: theme.border, backgroundColor: theme.bgElevated },
                    ]}
                    onPress={handleCellAdd}
                  >
                    <IconPlus size={11} color={theme.textMuted} />
                  </Pressable>
                )}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );

  return (
    <View style={[{ gap: 8 }, primaryScroll && { flex: 1 }]}>
      <View style={styles.viewInfoRow}>
        <Text style={[styles.metaTxt, { color: theme.textMuted, flex: 1 }]} numberOfLines={1}>
          {rowField || "Rows"} × {colField || "Cols"}
          {pivotMode && matrixMetric !== "count" && matrixValueField
            ? ` · ${matrixMetric.toUpperCase()} ${matrixValueField}`
            : ""}
          {hiddenColCount > 0 ? ` · ${visibleColKeys.length}/${colKeys.length} cols` : ""}
        </Text>
        {hiddenColCount > 0 && (
          <Pressable
            style={[styles.tinyBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
            onPress={() => {
              void Haptics.selectionAsync();
              setColLimit((prev) => prev + MATRIX_COL_PAGE_SIZE);
            }}
          >
            <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
              +{Math.min(MATRIX_COL_PAGE_SIZE, hiddenColCount)} cols
            </Text>
          </Pressable>
        )}
        <View style={styles.segWrap}>
          {(["cards", "pivot"] as const).map((m) => {
            const active = (m === "pivot") === pivotMode;
            return (
              <Pressable
                key={m}
                style={[
                  styles.segBtn,
                  {
                    backgroundColor: active ? theme.accentBg : theme.bgInput,
                    borderColor: active ? theme.accent : theme.border,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setPivotMode(m === "pivot");
                }}
              >
                <Text style={[styles.segTxt, { color: active ? theme.accent : theme.textSoft }]}>
                  {m === "pivot" ? "Pivot" : "Cards"}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <ScrollView
        horizontal
        nestedScrollEnabled
        style={[
          styles.matrixBox,
          { borderColor: theme.border, backgroundColor: theme.bg },
          primaryScroll && { flex: 1 },
        ]}
        contentContainerStyle={primaryScroll ? { flexGrow: 1 } : undefined}
      >
        <View style={primaryScroll ? { flex: 1 } : undefined}>
          <View style={[styles.matrixRow, { backgroundColor: theme.bg, borderBottomColor: theme.border }]}>
            <View style={[styles.matrixRowHead, { borderRightColor: theme.rowSep }]}>
              <Text style={[styles.matrixHeadTxt, { color: theme.textMuted }]} numberOfLines={1}>
                {rowField || "Group"}
              </Text>
            </View>
            {visibleColKeys.map((ck) => (
              <View key={ck} style={[styles.matrixCell, { borderRightColor: theme.rowSep }]}>
                <Text style={[styles.matrixHeadTxt, { color: theme.textSoft }]} numberOfLines={1}>
                  {ck}
                </Text>
              </View>
            ))}
          </View>

          {primaryScroll ? (
            <FlatList
              data={rowKeys}
              keyExtractor={(rk) => rk}
              renderItem={({ item: rk }) => renderMatrixRow(rk)}
              windowSize={5}
              initialNumToRender={12}
              maxToRenderPerBatch={8}
              removeClippedSubviews
              style={{ flex: 1 }}
              contentContainerStyle={{ paddingBottom: 24 }}
              keyboardShouldPersistTaps="handled"
            />
          ) : (
            embeddedRowKeys.map((rk) => renderMatrixRow(rk))
          )}
        </View>
      </ScrollView>

      {!primaryScroll && rowKeys.length > embeddedRowKeys.length && (
        <Pressable
          style={[styles.showMoreBtn, { borderColor: theme.border, backgroundColor: theme.bgCard }]}
          onPress={() => setEmbeddedRowLimit((prev) => prev + MATRIX_EMBEDDED_ROW_PAGE_SIZE)}
        >
          <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
            Show {Math.min(MATRIX_EMBEDDED_ROW_PAGE_SIZE, rowKeys.length - embeddedRowKeys.length)} more rows ({embeddedRowKeys.length} of {rowKeys.length})
          </Text>
        </Pressable>
      )}

      {movingCard !== null && (
        <BottomSheet
          visible
          onClose={() => setMovingCard(null)}
          title={`Move "${movingCard.title || "Item"}"`}
          maxHeightFraction={0.62}
        >
          <ScrollView contentContainerStyle={styles.schedSheetBody}>
            {rowField ? (
              <View style={{ gap: 6 }}>
                <Text style={[styles.schedLabel, { color: theme.textMuted }]}>{rowField}</Text>
                <View style={[styles.schedPillRow, { flexWrap: "wrap" }]}>
                  {rowKeys.slice(0, 60).map((rkOpt) => {
                    const active = moveTargetRow === rkOpt;
                    return (
                      <Pressable
                        key={rkOpt}
                        style={[
                          styles.schedQuickBtn,
                          {
                            flex: 0,
                            paddingHorizontal: 10,
                            backgroundColor: active ? theme.accentBg : theme.bgElevated,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setMoveTargetRow(rkOpt);
                        }}
                      >
                        <Text
                          style={[
                            styles.schedQuickTxt,
                            { color: active ? theme.accent : theme.text },
                          ]}
                        >
                          {rkOpt}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            {colField ? (
              <View style={{ gap: 6 }}>
                <Text style={[styles.schedLabel, { color: theme.textMuted }]}>{colField}</Text>
                <View style={[styles.schedPillRow, { flexWrap: "wrap" }]}>
                  {colKeys.slice(0, 60).map((ckOpt) => {
                    const active = moveTargetCol === ckOpt;
                    return (
                      <Pressable
                        key={ckOpt}
                        style={[
                          styles.schedQuickBtn,
                          {
                            flex: 0,
                            paddingHorizontal: 10,
                            backgroundColor: active ? theme.accentBg : theme.bgElevated,
                            borderColor: active ? theme.accentBorder : theme.border,
                          },
                        ]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          setMoveTargetCol(ckOpt);
                        }}
                      >
                        <Text
                          style={[
                            styles.schedQuickTxt,
                            { color: active ? theme.accent : theme.text },
                          ]}
                        >
                          {ckOpt}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            ) : null}

            <Pressable
              style={[
                styles.matrixMoveConfirmBtn,
                { backgroundColor: theme.accent },
              ]}
              onPress={() => {
                const patch: Record<string, PropValue | null> = {};
                if (rowField) patch[rowField] = moveTargetRow === "None" ? null : moveTargetRow;
                if (colField) patch[colField] = moveTargetCol === "None" ? null : moveTargetCol;
                void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                onUpdateRowProps(movingCard, patch);
                setMovingCard(null);
              }}
            >
              <IconCheck size={14} color={theme.accentText} strokeWidth={2.4} />
              <Text style={{ fontSize: 13.5, fontWeight: "600", color: theme.accentText }}>
                Move to cell
              </Text>
            </Pressable>
          </ScrollView>
        </BottomSheet>
      )}
    </View>
  );
}

