import { createSignal, For, Show } from "solid-js";
import type { TrackrNode } from "../api";

export interface TrashModalProps {
  trashedNodes: TrackrNode[];
  orphanedNodes: TrackrNode[];
  allNodes: TrackrNode[];
  nodeIconOf: (n: TrackrNode, fallback: string) => string;
  onClose: () => void;
  onEmptyTrash: () => void;
  onRestoreNode: (n: TrackrNode) => void;
  onPermanentlyDeleteNode: (n: TrackrNode) => void;
  onPermanentlyDeleteOrphans: (list: TrackrNode[]) => void;
}

export function TrashModal(props: TrashModalProps) {
  const [query, setQuery] = createSignal("");

  const q = () => query().trim().toLowerCase();
  const filteredTrash = () =>
    props.trashedNodes.filter(
      (n) => !q() || n.title.toLowerCase().includes(q()) || n.kind.includes(q()),
    );
  const filteredOrphans = () =>
    props.orphanedNodes.filter(
      (n) => !q() || n.title.toLowerCase().includes(q()) || n.kind.includes(q()),
    );

  return (
    <div class="modal-backdrop" onClick={props.onClose}>
      <div class="modal" style="max-width: 540px" onClick={(e) => e.stopPropagation()}>
        <div class="modal-head">
          <div>
            <h3>Trash</h3>
            <div class="muted" style="margin-top: 2px; font-size: 12px">
              Deleted pages stay here until restored or permanently deleted.
            </div>
          </div>
          <button type="button" class="icon-btn" onClick={props.onClose}>
            ×
          </button>
        </div>

        <div style="margin-bottom: 10px; display: flex; gap: 8px; align-items: center">
          <input
            type="search"
            name="search"
            class="input compact"
            style="flex: 1"
            autofocus
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            placeholder="Filter Trash..."
          />
          <Show when={props.trashedNodes.length > 0}>
            <button
              type="button"
              class="btn compact danger"
              onClick={props.onEmptyTrash}
            >
              Empty Trash ({props.trashedNodes.length})
            </button>
          </Show>
        </div>

        <div class="trash-list">
          <Show
            when={filteredTrash().length > 0}
            fallback={
              <div class="muted" style="padding: 14px 4px; text-align: center; font-size: 12.5px">
                {props.trashedNodes.length === 0 ? "Trash is empty." : "No matching pages in Trash."}
              </div>
            }
          >
            <For each={filteredTrash()}>
              {(item) => {
                const parentName = () =>
                  item.parent_id !== null
                    ? (props.allNodes.find((x) => x.id === item.parent_id)?.title ?? "")
                    : "";
                return (
                  <div class="trash-row">
                    <span class="ws-tab-icon">
                      {props.nodeIconOf(item, "✦")}
                    </span>
                    <div class="trash-row-main">
                      <span class="trash-row-title">{item.title}</span>
                      <span class="muted" style="font-size: 11px">
                        {parentName() || "Workspace"}
                      </span>
                    </div>
                    <div class="row" style="gap: 4px; flex-shrink: 0">
                      <button
                        type="button"
                        class="btn compact"
                        title="Restore page"
                        onClick={() => props.onRestoreNode(item)}
                      >
                        Restore
                      </button>
                      <button
                        type="button"
                        class="icon-btn danger-hover"
                        title="Delete permanently"
                        onClick={() => props.onPermanentlyDeleteNode(item)}
                      >
                        ×
                      </button>
                    </div>
                  </div>
                );
              }}
            </For>
          </Show>

          <Show when={filteredOrphans().length > 0}>
            <div class="popover-divider" style="margin: 10px 0" />
            <div class="popover-label" style="display: flex; justify-content: space-between; align-items: center; gap: 8px">
              <span>Previously Deleted / Unlinked ({filteredOrphans().length})</span>
              <button
                type="button"
                class="link-btn"
                style="font-size: 11px; color: var(--danger, #e05d5d)"
                onClick={() => props.onPermanentlyDeleteOrphans(filteredOrphans())}
              >
                Delete all permanently
              </button>
            </div>
            <For each={filteredOrphans()}>
              {(item) => (
                <div class="trash-row">
                  <span class="ws-tab-icon">
                    {props.nodeIconOf(item, "✦")}
                  </span>
                  <div class="trash-row-main">
                    <span class="trash-row-title">{item.title}</span>
                    <span class="muted" style="font-size: 11px">
                      unlinked page
                    </span>
                  </div>
                  <div class="row" style="gap: 4px; flex-shrink: 0">
                    <button
                      type="button"
                      class="icon-btn danger-hover"
                      title="Delete permanently"
                      onClick={() => props.onPermanentlyDeleteNode(item)}
                    >
                      ×
                    </button>
                  </div>
                </div>
              )}
            </For>
          </Show>
        </div>
      </div>
    </div>
  );
}
