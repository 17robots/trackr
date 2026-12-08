import { createSignal, For, Show } from "solid-js";
import type { TrackrNode } from "./api";

export interface UnfiledTrayProps {
  items: TrackrNode[];
  onOpenNode: (node: TrackrNode) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenQuickCapture?: () => void;
  onMoveToCollection?: (node: TrackrNode) => void;
  onDeleteNode?: (node: TrackrNode) => void;
}

export function UnfiledTray(props: UnfiledTrayProps) {
  const [collapsed, setCollapsed] = createSignal(false);

  return (
    <Show when={props.items.length > 0}>
      <div class="unfiled-tray">
        <div class="unfiled-tray-head">
          <button
            type="button"
            class="unfiled-tray-toggle"
            onClick={() => setCollapsed(!collapsed())}
          >
            <span class="unfiled-chev">{collapsed() ? "▸" : "▾"}</span>
            <span>◇ Unfiled</span>
            <span class="unfiled-count">{props.items.length}</span>
          </button>
          <div class="row" style="gap: 4px">
            <Show when={props.onOpenQuickCapture}>
              <button
                type="button"
                class="ghost-tool"
                style="font-size: 11.5px; padding: 2px 7px"
                title="Rapid New / Quick Capture (⌘J)"
                onClick={() => props.onOpenQuickCapture?.()}
              >
                + Rapid New
              </button>
            </Show>
          </div>
        </div>
        <Show when={!collapsed()}>
          <div class="unfiled-list">
            <For each={props.items}>
              {(item) => {
                const due = () => (typeof item.props.due === "string" ? item.props.due : "");
                const prio = () =>
                  typeof item.props.priority === "string" ? item.props.priority : "";
                const tags = () => (typeof item.props.tags === "string" ? item.props.tags : "");
                return (
                  <div class="unfiled-row">
                    <button
                      type="button"
                      class="unfiled-row-main"
                      onClick={(e) => {
                        if ((e.metaKey || e.ctrlKey) && props.onOpenNodeNewTab) {
                          props.onOpenNodeNewTab(item);
                        } else {
                          props.onOpenNode(item);
                        }
                      }}
                    >
                      <span class="unfiled-row-icon">{item.body_md.trim() ? "¶" : "•"}</span>
                      <span class="unfiled-row-title">{item.title}</span>
                      <Show when={prio()}>
                        {(p) => (
                          <span
                            class={`npill npill-${p() === "high" ? "red" : p() === "medium" ? "yellow" : "green"}`}
                          >
                            {p()}
                          </span>
                        )}
                      </Show>
                      <Show when={due()}>
                        {(d) => <span class="subtle-tag">◷ {d()}</span>}
                      </Show>
                      <Show when={tags()}>
                        {(t) => <span class="subtle-tag">#{t()}</span>}
                      </Show>
                    </button>
                    <div class="unfiled-row-actions">
                      <Show when={props.onMoveToCollection}>
                        <button
                          type="button"
                          class="btn compact"
                          title="Move or assign to a Collection / Base (Alt+M)"
                          onClick={() => props.onMoveToCollection?.(item)}
                        >
                          ⊞ File…
                        </button>
                      </Show>
                      <Show when={props.onDeleteNode}>
                        <button
                          type="button"
                          class="icon-btn danger-hover"
                          title="Move to Trash"
                          onClick={() => props.onDeleteNode?.(item)}
                        >
                          ×
                        </button>
                      </Show>
                    </div>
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
