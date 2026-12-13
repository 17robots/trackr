import { createMemo, createSignal, For, Show } from "solid-js";
import type { PropValue, TrackrNode } from "./api";
import { extractNodeTime, formatMinutesLabel } from "./calendarIcal";
import { buildDailyAgendaEntries, isAgendaNodeDone } from "./dailyAgenda";
import { todayIso } from "./dates";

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
                return (
                  <div class={isDone() ? "daily-due-row done" : "daily-due-row"}>
                    <input
                      type="checkbox"
                      checked={isDone()}
                      onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        if ("done" in dueItem.props) {
                          props.onQuickPropChange(dueItem, "done", checked);
                        } else if ("Done" in dueItem.props) {
                          props.onQuickPropChange(dueItem, "Done", checked);
                        } else if ("Status" in dueItem.props) {
                          props.onQuickPropChange(dueItem, "Status", checked ? "Done" : "Todo");
                        } else {
                          props.onQuickPropChange(dueItem, "status", checked ? "done" : "todo");
                        }
                      }}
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
                    <Show when={entry.overdue}>
                      <span class="pill daily-overdue-pill">Overdue · {entry.dateVal}</span>
                    </Show>
                    <Show when={dueItem.props.priority ?? dueItem.props.Priority}>
                      {(pr) => <span class="pill">{String(pr())}</span>}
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
