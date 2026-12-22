import { createMemo, createSignal, For, Show } from "solid-js";
import {
  formatDateRangeValue,
  parseDateRange,
  type PropValue,
  type TrackrNode,
} from "./api";
import { triggerHaptic } from "./app/nativeBridge";
import { extractNodeTime, formatMinutesLabel } from "./calendarIcal";
import { buildDailyAgendaEntries, isAgendaNodeDone } from "./dailyAgenda";
import { diffIsoDays, quickDeferTargets, shiftIsoDay, todayIso } from "./dates";

export { buildDailyAgendaEntries };

export interface DailyDueStripProps {
  /** The YYYY-MM-DD date of the Daily Note being viewed. */
  dateIso?: string;
  /** All active workspace nodes (used to compute scheduled & overdue items for dateIso). */
  allNodes?: TrackrNode[];
  /** Legacy fallback list of pre-filtered due nodes. */
  nodes: TrackrNode[];
  onOpenNode: (node: TrackrNode) => void;
  onQuickPropChange: (node: TrackrNode, key: string, value: PropValue) => void;
}

export function DailyDueStrip(props: DailyDueStripProps) {
  const [collapsed, setCollapsed] = createSignal(false);
  const targetDate = () => props.dateIso || todayIso();
  const entries = createMemo(() => {
    if (props.allNodes && props.allNodes.length > 0) {
      return buildDailyAgendaEntries(props.allNodes, targetDate());
    }
    return props.nodes.map((n) => {
      const tm = extractNodeTime(n);
      return {
        node: n,
        timeLabel: tm.startMin !== null ? formatMinutesLabel(tm.startMin) : "",
        sortMin: tm.startMin ?? 1440,
        location: String(n.props.Location ?? n.props.location ?? "").trim(),
        overdue: false,
        recurring: false,
        dateVal: targetDate(),
      };
    });
  });

  return (
    <Show when={entries().length > 0}>
      <div class="daily-due-strip">
        <button
          type="button"
          class="daily-due-head daily-due-head-btn"
          onClick={() => setCollapsed(!collapsed())}
        >
          <span>◷ {targetDate() === todayIso() ? "Today's Agenda" : `Agenda · ${targetDate()}`}</span>
          <span class="pill">{entries().length}</span>
          <span class="muted" style="margin-left: auto; font-size: 11px">
            {collapsed() ? "▸" : "▾"}
          </span>
        </button>
        <Show when={!collapsed()}>
          <div class="daily-due-list">
            <For each={entries()}>
              {(entry) => {
                const dueItem = entry.node;
                const isDone = () => isAgendaNodeDone(dueItem);
                const toggleDone = (checked: boolean) => {
                  if ("done" in dueItem.props) {
                    props.onQuickPropChange(dueItem, "done", checked);
                  } else if ("Done" in dueItem.props) {
                    props.onQuickPropChange(dueItem, "Done", checked);
                  } else if ("Status" in dueItem.props) {
                    props.onQuickPropChange(dueItem, "Status", checked ? "Done" : "Todo");
                  } else {
                    props.onQuickPropChange(dueItem, "status", checked ? "done" : "todo");
                  }
                };
                const deferItemTo = (nextIso: string) => {
                  const dateKey =
                    Object.keys(dueItem.props).find((k) =>
                      /^(due|due_date|date|deadline|scheduled|start|start_date)$/i.test(k) &&
                      Boolean(parseDateRange(dueItem.props[k])),
                    ) ??
                    ("Date" in dueItem.props ? "Date" : "due" in dueItem.props ? "due" : "date");
                  const parsed = parseDateRange(dueItem.props[dateKey]);
                  if (parsed?.end) {
                    const delta = diffIsoDays(nextIso, parsed.start);
                    const nextEnd = shiftIsoDay(parsed.end, delta).iso;
                    props.onQuickPropChange(
                      dueItem,
                      dateKey,
                      formatDateRangeValue(nextIso, nextEnd, parsed.startTime, parsed.endTime),
                    );
                  } else {
                    props.onQuickPropChange(
                      dueItem,
                      dateKey,
                      formatDateRangeValue(nextIso, "", parsed?.startTime),
                    );
                  }
                };
                const deferOpts = quickDeferTargets(todayIso());
                let touchStartX = 0;
                let touchStartY = 0;
                let swipeOffset = 0;
                return (
                  <div
                    class={isDone() ? "daily-due-row done" : "daily-due-row"}
                    onTouchStart={(e) => {
                      const t = e.touches[0];
                      if (!t) return;
                      touchStartX = t.clientX;
                      touchStartY = t.clientY;
                      swipeOffset = 0;
                    }}
                    onTouchMove={(e) => {
                      const t = e.touches[0];
                      if (!t) return;
                      const dx = t.clientX - touchStartX;
                      const dy = t.clientY - touchStartY;
                      if (dx > 12 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                        swipeOffset = Math.min(84, dx);
                        e.currentTarget.style.transform = `translateX(${swipeOffset}px)`;
                      }
                    }}
                    onTouchEnd={(e) => {
                      e.currentTarget.style.transform = "";
                      if (swipeOffset >= 56) {
                        triggerHaptic("light");
                        toggleDone(!isDone());
                      }
                      swipeOffset = 0;
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={isDone()}
                      onChange={(e) => toggleDone(e.currentTarget.checked)}
                    />
                    <Show when={entry.timeLabel}>
                      <span class="pill daily-time-pill">{entry.timeLabel}</span>
                    </Show>
                    <button
                      type="button"
                      class="daily-due-title"
                      onClick={() => props.onOpenNode(dueItem)}
                    >
                      {dueItem.title}
                    </button>
                    <Show when={entry.location}>
                      <span class="muted" style="font-size: 11.5px; white-space: nowrap">
                        {entry.location}
                      </span>
                    </Show>
                    <Show when={entry.recurring}>
                      <span class="pill" title="Recurring item" style="font-size: 10.5px">
                        ↻
                      </span>
                    </Show>
                    <Show when={entry.overdue}>
                      <span class="pill daily-overdue-pill">Overdue · {entry.dateVal}</span>
                    </Show>
                    <Show when={dueItem.props.priority ?? dueItem.props.Priority}>
                      {(pr) => <span class="pill">{String(pr())}</span>}
                    </Show>
                    <Show when={!isDone() && !entry.recurring}>
                      <span class="daily-defer-actions" onClick={(e) => e.stopPropagation()}>
                        <For each={deferOpts}>
                          {(opt) => (
                            <button
                              type="button"
                              class="daily-defer-btn"
                              title={`Defer to ${opt.label} (${opt.iso})`}
                              onClick={() => deferItemTo(opt.iso)}
                            >
                              → {opt.shortLabel}
                            </button>
                          )}
                        </For>
                      </span>
                    </Show>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
}
