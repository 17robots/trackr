import "./styles/03-tracker.css";
import { createEffect, createMemo, createSignal, For, onSettled, Show, type Element as SolidElement } from "solid-js";
import type { PropValue, TrackrNode } from "./api";
import { leaveCollectionEdge } from "./collection/viewKeys";
import { isTypingTarget } from "./shortcuts";
import { addDays, isoDate } from "./dates";

export interface TrackerViewProps {
  /** Changes when keyboard focus leaves the collection; the view drops its cursor. */
  resetTick?: number;
  /** j past the last row / k past the first leaves the collection, as in tables. */
  onExitUp?: () => void;
  onExitDown?: () => void;
  nodes: TrackrNode[];
  visibleCols?: string[];
  renderPropCell?: (node: TrackrNode, col: string) => SolidElement;
  addLabel?: string;
  keyboardActive?: boolean;
  quickAddOpen?: boolean;
  onCloseQuickAdd?: () => void;
  onSetQuickAddInputRef?: (el: HTMLInputElement | undefined) => void;
  onOpenNode: (node: TrackrNode) => void;
  onQuickPropChange?: (node: TrackrNode, key: string, val: PropValue) => void;
  onQuickCreate?: (title: string, initialProps?: Record<string, PropValue>) => Promise<void>;
  onDeleteNode?: (node: TrackrNode) => void;
}

const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function parseCompletedDates(node: TrackrNode): Set<string> {
  const raw = node.props.completed_dates;
  const out = new Set<string>();
  if (typeof raw !== "string" || !raw.trim()) return out;
  for (const part of raw.split(",")) {
    const clean = part.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) out.add(clean);
  }
  return out;
}

function computeStreak(dates: Set<string>, today: Date): number {
  let cursor = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  // If not checked off yet today, start counting from yesterday so active streaks stay visible!
  if (!dates.has(isoDate(cursor))) {
    cursor = addDays(cursor, -1);
  }
  let streak = 0;
  while (dates.has(isoDate(cursor))) {
    streak++;
    cursor = addDays(cursor, -1);
    if (streak > 3650) break;
  }
  return streak;
}

