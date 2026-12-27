import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import Svg, { Circle, Path, Polyline, Rect, Text as SvgText } from "react-native-svg";
import { PAGE_VIEW_LABELS } from "../../filterEval";
import { evaluateComputedField, resolveFieldValueForFilter } from "../../formulas";
import { IconCheckSquare, IconSquare } from "../../Icons";
import { useTheme } from "../../theme";
import { pageViewOf, type ChartKind, type TrackrNode } from "../../types";
import { type DerivedCollectionField, type ExtraViewProps, CHART_PALETTE, readNumericProp, styles } from "./shared";

/**
 * Order chart buckets appropriately by chart type:
 * - For `line` charts, preserves chronological (ISO dates), numeric, or natural X-axis order.
 * - For `bar` / `hbar` / `donut`, sorts descending by value.
 */
export function sortChartSeries<T extends { label: string; value: number }>(
  entries: readonly T[],
  chartKind: ChartKind,
): T[] {
  const out = [...entries];
  if (chartKind !== "line") {
    out.sort((a, b) => b.value - a.value);
    return out;
  }
  const nonEmpty = out.filter((e) => e.label !== "Unassigned");
  if (nonEmpty.length === 0) return out;

  const isoRe = /^\d{4}-\d{2}(?:-\d{2})?(?:[T ]\d{2}:\d{2})?$/;
  if (nonEmpty.every((e) => isoRe.test(e.label.trim()))) {
    out.sort((a, b) => {
      if (a.label === "Unassigned") return 1;
      if (b.label === "Unassigned") return -1;
      return a.label.localeCompare(b.label);
    });
    return out;
  }

  const nums = nonEmpty.map((e) => Number(e.label.trim()));
  if (nums.every((n) => Number.isFinite(n))) {
    out.sort((a, b) => {
      if (a.label === "Unassigned") return 1;
      if (b.label === "Unassigned") return -1;
      return Number(a.label.trim()) - Number(b.label.trim());
    });
    return out;
  }

  // Otherwise preserve natural bucket insertion order
  return out;
}


/* ============================================================================
 * 11. CHART VIEW (SVG Bar / H-Bar / Line / Donut + Multi-Series Stacked/Grouped + _source)
 * ============================================================================ */
