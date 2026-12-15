import { createMemo, For, Show } from "solid-js";
import { isComputedField, isMultiSelectField, multiSelectChoicesOf, type PropValue } from "../api";
import { isStatusLikeCol } from "../collectionEngine";
import type { CollectionCtx } from "./context";

// The bar shown while items are selected: set a property on all, copy, delete, clear.
export function BulkActionBar(p: { ctx: CollectionCtx }) {
  const {
    props,
    selectedIds,
    setSelectedIds,
    bulkPropCol,
    setBulkPropCol,
    bulkPropVal,
    setBulkPropVal,
    fieldByCol,
    statusFieldObj,
    activeView,
    allColumns,
    resolveCopyTargets,
  } = p.ctx;

  const editableBulkCols = createMemo(() =>
    allColumns().filter((c) => {
      if (c === "page" || c === "collection") return false;
      const f = fieldByCol(c);
      return !(f && isComputedField(f));
    }),
  );

  const effectiveBulkCol = createMemo(() => {
    const cols = editableBulkCols();
    const chosen = bulkPropCol();
    if (chosen && cols.includes(chosen)) return chosen;
    const sf = statusFieldObj()?.name;
    if (sf && cols.includes(sf)) return sf;
    return cols[0] ?? "";
  });

  const bulkChoicesForCol = (col: string): string[] => {
    const f = fieldByCol(col);
    const seen = new Set<string>();
    const out: string[] = [];
    for (const ch of f?.choices ?? []) {
      const c = ch.trim();
      if (c && !seen.has(c)) {
        seen.add(c);
        out.push(c);
      }
    }
    if (f && isMultiSelectField(f)) {
      for (const ch of multiSelectChoicesOf(f)) {
        const c = ch.trim();
        if (c && !seen.has(c)) {
          seen.add(c);
          out.push(c);
        }
      }
    }
    if (isStatusLikeCol(col, f)) {
      for (const n of props.nodes) {
        const v = String(n.props[col] ?? "").trim();
        if (v && !seen.has(v)) {
          seen.add(v);
          out.push(v);
        }
      }
    }
    return out;
  };

  function applyBulkPropertyEdit() {
    const col = effectiveBulkCol();
    if (!col || !props.onQuickPropChange) return;
    const f = fieldByCol(col);
    const rawVal = bulkPropVal();
    const isSelectLike =
      f?.widget === "select" ||
      Boolean(f && isMultiSelectField(f)) ||
      (isStatusLikeCol(col, f) && bulkChoicesForCol(col).length > 0);
    if ((f?.widget === "checkbox" || isSelectLike) && rawVal === "") return;

    let nextVal: PropValue = rawVal.trim();
    if (rawVal === "__TRACKR_CLEAR__") {
      nextVal = "";
    } else if (f?.widget === "checkbox") {
      nextVal = rawVal === "true";
    } else if (f?.widget === "number") {
      if (rawVal.trim() === "") {
        nextVal = "";
      } else {
        const num = Number(rawVal);
        if (Number.isNaN(num)) return;
        nextVal = num;
      }
    }

    const selSet = new Set(selectedIds());
    for (const n of props.nodes) {
      if (selSet.has(n.id)) props.onQuickPropChange(n, col, nextVal);
    }
    setBulkPropVal("");
    setSelectedIds([]);
  }

  return (
    <Show
      when={
        selectedIds().length > 0 &&
        (activeView().type === "table" ||
          activeView().type === "list" ||
          activeView().type === "cards")
      }
    >
      <div class="bulk-action-bar">
        <span class="bulk-count">{selectedIds().length} selected</span>
        <Show when={props.onQuickPropChange && editableBulkCols().length > 0}>
          {(() => {
            const col = () => effectiveBulkCol();
            const f = () => fieldByCol(col());
            const choices = () => bulkChoicesForCol(col());
            const isChoiceMode = () => {
              const field = f();
              return (
                field?.widget === "select" ||
                Boolean(field && isMultiSelectField(field)) ||
                (isStatusLikeCol(col(), field) && choices().length > 0)
              );
            };
            return (
              <div class="bulk-prop-editor">
                <select
                  class="input compact bulk-prop-col-select"
                  value={col()}
                  title="Choose property to update on selected rows"
                  onChange={(e) => {
                    setBulkPropCol(e.currentTarget.value);
                    setBulkPropVal("");
                  }}
                >
                  <For each={editableBulkCols()}>
                    {(c) => <option value={c}>{c}</option>}
                  </For>
                </select>
                <Show
                  when={f()?.widget !== "checkbox"}
                  fallback={
                    <select
                      class="input compact bulk-prop-val-input"
                      value={bulkPropVal()}
                      onChange={(e) => setBulkPropVal(e.currentTarget.value)}
                    >
                      <option value="">Set checked…</option>
                      <option value="true">Checked</option>
                      <option value="false">Unchecked</option>
                    </select>
                  }
                >
                  <Show
                    when={isChoiceMode()}
                    fallback={
                      <input
                        class="input compact bulk-prop-val-input"
                        type={
                          f()?.widget === "date"
                            ? "date"
                            : f()?.widget === "number"
                              ? "number"
                              : "text"
                        }
                        value={bulkPropVal()}
                        placeholder={`Set ${col()} (blank clears)…`}
                        onInput={(e) => setBulkPropVal(e.currentTarget.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            applyBulkPropertyEdit();
                          }
                        }}
                      />
                    }
                  >
                    <select
                      class="input compact bulk-prop-val-input"
                      value={bulkPropVal()}
                      onChange={(e) => setBulkPropVal(e.currentTarget.value)}
                    >
                      <option value="">Set {col()}…</option>
                      <For each={choices()}>
                        {(ch) => <option value={ch}>{ch}</option>}
                      </For>
                      <option value="__TRACKR_CLEAR__">— Clear value —</option>
                    </select>
                  </Show>
                </Show>
                <button
                  type="button"
                  class="btn primary compact"
                  disabled={
                    (f()?.widget === "checkbox" || isChoiceMode()) && bulkPropVal() === ""
                  }
                  onClick={applyBulkPropertyEdit}
                >
                  Apply
                </button>
              </div>
            );
          })()}
        </Show>
        <Show when={props.onCopyNodes}>
          <button
            type="button"
            class="btn compact"
            onClick={() => {
              const targets = resolveCopyTargets();
              if (targets.length > 0) props.onCopyNodes?.(targets, "copy");
            }}
          >
            Copy ({selectedIds().length})
          </button>
        </Show>
        <Show when={props.onBulkDeleteNodes || props.onDeleteNode}>
          <button
            type="button"
            class="btn compact danger-outline-btn"
            onClick={() => {
              const selSet = new Set(selectedIds());
              const targets = props.nodes.filter((n) => selSet.has(n.id));
              setSelectedIds([]);
              if (props.onBulkDeleteNodes) {
                props.onBulkDeleteNodes(targets);
              } else {
                for (const t of targets) props.onDeleteNode?.(t);
              }
            }}
          >
            Delete ({selectedIds().length})
          </button>
        </Show>
        <button
          type="button"
          class="popover-ghost"
          onClick={() => setSelectedIds([])}
        >
          Clear
        </button>
      </div>
    </Show>
  );
}
