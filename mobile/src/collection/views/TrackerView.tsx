import * as Haptics from "expo-haptics";
import React, { useMemo, useState } from "react";
import { FlatList, Pressable, StyleSheet, Text, View } from "react-native";
import { IconCheck, IconCheckSquare, IconChevronLeft, IconChevronRight, IconSquare } from "../../Icons";
import { useTheme } from "../../theme";
import { type TrackrNode } from "../../types";
import { type ExtraViewProps, TRACKER_EMBEDDED_PAGE_SIZE, isoFromDate, addDays, parseCompletedDates, computeStreak, styles } from "./shared";

/* ============================================================================
 * 10. TRACKER VIEW (7-day habit check-in grid reading/writing completed_dates)
 * ============================================================================ */
export function TrackerCollectionView({
  rows,
  onOpenRow,
  onUpdateRowProps,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
  primaryScroll = false,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const [weekOffset, setWeekOffset] = useState(0);
  const [embeddedLimit, setEmbeddedLimit] = useState(TRACKER_EMBEDDED_PAGE_SIZE);
  const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
  const today = useMemo(() => new Date(), []);
  const todayStr = isoFromDate(today);

  const days = useMemo(() => {
    const end = addDays(today, weekOffset * 7);
    const out: Array<{ iso: string; dow: string; dayNum: number; isToday: boolean }> = [];
    for (let i = 6; i >= 0; i--) {
      const dt = addDays(end, -i);
      const iso = isoFromDate(dt);
      out.push({
        iso,
        dow: WEEKDAYS[dt.getDay()],
        dayNum: dt.getDate(),
        isToday: iso === todayStr,
      });
    }
    return out;
  }, [today, weekOffset, todayStr]);

  const toggleDate = (node: TrackrNode, iso: string) => {
    const set = parseCompletedDates(node);
    if (set.has(iso)) set.delete(iso);
    else set.add(iso);
    const serialized = Array.from(set).sort().join(",");
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    onUpdateRowProps(node, { completed_dates: serialized });
  };

  const doneTodayCount = useMemo(
    () => rows.reduce((acc, n) => acc + (parseCompletedDates(n).has(todayStr) ? 1 : 0), 0),
    [rows, todayStr],
  );
  const checkedBg =
    theme.mode === "light" ? "rgba(15, 123, 108, 0.14)" : "rgba(77, 171, 122, 0.22)";
  const checkedBorder =
    theme.mode === "light" ? "rgba(15, 123, 108, 0.45)" : "rgba(77, 171, 122, 0.52)";

  const renderTrackerRow = (node: TrackrNode, idx: number) => {
    const dates = parseCompletedDates(node);
    const streak = computeStreak(dates, today);
    const isSel = Boolean(selectMode && selectedRowIds?.has(node.id));
    return (
      <View
        key={node.id}
        style={[
          styles.trackerRow,
          idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.rowSep },
          isSel && { backgroundColor: theme.accentBg },
        ]}
      >
        <Pressable
          style={styles.trackerNameCol}
          onPress={() => {
            if (selectMode && onToggleSelectRow) {
              void Haptics.selectionAsync();
              onToggleSelectRow(node.id);
            } else {
              onOpenRow(node);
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
            {node.title || "Untitled"}
          </Text>
          {streak > 0 && (
            <View style={[styles.streakPill, { backgroundColor: theme.warnBg }]}>
              <Text style={[styles.streakTxt, { color: theme.warn }]}>{streak}d</Text>
            </View>
          )}
        </Pressable>
        <View style={styles.trackerDayGroup}>
          {days.map((d) => {
            const checked = dates.has(d.iso);
            return (
              <Pressable
                key={d.iso}
                style={[
                  styles.trackerCell,
                  {
                    backgroundColor: checked ? checkedBg : d.isToday ? theme.accentBg : "transparent",
                    borderColor: checked ? checkedBorder : d.isToday ? theme.accentBorder : theme.border,
                  },
                ]}
                onPress={() => toggleDate(node, d.iso)}
              >
                {checked && <IconCheck size={12} color={theme.ok} strokeWidth={2.5} />}
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  };

  const embeddedRows = primaryScroll ? rows : rows.slice(0, embeddedLimit);

  return (
    <View
      style={[
        styles.subCard,
        { backgroundColor: theme.bg, borderColor: theme.border },
        primaryScroll && { flex: 1 },
      ]}
    >
      <View style={[styles.trackerHeader, { borderBottomColor: theme.border, backgroundColor: theme.bg }]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable
            hitSlop={6}
            style={[styles.tinyBtn, { borderColor: theme.border }]}
            onPress={() => setWeekOffset((w) => w - 1)}
          >
            <IconChevronLeft size={14} color={theme.textSoft} />
          </Pressable>
          <Pressable
            style={[styles.tinyBtn, { borderColor: theme.border }]}
            onPress={() => setWeekOffset(0)}
          >
            <Text style={[styles.tinyBtnTxt, { color: theme.textSoft }]}>
              {weekOffset === 0 ? "Last 7 days" : `${days[0].iso.slice(5)}–${days[6].iso.slice(5)}`}
            </Text>
          </Pressable>
          <Pressable
            hitSlop={6}
            style={[styles.tinyBtn, { borderColor: theme.border }]}
            onPress={() => setWeekOffset((w) => Math.min(0, w + 1))}
          >
            <IconChevronRight size={14} color={weekOffset === 0 ? theme.textDim : theme.textSoft} />
          </Pressable>
        </View>
        {rows.length > 0 && (
          <Text style={[styles.trackerTodayCount, { color: theme.textMuted }]}>
            {doneTodayCount}/{rows.length} today
          </Text>
        )}
      </View>

      {/* Day labels row */}
      <View style={[styles.trackerColsHeader, { borderBottomColor: theme.rowSep }]}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.trackerDow, { color: theme.textMuted }]}>Page</Text>
        </View>
        <View style={styles.trackerDayGroup}>
          {days.map((d) => (
            <View
              key={d.iso}
              style={[
                styles.trackerDayHead,
                d.isToday && { backgroundColor: theme.accentBg, borderRadius: 6, paddingVertical: 2 },
              ]}
            >
              <Text style={[styles.trackerDow, { color: d.isToday ? theme.accent : theme.textMuted }]}>
                {d.dow}
              </Text>
              <Text style={[styles.trackerNum, { color: d.isToday ? theme.accent : theme.textDim }]}>
                {d.dayNum}
              </Text>
            </View>
          ))}
        </View>
      </View>

      {primaryScroll ? (
        <FlatList
          data={rows}
          keyExtractor={(node) => String(node.id)}
          renderItem={({ item, index }) => renderTrackerRow(item, index)}
          windowSize={7}
          initialNumToRender={16}
          maxToRenderPerBatch={12}
          removeClippedSubviews
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: 24 }}
          keyboardShouldPersistTaps="handled"
        />
      ) : (
        <>
          {embeddedRows.map((node, idx) => renderTrackerRow(node, idx))}
          {rows.length > embeddedRows.length && (
            <Pressable
              style={[styles.unschedRow, { borderTopColor: theme.rowSep, justifyContent: "center" }]}
              onPress={() => setEmbeddedLimit((prev) => prev + TRACKER_EMBEDDED_PAGE_SIZE)}
            >
              <Text style={[styles.tinyBtnTxt, { color: theme.accent }]}>
                Show {Math.min(TRACKER_EMBEDDED_PAGE_SIZE, rows.length - embeddedRows.length)} more ({embeddedRows.length} of {rows.length})
              </Text>
            </Pressable>
          )}
        </>
      )}
    </View>
  );
}

