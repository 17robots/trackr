import { For, Show } from "solid-js";
import type { TrackrNode } from "../api";
import type { Automation } from "../automations/model";
import { IconPlay } from "../Icons";
import { rowActionNeedsIcon } from "./rowActions";

export function RowActionsStrip(props: {
  actions: Automation[];
  node: TrackrNode;
  class?: string;
  onRun?: (action: Automation, node: TrackrNode) => void;
}) {
  return (
    <Show when={props.actions.length > 0}>
      <div
        class={props.class ? `row-actions-strip ${props.class}` : "row-actions-strip"}
        onClick={(e) => e.stopPropagation()}
      >
        <For each={props.actions}>
          {(a) => (
            <button
              type="button"
              class="row-action-btn"
              title={a.description || `Run “${a.name}” on ${props.node.title}`}
              onClick={(e) => {
                e.stopPropagation();
                props.onRun?.(a, props.node);
              }}
            >
              <Show when={rowActionNeedsIcon(a.name)}>
                <span class="row-action-glyph"><IconPlay size={10} /></span>
              </Show>
              <span>{a.name}</span>
            </button>
          )}
        </For>
      </div>
    </Show>
  );
}
