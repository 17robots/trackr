import { For, Show, type Element as SolidElement } from "solid-js";
import type { TrackrNode } from "../api";

export interface ListViewProps {
  visibleNodes: TrackrNode[];
  groups?: [string, TrackrNode[]][] | null;
  collapsedGroups?: Record<string, boolean>;
  onToggleGroup?: (groupKey: string) => void;
  selectedIdSet?: Set<number>;
  onToggleSelect?: (id: number) => void;
  previewCols: string[];
  hasFilters: boolean;
  addLabel?: string;
  canQuickCreate: boolean;
  quickAddText: string;
  dragRowId: number | null;
  isRowFocused: (id: number) => boolean;
  isCellFocused: (key: string) => boolean;
  isRowDragOver: (id: number) => boolean;
  onSetQuickAddInputRef: (el: HTMLInputElement) => void;
  onQuickAddTextChange: (val: string) => void;
  onSubmitQuickAdd: (e: SubmitEvent) => void;
  onQuickAddKeyDown: (e: KeyboardEvent & { currentTarget: HTMLInputElement }) => void;
  onQuickAddPaste: (e: ClipboardEvent) => void;
  onSetDragRowId: (id: number | null) => void;
  onSetDragOverRowId: (id: number | null) => void;
  onStartItemDrag?: (node: TrackrNode, e: DragEvent) => void;
  onEndItemDrag?: () => void;
  onReorderRowDrop: (srcId: number, targetId: number) => void;
  onFocusRow: (id: number) => void;
  onFocusCell: (id: number, colIdx: number) => void;
  onOpenNodeWithEvent: (node: TrackrNode, e: MouseEvent) => void;
  onOpenNodeNewTab?: (node: TrackrNode) => void;
  onOpenRowContextMenu: (node: TrackrNode, e: MouseEvent) => void;
  renderEditableTitle: (node: TrackrNode) => SolidElement;
  renderEditablePropChip: (node: TrackrNode, col: string, showLabel: boolean) => SolidElement;
}

export function ListView(props: ListViewProps) {
  function renderRow(n: TrackrNode) {
    const isChecked = () => Boolean(props.selectedIdSet?.has(n.id));
    return (
      <div
        data-item-id={n.id}
        class={[
          "list-row",
          isChecked() ? "row-selected" : "",
          props.isRowFocused(n.id) ? "row-focused" : "",
          props.isRowDragOver(n.id) ? "row-drag-over" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        draggable="true"
        onDragStart={(e) => {
          props.onSetDragRowId(n.id);
          if (props.onStartItemDrag) {
            props.onStartItemDrag(n, e);
          } else {
            e.dataTransfer?.setData("application/x-trackr-row", String(n.id));
          }
        }}
        onDragOver={(e) => {
          if (props.dragRowId === null || props.dragRowId === n.id) return;
          e.preventDefault();
          props.onSetDragOverRowId(n.id);
        }}
        onDragLeave={() => {
          if (props.isRowDragOver(n.id)) props.onSetDragOverRowId(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          const src = props.dragRowId;
          props.onSetDragRowId(null);
          props.onSetDragOverRowId(null);
          if (src !== null && src !== n.id) props.onReorderRowDrop(src, n.id);
        }}
        onDragEnd={() => {
          props.onSetDragRowId(null);
          props.onSetDragOverRowId(null);
          props.onEndItemDrag?.();
        }}
        onClick={(e) => {
          props.onFocusRow(n.id);
          props.onOpenNodeWithEvent(n, e);
        }}
        onAuxClick={(e) => {
          if (e.button === 1 && props.onOpenNodeNewTab) {
            e.preventDefault();
            props.onOpenNodeNewTab(n);
          }
        }}
        onContextMenu={(e) => props.onOpenRowContextMenu(n, e)}
      >
        <Show when={props.onToggleSelect}>
          <input
            type="checkbox"
            class={isChecked() ? "row-check-box visible" : "row-check-box"}
            checked={isChecked()}
            onClick={(e) => e.stopPropagation()}
            onChange={() => props.onToggleSelect?.(n.id)}
          />
        </Show>
        <div
          data-col-idx={0}
          class={
            props.isCellFocused(`${n.id}:0`)
              ? "list-row-title cell-focused"
              : "list-row-title"
          }
        >
          {props.renderEditableTitle(n)}
        </div>
        <div class="list-row-meta">
          <For each={props.previewCols}>
            {(col, idx) => (
              <span
                data-col-idx={idx() + 1}
                class={
                  props.isCellFocused(`${n.id}:${idx() + 1}`)
                    ? "list-chip-slot cell-focused"
                    : "list-chip-slot"
                }
                onClick={() => props.onFocusCell(n.id, idx() + 1)}
              >
                {props.renderEditablePropChip(n, col, true)}
              </span>
            )}
          </For>
        </div>
      </div>
    );
  }

  return (
    <div class="list-view">
      <Show
        when={props.visibleNodes.length > 0}
        fallback={
          <div class="base-empty">
            {props.hasFilters
              ? "No items match this view's filters."
              : "Empty collection — add your first entry below."}
          </div>
        }
      >
        <Show
          when={props.groups && props.groups.length > 0}
          fallback={<For each={props.visibleNodes}>{(n) => renderRow(n)}</For>}
        >
          <For each={props.groups!}>
            {([groupLabel, groupNodes]) => {
              const isCollapsed = () => Boolean(props.collapsedGroups?.[groupLabel]);
              return (
                <div class="list-group-section">
                  <button
                    type="button"
                    class="list-group-header"
                    onClick={() => props.onToggleGroup?.(groupLabel)}
                  >
                    <span class="group-fold-caret">{isCollapsed() ? "▸" : "▾"}</span>
                    <span class="group-header-label">{groupLabel}</span>
                    <span class="group-header-count">{groupNodes.length}</span>
                  </button>
                  <Show when={!isCollapsed()}>
                    <div class="list-group-rows">
                      <For each={groupNodes}>{(n) => renderRow(n)}</For>
                    </div>
                  </Show>
                </div>
              );
            }}
          </For>
        </Show>
      </Show>

      <Show when={props.canQuickCreate}>
        <form class="inline-quick-add" onSubmit={(e) => props.onSubmitQuickAdd(e)}>
          <span class="muted">+</span>
          <input
            ref={(el) => props.onSetQuickAddInputRef(el)}
            value={props.quickAddText}
            onInput={(e) => props.onQuickAddTextChange(e.currentTarget.value)}
            onKeyDown={(e) => props.onQuickAddKeyDown(e)}
            onPaste={(e) => props.onQuickAddPaste(e)}
            placeholder={`New ${props.addLabel || "item"}... (N · Enter to add · Esc to exit)`}
          />
        </form>
      </Show>
    </div>
  );
}
