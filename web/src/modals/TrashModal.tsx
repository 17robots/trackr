import { createSignal, createUniqueId, For, onSettled, Show } from "solid-js";
import type { TrackrNode, TrashedBlock } from "../api";
import { canEdit } from "../app/access";
import { trashedBlockName } from "../app/deletion";
import { backdropCloser, useDialogA11y } from "./backdropCloser";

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
  /** Blocks in Trash that come back on their own (a deleted automation or report, say). */
  trashedBlocks: TrashedBlock[];
  /** Trash opened: read its blocks. */
  onOpen: () => void;
  onRestoreBlock: (b: TrashedBlock) => void;
  onPermanentlyDeleteBlock: (b: TrashedBlock) => void;
}

export function TrashModal(props: TrashModalProps) {
  const [query, setQuery] = createSignal("");
  const titleId = createUniqueId();
  let dialogRef: HTMLDivElement | undefined;
  useDialogA11y(() => dialogRef);

  const q = () => query().trim().toLowerCase();
  const filteredTrash = () =>
    props.trashedNodes.filter(
      (n) => !q() || n.title.toLowerCase().includes(q()) || n.kind.includes(q()),
    );
  const filteredBlocks = () =>
    props.trashedBlocks.filter(
      (b) => !q() || trashedBlockName(b).toLowerCase().includes(q()) || b.host_title.toLowerCase().includes(q()),
    );
  const total = () => props.trashedNodes.length + props.trashedBlocks.length;
  onSettled(() => props.onOpen());
  const filteredOrphans = () =>
    props.orphanedNodes.filter(
      (n) => !q() || n.title.toLowerCase().includes(q()) || n.kind.includes(q()),
    );

  return (
    <div class="modal-backdrop" {...backdropCloser(() => props.onClose())}>
      <div
        ref={dialogRef}
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style="max-width: 540px"
        onClick={(e) => e.stopPropagation()}
      >
        <div class="modal-head">
          <div>
            <h3 id={titleId}>Trash</h3>
            <div class="muted" style="margin-top: 2px; font-size: 12px">
              Deleted pages and blocks stay here until restored or permanently deleted.
            </div>
          </div>
          <button type="button" class="icon-btn" aria-label="Close" onClick={props.onClose}>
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
          <Show when={canEdit() && total() > 0}>
            <button
              type="button"
              class="btn compact danger"
              onClick={props.onEmptyTrash}
            >
              Empty Trash ({total()})
            </button>
          </Show>
        </div>

        <div class="trash-list">
          <Show
            when={filteredTrash().length > 0 || filteredBlocks().length > 0}
            fallback={
              <div class="muted" style="padding: 14px 4px; text-align: center; font-size: 12.5px">
                {total() === 0 ? "Trash is empty." : "Nothing in Trash matches."}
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
                    <Show when={canEdit()}>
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
                          aria-label={`Delete ${item.title} permanently`}
                          onClick={() => props.onPermanentlyDeleteNode(item)}
                        >
                          ×
                        </button>
                      </div>
                    </Show>
                  </div>
                );
              }}
            </For>
            <For each={filteredBlocks()}>
              {(b) => (
                <div class="trash-row trash-block-row" data-block-id={b.id}>
                  <span class="ws-tab-icon">▦</span>
                  <div class="trash-row-main">
                    <span class="trash-row-title">{trashedBlockName(b)}</span>
                    <span class="muted" style="font-size: 11px">
                      on {b.host_title || "a page"}{b.host_trashed ? " (in Trash)" : ""}
                    </span>
                  </div>
                  <Show when={canEdit()}>
                    <div class="row" style="gap: 4px; flex-shrink: 0">
                      <button
                        type="button"
                        class="btn compact"
                        title="Restore block"
                        onClick={() => props.onRestoreBlock(b)}
                      >
                        Restore
                      </button>
                      <button
                        type="button"
                        class="icon-btn danger-hover"
                        title="Delete permanently"
                        aria-label={`Delete ${trashedBlockName(b)} permanently`}
                        onClick={() => props.onPermanentlyDeleteBlock(b)}
                      >
                        ×
                      </button>
                    </div>
                  </Show>
                </div>
              )}
            </For>
          </Show>

          <Show when={filteredOrphans().length > 0}>
            <div class="popover-divider" style="margin: 10px 0" />
            <div class="popover-label" style="display: flex; justify-content: space-between; align-items: center; gap: 8px">
              <span>Previously Deleted / Unlinked ({filteredOrphans().length})</span>
              <Show when={canEdit()}>
                <button
                  type="button"
                  class="link-btn"
                  style="font-size: 11px; color: var(--danger, #e05d5d)"
                  onClick={() => props.onPermanentlyDeleteOrphans(filteredOrphans())}
                >
                  Delete all permanently
                </button>
              </Show>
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
                  <Show when={canEdit()}>
                    <div class="row" style="gap: 4px; flex-shrink: 0">
                      <button
                        type="button"
                        class="icon-btn danger-hover"
                        title="Delete permanently"
                        aria-label={`Delete ${item.title} permanently`}
                        onClick={() => props.onPermanentlyDeleteNode(item)}
                      >
                        ×
                      </button>
                    </div>
                  </Show>
                </div>
              )}
            </For>
          </Show>
        </div>
      </div>
    </div>
  );
}