export function ChartCollectionView({
  rows,
  allNodes,
  fields,
  activeSavedView,
  primarySelectField,
  modelForm,
  formsByModel,
  currentUsername,
  collectionNameByNodeId,
  resolveFieldValue,
  onPatchActiveView,
  selectMode,
  selectedRowIds,
  onToggleSelectRow,
}: ExtraViewProps) {
  const { theme } = useTheme();
  const [chartKind, setChartKind] = useState<ChartKind>(activeSavedView?.chartKind || "bar");
  useEffect(() => {
    setChartKind(activeSavedView?.chartKind || "bar");
  }, [activeSavedView?.chartKind]);
  const groupField =
    activeSavedView?.chartGroupBy ||
    primarySelectField?.name ||
    fields.find((f) => f.kind === "select" || f.kind === "checkbox")?.name ||
    fields[0]?.name ||
    "";
  const splitField = (activeSavedView?.chartSplitBy || "").trim();
  const stackMode: "stacked" | "grouped" =
    activeSavedView?.chartStackMode === "grouped" ? "grouped" : "stacked";
  const metric = activeSavedView?.chartMetric || "count";
  const valField =
    activeSavedView?.chartValueField ||
    fields.find((f) => f.kind === "number")?.name ||
    "";

  const effectiveAllNodes = useMemo(() => allNodes ?? rows, [allNodes, rows]);
  const nodesById = useMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of effectiveAllNodes) m.set(n.id, n);
    return m;
  }, [effectiveAllNodes]);

  const fieldsByName = useMemo(() => {
    const m = new Map<string, DerivedCollectionField>();
    for (const f of fields) m.set(f.name, f);
    return m;
  }, [fields]);

  const relationFields = useMemo(() => {
    const s = new Set<string>();
    for (const f of fields) {
      if (f.fieldType === "relation") s.add(f.name);
    }
    return s;
  }, [fields]);

  const readChartDim = (r: TrackrNode, field: string): string => {
    if (!field) return "All";
    if (field === "view") return PAGE_VIEW_LABELS[pageViewOf(r)];
    if (field === "collection") {
      const colName = collectionNameByNodeId?.get(r.id);
      if (colName !== undefined && colName.trim()) return colName.trim();
      if (r.parent_id !== null) {
        const p = nodesById.get(r.parent_id);
        if (p?.title) return p.title;
      }
      const tag = typeof r.props?._collection === "string" ? r.props._collection.trim() : "";
      return tag || "Root";
    }
    if (field === "_source" || field === "page") {
      if (r.parent_id !== null) {
        const p = nodesById.get(r.parent_id);
        if (p?.title) return p.title;
      }
      const tag = typeof r.props?._collection === "string" ? r.props._collection.trim() : "";
      return tag || (r.parent_id === null ? "Root" : "Workspace");
    }
    if (field === "title") return r.title || "Untitled";
    if (field === "updated_at") return (r.updated_at || "").slice(0, 10) || "Unknown";

    const resolved =
      resolveFieldValue?.(r, field) ??
      resolveFieldValueForFilter(r, field, {
        allNodes: effectiveAllNodes,
        nodesById,
        modelForm,
        formsByModel,
        relationFields,
        collectionNameByNodeId,
        currentUsername,
      });
    if (resolved !== undefined) {
      const trimmed = resolved.raw.trim();
      if (!trimmed) return "Unassigned";
      const fd = fieldsByName.get(field);
      if (fd?.kind === "checkbox") {
        const low = trimmed.toLowerCase();
        if (low === "true" || low === "yes") return "Checked";
        if (low === "false" || low === "no") return "Unchecked";
      }
      return trimmed;
    }

    const rawKey = r.props?.[field];
    if (rawKey === undefined || rawKey === null || rawKey === "") return "Unassigned";
    if (typeof rawKey === "boolean") return rawKey ? "Checked" : "Unchecked";
    return String(rawKey);
  };

  const aggregateNums = (vals: number[]): number => {
    if (vals.length === 0) return 0;
    let value = vals.length;
    if (metric === "sum") value = vals.reduce((a, b) => a + b, 0);
    else if (metric === "avg") value = vals.reduce((a, b) => a + b, 0) / vals.length;
    else if (metric === "min") value = Math.min(...vals);
    else if (metric === "max") value = Math.max(...vals);
    return Math.round(value * 100) / 100;
  };

  const readChartNumeric = (r: TrackrNode): number | null => {
    if (metric === "count") return 1;
    if (!valField) return null;
    const fd = fieldsByName.get(valField);
    if (fd?.computed && fd.modelField) {
      const res = evaluateComputedField(
        r,
        fd.modelField,
        effectiveAllNodes,
        formsByModel,
        currentUsername,
      );
      if (!res) return null;
      if (typeof res.numeric === "number" && Number.isFinite(res.numeric)) return res.numeric;
      return readNumericProp(res.display);
    }
    const resolved =
      resolveFieldValue?.(r, valField) ??
      resolveFieldValueForFilter(r, valField, {
        allNodes: effectiveAllNodes,
        nodesById,
        modelForm,
        formsByModel,
        relationFields,
        collectionNameByNodeId,
        currentUsername,
      });
    if (resolved !== undefined) {
      return readNumericProp(resolved.raw);
    }
    return readNumericProp(r.props?.[valField]);
  };

  const hasSplit = Boolean(splitField && splitField !== groupField && chartKind !== "donut");

  const { series, splitKeys, splitSeries } = useMemo(() => {
    const buckets = new Map<string, number[]>();
    const splitMap = new Map<string, Map<string, number[]>>();
    const splitSet = new Set<string>();

    for (const r of rows) {
      const key = readChartDim(r, groupField);
      const arr = buckets.get(key) ?? [];
      const num = readChartNumeric(r);
      if (num !== null) arr.push(num);
      buckets.set(key, arr);

      if (hasSplit) {
        const sk = readChartDim(r, splitField);
        splitSet.add(sk);
        let inner = splitMap.get(key);
        if (!inner) {
          inner = new Map<string, number[]>();
          splitMap.set(key, inner);
        }
        const sArr = inner.get(sk) ?? [];
        if (num !== null) sArr.push(num);
        inner.set(sk, sArr);
      }
    }

    const rawSeries = Array.from(buckets.entries()).map(([label, vals], i) => ({
      label,
      value: aggregateNums(vals),
      color: CHART_PALETTE[i % CHART_PALETTE.length],
    }));
    const sorted = sortChartSeries(rawSeries, chartKind);
    const top = sorted.slice(0, 10);

    const sKeys = Array.from(splitSet).slice(0, 8);
    const sSeries = top.map((cat) => {
      const inner = splitMap.get(cat.label);
      const parts = sKeys.map((sk, si) => ({
        splitKey: sk,
        value: aggregateNums(inner?.get(sk) ?? []),
        color: CHART_PALETTE[si % CHART_PALETTE.length],
      }));
      const total = parts.reduce((acc, p) => acc + Math.max(0, p.value), 0);
      return { label: cat.label, parts, total };
    });

    return { series: top, splitKeys: sKeys, splitSeries: sSeries };
  }, [
    rows,
    chartKind,
    groupField,
    splitField,
    hasSplit,
    metric,
    valField,
    effectiveAllNodes,
    nodesById,
    fieldsByName,
    relationFields,
    modelForm,
    formsByModel,
    currentUsername,
    collectionNameByNodeId,
    resolveFieldValue,
  ]);

  const maxVal = useMemo(() => {
    if (!hasSplit) return Math.max(1, ...series.map((s) => s.value));
    if (stackMode === "stacked" && (chartKind === "bar" || chartKind === "hbar")) {
      return Math.max(1, ...splitSeries.map((c) => c.total));
    }
    let m = 1;
    for (const c of splitSeries) {
      for (const p of c.parts) if (p.value > m) m = p.value;
    }
    return m;
  }, [hasSplit, stackMode, chartKind, series, splitSeries]);

  const rawTotalVal = series.reduce((a, b) => a + Math.max(0, b.value), 0);
  const displayTotalVal = Math.round(rawTotalVal * 100) / 100;
  const donutDivisor = rawTotalVal > 0 ? rawTotalVal : 1;

  return (
    <View style={[styles.subCard, { backgroundColor: theme.bgCard, borderColor: theme.border, padding: 12, gap: 10 }]}>
      <View style={styles.viewInfoRow}>
        <Text style={[styles.metaTxt, { color: theme.textMuted }]}>
          {metric.toUpperCase()} by {groupField === "_source" ? "Source" : groupField || "items"}
          {hasSplit ? ` · split by ${splitField === "_source" ? "Source" : splitField} (${stackMode})` : ""}
        </Text>
        <View style={styles.segWrap}>
          {(
            [
              { id: "bar", label: "Bar" },
              { id: "hbar", label: "H-Bar" },
              { id: "line", label: "Line" },
              { id: "donut", label: "Donut" },
            ] as const
          ).map((k) => {
            const active = chartKind === k.id;
            return (
              <Pressable
                key={k.id}
                style={[
                  styles.segBtn,
                  {
                    backgroundColor: active ? theme.accentBg : theme.bgInput,
                    borderColor: active ? theme.accent : theme.border,
                  },
                ]}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setChartKind(k.id);
                  onPatchActiveView?.({ chartKind: k.id });
                }}
              >
                <Text style={[styles.segTxt, { color: active ? theme.accent : theme.textSoft }]}>
                  {k.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {hasSplit && splitKeys.length > 0 && (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {splitKeys.map((sk, si) => (
            <View key={sk} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <View
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: CHART_PALETTE[si % CHART_PALETTE.length],
                }}
              />
              <Text style={{ fontSize: 11, color: theme.textSoft }}>{sk}</Text>
            </View>
          ))}
        </View>
      )}

      {chartKind === "hbar" ? (
        hasSplit ? (
          <View style={{ gap: 10 }}>
            {splitSeries.map((cat) => (
              <View key={cat.label} style={{ gap: 4 }}>
                <View style={styles.viewInfoRow}>
                  <Text style={[styles.chartLabel, { color: theme.text }]} numberOfLines={1}>
                    {cat.label}
                  </Text>
                  <Text style={[styles.chartVal, { color: theme.textSoft }]}>
                    {Math.round(cat.total * 100) / 100}
                  </Text>
                </View>
                {stackMode === "stacked" ? (
                  <View
                    style={[
                      styles.hbarTrack,
                      { backgroundColor: theme.bgElevated, flexDirection: "row" },
                    ]}
                  >
                    {cat.parts
                      .filter((p) => p.value > 0)
                      .map((p) => (
                        <View
                          key={p.splitKey}
                          style={{
                            width: `${Math.max(2, (p.value / maxVal) * 100)}%`,
                            height: "100%",
                            backgroundColor: p.color,
                          }}
                        />
                      ))}
                  </View>
                ) : (
                  <View style={{ gap: 3 }}>
                    {cat.parts
                      .filter((p) => p.value > 0)
                      .map((p) => (
                        <View key={p.splitKey} style={[styles.hbarTrack, { backgroundColor: theme.bgElevated, height: 8 }]}>
                          <View
                            style={{
                              width: `${Math.max(3, (p.value / maxVal) * 100)}%`,
                              height: "100%",
                              borderRadius: 4,
                              backgroundColor: p.color,
                            }}
                          />
                        </View>
                      ))}
                  </View>
                )}
              </View>
            ))}
          </View>
        ) : (
          <View style={{ gap: 8 }}>
            {series.map((s) => (
              <View key={s.label} style={{ gap: 3 }}>
                <View style={styles.viewInfoRow}>
                  <Text style={[styles.chartLabel, { color: theme.text }]} numberOfLines={1}>
                    {s.label}
                  </Text>
                  <Text style={[styles.chartVal, { color: theme.textSoft }]}>{s.value}</Text>
                </View>
                <View style={[styles.hbarTrack, { backgroundColor: theme.bgElevated }]}>
                  <View
                    style={[
                      styles.hbarFill,
                      {
                        width: `${Math.max(4, (s.value / maxVal) * 100)}%`,
                        backgroundColor: s.color,
                      },
                    ]}
                  />
                </View>
              </View>
            ))}
          </View>
        )
      ) : chartKind === "bar" ? (
        hasSplit ? (
          <Svg width="100%" height={195} viewBox="0 0 320 195">
            {splitSeries.map((cat, i) => {
              const slotW = 300 / Math.max(1, splitSeries.length);
              if (stackMode === "stacked") {
                const barW = Math.min(36, slotW * 0.68);
                const x = 10 + i * slotW + (slotW - barW) / 2;
                let curY = 152;
                return (
                  <React.Fragment key={cat.label}>
                    {cat.parts
                      .filter((p) => p.value > 0)
                      .map((p) => {
                        const h = Math.max(3, (p.value / maxVal) * 130);
                        curY -= h;
                        return (
                          <Rect
                            key={p.splitKey}
                            x={x}
                            y={curY}
                            width={barW}
                            height={h}
                            rx={2}
                            fill={p.color}
                          />
                        );
                      })}
                    <SvgText x={x + barW / 2} y={Math.max(12, curY - 4)} fontSize={9} fill={theme.textSoft} textAnchor="middle">
                      {Math.round(cat.total * 10) / 10}
                    </SvgText>
                    <SvgText x={x + barW / 2} y={172} fontSize={9} fill={theme.textMuted} textAnchor="middle">
                      {cat.label.slice(0, 8)}
                    </SvgText>
                  </React.Fragment>
                );
              }
              // Grouped bars
              const groupW = slotW * 0.78;
              const subW = Math.max(4, groupW / Math.max(1, cat.parts.length) - 1);
              const startX = 10 + i * slotW + (slotW - groupW) / 2;
              return (
                <React.Fragment key={cat.label}>
                  {cat.parts.map((p, pi) => {
                    const h = Math.max(2, (p.value / maxVal) * 130);
                    const x = startX + pi * (subW + 1);
                    const y = 152 - h;
                    return <Rect key={p.splitKey} x={x} y={y} width={subW} height={h} rx={2} fill={p.color} />;
                  })}
                  <SvgText x={startX + groupW / 2} y={172} fontSize={9} fill={theme.textMuted} textAnchor="middle">
                    {cat.label.slice(0, 8)}
                  </SvgText>
                </React.Fragment>
              );
            })}
          </Svg>
        ) : (
          <Svg width="100%" height={190} viewBox="0 0 320 190">
            {series.map((s, i) => {
              const slotW = 300 / Math.max(1, series.length);
              const barW = Math.min(36, slotW * 0.68);
              const x = 10 + i * slotW + (slotW - barW) / 2;
              const h = Math.max(6, (s.value / maxVal) * 130);
              const y = 152 - h;
              return (
                <React.Fragment key={s.label}>
                  <Rect x={x} y={y} width={barW} height={h} rx={4} fill={s.color} />
                  <SvgText x={x + barW / 2} y={y - 5} fontSize={9.5} fill={theme.textSoft} textAnchor="middle">
                    {s.value}
                  </SvgText>
                  <SvgText x={x + barW / 2} y={170} fontSize={9} fill={theme.textMuted} textAnchor="middle">
                    {s.label.slice(0, 8)}
                  </SvgText>
                </React.Fragment>
              );
            })}
          </Svg>
        )
      ) : chartKind === "line" ? (
        hasSplit ? (
          <Svg width="100%" height={190} viewBox="0 0 320 190">
            {splitKeys.map((sk, si) => {
              const color = CHART_PALETTE[si % CHART_PALETTE.length];
              const pts = splitSeries.map((cat, ci) => {
                const x = splitSeries.length === 1 ? 160 : 24 + (ci / (splitSeries.length - 1)) * 272;
                const val = cat.parts[si]?.value ?? 0;
                const y = 150 - (val / maxVal) * 124;
                return { x, y, val };
              });
              return (
                <React.Fragment key={sk}>
                  {pts.length > 1 && (
                    <Polyline
                      fill="none"
                      stroke={color}
                      strokeWidth={2.1}
                      points={pts.map((p) => `${p.x},${p.y}`).join(" ")}
                    />
                  )}
                  {pts.map((p, pi) => (
                    <Circle key={pi} cx={p.x} cy={p.y} r={3.5} fill={color} stroke={theme.bgCard} strokeWidth={1.2} />
                  ))}
                </React.Fragment>
              );
            })}
            {splitSeries.map((cat, ci) => {
              const x = splitSeries.length === 1 ? 160 : 24 + (ci / (splitSeries.length - 1)) * 272;
              return (
                <SvgText key={cat.label} x={x} y={172} fontSize={9} fill={theme.textMuted} textAnchor="middle">
                  {cat.label.slice(0, 8)}
                </SvgText>
              );
            })}
          </Svg>
        ) : (
          <Svg width="100%" height={190} viewBox="0 0 320 190">
            {series.length > 1 && (
              <Polyline
                fill="none"
                stroke={theme.accent}
                strokeWidth={2.4}
                points={series
                  .map((s, i) => {
                    const x = 24 + (i / Math.max(1, series.length - 1)) * 272;
                    const y = 150 - (s.value / maxVal) * 124;
                    return `${x},${y}`;
                  })
                  .join(" ")}
              />
            )}
            {series.map((s, i) => {
              const x = series.length === 1 ? 160 : 24 + (i / (series.length - 1)) * 272;
              const y = 150 - (s.value / maxVal) * 124;
              return (
                <React.Fragment key={s.label}>
                  <Circle cx={x} cy={y} r={4.5} fill={s.color} stroke={theme.bgCard} strokeWidth={1.5} />
                  <SvgText x={x} y={y - 8} fontSize={9.5} fill={theme.textSoft} textAnchor="middle">
                    {s.value}
                  </SvgText>
                  <SvgText x={x} y={172} fontSize={9} fill={theme.textMuted} textAnchor="middle">
                    {s.label.slice(0, 8)}
                  </SvgText>
                </React.Fragment>
              );
            })}
          </Svg>
        )
      ) : (
        /* Donut chart */
        <View style={styles.donutWrap}>
          <Svg width={150} height={150} viewBox="0 0 150 150">
            {rawTotalVal <= 0 ? (
              <Circle
                cx={75}
                cy={75}
                r={56}
                stroke={theme.border}
                strokeWidth={20}
                fill="none"
              />
            ) : (
              (() => {
                let startAngle = -Math.PI / 2;
                const cx = 75;
                const cy = 75;
                const r = 56;
                return series
                  .filter((s) => s.value > 0)
                  .map((s) => {
                    const frac = Math.max(0.01, s.value / donutDivisor);
                    const sweep = Math.min(Math.PI * 1.999, frac * Math.PI * 2);
                    const endAngle = startAngle + sweep;
                    const x1 = cx + r * Math.cos(startAngle);
                    const y1 = cy + r * Math.sin(startAngle);
                    const x2 = cx + r * Math.cos(endAngle);
                    const y2 = cy + r * Math.sin(endAngle);
                    const largeArc = sweep > Math.PI ? 1 : 0;
                    const d = `M ${x1} ${y1} A ${r} ${r} 0 ${largeArc} 1 ${x2} ${y2}`;
                    startAngle = endAngle;
                    return (
                      <Path
                        key={s.label}
                        d={d}
                        stroke={s.color}
                        strokeWidth={20}
                        fill="none"
                      />
                    );
                  });
              })()
            )}
            <SvgText x={75} y={73} fontSize={16} fontWeight="700" fill={theme.text} textAnchor="middle">
              {displayTotalVal}
            </SvgText>
            <SvgText x={75} y={88} fontSize={10} fill={theme.textMuted} textAnchor="middle">
              total
            </SvgText>
          </Svg>
          <View style={styles.donutLegend}>
            {series.map((s) => (
              <View key={s.label} style={styles.legendRow}>
                <View style={[styles.legendDot, { backgroundColor: s.color }]} />
                <Text style={[styles.legendTxt, { color: theme.text }]} numberOfLines={1}>
                  {s.label}
                </Text>
                <Text style={[styles.metaTxt, { color: theme.textMuted }]}>{s.value}</Text>
              </View>
            ))}
          </View>
        </View>
      )}
      {selectMode && onToggleSelectRow && (
        <View style={[styles.subCard, { backgroundColor: theme.bgElevated, borderColor: theme.border, marginTop: 6 }]}>
          <Text style={[styles.subCardHead, { color: theme.textMuted }]}>
            Items ({selectedRowIds?.size ?? 0} selected)
          </Text>
          {rows.map((n) => {
            const isSel = Boolean(selectedRowIds?.has(n.id));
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
                  void Haptics.selectionAsync();
                  onToggleSelectRow(n.id);
                }}
              >
                {isSel ? (
                  <IconCheckSquare size={15} color={theme.accent} />
                ) : (
                  <IconSquare size={15} color={theme.textDim} />
                )}
                <Text style={[styles.rowTitle, { color: theme.text, flex: 1 }]} numberOfLines={1}>
                  {n.title || "Untitled"}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}
    </View>
  );
}

