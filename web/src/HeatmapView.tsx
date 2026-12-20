import "./styles/03-collections-views.css";
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  type Element as SolidElement,
} from "solid-js";
import { type PropValue, type TrackrNode } from "./api";
import { leaveCollectionEdge, useCollectionViewBindings } from "./collection/viewKeys";
import { buildYearHeatmap } from "./collectionViewsEngine";
import { todayIso } from "./dates";

export interface HeatmapViewProps {
  nodes: TrackrNode[];
  dateField: string;
  metric: "count" | "sum";
  valueField?: string;
  visibleCols: string[];
  addLabel?: string;
  keyboardActive?: boolean;
  resetTick?: number;
  numberOf?: (n: TrackrNode, field: string) => number | undefined;
  onExitUp?: () => void;
  onExitDown?: () => void;
  onOpenNode: (node: TrackrNode) => void;
  onQuickCreate?: (title: string, initialProps?: Record<string, PropValue>) => Promise<void>;
  renderPropBadge?: (node: TrackrNode, col: string) => SolidElement;
}

export function HeatmapView(props: HeatmapViewProps) {
  const [year, setYear] = createSignal(new Date().getFullYear());
  const [selectedIso, setSelectedIso] = createSignal<string | null>(todayIso());
  const [hoverInfo, setHoverInfo] = createSignal<string>("");
  const [quickTitle, setQuickTitle] = createSignal("");
  let rootRef: HTMLDivElement | undefined;

  const data = createMemo(() =>
    buildYearHeatmap({
      nodes: props.nodes,
      year: year(),
      dateField: props.dateField,
      metric: props.metric,
      valueField: props.valueField,
      numberOf: props.numberOf,
    }),
  );

  const inYearCells = createMemo(() => data().cells.filter((c) => c.inYear));

  const selectedCell = createMemo(() => {
    const iso = selectedIso();
    if (!iso) return null;
    return data().cells.find((c) => c.inYear && c.iso === iso) ?? null;
  });

  function defaultFocusIso(): string | null {
    const list = inYearCells();
    if (list.length === 0) return null;
    const today = todayIso();
    return list.some((c) => c.iso === today) ? today : list[0].iso;
  }

  function stepDay(delta: number) {
    const list = inYearCells();
    if (list.length === 0) return;
    const curIdx = list.findIndex((c) => c.iso === selectedIso());
    if (curIdx < 0) {
      setSelectedIso(defaultFocusIso());
      return;
    }
    const nextIdx = Math.max(0, Math.min(list.length - 1, curIdx + delta));
    setSelectedIso(list[nextIdx].iso);
  }

  function leaveCollection(dir: 1 | -1): boolean {
    return leaveCollectionEdge(dir, props.onExitUp, props.onExitDown, () => {
      setSelectedIso(null);
      setHoverInfo("");
    });
  }

  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setSelectedIso(null);
      setHoverInfo("");
    },
  );

  useCollectionViewBindings({
    getRoot: () => rootRef,
    isKeyboardActive: () => Boolean(props.keyboardActive),
    onKeyDown: (e) => {
      const low = e.key.toLowerCase();
      if (e.key === "ArrowRight" || low === "l") {
        e.preventDefault();
        e.stopPropagation();
        stepDay(7);
      } else if (e.key === "ArrowLeft" || low === "h") {
        e.preventDefault();
        e.stopPropagation();
        stepDay(-7);
      } else if (e.key === "ArrowDown" || low === "j") {
        e.preventDefault();
        e.stopPropagation();
        const list = inYearCells();
        if (list.length === 0) {
          leaveCollection(1);
          return;
        }
        const curIdx = list.findIndex((c) => c.iso === selectedIso());
        if (curIdx < 0) {
          setSelectedIso(defaultFocusIso());
          return;
        }
        if ((curIdx >= list.length - 1 || list[curIdx].dayOfWeek === 6) && leaveCollection(1)) return;
        stepDay(1);
      } else if (e.key === "ArrowUp" || low === "k") {
        e.preventDefault();
        e.stopPropagation();
        const list = inYearCells();
        if (list.length === 0) {
          leaveCollection(-1);
          return;
        }
        const curIdx = list.findIndex((c) => c.iso === selectedIso());
        if (curIdx < 0) {
          if (!leaveCollection(-1)) setSelectedIso(defaultFocusIso());
          return;
        }
        if ((curIdx <= 0 || list[curIdx].dayOfWeek === 0) && leaveCollection(-1)) return;
        stepDay(-1);
      } else if (e.key === "Enter") {
        const cur = selectedCell();
        if (cur && cur.items[0]) {
          e.preventDefault();
          e.stopPropagation();
          props.onOpenNode(cur.items[0]);
        }
      }
    },
  });

  async function submitDayQuickAdd(ev: SubmitEvent, iso: string) {
    ev.preventDefault();
    const t = quickTitle().trim();
    if (!t || !props.onQuickCreate) return;
    setQuickTitle("");
    const initProps: Record<string, PropValue> =
      props.dateField === "completed_dates"
        ? { completed_dates: iso }
        : props.dateField !== "updated_at"
          ? { [props.dateField]: iso }
          : {};
    await props.onQuickCreate(t, Object.keys(initProps).length > 0 ? initProps : undefined);
  }

  return (
    <div ref={rootRef} class="heatmap-view">
      <div class="heatmap-head">
        <div class="heatmap-stats">
          <span>
            <strong>{data().totalEntries}</strong> {data().totalEntries === 1 ? "entry" : "entries"} in{" "}
            {year()}
          </span>
          <span>
            <strong>{data().activeDays}</strong> active {data().activeDays === 1 ? "day" : "days"}
          </span>
          <span>
            <strong>{data().longestStreak}d</strong> longest streak
          </span>
          <span>
            <strong>{data().avgPerWeek}</strong> / wk
          </span>
        </div>
        <div class="row" style="gap: 4px">
          <button
            type="button"
            class="ghost-tool"
            onClick={() => setYear(year() - 1)}
            title="Previous year"
            aria-label="Previous year"
          >
            ‹
          </button>
          <span style="font-size: 12px; font-weight: 600; min-width: 40px; text-align: center">
            {year()}
          </span>
          <button
            type="button"
            class="ghost-tool"
            onClick={() => setYear(year() + 1)}
            title="Next year"
            aria-label="Next year"
          >
            ›
          </button>
        </div>
      </div>

      <div class="heatmap-scroll">
        <div class="heatmap-grid-wrap">
          <div class="heatmap-day-axis" aria-hidden="true">
            <span />
            <span>Mon</span>
            <span />
            <span>Wed</span>
            <span />
            <span>Fri</span>
            <span />
          </div>
          <div class="heatmap-body-col">
            <div class="heatmap-months" style={{ "--weeks": String(data().weeks) }}>
              <For each={data().monthLabels}>
                {(ml) => (
                  <span style={{ "grid-column": String(ml.weekIndex + 1) }}>{ml.month}</span>
                )}
              </For>
            </div>
            <div class="heatmap-cells">
              <For each={data().cells}>
                {(cell) => {
                  const isSel = () => cell.inYear && selectedIso() === cell.iso;
                  const label = () =>
                    `${cell.iso}: ${cell.items.length} ${cell.items.length === 1 ? "entry" : "entries"}${
                      props.metric === "sum" && props.valueField ? ` (${props.valueField}: ${cell.value})` : ""
                    }`;
                  return (
                    <button
                      type="button"
                      disabled={!cell.inYear}
                      class={`hm-cell${cell.inYear ? ` lvl-${cell.level}` : " out"}${isSel() ? " selected" : ""}`}
                      title={cell.inYear ? label() : ""}
                      aria-label={cell.inYear ? label() : undefined}
                      onMouseEnter={() => {
                        if (cell.inYear) setHoverInfo(label());
                      }}
                      onClick={() => {
                        if (cell.inYear) setSelectedIso(cell.iso);
                      }}
                    />
                  );
                }}
              </For>
            </div>
          </div>
        </div>
      </div>

      <div class="heatmap-foot">
        <span class="muted" style="font-size: 11px">
          {hoverInfo() || `by ${props.dateField} · click any day to inspect`}
        </span>
        <span class="heatmap-legend muted">
          Less
          <span class="hm-cell lvl-0" />
          <span class="hm-cell lvl-1" />
          <span class="hm-cell lvl-2" />
          <span class="hm-cell lvl-3" />
          <span class="hm-cell lvl-4" />
          More
        </span>
      </div>

      <Show when={selectedCell()}>
        {(sc) => (
          <div class="heatmap-day-drawer">
            <div class="heatmap-day-head">
              <strong>{sc().iso}</strong>
              <span class="muted" style="font-size: 11.5px">
                {sc().items.length} {sc().items.length === 1 ? "item" : "items"}
              </span>
            </div>
            <Show
              when={sc().items.length > 0}
              fallback={<div class="muted" style="font-size: 12px">No items on this day.</div>}
            >
              <div class="heatmap-day-list">
                <For each={sc().items}>
                  {(n) => (
                    <button
                      type="button"
                      class="heatmap-day-item"
                      onClick={() => props.onOpenNode(n)}
                    >
                      <span>{n.title || "Untitled"}</span>
                      <Show when={props.visibleCols.length > 0 && props.renderPropBadge}>
                        <span class="row" style="gap: 4px">
                          <For each={props.visibleCols.slice(0, 2)}>
                            {(col) => props.renderPropBadge!(n, col)}
                          </For>
                        </span>
                      </Show>
                    </button>
                  )}
                </For>
              </div>
            </Show>
            <Show when={props.onQuickCreate && props.dateField !== "updated_at"}>
              <form
                class="inline-quick-add"
                style="margin-top: 6px"
                onSubmit={(e) => void submitDayQuickAdd(e, sc().iso)}
              >
                <span class="muted">+</span>
                <input
                  value={quickTitle()}
                  onInput={(e) => setQuickTitle(e.currentTarget.value)}
                  placeholder={`Add ${props.addLabel || "item"} on ${sc().iso}…`}
                />
              </form>
            </Show>
          </div>
        )}
      </Show>
    </div>
  );
}
