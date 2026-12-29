import "./styles/03-chart.css";
import { createEffect, createMemo, createSignal, For, onSettled, Show } from "solid-js";
import { leaveCollectionEdge } from "./collection/viewKeys";
import { buildChartSeries } from "./collection/chartSeries";
import { isTypingTarget } from "./shortcuts";
import type {
  ChartKind,
  ChartMetric,
  ChartStackMode,
  TagColor,
  TrackrNode,
} from "./api";

export interface ChartViewProps {
  /** Changes when keyboard focus leaves the collection; the view drops its cursor. */
  resetTick?: number;
  /** j past the last row / k past the first leaves the collection, as in tables. */
  onExitUp?: () => void;
  onExitDown?: () => void;
  nodes: TrackrNode[];
  chartKind: ChartKind;
  groupBy: string;
  splitBy?: string;
  stackMode?: ChartStackMode;
  metric: ChartMetric;
  valueField: string;
  colorMap?: Record<string, TagColor>;
  splitColorMap?: Record<string, TagColor>;
  onChangeStackMode?: (mode: ChartStackMode) => void;
  keyboardActive?: boolean;
  labelOf: (node: TrackrNode, field: string) => string;
  numberOf?: (node: TrackrNode, field: string) => number | undefined;
  onOpenNode: (node: TrackrNode) => void;
  onFilterByBucket?: (field: string, label: string, splitField?: string, splitLabel?: string) => void;
}

function formatMetricVal(val: number): string {
  if (Number.isInteger(val)) return String(val);
  return val.toFixed(1);
}