export function TrackerView(props: TrackerViewProps) {
  const [weekOffset, setWeekOffset] = createSignal(0);
  const [quickTitle, setQuickTitle] = createSignal("");
  const [focusedRowIdx, setFocusedRowIdx] = createSignal<number>(-1);

  // Hand j/k past the ends to the page around the collection, as tables do.
  function leaveCollection(dir: 1 | -1): boolean {
    return leaveCollectionEdge(dir, props.onExitUp, props.onExitDown, () => setFocusedRowIdx(-1));
  }

  // Escape out of the collection drops this view's cursor, as tables drop their row.
  createEffect(
    () => props.resetTick ?? 0,
    (tick, prev) => {
      if (prev === undefined || tick === prev) return;
      setFocusedRowIdx(-1);
    },
  );
  const [focusedColIdx, setFocusedColIdx] = createSignal<number>(7); // 0 = Item title, 1..7 = days (7 = today/rightmost)
  let trackerRootEl: HTMLDivElement | undefined;

  function handleTrackerKey(e: KeyboardEvent) {
    const activeInWrap = Boolean(
      trackerRootEl?.closest(".base-wrap")?.contains(document.activeElement),
    );
    if (!props.keyboardActive && !activeInWrap) return;
    if (isTypingTarget(e.target)) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.altKey) return;
    if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;

    const curRow = focusedRowIdx();
    const curCol = focusedColIdx();

    if (mod && e.key === "Enter" && !e.shiftKey) {
      if (curRow >= 0 && curRow < props.nodes.length) {
        e.preventDefault();
        e.stopPropagation();
        props.onOpenNode(props.nodes[curRow]);
      }
      return;
    }
    if (mod) return;

    const low = e.key.toLowerCase();

    if (e.key === "ArrowDown" || low === "j") {
      e.preventDefault();
      e.stopPropagation();
      if ((props.nodes.length === 0 || curRow >= props.nodes.length - 1) && leaveCollection(1)) return;
      if (props.nodes.length === 0) return;
      setFocusedRowIdx(curRow < 0 ? 0 : Math.min(curRow + 1, props.nodes.length - 1));
      return;
    }
    if (e.key === "ArrowUp" || low === "k") {
      e.preventDefault();
      e.stopPropagation();
      if ((props.nodes.length === 0 || curRow <= 0) && leaveCollection(-1)) return;
      if (props.nodes.length === 0) return;
      setFocusedRowIdx(curRow <= 0 ? 0 : curRow - 1);
      return;
    }
    if (props.nodes.length === 0) return;
    if (e.key === "ArrowLeft" || low === "h") {
      e.preventDefault();
      e.stopPropagation();
      if (curRow < 0) setFocusedRowIdx(0);
      if (curCol > 0) {
        setFocusedColIdx(curCol - 1);
      } else {
        setWeekOffset(weekOffset() - 1);
        setFocusedColIdx(7);
      }
      return;
    }
    if (e.key === "ArrowRight" || low === "l") {
      e.preventDefault();
      e.stopPropagation();
      if (curRow < 0) setFocusedRowIdx(0);
      if (curCol < 7) {
        setFocusedColIdx(curCol + 1);
      } else if (weekOffset() < 0) {
        setWeekOffset(Math.min(0, weekOffset() + 1));
        setFocusedColIdx(1);
      }
      return;
    }
    if (e.key === "Escape" && curRow >= 0) {
      setFocusedRowIdx(-1);
      return;
    }
    if (curRow < 0 || curRow >= props.nodes.length) return;
    const node = props.nodes[curRow];
    if ((e.key === " " || e.key === "Enter") && !e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      if (curCol === 0) {
        props.onOpenNode(node);
      } else {
        const d = days()[curCol - 1];
        if (d) toggleDate(node, d.iso);
      }
    } else if (e.key === "Delete" && props.onDeleteNode) {
      e.preventDefault();
      e.stopPropagation();
      props.onDeleteNode(node);
      setFocusedRowIdx(Math.min(curRow, Math.max(0, props.nodes.length - 2)));
    }
  }
  onSettled(() => {
    window.addEventListener("keydown", handleTrackerKey);
    return () => window.removeEventListener("keydown", handleTrackerKey);
  });

  const today = createMemo(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  });
  const todayIso = createMemo(() => isoDate(today()));

  const days = createMemo(() => {
    const end = addDays(today(), weekOffset() * 7);
    const tIso = todayIso();
    const out: { iso: string; weekday: string; dayNum: number; isToday: boolean }[] = [];
    for (let i = -6; i <= 0; i++) {
      const d = addDays(end, i);
      const iso = isoDate(d);
      out.push({
        iso,
        weekday: WEEKDAY_SHORT[d.getDay()],
        dayNum: d.getDate(),
        isToday: iso === tIso,
      });
    }
    return out;
  });

  function toggleDate(node: TrackrNode, iso: string) {
    if (!props.onQuickPropChange) return;
    const set = parseCompletedDates(node);
    if (set.has(iso)) set.delete(iso);
    else set.add(iso);
    const serialized = Array.from(set).sort().join(",");
    props.onQuickPropChange(node, "completed_dates", serialized);
  }

  async function submitQuick(ev: SubmitEvent) {
    ev.preventDefault();
    const t = quickTitle().trim();
    if (!t || !props.onQuickCreate) return;
    const input = ev.currentTarget instanceof HTMLFormElement ? ev.currentTarget.querySelector("input") : null;
    setQuickTitle("");
    await props.onQuickCreate(t);
    const restore = () => {
      if (document.querySelector(".modal-backdrop, .peek-backdrop")) return;
      if (input instanceof HTMLInputElement && input.isConnected) {
        input.focus({ preventScroll: true });
      } else {
        const wrap = trackerRootEl?.closest(".base-wrap");
        if (wrap instanceof HTMLElement) wrap.focus({ preventScroll: true });
      }
    };
    queueMicrotask(restore);
    requestAnimationFrame(() => {
      const wrap = trackerRootEl?.closest(".base-wrap");
      if (wrap && !wrap.contains(document.activeElement)) restore();
    });
  }

  const rangeLabel = () => {
    const list = days();
    if (list.length === 0) return "";
    return `${list[0].iso.slice(5)} → ${list[list.length - 1].iso.slice(5)}`;
  };

  const todaySummary = createMemo(() => {
    const total = props.nodes.length;
    if (total === 0) return null;
    const tIso = todayIso();
    let done = 0;
    for (const n of props.nodes) {
      if (parseCompletedDates(n).has(tIso)) done++;
    }
    return done > 0 ? { done, total } : null;
  });

  return (
    <div ref={trackerRootEl} class="tracker-view">
      <div class="tracker-bar">
        <div class="tracker-bar-nav">
          <button
            type="button"
            class="ghost-tool"
            aria-label="Previous 7 days"
            title="Previous 7 days"
            onClick={() => setWeekOffset(weekOffset() - 1)}
          >
            ←
          </button>
          <button
            type="button"
            class="ghost-tool"
            onClick={() => setWeekOffset(0)}
          >
            Last 7 Days
          </button>
          <button
            type="button"
            class="ghost-tool"
            aria-label="Next 7 days"
            title="Next 7 days"
            disabled={weekOffset() >= 0}
            onClick={() => setWeekOffset(Math.min(0, weekOffset() + 1))}
          >
            →
          </button>
          <span class="tracker-range-label">
            {rangeLabel()}
          </span>
        </div>
        <Show when={todaySummary()}>
          {(s) => (
            <span class="tracker-today-summary">
              {s().done}/{s().total} today
            </span>
          )}
        </Show>
      </div>

      <div class="table-wrap">
        <table class="data-table tracker-table">
          <thead>
            <tr>
              <th>Page</th>
              <Show when={props.renderPropCell}>
                <For each={props.visibleCols ?? []}>
                  {(col) => <th class="tracker-prop-th">{col}</th>}
                </For>
              </Show>
              <For each={days()}>
                {(d) => (
                  <th class={d.isToday ? "tracker-day-th today" : "tracker-day-th"}>
                    <div class="tracker-day-wk">{d.weekday}</div>
                    <div class="tracker-day-num">{d.dayNum}</div>
                  </th>
                )}
              </For>
              <th class="tracker-stat-th">Streak</th>
              <th class="tracker-stat-th">7d</th>
            </tr>
          </thead>
          <tbody>
            <For each={props.nodes}>
              {(node, rIdx) => {
                const doneSet = createMemo(() => parseCompletedDates(node));
                const doneToday = createMemo(() => doneSet().has(todayIso()));
                const streak = createMemo(() => computeStreak(doneSet(), today()));
                const weekHits = createMemo(() => days().filter((d) => doneSet().has(d.iso)).length);
                const weekPct = createMemo(() => Math.round((weekHits() / 7) * 100));
                const icon = () =>
                  typeof node.props.icon === "string" && node.props.icon.trim()
                    ? node.props.icon.trim()
                    : "";
                const isRowFocused = () => focusedRowIdx() === rIdx();

                return (
                  <tr class={isRowFocused() ? "row-focused" : undefined}>
                    <td
                      class={
                        isRowFocused() && focusedColIdx() === 0
                          ? "tracker-name-cell cell-focused"
                          : "tracker-name-cell"
                      }
                      onClick={() => {
                        setFocusedRowIdx(rIdx());
                        setFocusedColIdx(0);
                      }}
                    >
                      <div class="tracker-name-inner">
                        <button
                          type="button"
                          class={doneToday() ? "tracker-today-btn done" : "tracker-today-btn"}
                          title={doneToday() ? "Completed today — click to undo" : "Check off for today"}
                          aria-label={doneToday() ? `Uncheck ${node.title} for today` : `Check off ${node.title} for today`}
                          aria-pressed={doneToday() ? "true" : "false"}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleDate(node, todayIso());
                          }}
                        >
                          <Show when={doneToday()}>
                            <svg width="10" height="10" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                              <path d="M2.5 6.3 5 8.8 9.7 3.4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                            </svg>
                          </Show>
                        </button>
                        <button
                          type="button"
                          class="tracker-title-btn"
                          onClick={() => props.onOpenNode(node)}
                        >
                          <Show when={icon()}>
                            <span class="tracker-title-icon">{icon()}</span>
                          </Show>
                          <span class="tracker-title-text">{node.title}</span>
                        </button>
                        <Show when={props.onDeleteNode}>
                          <button
                            type="button"
                            class="inline-rename-btn danger-hover tracker-delete-btn"
                            title="Delete page"
                            aria-label={`Delete ${node.title}`}
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onDeleteNode?.(node);
                            }}
                          >
                            ×
                          </button>
                        </Show>
                      </div>
                    </td>

                    <Show when={props.renderPropCell}>
                      <For each={props.visibleCols ?? []}>
                        {(col) => (
                          <td class="tracker-prop-td">
                            {props.renderPropCell!(node, col)}
                          </td>
                        )}
                      </For>
                    </Show>

                    <For each={days()}>
                      {(d, dIdx) => {
                        const checked = () => doneSet().has(d.iso);
                        const isCellFocused = () =>
                          isRowFocused() && focusedColIdx() === dIdx() + 1;
                        return (
                          <td
                            class={[
                              "tracker-cell",
                              d.isToday ? "today" : "",
                              isCellFocused() ? "cell-focused" : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                          >
                            <button
                              type="button"
                              class={checked() ? "tracker-dot checked" : "tracker-dot"}
                              title={`${node.title} · ${d.iso}`}
                              aria-pressed={checked() ? "true" : "false"}
                              onClick={() => {
                                setFocusedRowIdx(rIdx());
                                setFocusedColIdx(dIdx() + 1);
                                toggleDate(node, d.iso);
                              }}
                            >
                              <Show when={checked()}>
                                <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                                  <path d="M2.4 6.3 5 8.9 9.8 3.3" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                                </svg>
                              </Show>
                            </button>
                          </td>
                        );
                      }}
                    </For>

                    <td class="tracker-stat-td">
                      <Show when={streak() > 0}>
                        <span class="tracker-streak-pill">{streak()}d</span>
                      </Show>
                    </td>

                    <td class="tracker-stat-td">
                      <div class={weekHits() === 0 ? "tracker-progress is-empty" : weekHits() === 7 ? "tracker-progress is-full" : "tracker-progress"}>
                        <span class="tracker-bar-track">
                          <span class="tracker-bar-fill" style={{ width: `${weekPct()}%` }} />
                        </span>
                        <span class="tracker-pct">{weekHits()}/7</span>
                      </div>
                    </td>
                  </tr>
                );
              }}
            </For>

            <Show when={props.nodes.length === 0 && !(props.onQuickCreate && props.quickAddOpen)}>
              <tr>
                <td
                  colspan={10 + (props.renderPropCell ? (props.visibleCols?.length ?? 0) : 0)}
                  class="base-empty"
                >
                  No tracked pages yet.
                </td>
              </tr>
            </Show>

            <Show when={props.onQuickCreate && props.quickAddOpen}>
              <tr class="table-quick-add-row">
                <td colspan={10 + (props.renderPropCell ? (props.visibleCols?.length ?? 0) : 0)}>
                  <form class="inline-quick-add" onSubmit={(e) => void submitQuick(e)}>
                    <span class="muted">+</span>
                    <input
                      ref={(el) => props.onSetQuickAddInputRef?.(el)}
                      value={quickTitle()}
                      onInput={(e) => setQuickTitle(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") {
                          e.preventDefault();
                          e.stopPropagation();
                          setQuickTitle("");
                          props.onCloseQuickAdd?.();
                          e.currentTarget.blur();
                          const wrap = trackerRootEl?.closest(".base-wrap");
                          if (wrap instanceof HTMLElement) wrap.focus({ preventScroll: true });
                        } else if (e.key === "ArrowUp" && !e.currentTarget.value) {
                          e.preventDefault();
                          e.stopPropagation();
                          props.onCloseQuickAdd?.();
                          e.currentTarget.blur();
                          if (props.nodes.length > 0) setFocusedRowIdx(props.nodes.length - 1);
                          const wrap = trackerRootEl?.closest(".base-wrap");
                          if (wrap instanceof HTMLElement) wrap.focus({ preventScroll: true });
                        }
                      }}
                      placeholder={`New ${props.addLabel || "tracked page"}... (Enter to add · Esc to exit)`}
                    />
                  </form>
                </td>
              </tr>
            </Show>
          </tbody>
        </table>
      </div>
    </div>
  );
}
