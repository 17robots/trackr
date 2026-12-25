import { createMemo, createSignal, For, Show } from "solid-js";
import { isComputedField, isMultiSelectField, multiSelectChoicesOf, type PropValue, type TrackrNode } from "../api";
import type { Automation } from "../automations/model";
import { isStatusLikeCol } from "../collectionEngine";
import { IconChevronDown, IconPlay, IconZap } from "../Icons";
import { rowActionNeedsIcon } from "./rowActions";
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
    contextRowActionsForItem,
  } = p.ctx;

  const [autoMenuOpen, setAutoMenuOpen] = createSignal(false);

  const selectedNodes = createMemo(() => {
    const selSet = new Set(selectedIds());
    return props.nodes.filter((n) => selSet.has(n.id));
  });

  /** Automations eligible for at least one selected row, with their matching subset. */
  const eligibleBulkActions = createMemo((): { automation: Automation; targets: TrackrNode[]; pinned: boolean }[] => {
    if (!props.onRunRowActionBulk && !props.onRunRowAction) return [];
    const sel = selectedNodes();
    if (sel.length === 0) return [];
    const pinnedIds = new Set((props.rowActions ?? []).map((a) => a.id));
    const order: Automation[] = [];
    const map = new Map<number, TrackrNode[]>();
    for (const n of sel) {
      for (const a of contextRowActionsForItem(n)) {
        let list = map.get(a.id);
        if (!list) {
          list = [];
          map.set(a.id, list);
          order.push(a);
        }
        list.push(n);
      }
    }
    return order.map((automation) => ({
      automation,
      targets: map.get(automation.id) ?? [],
      pinned: pinnedIds.has(automation.id),
    }));
  });

  const primaryBulkActions = createMemo(() => {
    const all = eligibleBulkActions();
    const pinned = all.filter((x) => x.pinned);
    return (pinned.length > 0 ? pinned : all).slice(0, 2);
  });

  const overflowBulkActions = createMemo(() => {
    const primaryIds = new Set(primaryBulkActions().map((x) => x.automation.id));
    return eligibleBulkActions().filter((x) => !primaryIds.has(x.automation.id));
  });

  function runBulkAction(automation: Automation, targets: TrackrNode[]) {
    if (targets.length === 0) return;
    setAutoMenuOpen(false);
    if (targets.length === 1 && props.onRunRowAction) {
      props.onRunRowAction(automation, targets[0]);
    } else if (props.onRunRowActionBulk) {
      props.onRunRowActionBulk(automation, targets);
    } else if (props.onRunRowAction) {
      for (const t of targets) props.onRunRowAction(automation, t);
    }
    setSelectedIds([]);
  }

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
        <Show when={eligibleBulkActions().length > 0}>
          <div class="bulk-automations-group">
            <For each={primaryBulkActions()}>
              {(entry) => (
                <button
                  type="button"
                  class="btn compact bulk-auto-btn"
                  title={`Run “${entry.automation.name}” on ${entry.targets.length} selected ${entry.targets.length === 1 ? "item" : "items"}`}
                  onClick={() => runBulkAction(entry.automation, entry.targets)}
                >
                  <span>
                    {rowActionNeedsIcon(entry.automation.name) ? (
                      <IconPlay size={11} />
                    ) : (
                      <IconZap size={11} />
                    )}
                  </span>
                  <span>{entry.automation.name}</span>
                  <Show when={entry.targets.length < selectedIds().length}>
                    <span class="muted" style="font-size: 10.5px">
                      ({entry.targets.length}/{selectedIds().length})
                    </span>
                  </Show>
                </button>
              )}
            </For>
            <Show when={overflowBulkActions().length > 0}>
              <div class="popover-anchor">
                <button
                  type="button"
                  class={autoMenuOpen() ? "btn compact active" : "btn compact"}
                  onClick={(e) => {
                    e.stopPropagation();
                    setAutoMenuOpen(!autoMenuOpen());
                  }}
                >
                  <IconZap size={11} /> More <IconChevronDown size={11} />
                </button>
                <Show when={autoMenuOpen()}>
                  <div
                    class="base-popover"
                    style="left: 0; top: calc(100% + 4px); min-width: 210px; z-index: 120"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div class="popover-label">Run on selected</div>
                    <div class="popover-list">
                      <For each={overflowBulkActions()}>
                        {(entry) => (
                          <button
                            type="button"
                            class="popover-item"
                            onClick={() => runBulkAction(entry.automation, entry.targets)}
                          >
                            <span>
                              {rowActionNeedsIcon(entry.automation.name) ? (
                                <IconPlay size={12} />
                              ) : (
                                <IconZap size={12} />
                              )}
                            </span>
                            <span style="flex: 1">{entry.automation.name}</span>
                            <span class="subtle-tag" style="font-size: 10px; padding: 0 5px">
                              {entry.targets.length}
                            </span>
                          </button>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
              </div>
            </Show>
          </div>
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