export function ChartView(props: ChartViewProps) {
  const [selectedLabel, setSelectedLabel] = createSignal<string | null>(null);
  const [selectedSeries, setSelectedSeries] = createSignal<string | null>(null);

  const stackMode = (): ChartStackMode => props.stackMode ?? "stacked";

  // Hand j/k past the ends to the page around the collection, as tables do.
  function leaveCollection(dir: 1 | -1): boolean {
    return leaveCollectionEdge(dir, props.onExitUp, props.onExitDown, () => {
      setSelectedLabel(null);
      setSelectedSeries(null);
    });
  }

  // Escape out of the collection drops this view's cursor, as tables drop their row.
  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setSelectedLabel(null);
      setSelectedSeries(null);
    },
  );
  let chartRootEl: HTMLDivElement | undefined;

  const chartData = createMemo(() =>
    buildChartSeries({
      nodes: props.nodes,
      groupBy: props.groupBy,
      splitBy: props.splitBy,
      metric: props.metric,
      valueField: props.valueField,
      colorMap: props.colorMap,
      splitColorMap: props.splitColorMap,
      labelOf: props.labelOf,
      numberOf: props.numberOf,
    }),
  );

  const buckets = () => chartData().buckets;
  const seriesList = () => chartData().series;
  const hasSplit = () => chartData().hasSplit && seriesList().length > 0;
  const maxStackedVal = () => chartData().maxStackedVal;
  const maxSegmentVal = () => chartData().maxSegmentVal;
  const totalVal = () => chartData().totalVal;

  // Clear stale selections when chart data/grouping changes so the chart never gets stuck.
  createEffect(
    () => [buckets(), seriesList()] as const,
    ([curBuckets, curSeries]) => {
      const lbl = selectedLabel();
      if (lbl !== null && !curBuckets.some((b) => b.label === lbl)) {
        setSelectedLabel(null);
      }
      const ser = selectedSeries();
      if (ser !== null && !curSeries.some((s) => s.key === ser)) {
        setSelectedSeries(null);
      }
    },
  );

  const selectedBucket = () => {
    const lbl = selectedLabel();
    return lbl ? (buckets().find((b) => b.label === lbl) ?? null) : null;
  };

  const drilldownNodes = () => {
    const sb = selectedBucket();
    if (!sb) return [];
    const ser = selectedSeries();
    if (ser && hasSplit()) {
      return sb.segments.find((s) => s.series === ser)?.nodes ?? [];
    }
    return sb.nodes;
  };

  function toggleBucket(label: string) {
    if (selectedLabel() === label && selectedSeries() === null) {
      setSelectedLabel(null);
    } else {
      setSelectedLabel(label);
      setSelectedSeries(null);
    }
  }

  function toggleSegment(label: string, series: string) {
    if (selectedLabel() === label && selectedSeries() === series) {
      setSelectedLabel(null);
      setSelectedSeries(null);
    } else {
      setSelectedLabel(label);
      setSelectedSeries(series);
    }
  }

  function toggleSeriesLegend(series: string) {
    setSelectedSeries((cur) => (cur === series ? null : series));
  }

  function handleChartKey(e: KeyboardEvent) {
    const activeInWrap = Boolean(
      chartRootEl?.closest(".base-wrap")?.contains(document.activeElement),
    );
    if (!props.keyboardActive && !activeInWrap) return;
    if (isTypingTarget(e.target)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.altKey) return;
    if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
    const list = buckets();

    if (mod && e.key === "Enter" && !e.shiftKey) {
      const first = drilldownNodes()[0];
      if (first) {
        e.preventDefault();
        e.stopPropagation();
        props.onOpenNode(first);
      }
      return;
    }
    if (mod) return;

    const low = e.key.toLowerCase();
    const curIdx = selectedLabel()
      ? list.findIndex((b) => b.label === selectedLabel())
      : -1;

    if (e.key === "ArrowRight" || e.key === "ArrowDown" || low === "l" || low === "j") {
      e.preventDefault();
      e.stopPropagation();
      const isDown = e.key === "ArrowDown" || low === "j";
      if (isDown && (list.length === 0 || curIdx >= list.length - 1) && leaveCollection(1)) {
        return;
      }
      if (list.length === 0) return;
      const next = list[curIdx < 0 ? 0 : Math.min(curIdx + 1, list.length - 1)];
      if (next) setSelectedLabel(next.label);
      return;
    }
    if (e.key === "ArrowLeft" || e.key === "ArrowUp" || low === "h" || low === "k") {
      e.preventDefault();
      e.stopPropagation();
      const isUp = e.key === "ArrowUp" || low === "k";
      if (isUp && (list.length === 0 || curIdx <= 0) && leaveCollection(-1)) {
        return;
      }
      if (list.length === 0) return;
      const prev = list[curIdx <= 0 ? 0 : curIdx - 1];
      if (prev) setSelectedLabel(prev.label);
      return;
    }
    if (list.length === 0) return;
    if (e.key === "Escape" && (selectedLabel() !== null || selectedSeries() !== null)) {
      e.preventDefault();
      e.stopPropagation();
      setSelectedLabel(null);
      setSelectedSeries(null);
      return;
    }
    if ((e.key === "Enter" || e.key === " ") && !e.shiftKey && selectedBucket()) {
      const first = drilldownNodes()[0];
      if (first) {
        e.preventDefault();
        e.stopPropagation();
        props.onOpenNode(first);
      }
    }
  }
  onSettled(() => {
    window.addEventListener("keydown", handleChartKey);
    return () => window.removeEventListener("keydown", handleChartKey);
  });

  return (
    <div ref={chartRootEl} class="chart-view">
      <div class="chart-summary-row">
        <span class="muted">
          {props.metric === "count"
            ? `Count by ${props.groupBy}`
            : `${props.metric.toUpperCase()}(${props.valueField}) by ${props.groupBy}`}
          <Show when={hasSplit()}>
            <span> · split by {props.splitBy}</span>
          </Show>
        </span>
        <div class="chart-summary-right">
          <Show
            when={
              hasSplit() &&
              (props.chartKind === "bar" || props.chartKind === "hbar") &&
              props.onChangeStackMode
            }
          >
            <div class="segmented chart-mode-toggle" role="group" aria-label="Bar layout">
              <button
                type="button"
                class={stackMode() === "stacked" ? "active" : ""}
                onClick={() => props.onChangeStackMode?.("stacked")}
              >
                Stacked
              </button>
              <button
                type="button"
                class={stackMode() === "grouped" ? "active" : ""}
                onClick={() => props.onChangeStackMode?.("grouped")}
              >
                Grouped
              </button>
            </div>
          </Show>
          <span class="chart-total">
            Total: <strong>{formatMetricVal(totalVal())}</strong>
          </span>
        </div>
      </div>

      {/* Multi-series color legend when Split by is active */}
      <Show when={hasSplit() && buckets().length > 0}>
        <div class="chart-series-legend">
          <For each={seriesList()}>
            {(s) => (
              <button
                type="button"
                class={
                  selectedSeries() === s.key
                    ? "chart-legend-pill active"
                    : selectedSeries() !== null
                      ? "chart-legend-pill dimmed"
                      : "chart-legend-pill"
                }
                onClick={() => toggleSeriesLegend(s.key)}
                title={`${s.key}: ${formatMetricVal(s.total)} (${s.count} pages) — click to isolate`}
              >
                <span class={`status-mini-dot ndot-${s.color}`} />
                <span>{s.key}</span>
                <strong>{formatMetricVal(s.total)}</strong>
              </button>
            )}
          </For>
        </div>
      </Show>

      <Show
        when={buckets().length > 0}
        fallback={<div class="base-empty">No data to chart yet.</div>}
      >
        {/* 1. VERTICAL BAR CHART (Single, Stacked, or Grouped) */}
        <Show when={props.chartKind === "bar"}>
          <div class={hasSplit() && stackMode() === "grouped" ? "chart-bars-vertical grouped" : "chart-bars-vertical"}>
            <For each={buckets()}>
              {(b) => {
                const isSel = () => selectedLabel() === b.label;
                const displayVal = () => (hasSplit() ? b.stackedTotal : b.value);
                const pct = () => Math.max(4, Math.round((displayVal() / maxStackedVal()) * 100));
                return (
                  <div
                    class={isSel() ? "chart-vcol selected" : "chart-vcol"}
                    role="button"
                    tabindex={-1}
                    onClick={() => toggleBucket(b.label)}
                    title={`${b.label}: ${formatMetricVal(displayVal())} (${b.count} pages)`}
                  >
                    <span class="chart-val-label">{formatMetricVal(displayVal())}</span>
                    <Show
                      when={hasSplit()}
                      fallback={
                        <div class="chart-vbar-track">
                          <div
                            class={`chart-vbar nbar-${b.color}`}
                            style={{ height: `${pct()}%` }}
                          />
                        </div>
                      }
                    >
                      <Show
                        when={stackMode() === "stacked"}
                        fallback={
                          <div class="chart-vbar-group">
                            <For each={b.segments}>
                              {(seg) => {
                                const spct = () =>
                                  seg.value > 0
                                    ? Math.max(4, Math.round((seg.value / maxSegmentVal()) * 100))
                                    : 0;
                                const isDim = () =>
                                  selectedSeries() !== null && selectedSeries() !== seg.series;
                                const isSegSel = () =>
                                  selectedLabel() === b.label && selectedSeries() === seg.series;
                                return (
                                  <div
                                    class={`chart-vbar-sub nbar-${seg.color}${isDim() ? " dimmed" : ""}${isSegSel() ? " seg-selected" : ""}`}
                                    style={{ height: `${spct()}%` }}
                                    title={`${b.label} · ${seg.series}: ${formatMetricVal(seg.value)} (${seg.count})`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (seg.count > 0) toggleSegment(b.label, seg.series);
                                    }}
                                  />
                                );
                              }}
                            </For>
                          </div>
                        }
                      >
                        <div class="chart-vbar-track">
                          <div class="chart-vbar-stack" style={{ height: `${pct()}%` }}>
                            <For each={b.segments.filter((s) => s.value > 0)}>
                              {(seg) => {
                                const isDim = () =>
                                  selectedSeries() !== null && selectedSeries() !== seg.series;
                                const isSegSel = () =>
                                  selectedLabel() === b.label && selectedSeries() === seg.series;
                                return (
                                  <div
                                    class={`chart-vbar-seg nbar-${seg.color}${isDim() ? " dimmed" : ""}${isSegSel() ? " seg-selected" : ""}`}
                                    style={{ flex: `${Math.max(0.01, seg.value)} 0 0` }}
                                    title={`${b.label} · ${seg.series}: ${formatMetricVal(seg.value)} (${seg.count})`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleSegment(b.label, seg.series);
                                    }}
                                  />
                                );
                              }}
                            </For>
                          </div>
                        </div>
                      </Show>
                    </Show>
                    <span class="chart-x-label">{b.label}</span>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>

        {/* 2. HORIZONTAL BAR CHART (Single, Stacked, or Grouped) */}
        <Show when={props.chartKind === "hbar"}>
          <div class="chart-bars-horizontal">
            <For each={buckets()}>
              {(b) => {
                const isSel = () => selectedLabel() === b.label;
                const displayVal = () => (hasSplit() ? b.stackedTotal : b.value);
                const pct = () => Math.max(3, Math.round((displayVal() / maxStackedVal()) * 100));
                return (
                  <div
                    class={isSel() ? "chart-hrow selected" : "chart-hrow"}
                    role="button"
                    tabindex={-1}
                    onClick={() => toggleBucket(b.label)}
                  >
                    <span class="chart-hlabel">{b.label}</span>
                    <Show
                      when={hasSplit()}
                      fallback={
                        <div class="chart-hbar-track">
                          <div
                            class={`chart-hbar nbar-${b.color}`}
                            style={{ width: `${pct()}%` }}
                          />
                        </div>
                      }
                    >
                      <Show
                        when={stackMode() === "stacked"}
                        fallback={
                          <div class="chart-hbar-group">
                            <For each={b.segments.filter((s) => s.value > 0)}>
                              {(seg) => {
                                const spct = () =>
                                  Math.max(3, Math.round((seg.value / maxSegmentVal()) * 100));
                                const isDim = () =>
                                  selectedSeries() !== null && selectedSeries() !== seg.series;
                                const isSegSel = () =>
                                  selectedLabel() === b.label && selectedSeries() === seg.series;
                                return (
                                  <div class="chart-hbar-subrow">
                                    <div
                                      class={`chart-hbar-sub nbar-${seg.color}${isDim() ? " dimmed" : ""}${isSegSel() ? " seg-selected" : ""}`}
                                      style={{ width: `${spct()}%` }}
                                      title={`${b.label} · ${seg.series}: ${formatMetricVal(seg.value)} (${seg.count})`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        toggleSegment(b.label, seg.series);
                                      }}
                                    />
                                  </div>
                                );
                              }}
                            </For>
                          </div>
                        }
                      >
                        <div class="chart-hbar-track">
                          <div class="chart-hbar-stack" style={{ width: `${pct()}%` }}>
                            <For each={b.segments.filter((s) => s.value > 0)}>
                              {(seg) => {
                                const isDim = () =>
                                  selectedSeries() !== null && selectedSeries() !== seg.series;
                                const isSegSel = () =>
                                  selectedLabel() === b.label && selectedSeries() === seg.series;
                                return (
                                  <div
                                    class={`chart-hbar-seg nbar-${seg.color}${isDim() ? " dimmed" : ""}${isSegSel() ? " seg-selected" : ""}`}
                                    style={{ flex: `${Math.max(0.01, seg.value)} 0 0` }}
                                    title={`${b.label} · ${seg.series}: ${formatMetricVal(seg.value)} (${seg.count})`}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      toggleSegment(b.label, seg.series);
                                    }}
                                  />
                                );
                              }}
                            </For>
                          </div>
                        </div>
                      </Show>
                    </Show>
                    <span class="chart-hval">{formatMetricVal(displayVal())}</span>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>

        {/* 3. LINE / AREA CHART (Single or Multi-Series) */}
        <Show when={props.chartKind === "line"}>
          {(() => {
            const W = 560;
            const H = 200;
            const padX = 36;
            const padY = 22;
            const spanX = W - padX * 2;
            const spanY = H - padY * 2;
            const xAt = (i: number, len: number) =>
              len <= 1 ? W / 2 : padX + (i / (len - 1)) * spanX;
            const yAt = (val: number, mv: number) => padY + spanY - (val / mv) * spanY;

            const singlePts = () => {
              const list = buckets();
              const mv = maxStackedVal();
              return list.map((b, i) => ({
                ...b,
                x: xAt(i, list.length),
                y: yAt(b.value, mv),
              }));
            };
            const polyline = () => singlePts().map((p) => `${p.x},${p.y}`).join(" ");
            const areaPath = () => {
              const list = singlePts();
              if (list.length === 0) return "";
              const bottom = H - padY;
              const first = list[0];
              const last = list[list.length - 1];
              return `M ${first.x} ${bottom} ${list.map((p) => `L ${p.x} ${p.y}`).join(" ")} L ${last.x} ${bottom} Z`;
            };

            const multiLines = () => {
              const list = buckets();
              const mv = maxSegmentVal();
              return seriesList().map((ser) => {
                const pts = list.map((b, i) => {
                  const seg = b.segments.find((s) => s.series === ser.key);
                  const v = seg?.value ?? 0;
                  return {
                    label: b.label,
                    series: ser.key,
                    color: ser.color,
                    value: v,
                    count: seg?.count ?? 0,
                    x: xAt(i, list.length),
                    y: yAt(v, mv),
                  };
                });
                return {
                  series: ser.key,
                  color: ser.color,
                  pointsStr: pts.map((p) => `${p.x},${p.y}`).join(" "),
                  pts,
                };
              });
            };

            return (
              <div class="chart-line-wrap">
                <svg class="chart-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
                  <line x1={padX} y1={H - padY} x2={W - padX} y2={H - padY} class="chart-axis" />
                  <line x1={padX} y1={padY} x2={W - padX} y2={padY} class="chart-gridline" />
                  <line x1={padX} y1={H / 2} x2={W - padX} y2={H / 2} class="chart-gridline" />
                  <Show
                    when={hasSplit()}
                    fallback={
                      <>
                        <path d={areaPath()} class="chart-area-fill" />
                        <polyline points={polyline()} class="chart-line-stroke" />
                        <For each={singlePts()}>
                          {(p) => (
                            <g class="chart-point-group" onClick={() => toggleBucket(p.label)}>
                              <circle
                                cx={p.x}
                                cy={p.y}
                                r={selectedLabel() === p.label ? 6.5 : 4.5}
                                class={`chart-dot ndot-${p.color}`}
                              />
                              <title>{`${p.label}: ${formatMetricVal(p.value)}`}</title>
                            </g>
                          )}
                        </For>
                      </>
                    }
                  >
                    <For each={multiLines()}>
                      {(line) => {
                        const isDim = () =>
                          selectedSeries() !== null && selectedSeries() !== line.series;
                        return (
                          <g class={isDim() ? "chart-series-line dimmed" : "chart-series-line"}>
                            <polyline
                              points={line.pointsStr}
                              class={`chart-line-stroke-multi nstroke-${line.color}`}
                            />
                            <For each={line.pts}>
                              {(p) => (
                                <g
                                  class="chart-point-group"
                                  onClick={() => toggleSegment(p.label, p.series)}
                                >
                                  <circle
                                    cx={p.x}
                                    cy={p.y}
                                    r={
                                      selectedLabel() === p.label && selectedSeries() === p.series
                                        ? 6.5
                                        : 4.2
                                    }
                                    class={`chart-dot ndot-${p.color}`}
                                  />
                                  <title>{`${p.label} · ${p.series}: ${formatMetricVal(p.value)} (${p.count})`}</title>
                                </g>
                              )}
                            </For>
                          </g>
                        );
                      }}
                    </For>
                  </Show>
                </svg>
                <div class="chart-line-labels">
                  <For each={buckets()}>
                    {(b) => (
                      <button
                        type="button"
                        class={selectedLabel() === b.label ? "chart-legend-pill active" : "chart-legend-pill"}
                        onClick={() => toggleBucket(b.label)}
                      >
                        <span class={`status-mini-dot ndot-${b.color}`} />
                        <span>{b.label}</span>
                        <strong>{formatMetricVal(hasSplit() ? b.stackedTotal : b.value)}</strong>
                      </button>
                    )}
                  </For>
                </div>
              </div>
            );
          })()}
        </Show>

        {/* 4. DONUT CHART */}
        <Show when={props.chartKind === "donut"}>
          {(() => {
            const R = 74;
            const C = 2 * Math.PI * R;
            const slices = () => {
              const ser = selectedSeries();
              const rawSlices = buckets().map((b) => {
                const v =
                  ser && hasSplit()
                    ? (b.segments.find((s) => s.series === ser)?.value ?? 0)
                    : b.value;
                return { ...b, activeValue: v };
              });
              const tot = rawSlices.reduce((acc, s) => acc + Math.max(0, s.activeValue), 0) || 1;
              let offset = 0;
              return rawSlices.map((b) => {
                const frac = Math.max(0, b.activeValue) / tot;
                const dash = frac * C;
                const curOffset = offset;
                offset += dash;
                return { ...b, dash, offset: curOffset, pct: Math.round(frac * 100) };
              });
            };
            const centerTotal = () => {
              const ser = selectedSeries();
              if (ser && hasSplit()) {
                return seriesList().find((s) => s.key === ser)?.total ?? 0;
              }
              return totalVal();
            };
            return (
              <div class="chart-donut-wrap">
                <div class="chart-donut-svg-box">
                  <svg viewBox="0 0 190 190" class="chart-donut-svg">
                    <circle cx="95" cy="95" r={R} class="chart-donut-bg" />
                    <For each={slices()}>
                      {(s) => (
                        <Show when={s.activeValue > 0}>
                          <circle
                            cx="95"
                            cy="95"
                            r={R}
                            class={`chart-donut-seg nstroke-${s.color} ${selectedLabel() === s.label ? "selected" : ""}`}
                            stroke-dasharray={`${Math.max(1, s.dash - 2)} ${C}`}
                            stroke-dashoffset={-s.offset}
                            transform="rotate(-90 95 95)"
                            onClick={() => toggleBucket(s.label)}
                          >
                            <title>{`${s.label}: ${formatMetricVal(s.activeValue)} (${s.pct}%)`}</title>
                          </circle>
                        </Show>
                      )}
                    </For>
                  </svg>
                  <div class="chart-donut-center">
                    <strong>{formatMetricVal(centerTotal())}</strong>
                    <span class="muted">
                      {selectedSeries() || (props.metric === "count" ? "items" : props.valueField)}
                    </span>
                  </div>
                </div>

                <div class="chart-donut-legend">
                  <For each={slices()}>
                    {(s) => (
                      <button
                        type="button"
                        class={
                          selectedLabel() === s.label ? "chart-legend-row active" : "chart-legend-row"
                        }
                        onClick={() => toggleBucket(s.label)}
                      >
                        <span class={`status-mini-dot ndot-${s.color}`} />
                        <span class="popover-item-label">{s.label}</span>
                        <span class="muted">{s.pct}%</span>
                        <strong>{formatMetricVal(s.activeValue)}</strong>
                      </button>
                    )}
                  </For>
                </div>
              </div>
            );
          })()}
        </Show>

        {/* Click-to-drill-down items for selected bar / segment / slice */}
        <Show when={selectedBucket()}>
          {(sb) => (
            <div class="chart-drilldown">
              <div class="row" style="justify-content: space-between; gap: 8px; flex-wrap: wrap">
                <div class="row" style="gap: 6px; flex-wrap: wrap">
                  <span class={`npill npill-${sb().color}`}>
                    <span class={`status-mini-dot ndot-${sb().color}`} />
                    <span>{sb().label}</span>
                    <Show when={!selectedSeries()}>
                      <span>({drilldownNodes().length})</span>
                    </Show>
                  </span>
                  <Show when={selectedSeries() && hasSplit()}>
                    {(ser) => {
                      const sColor = () =>
                        seriesList().find((s) => s.key === ser())?.color ?? "gray";
                      return (
                        <span class={`npill npill-${sColor()}`}>
                          <span class={`status-mini-dot ndot-${sColor()}`} />
                          <span>{ser()}</span>
                          <span>({drilldownNodes().length})</span>
                        </span>
                      );
                    }}
                  </Show>
                  <Show when={selectedSeries() && hasSplit()}>
                    <button
                      type="button"
                      class="popover-ghost"
                      onClick={() => setSelectedSeries(null)}
                    >
                      Show all ({sb().nodes.length})
                    </button>
                  </Show>
                  <Show when={props.onFilterByBucket}>
                    <button
                      type="button"
                      class="btn compact chart-filter-bucket-btn"
                      title="Apply this bucket as an active filter on the collection"
                      onClick={() =>
                        props.onFilterByBucket?.(
                          props.groupBy,
                          sb().label,
                          selectedSeries() && hasSplit() ? props.splitBy : undefined,
                          selectedSeries() && hasSplit() ? selectedSeries()! : undefined,
                        )
                      }
                    >
                      Filter view by this bucket
                    </button>
                  </Show>
                </div>
                <button
                  type="button"
                  class="popover-ghost"
                  onClick={() => {
                    setSelectedLabel(null);
                    setSelectedSeries(null);
                  }}
                >
                  Close
                </button>
              </div>
              <div class="chart-drilldown-list">
                <For each={drilldownNodes()}>
                  {(n) => (
                    <button
                      type="button"
                      class="backlink-chip"
                      onClick={() => props.onOpenNode(n)}
                    >
                      {n.title || "Untitled"}
                    </button>
                  )}
                </For>
              </div>
            </div>
          )}
        </Show>
      </Show>
    </div>
  );
}
