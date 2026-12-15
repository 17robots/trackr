import { createEffect, createSignal, For, onSettled, Show } from "solid-js";
import { leaveCollectionEdge } from "./collection/viewKeys";
import { isTypingTarget } from "./shortcuts";
import {
  notionColorForValue,
  type ChartKind,
  type ChartMetric,
  type NotionColor,
  type TrackrNode,
} from "./api";
import { UNASSIGNED_GROUP } from "./collectionEngine";

export interface ChartViewProps {
  /** Changes when keyboard focus leaves the collection; the view drops its cursor. */
  resetTick?: number;
  /** j past the last row / k past the first leaves the collection, as in tables. */
  onExitUp?: () => void;
  onExitDown?: () => void;
  nodes: TrackrNode[];
  chartKind: ChartKind;
  groupBy: string;
  metric: ChartMetric;
  valueField: string;
  colorMap?: Record<string, NotionColor>;
  keyboardActive?: boolean;
  labelOf: (node: TrackrNode, field: string) => string;
  numberOf?: (node: TrackrNode, field: string) => number | undefined;
  onOpenNode: (node: TrackrNode) => void;
}

interface ChartBucket {
  label: string;
  value: number;
  count: number;
  color: NotionColor;
  nodes: TrackrNode[];
}

function formatMetricVal(val: number): string {
  if (Number.isInteger(val)) return String(val);
  return val.toFixed(1);
}

