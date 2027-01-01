import { For, Show } from "solid-js";
import type { PageBlock, TrackrNode } from "../api";

export function toggleInList<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
}

export function CustomSourcePicker(props: {
  collections: { block: PageBlock; containerTitle: string; title: string }[];
  sourcePages: TrackrNode[];
  selectedCollections: number[];
  selectedContainers: number[];
  includeSubtrees: boolean;
  onToggleCollection: (id: number) => void;
  onToggleContainer: (id: number) => void;
  onChangeIncludeSubtrees: (checked: boolean) => void;
  collectionsLabel: string;
  collectionsHint?: string;
  pagesLabel: string;
  pagesHint?: string;
  subtreesLabel?: string;
}) {
  return (
    <div class="sources-box">
      <Show when={props.collections.length > 0}>
        <div class="field">
          <label>
            <span>{props.collectionsLabel}</span>
            <Show when={props.collectionsHint}>
              <span>{props.collectionsHint}</span>
            </Show>
          </label>
          <div class="source-chip-list">
            <For each={props.collections}>
              {(col) => (
                <button
                  type="button"
                  class={
                    props.selectedCollections.includes(col.block.id)
                      ? "source-toggle active"
                      : "source-toggle"
                  }
                  onClick={() => props.onToggleCollection(col.block.id)}
                >
                  <span>{props.selectedCollections.includes(col.block.id) ? "✓" : "+"}</span>
                  <span>{col.containerTitle} › {col.title}</span>
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>

      <div class="field">
        <label>
          <span>{props.pagesLabel}</span>
          <Show when={props.pagesHint}>
            <span>{props.pagesHint}</span>
          </Show>
        </label>
        <div class="source-chip-list">
          <For each={props.sourcePages}>
            {(c) => (
              <button
                type="button"
                class={
                  props.selectedContainers.includes(c.id) ? "source-toggle active" : "source-toggle"
                }
                onClick={() => props.onToggleContainer(c.id)}
              >
                <span>{props.selectedContainers.includes(c.id) ? "✓" : "+"}</span>
                <span>▣ {c.title}</span>
              </button>
            )}
          </For>
        </div>
        <Show when={props.selectedContainers.length > 0}>
          <label class="popover-check-row" style="padding: 4px 2px">
            <input
              type="checkbox"
              checked={props.includeSubtrees}
              onChange={(e) => props.onChangeIncludeSubtrees(e.currentTarget.checked)}
            />
            <span>{props.subtreesLabel ?? "Also include nested pages"}</span>
          </label>
        </Show>
      </div>
    </div>
  );
}
