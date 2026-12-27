import * as Haptics from "expo-haptics";
import React, { useMemo, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { IconCheckSquare, IconChevronRight, IconSquare } from "../../Icons";
import { useTheme } from "../../theme";
import { todayIso, type TrackrNode } from "../../types";
import { type ExtraViewProps, readNumericProp, formatMetricNumber, isoFromDate, addDays, extractIso, parseCompletedDates, styles } from "./shared";

/* ============================================================================
 * 8. HEATMAP VIEW (GitHub-style 16-week contribution activity calendar)
 * ============================================================================ */
export function HeatmapCollectionView({
  rows,
  fields,
  activeSavedView,
  primaryDateField,
  onOpenRow,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const dateField = activeSavedView?.heatmapDateField || primaryDateField;
  const heatmapMetric: "count" | "sum" =
    activeSavedView?.heatmapMetric === "sum" ? "sum" : "count";
  const heatmapValueField =
    activeSavedView?.heatmapValueField ||
    fields.find((f) => f.kind === "number")?.name ||
    "";
  const useSum = heatmapMetric === "sum" && Boolean(heatmapValueField);
  const [selectedIso, setSelectedIso] = useState<string>(todayIso());

  const { byDate, valueByDate, maxVal, weeks } = useMemo(() => {
    const map = new Map<string, TrackrNode[]>();
    const addHit = (iso: string, n: TrackrNode) => {
      const arr = map.get(iso) ?? [];
      arr.push(n);
      map.set(iso, arr);
    };

    for (const r of rows) {
      if (dateField === "completed_dates") {
        for (const d of parseCompletedDates(r)) addHit(d, r);
      } else {
        const raw = dateField === "updated_at" ? r.updated_at : r.props?.[dateField];
        const iso = extractIso(raw);
        if (iso) addHit(iso, r);
      }
    }

    const valMap = new Map<string, number>();
    let max = 1;
    for (const [iso, arr] of map.entries()) {
      let val = arr.length;
      if (useSum) {
        val = 0;
        for (const n of arr) {
          const num = readNumericProp(n.props?.[heatmapValueField]);
          if (num !== null) val += num;
        }
      }
      valMap.set(iso, val);
      if (val > max) max = val;
    }

    const now = new Date();
    const endDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const NUM_WEEKS = 18;
    const totalDays = NUM_WEEKS * 7;
    const startDay = addDays(endDay, -(totalDays - 1));
    // Align start to Sunday
    const alignedStart = addDays(startDay, -startDay.getDay());

    const wkCols: Array<Array<{ iso: string; value: number }>> = [];
    for (let w = 0; w < NUM_WEEKS; w++) {
      const col: Array<{ iso: string; value: number }> = [];
      for (let d = 0; d < 7; d++) {
        const dt = addDays(alignedStart, w * 7 + d);
        const iso = isoFromDate(dt);
        col.push({ iso, value: valMap.get(iso) ?? 0 });
      }
      wkCols.push(col);
    }

    return { byDate: map, valueByDate: valMap, maxVal: max, weeks: wkCols };
  }, [rows, dateField, useSum, heatmapValueField]);

  const cellColor = (val: number) => {
    if (val <= 0) return theme.bgElevated;
    const ratio = val / maxVal;
    if (ratio <= 0.25) return theme.mode === "light" ? "#bae6fd" : "#1e3a5f";
    if (ratio <= 0.5) return theme.mode === "light" ? "#60a5fa" : "#1d4ed8";
    if (ratio <= 0.75) return theme.mode === "light" ? "#2563eb" : "#2563eb";
    return theme.accent;
  };

  const selectedItems = byDate.get(selectedIso) ?? [];
  const selectedDayVal = valueByDate.get(selectedIso) ?? 0;

  return (
    <View style={{ gap: 10 }}>
      <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 12 }]}>
        <View style={styles.viewInfoRow}>
          <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
            {useSum ? `Sum of ${heatmapValueField} by ${dateField}` : `Activity by ${dateField}`}
          </Text>
          <Text style={[styles.metaTxt, { color: theme.textMuted }]}>Last 18 weeks</Text>
        </View>
        <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false}>
          <View style={styles.heatGrid}>
            {weeks.map((col, wi) => (
              <View key={wi} style={styles.heatCol}>
                {col.map((cell) => {
                  const sel = cell.iso === selectedIso;
                  return (
                    <Pressable
                      key={cell.iso}
                      style={[
                        styles.heatCell,
                        {
                          backgroundColor: cellColor(cell.value),
                          borderColor: sel ? theme.text : "transparent",
                          borderWidth: sel ? 1.5 : 0,
                        },
                      ]}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        setSelectedIso(cell.iso);
                      }}
                    />
                  );
                })}
              </View>
            ))}
          </View>
        </ScrollView>
      </View>

      <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
        <Text style={[styles.subCardHead, { color: theme.textMuted }]}>
          {selectedIso} · {selectedItems.length} {selectedItems.length === 1 ? "item" : "items"}
          {useSum ? ` · ${heatmapValueField}: ${formatMetricNumber(selectedDayVal)}` : ""}
        </Text>
        {selectedItems.length === 0 ? (
          <Text style={[styles.emptySmall, { color: theme.textDim, padding: 12 }]}>
            No activity recorded on this day.
          </Text>
        ) : (
          selectedItems.map((n) => {
            const isSel = Boolean(selectMode && selectedRowIds?.has(n.id));
            return (
              <Pressable
                key={n.id}
                style={[
                  styles.unschedRow,
                  {
                    borderTopColor: theme.rowSep,
                    backgroundColor: isSel ? theme.accentBg : "transparent",
                  },
                ]}
                onPress={() => {
                  if (selectMode && onToggleSelectRow) {
                    void Haptics.selectionAsync();
                    onToggleSelectRow(n.id);
                  } else {
                    onOpenRow(n);
                  }
                }}
              >
                {selectMode &&
                  (isSel ? (
                    <IconCheckSquare size={15} color={theme.accent} />
                  ) : (
                    <IconSquare size={15} color={theme.textDim} />
                  ))}
                <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                  {n.title || "Untitled"}
                </Text>
                <IconChevronRight size={14} color={theme.textDim} />
              </Pressable>
            );
          })
        )}
      </View>
    </View>
  );
}