export function ChartView(props: ChartViewProps) {
  const [selectedLabel, setSelectedLabel] = createSignal<string | null>(null);

  // Hand j/k past the ends to the page around the collection, as tables do.
  function leaveCollection(dir: 1 | -1): boolean {
    return leaveCollectionEdge(dir, props.onExitUp, props.onExitDown, () => setSelectedLabel(null));
  }

  // Escape out of the collection drops this view's cursor, as tables drop their row.
  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setSelectedLabel(null);
    },
  );
  let chartRootEl: HTMLDivElement | undefined;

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
      const first = selectedBucket()?.nodes[0];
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
    const isVerticalList = props.chartKind === "hbar";

    if (e.key === "ArrowRight" || e.key === "ArrowDown" || low === "l" || low === "j") {
      e.preventDefault();
      e.stopPropagation();
      const isDown = e.key === "ArrowDown" || low === "j";
      if (
        isDown &&
        (list.length === 0 || !isVerticalList || curIdx >= list.length - 1) &&
        leaveCollection(1)
      ) {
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
      if (isUp && (list.length === 0 || !isVerticalList || curIdx <= 0) && leaveCollection(-1)) {
        return;
      }
      if (list.length === 0) return;
      const prev = list[curIdx <= 0 ? 0 : curIdx - 1];
      if (prev) setSelectedLabel(prev.label);
      return;
    }
    if (list.length === 0) return;
    if (e.key === "Escape" && selectedLabel() !== null) {
      setSelectedLabel(null);
      return;
    }
    if ((e.key === "Enter" || e.key === " ") && !e.shiftKey && selectedBucket()) {
      const first = selectedBucket()!.nodes[0];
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

  const buckets = (): ChartBucket[] => {
    const map = new Map<string, TrackrNode[]>();
    for (const n of props.nodes) {
      const raw = props.labelOf(n, props.groupBy).trim() || UNASSIGNED_GROUP;
      const list = map.get(raw) ?? [];
      list.push(n);
      map.set(raw, list);
    }

    const out: ChartBucket[] = [];
    for (const [label, list] of map.entries()) {
      let value = list.length;
      if (props.metric !== "count" && props.valueField) {
        const nums = list
          .map((n) => {
            if (props.numberOf) {
              const computed = props.numberOf(n, props.valueField);
              if (computed !== undefined) return computed;
            }
            // Blank values are skipped rather than counted as 0.
            const raw = n.props[props.valueField];
            return raw === undefined || raw === null || String(raw).trim() === "" ? NaN : Number(raw);
          })
          .filter((x) => Number.isFinite(x));
        if (nums.length === 0) {
          value = 0;
        } else if (props.metric === "sum") {
          value = nums.reduce((a, b) => a + b, 0);
        } else if (props.metric === "avg") {
          value = nums.reduce((a, b) => a + b, 0) / nums.length;
        } else if (props.metric === "min") {
          value = Math.min(...nums);
        } else if (props.metric === "max") {
          value = Math.max(...nums);
        }
      }
      out.push({
        label,
        value,
        count: list.length,
        color: notionColorForValue(label, props.colorMap),
        nodes: list,
      });
    }

    return out;
  };

  const maxVal = () => {
    const list = buckets();
    const m = list.reduce((acc, b) => Math.max(acc, b.value), 0);
    return m > 0 ? m : 1;
  };

  const totalVal = () => buckets().reduce((acc, b) => acc + Math.max(0, b.value), 0);

  const selectedBucket = () => {
    const lbl = selectedLabel();
    return lbl ? (buckets().find((b) => b.label === lbl) ?? null) : null;
  };

  function toggleBucket(label: string) {
    setSelectedLabel(selectedLabel() === label ? null : label);
  }

  return (
    <div ref={chartRootEl} class="chart-view">
      <div class="chart-summary-row">
        <span class="muted">
          {props.metric === "count"
            ? `Count by ${props.groupBy}`
            : `${props.metric.toUpperCase()}(${props.valueField}) by ${props.groupBy}`}
        </span>
        <span class="chart-total">
          Total: <strong>{formatMetricVal(totalVal())}</strong>
        </span>
      </div>

      <Show
        when={buckets().length > 0}
        fallback={<div class="base-empty">No data to chart yet.</div>}
      >
        {/* 1. VERTICAL BAR CHART */}
        <Show when={props.chartKind === "bar"}>
          <div class="chart-bars-vertical">
            <For each={buckets()}>
              {(b) => {
                const pct = () => Math.max(4, Math.round((b.value / maxVal()) * 100));
                const isSel = () => selectedLabel() === b.label;
                return (
                  <button
                    type="button"
                    class={isSel() ? "chart-vcol selected" : "chart-vcol"}
                    onClick={() => toggleBucket(b.label)}
                    title={`${b.label}: ${formatMetricVal(b.value)} (${b.count} pages)`}
                  >
                    <span class="chart-val-label">{formatMetricVal(b.value)}</span>
                    <div class="chart-vbar-track">
                      <div
                        class={`chart-vbar nbar-${b.color}`}
                        style={{ height: `${pct()}%` }}
                      />
                    </div>
                    <span class="chart-x-label">{b.label}</span>
                  </button>
                );
              }}
            </For>
          </div>
        </Show>

        {/* 2. HORIZONTAL BAR CHART */}
        <Show when={props.chartKind === "hbar"}>
          <div class="chart-bars-horizontal">
            <For each={buckets()}>
              {(b) => {
                const pct = () => Math.max(3, Math.round((b.value / maxVal()) * 100));
                const isSel = () => selectedLabel() === b.label;
                return (
                  <button
                    type="button"
                    class={isSel() ? "chart-hrow selected" : "chart-hrow"}
                    onClick={() => toggleBucket(b.label)}
                  >
                    <span class="chart-hlabel">{b.label}</span>
                    <div class="chart-hbar-track">
                      <div
                        class={`chart-hbar nbar-${b.color}`}
                        style={{ width: `${pct()}%` }}
                      />
                    </div>
                    <span class="chart-hval">{formatMetricVal(b.value)}</span>
                  </button>
                );
              }}
            </For>
          </div>
        </Show>

        {/* 3. LINE / AREA CHART */}
        <Show when={props.chartKind === "line"}>
          {(() => {
            const W = 560;
            const H = 200;
            const padX = 36;
            const padY = 22;
            const pts = () => {
              const list = buckets();
              const mv = maxVal();
              const spanX = W - padX * 2;
              const spanY = H - padY * 2;
              return list.map((b, i) => {
                const x =
                  list.length === 1
                    ? W / 2
                    : padX + (i / (list.length - 1)) * spanX;
                const y = padY + spanY - (b.value / mv) * spanY;
                return { ...b, x, y };
              });
            };
            const polyline = () => pts().map((p) => `${p.x},${p.y}`).join(" ");
            const areaPath = () => {
              const list = pts();
              if (list.length === 0) return "";
              const bottom = H - padY;
              const first = list[0];
              const last = list[list.length - 1];
              return `M ${first.x} ${bottom} ${list.map((p) => `L ${p.x} ${p.y}`).join(" ")} L ${last.x} ${bottom} Z`;
            };

            return (
              <div class="chart-line-wrap">
                <svg class="chart-svg" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
                  <line x1={padX} y1={H - padY} x2={W - padX} y2={H - padY} class="chart-axis" />
                  <line x1={padX} y1={padY} x2={W - padX} y2={padY} class="chart-gridline" />
                  <line x1={padX} y1={H / 2} x2={W - padX} y2={H / 2} class="chart-gridline" />
                  <path d={areaPath()} class="chart-area-fill" />
                  <polyline points={polyline()} class="chart-line-stroke" />
                  <For each={pts()}>
                    {(p) => (
                      <g
                        class="chart-point-group"
                        onClick={() => toggleBucket(p.label)}
                      >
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
                        <strong>{formatMetricVal(b.value)}</strong>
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
              const tot = totalVal() || 1;
              let offset = 0;
              return buckets().map((b) => {
                const frac = Math.max(0, b.value) / tot;
                const dash = frac * C;
                const curOffset = offset;
                offset += dash;
                return { ...b, dash, offset: curOffset, pct: Math.round(frac * 100) };
              });
            };
            return (
              <div class="chart-donut-wrap">
                <div class="chart-donut-svg-box">
                  <svg viewBox="0 0 190 190" class="chart-donut-svg">
                    <circle cx="95" cy="95" r={R} class="chart-donut-bg" />
                    <For each={slices()}>
                      {(s) => (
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
                          <title>{`${s.label}: ${formatMetricVal(s.value)} (${s.pct}%)`}</title>
                        </circle>
                      )}
                    </For>
                  </svg>
                  <div class="chart-donut-center">
                    <strong>{formatMetricVal(totalVal())}</strong>
                    <span class="muted">{props.metric === "count" ? "items" : props.valueField}</span>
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
                        <strong>{formatMetricVal(s.value)}</strong>
                      </button>
                    )}
                  </For>
                </div>
              </div>
            );
          })()}
        </Show>

        {/* Click-to-drill-down items for selected bar / slice */}
        <Show when={selectedBucket()}>
          {(sb) => (
            <div class="chart-drilldown">
              <div class="row" style="justify-content: space-between">
                <span class={`npill npill-${sb().color}`}>
                  <span class={`status-mini-dot ndot-${sb().color}`} />
                  <span>{sb().label}</span>
                  <span>({sb().nodes.length})</span>
                </span>
                <button
                  type="button"
                  class="popover-ghost"
                  onClick={() => setSelectedLabel(null)}
                >
                  Close
                </button>
              </div>
              <div class="chart-drilldown-list">
                <For each={sb().nodes}>
                  {(n) => (
                    <button
                      type="button"
                      class="backlink-chip"
                      onClick={() => props.onOpenNode(n)}
                    >
                      <span>{n.title}</span>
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
