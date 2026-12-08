import { For, Show } from "solid-js";
import type { PropValue, TrackrNode } from "./api";

export interface DailyDueStripProps {
  nodes: TrackrNode[];
  onOpenNode: (node: TrackrNode) => void;
  onQuickPropChange: (node: TrackrNode, key: string, value: PropValue) => void;
}

export function DailyDueStrip(props: DailyDueStripProps) {
  return (
    <div class="daily-due-strip">
      <div class="daily-due-head">
        <span>◷ Due Today</span>
        <span class="pill">{props.nodes.length}</span>
      </div>
      <div class="daily-due-list">
        <For each={props.nodes}>
          {(dueItem) => {
            const isDone = () =>
              dueItem.props.done === true ||
              String(dueItem.props.status ?? "").toLowerCase() === "done";
            return (
              <div class={isDone() ? "daily-due-row done" : "daily-due-row"}>
                <input
                  type="checkbox"
                  checked={isDone()}
                  onChange={(e) => {
                    const checked = e.currentTarget.checked;
                    if ("done" in dueItem.props) {
                      props.onQuickPropChange(dueItem, "done", checked);
                    } else {
                      props.onQuickPropChange(
                        dueItem,
                        "status",
                        checked ? "done" : "todo",
                      );
                    }
                  }}
                />
                <button
                  type="button"
                  class="daily-due-title"
                  onClick={() => props.onOpenNode(dueItem)}
                >
                  {dueItem.title}
                </button>
                <Show when={dueItem.props.priority}>
                  {(pr) => <span class="pill">{String(pr())}</span>}
                </Show>
              </div>
            );
          }}
        </For>
      </div>
    </div>
  );
}
