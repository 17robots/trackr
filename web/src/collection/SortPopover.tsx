import { For, Show } from "solid-js";
import { createPointerHoverGuard } from "../pointerHoverGuard";
import { usePopoverAlign } from "./popoverAlign";

interface SortRule {
  field: string;
  dir: "asc" | "desc";
}

export interface SortPopoverProps {
  allColumns: string[];
  activeSorts: SortRule[];
  hasCustomSort: boolean;
  sortFocusKey: string;
  sortFieldLabel: (field: string) => string;
  onSetSortFocusKey: (key: string) => void;
  onFocusSortKey: (key: string) => void;
  onClose: () => void;
  onResetSorts: () => void;
  onToggleSortRuleDir: (field: string) => void;
  onMoveSortRule: (field: string, dir: -1 | 1) => void;
  onRemoveSortRule: (field: string) => void;
  onSetPrimarySort: (field: string, dir: "asc" | "desc") => void;
  onAddNestedSort: (field: string, dir: "asc" | "desc") => void;
}

export function SortPopover(props: SortPopoverProps) {
  const hoverGuard = createPointerHoverGuard();
  const popoverPos = usePopoverAlign(280, () => props.activeSorts.length);
  const allSortableFields = () => ["title", "updated_at", ...props.allColumns];
  const availableSortFields = () => {
    const used = new Set(props.activeSorts.map((s) => s.field));
    return allSortableFields().filter((f) => !used.has(f));
  };

  return (
    <div
      ref={popoverPos.ref}
      class="base-popover sort-popover"
      style={`${popoverPos.alignStyle()}; min-width: 280px`}
      onKeyDown={(e) => {
        const pop = e.currentTarget;
        const items = Array.from(pop.querySelectorAll<HTMLElement>("[data-sort-key]"));
        const activeEl = document.activeElement as HTMLElement | null;
        const focusedItem = activeEl?.closest<HTMLElement>("[data-sort-key]") ?? null;
        const curKey = focusedItem?.dataset.sortKey || props.sortFocusKey;
        const idx = items.findIndex((el) => el.dataset.sortKey === curKey);

        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          props.onClose();
          return;
        }
        if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
          if (curKey.startsWith("rule:")) {
            e.preventDefault();
            e.stopPropagation();
            props.onMoveSortRule(curKey.slice(5), e.key === "ArrowUp" ? -1 : 1);
          }
          return;
        }
        if (e.key === "ArrowDown" || (!e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "j")) {
          e.preventDefault();
          e.stopPropagation();
          hoverGuard.lock();
          const next = items[(idx + 1 + items.length) % Math.max(1, items.length)];
          if (next?.dataset.sortKey) props.onFocusSortKey(next.dataset.sortKey);
          return;
        }
        if (e.key === "ArrowUp" || (!e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "k")) {
          e.preventDefault();
          e.stopPropagation();
          hoverGuard.lock();
          const prev = items[(idx - 1 + items.length) % Math.max(1, items.length)];
          if (prev?.dataset.sortKey) props.onFocusSortKey(prev.dataset.sortKey);
          return;
        }
        if (
          curKey.startsWith("rule:") &&
          (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "Enter" || e.key === " ")
        ) {
          e.preventDefault();
          e.stopPropagation();
          props.onToggleSortRuleDir(curKey.slice(5));
          return;
        }
        if (curKey.startsWith("rule:") && (e.key === "Delete" || e.key === "Backspace")) {
          e.preventDefault();
          e.stopPropagation();
          props.onRemoveSortRule(curKey.slice(5));
          return;
        }
        if (curKey.startsWith("add:") && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          e.stopPropagation();
          const fld = curKey.slice(4);
          if (e.shiftKey) props.onSetPrimarySort(fld, "asc");
          else props.onAddNestedSort(fld, "asc");
        }
      }}
    >
      <div class="popover-head-row">
        <div class="popover-label" style="margin: 0">
          Sort Order
        </div>
        <Show when={props.hasCustomSort}>
          <button
            type="button"
            class="link-btn"
            onClick={props.onResetSorts}
          >
            Reset
          </button>
        </Show>
      </div>

      <div class="popover-list sort-active-list" style="margin-top: 6px">
        <For each={props.activeSorts.map((s) => s.field)}>
          {(field, idx) => {
            const key = () => `rule:${field}`;
            const rule = () =>
              props.activeSorts.find((r) => r.field === field) ?? {
                field,
                dir: "asc" as const,
              };
            return (
              <div
                tabindex={0}
                data-sort-key={key()}
                class={
                  props.sortFocusKey === key()
                    ? "popover-item active sort-rule-row kbd-focused"
                    : "popover-item active sort-rule-row"
                }
                onFocus={() => props.onSetSortFocusKey(key())}
                onMouseMove={(e) => hoverGuard.onMove(e, () => props.onSetSortFocusKey(key()))}
                onClick={() => props.onToggleSortRuleDir(field)}
              >
                <span class="sort-rank-pill">{idx() === 0 ? "1" : `${idx() + 1}`}</span>
                <span class="popover-item-label">
                  {idx() === 0 ? "" : "Then "}
                  {props.sortFieldLabel(field)}
                </span>
                <span class="popover-check">
                  {rule().dir === "asc" ? "↑ Asc" : "↓ Desc"}
                </span>
                <div class="sort-rule-actions" onClick={(e) => e.stopPropagation()}>
                  <Show when={props.activeSorts.length > 1}>
                    <button
                      type="button"
                      class="icon-btn"
                      tabindex={-1}
                      disabled={idx() === 0}
                      title="Move sort higher (Alt+↑)"
                      onClick={() => props.onMoveSortRule(field, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      class="icon-btn"
                      tabindex={-1}
                      disabled={idx() === props.activeSorts.length - 1}
                      title="Move sort lower (Alt+↓)"
                      onClick={() => props.onMoveSortRule(field, 1)}
                    >
                      ↓
                    </button>
                  </Show>
                  <Show when={props.activeSorts.length > 1 || props.hasCustomSort}>
                    <button
                      type="button"
                      class="icon-btn danger-hover"
                      tabindex={-1}
                      title="Remove sort level (Del)"
                      onClick={() => props.onRemoveSortRule(field)}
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

      <Show when={availableSortFields().length > 0}>
        <div class="popover-divider" />
        <div class="popover-label" style="margin-top: 2px">
          + Then sort by…
        </div>
        <div class="popover-list">
          <For each={availableSortFields()}>
            {(field) => {
              const key = () => `add:${field}`;
              return (
                <button
                  type="button"
                  data-sort-key={key()}
                  class={
                    props.sortFocusKey === key()
                      ? "popover-item sort-add-row kbd-focused"
                      : "popover-item sort-add-row"
                  }
                  onFocus={() => props.onSetSortFocusKey(key())}
                  onMouseMove={(e) => hoverGuard.onMove(e, () => props.onSetSortFocusKey(key()))}
                  onClick={(e) => {
                    if (e.shiftKey) props.onSetPrimarySort(field, "asc");
                    else props.onAddNestedSort(field, "asc");
                  }}
                >
                  <span class="muted" style="font-size: 11px">+</span>
                  <span class="popover-item-label">{props.sortFieldLabel(field)}</span>
                  <span class="popover-item-meta">↵ add · ⇧↵ primary</span>
                </button>
              );
            }}
          </For>
        </div>
      </Show>

      <div class="popover-footer-hint">
        <span>↑↓ move · ↵ flip/add · Alt+↑↓ order · Del</span>
      </div>
    </div>
  );
}
