import { For, Show, type Element as SolidElement } from "solid-js";
import type { TrackrNode } from "../api";
import type { Automation } from "../automations/model";
import { rowActionNeedsIcon } from "./rowActions";
import { IconPlay } from "../Icons";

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
  highlightClassFor?: (id: number) => string;
  rowActionsForNode?: (node: TrackrNode) => Automation[];
  onRunRowAction?: (automation: Automation, node: TrackrNode) => void;
}

export function ListView(props: ListViewProps) {
  function renderRow(n: TrackrNode) {
    const isChecked = () => Boolean(props.selectedIdSet?.has(n.id));
    let touchStartX = 0;
    let touchStartY = 0;
    let swipeLeftDx = 0;
    return (
      <div
        data-item-id={n.id}
        class={[
          "list-row",
          isChecked() ? "row-selected" : "",
          props.isRowFocused(n.id) ? "row-focused" : "",
          props.isRowDragOver(n.id) ? "row-drag-over" : "",
          props.highlightClassFor?.(n.id) ?? "",
        ]
          .filter(Boolean)
          .join(" ")}
        draggable="true"
        onTouchStart={(e) => {
          const t = e.touches[0];
          if (!t) return;
          touchStartX = t.clientX;
          touchStartY = t.clientY;
          swipeLeftDx = 0;
        }}
        onTouchMove={(e) => {
          const t = e.touches[0];
          if (!t) return;
          const dx = t.clientX - touchStartX;
          const dy = t.clientY - touchStartY;
          if (dx < -14 && Math.abs(dx) > Math.abs(dy) * 1.4) {
            swipeLeftDx = Math.max(-72, dx);
            e.currentTarget.style.transform = `translateX(${swipeLeftDx}px)`;
          }
        }}
        onTouchEnd={(e) => {
          const el = e.currentTarget;
          el.style.transform = "";
          if (swipeLeftDx <= -52) {
            const rect = el.getBoundingClientRect();
            props.onOpenRowContextMenu(
              n,
              new MouseEvent("contextmenu", {
                bubbles: true,
                cancelable: true,
                clientX: Math.max(16, rect.right - 24),
                clientY: Math.max(16, rect.top + rect.height / 2),
              }),
            );
          }
          swipeLeftDx = 0;
        }}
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
          <Show when={props.onRunRowAction && (props.rowActionsForNode?.(n).length ?? 0) > 0}>
            <div class="row-actions-strip" onClick={(e) => e.stopPropagation()}>
              <For each={props.rowActionsForNode?.(n) ?? []}>
                {(a) => (
                  <button
                    type="button"
                    class="row-action-btn"
                    title={a.description || `Run “${a.name}” on ${n.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      props.onRunRowAction?.(a, n);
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
              ? "No pages match this view's filters."
              : "Empty collection — add your first page below."}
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
            placeholder={`New ${props.addLabel || "page"}... (N · Enter to add · Esc to exit)`}
          />
        </form>
      </Show>
    </div>
  );
}
