import { createSignal, For, Show } from "solid-js";
import type { FormField } from "../api";
import { propTypeIcon } from "../collectionEngine";
import { IconPencil } from "../Icons";
import { suggestModelName } from "../app/modelGraduation";
import { usePopoverAlign } from "./popoverAlign";

export interface PropertiesPopoverProps {
  allColumns: string[];
  hiddenCols: string[];
  sharedModelName?: string;
  collectionTitle?: string;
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
  onPromoteToModel?: (modelName: string) => Promise<void> | void;
  onClose?: () => void;
}

export function PropertiesPopover(props: PropertiesPopoverProps) {
  const [promoting, setPromoting] = createSignal(false);
  const [modelNameDraft, setModelNameDraft] = createSignal("");
  const [savingModel, setSavingModel] = createSignal(false);
  const popoverPos = usePopoverAlign(276);

  const isBuiltinCol = (c: string) => c === "page" || c === "collection" || c === "view";

  const localCustomCols = () =>
    props.allColumns.filter((c) => !isBuiltinCol(c) && !props.isSharedModelField(c));

  async function submitPromote(e: SubmitEvent) {
    e.preventDefault();
    const clean = modelNameDraft().trim();
    if (!clean || !props.onPromoteToModel || savingModel()) return;
    setSavingModel(true);
    try {
      await props.onPromoteToModel(clean);
      setPromoting(false);
      props.onClose?.();
    } finally {
      setSavingModel(false);
    }
  }

  return (
    <div
      ref={popoverPos.ref}
      class="base-popover"
      style={`${popoverPos.alignStyle()}; min-width: 276px`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          if (promoting()) setPromoting(false);
          else props.onClose?.();
          return;
        }
        if (
          e.altKey &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.shiftKey &&
          (e.code === "KeyP" || e.key.toLowerCase() === "p") &&
          props.canAddProperty
        ) {
          const t = e.target as HTMLElement | null;
          const inTextField = Boolean(
            t &&
              ((t.tagName === "INPUT" && (t as HTMLInputElement).type !== "checkbox") ||
                t.tagName === "TEXTAREA" ||
                t.tagName === "SELECT"),
          );
          if (!inTextField) {
            e.preventDefault();
            e.stopPropagation();
            const btn = e.currentTarget.querySelector<HTMLElement>(".add-prop-trigger") ?? e.currentTarget;
            props.onOpenAddProp(btn);
          }
        }
      }}
    >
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
                !isBuiltinCol(col) && !isShared() && props.canEditLocalProps;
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
                    <Show when={!isBuiltinCol(col) && !isShared() && props.canDeleteProperty}>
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
          <span class="muted desktop-only-hint" style="margin-left: auto; font-size: 11px">Alt+P</span>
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
        <Show when={!props.sharedModelName && props.onPromoteToModel && localCustomCols().length > 0}>
          <Show
            when={promoting()}
            fallback={
              <button
                type="button"
                class="popover-item"
                title="Turn these columns into a reusable Model so other collections and pages stay in sync"
                onClick={() => {
                  setModelNameDraft(suggestModelName(props.collectionTitle));
                  setPromoting(true);
                }}
              >
                <span>❖</span>
                <span>Save fields as a Model…</span>
              </button>
            }
          >
            <form class="popover-subform" onSubmit={(e) => void submitPromote(e)}>
              <div class="muted" style="font-size: 11px; line-height: 1.35">
                Turns these {localCustomCols().length} {localCustomCols().length === 1 ? "field" : "fields"} into a live Model and attaches it to this collection and its rows.
              </div>
              <input
                class="input compact"
                autofocus
                placeholder="Model name (e.g. Task, Meeting)"
                value={modelNameDraft()}
                onInput={(e) => setModelNameDraft(e.currentTarget.value)}
              />
              <div class="row" style="gap: 6px">
                <button
                  type="submit"
                  class="btn primary compact"
                  style="flex: 1"
                  disabled={!modelNameDraft().trim() || savingModel()}
                >
                  {savingModel() ? "Saving…" : "Save Model"}
                </button>
                <button
                  type="button"
                  class="btn compact"
                  onClick={() => setPromoting(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          </Show>
        </Show>
      </Show>
    </div>
  );
}
