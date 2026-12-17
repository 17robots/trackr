import { For, Show } from "solid-js";
import type { FormField } from "../api";
import { propTypeIcon } from "../collectionEngine";
import { IconPencil } from "../Icons";

export interface PropertiesPopoverProps {
  allColumns: string[];
  hiddenCols: string[];
  sharedModelName?: string;
  canAddProperty: boolean;
  canEditLocalProps: boolean;
  canDeleteProperty: boolean;
  fieldByCol: (col: string) => FormField | undefined;
  isSharedModelField: (col: string) => boolean;
  onShowAll: () => void;
  onToggleColumn: (col: string) => void;
  onMoveColumnOrder: (col: string, dir: -1 | 1) => void;
  onEditCol: (col: string, anchorEl: HTMLElement) => void;
  onDeleteProperty?: (col: string) => void;
  onOpenAddProp: (anchorEl: HTMLElement) => void;
  onEditSharedModel?: () => void;
}

export function PropertiesPopover(props: PropertiesPopoverProps) {
  return (
    <div class="base-popover" style="right: 0; min-width: 268px">
      <div class="row" style="justify-content: space-between; padding: 2px 4px">
        <span class="popover-label" style="padding: 0">
          Properties
        </span>
        <Show when={props.hiddenCols.length > 0}>
          <button type="button" class="popover-ghost" onClick={props.onShowAll}>
            Show all
          </button>
        </Show>
      </div>
      <div class="popover-list">
        <Show
          when={props.allColumns.length > 0}
          fallback={
            <div class="muted" style="font-size: 12px; padding: 6px 8px">
              No properties yet — add one below.
            </div>
          }
        >
          <For each={props.allColumns}>
            {(col, idx) => {
              const visible = () => !props.hiddenCols.includes(col);
              const isShared = () => props.isSharedModelField(col);
              const canEditLocal = () =>
                col !== "page" && col !== "collection" && !isShared() && props.canEditLocalProps;
              return (
                <div class="popover-prop-row">
                  <label class="popover-check-row" style="flex: 1; min-width: 0">
                    <input
                      type="checkbox"
                      checked={visible()}
                      onChange={() => props.onToggleColumn(col)}
                    />
                    <span class="prop-type-glyph">{propTypeIcon(props.fieldByCol(col))}</span>
                    <span class="popover-item-label">{col}</span>
                  </label>
                  <div class="popover-prop-actions">
                    <Show when={props.allColumns.length > 1}>
                      <button
                        type="button"
                        class="icon-btn"
                        title="Move column left"
                        disabled={idx() === 0}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onMoveColumnOrder(col, -1);
                        }}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        class="icon-btn"
                        title="Move column right"
                        disabled={idx() === props.allColumns.length - 1}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onMoveColumnOrder(col, 1);
                        }}
                      >
                        ↓
                      </button>
                    </Show>
                    <Show when={canEditLocal()}>
                      <button
                        type="button"
                        class="icon-btn edit-prop-trigger"
                        title={`Edit "${col}" (rename, change type or options)`}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onEditCol(col, e.currentTarget);
                        }}
                      >
                        <IconPencil size={12} />
                      </button>
                    </Show>
                    <Show when={isShared() && props.sharedModelName && props.onEditSharedModel}>
                      <button
                        type="button"
                        class="icon-btn"
                        title={`Edit "${col}" in ${props.sharedModelName} model`}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onEditSharedModel?.();
                        }}
                      >
                        ❖
                      </button>
                    </Show>
                    <Show when={col !== "page" && col !== "collection" && !isShared() && props.canDeleteProperty}>
                      <button
                        type="button"
                        class="icon-btn danger-hover"
                        title={`Delete "${col}" property`}
                        onClick={(e) => {
                          e.stopPropagation();
                          props.onDeleteProperty?.(col);
                        }}
                      >
                        ×
                      </button>
                    </Show>
                  </div>
                </div>
              );
            }}
          </For>
        </Show>
      </div>
      <Show when={props.canAddProperty}>
        <div class="popover-divider" />
        <button
          type="button"
          class="popover-item add-view-btn add-prop-trigger"
          onClick={(e) => props.onOpenAddProp(e.currentTarget)}
        >
          <span>+</span>
          <span>Add property</span>
        </button>
        <Show when={props.sharedModelName && props.onEditSharedModel}>
          <button
            type="button"
            class="popover-item"
            onClick={() => props.onEditSharedModel?.()}
          >
            <span>❖</span>
            <span>Edit {props.sharedModelName} model</span>
          </button>
        </Show>
      </Show>
    </div>
  );
}
