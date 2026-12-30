import { createMemo, createSignal, For, onSettled, Show } from "solid-js";
import {
  formatRelationIds,
  isBackingList,
  isComputedField,
  isMultiSelectField,
  isTrashedNode,
  multiSelectChoicesOf,
  parseRelationIds,
  relationCandidatesAny,
  relationTargetOf,
  type PropValue,
  type TrackrNode,
} from "../api";
import type { Automation } from "../automations/model";
import { isStatusLikeCol } from "../collectionEngine";
import { IconChevronsUpDown, IconPlay, IconZap } from "../Icons";
import { pageViewOf, viewIcon } from "../pageView";
import { applyMultiSelectBulkMode } from "./collectionHelpers";
import { rowActionNeedsIcon } from "./rowActions";
import type { CollectionCtx } from "./context";

export interface BulkPropUpdate {
  node: TrackrNode;
  patch: Record<string, PropValue>;
}

export type BatchUpdatePropsHandler = (updates: BulkPropUpdate[], label?: string) => void;

// The bar shown while items are selected: set a property on all, copy, delete, clear.
export function BulkActionBar(p: {
  ctx: CollectionCtx;
  onBatchUpdateProps?: BatchUpdatePropsHandler;
  onBatchMoveNodes?: (nodes: TrackrNode[], targetPageId: number) => void;
}) {
  const {
    props,
    selectedIds,
    setSelectedIds,
    bulkPropCol,
    setBulkPropCol,
    bulkPropVal,
    setBulkPropVal,
    poolNodes,
    fieldByCol,
    statusFieldObj,
    activeView,
    allColumns,
    resolveCopyTargets,
    contextRowActionsForItem,
  } = p.ctx;

  const [autoMenuOpen, setAutoMenuOpen] = createSignal(false);
  const [moveMenuOpen, setMoveMenuOpen] = createSignal(false);
  const [moveQuery, setMoveQuery] = createSignal("");
  const [multiMode, setMultiMode] = createSignal<"replace" | "add" | "remove">("add");
  const [relPickerOpen, setRelPickerOpen] = createSignal(false);
  const [relQuery, setRelQuery] = createSignal("");
  let barEl: HTMLDivElement | undefined;

  function closeAllPopovers() {
    setAutoMenuOpen(false);
    setMoveMenuOpen(false);
    setRelPickerOpen(false);
  }

  const anyPopoverOpen = () => autoMenuOpen() || moveMenuOpen() || relPickerOpen();

  onSettled(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (!anyPopoverOpen()) return;
      const target = e.target as HTMLElement | null;
      if (target && barEl?.contains(target) && target.closest(".popover-anchor")) return;
      closeAllPopovers();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !anyPopoverOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      closeAllPopovers();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  });

  function resolveBatchUpdateProps(): BatchUpdatePropsHandler | undefined {
    return (
      p.onBatchUpdateProps ??
      (props as { onBatchUpdateProps?: BatchUpdatePropsHandler }).onBatchUpdateProps
    );
  }

  function resolveBatchMoveNodes():
    | ((nodes: TrackrNode[], targetPageId: number) => void)
    | undefined {
    return (
      p.onBatchMoveNodes ??
      (props as { onBatchMoveNodes?: (nodes: TrackrNode[], targetPageId: number) => void })
        .onBatchMoveNodes
    );
  }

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
      if (c === "page" || c === "collection" || c === "view") return false;
      const f = fieldByCol(c);
      return !(f && isComputedField(f));
    }),
  );

  const moveDestinations = createMemo(() => {
    const selSet = new Set(selectedIds());
    const q = moveQuery().trim().toLowerCase();
    return poolNodes()
      .filter((n) => {
        if (selSet.has(n.id) || isTrashedNode(n) || isBackingList(n)) return false;
        if (!q) return true;
        return (n.title || "Untitled").toLowerCase().includes(q);
      })
      .slice(0, 40);
  });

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
    const batchUpdate = resolveBatchUpdateProps();
    if (!col || (!props.onQuickPropChange && !batchUpdate)) return;
    const f = fieldByCol(col);
    const rawVal = bulkPropVal();
    const isMulti = Boolean(f && isMultiSelectField(f));
    const isRel = Boolean(f && relationTargetOf(f));
    const isSelectLike =
      f?.widget === "select" ||
      isMulti ||
      (isStatusLikeCol(col, f) && bulkChoicesForCol(col).length > 0);
    if ((f?.widget === "checkbox" || isSelectLike || isRel) && rawVal === "") return;

    const selSet = new Set(selectedIds());
    if (isMulti) {
      const mode = multiMode();
      const updates: BulkPropUpdate[] = [];
      for (const n of props.nodes) {
        if (!selSet.has(n.id)) continue;
        const nextVal = applyMultiSelectBulkMode(n.props[col], rawVal, mode, f?.dcf_type);
        updates.push({ node: n, patch: { [col]: nextVal } });
      }
      if (updates.length > 0) {
        if (batchUpdate) {
          batchUpdate(updates, `Update ${col} (${updates.length} items)`);
        } else {
          for (const u of updates) props.onQuickPropChange?.(u.node, col, u.patch[col]);
        }
      }
      setBulkPropVal("");
      setSelectedIds([]);
      return;
    }

    let nextVal: PropValue = rawVal.trim();
    if (rawVal === "__TRACKR_CLEAR__") {
      nextVal = "";
    } else if (isRel) {
      nextVal = formatRelationIds(parseRelationIds(rawVal));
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

    const updates: BulkPropUpdate[] = [];
    for (const n of props.nodes) {
      if (selSet.has(n.id)) updates.push({ node: n, patch: { [col]: nextVal } });
    }
    if (updates.length > 0) {
      if (batchUpdate) {
        batchUpdate(updates, `Update ${col} (${updates.length} items)`);
      } else {
        for (const u of updates) props.onQuickPropChange?.(u.node, col, u.patch[col]);
      }
    }
    setBulkPropVal("");
    setRelPickerOpen(false);
    setSelectedIds([]);
  }

  return (
    <Show
      when={
        selectedIds().length > 0 &&
        (activeView().type === "table" ||
          activeView().type === "list" ||
          activeView().type === "cards" ||
          activeView().type === "board")
      }
    >
      <div class="bulk-action-bar" ref={(el) => (barEl = el)}>
        <span class="bulk-count">{selectedIds().length} selected</span>
        <Show when={props.onQuickPropChange && editableBulkCols().length > 0}>
          {(() => {
            const col = () => effectiveBulkCol();
            const f = () => fieldByCol(col());
            const choices = () => bulkChoicesForCol(col());
            const isMulti = () => Boolean(f() && isMultiSelectField(f()!));
            const relTarget = () => (f() ? relationTargetOf(f()!) : null);
            const relCandidates = createMemo(() => {
              const tgt = relTarget();
              if (!tgt) return [];
              const all = relationCandidatesAny(poolNodes(), tgt);
              const q = relQuery().trim().toLowerCase();
              if (!q) return all.slice(0, 40);
              return all
                .filter(
                  (c) =>
                    c.title.toLowerCase().includes(q) ||
                    c.models.some((m) => m.toLowerCase().includes(q)),
                )
                .slice(0, 40);
            });
            const relSummaryLabel = () => {
              const val = bulkPropVal();
              if (!val) return `Link ${col()}…`;
              if (val === "__TRACKR_CLEAR__") return "— Clear links —";
              const ids = parseRelationIds(val);
              const titles = ids
                .map((id) => poolNodes().find((n) => n.id === id)?.title ?? `#${id}`)
                .filter(Boolean);
              return titles.length > 0 ? titles.join(", ") : `Link ${col()}…`;
            };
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
                    setRelPickerOpen(false);
                  }}
                >
                  <For each={editableBulkCols()}>
                    {(c) => <option value={c}>{c}</option>}
                  </For>
                </select>
                <Show when={isMulti()}>
                  <div class="segmented bulk-multi-mode" role="group" aria-label="Multi-select edit mode">
                    <button
                      type="button"
                      class={multiMode() === "add" ? "active" : ""}
                      title="Add tag without removing existing tags"
                      onClick={() => setMultiMode("add")}
                    >
                      Add
                    </button>
                    <button
                      type="button"
                      class={multiMode() === "remove" ? "active" : ""}
                      title="Remove tag while keeping other tags"
                      onClick={() => setMultiMode("remove")}
                    >
                      Remove
                    </button>
                    <button
                      type="button"
                      class={multiMode() === "replace" ? "active" : ""}
                      title="Replace existing tags"
                      onClick={() => setMultiMode("replace")}
                    >
                      Replace
                    </button>
                  </div>
                </Show>
                <Show
                  when={!relTarget()}
                  fallback={
                    <div class="popover-anchor">
                      <button
                        type="button"
                        class={relPickerOpen() ? "btn compact active" : "btn compact"}
                        style="max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap"
                        onClick={(e) => {
                          e.stopPropagation();
                          const next = !relPickerOpen();
                          closeAllPopovers();
                          setRelPickerOpen(next);
                          setRelQuery("");
                        }}
                      >
                        ⇄ {relSummaryLabel()}
                      </button>
                      <Show when={relPickerOpen()}>
                        <div
                          class="base-popover"
                          style="left: 0; top: calc(100% + 4px); min-width: 240px; z-index: 125"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <input
                            type="text"
                            class="input compact"
                            style="width: 100%; margin-bottom: 6px"
                            placeholder="Search pages to link…"
                            value={relQuery()}
                            ref={(el) => queueMicrotask(() => el.focus())}
                            onInput={(e) => setRelQuery(e.currentTarget.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.preventDefault();
                                e.stopPropagation();
                                setRelPickerOpen(false);
                              }
                            }}
                          />
                          <div class="popover-list" style="max-height: 220px; overflow-y: auto">
                            <For each={relCandidates()}>
                              {(cand) => {
                                const curIds = () =>
                                  bulkPropVal() === "__TRACKR_CLEAR__" ? [] : parseRelationIds(bulkPropVal());
                                const active = () => curIds().includes(cand.id);
                                return (
                                  <button
                                    type="button"
                                    class={active() ? "popover-item active" : "popover-item"}
                                    onClick={() => {
                                      const cur = curIds();
                                      const next = cur.includes(cand.id)
                                        ? cur.filter((x) => x !== cand.id)
                                        : [...cur, cand.id];
                                      setBulkPropVal(next.length > 0 ? String(formatRelationIds(next)) : "");
                                    }}
                                  >
                                    <span class="base-view-icon">{viewIcon(pageViewOf(cand))}</span>
                                    <span class="popover-item-label">{cand.title || "Untitled"}</span>
                                    <Show when={active()}>
                                      <span class="popover-check">✓</span>
                                    </Show>
                                  </button>
                                );
                              }}
                            </For>
                            <Show when={relCandidates().length === 0}>
                              <div class="muted" style="padding: 6px 8px; font-size: 11.5px">
                                No matching pages
                              </div>
                            </Show>
                          </div>
                          <div class="popover-divider" />
                          <button
                            type="button"
                            class={bulkPropVal() === "__TRACKR_CLEAR__" ? "popover-item active" : "popover-item"}
                            onClick={() => {
                              setBulkPropVal("__TRACKR_CLEAR__");
                              setRelPickerOpen(false);
                            }}
                          >
                            <span>×</span>
                            <span>Clear links</span>
                          </button>
                        </div>
                      </Show>
                    </div>
                  }
                >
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
                        <option value="">
                          {isMulti()
                            ? multiMode() === "add"
                              ? `Add to ${col()}…`
                              : multiMode() === "remove"
                                ? `Remove from ${col()}…`
                                : `Set ${col()}…`
                            : `Set ${col()}…`}
                        </option>
                        <For each={choices()}>
                          {(ch) => <option value={ch}>{ch}</option>}
                        </For>
                        <Show when={!isMulti() || multiMode() === "replace"}>
                          <option value="__TRACKR_CLEAR__">— Clear value —</option>
                        </Show>
                      </select>
                    </Show>
                  </Show>
                </Show>
                <button
                  type="button"
                  class="btn primary compact"
                  disabled={
                    (f()?.widget === "checkbox" || isChoiceMode() || Boolean(relTarget())) &&
                    bulkPropVal() === ""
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
                    const next = !autoMenuOpen();
                    closeAllPopovers();
                    setAutoMenuOpen(next);
                  }}
                >
                  <IconZap size={11} /> More <IconChevronsUpDown size={11} class="base-caret" />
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
        <Show when={props.onMoveNode}>
          <div class="popover-anchor">
            <button
              type="button"
              class={moveMenuOpen() ? "btn compact active" : "btn compact"}
              title="Move selected items to another page or collection"
              onClick={(e) => {
                e.stopPropagation();
                const next = !moveMenuOpen();
                closeAllPopovers();
                setMoveMenuOpen(next);
                setMoveQuery("");
              }}
            >
              Move to <IconChevronsUpDown size={11} class="base-caret" />
            </button>
            <Show when={moveMenuOpen()}>
              <div
                class="base-popover"
                style="left: 0; top: calc(100% + 4px); min-width: 240px; z-index: 120"
                onClick={(e) => e.stopPropagation()}
              >
                <div class="popover-label">Move {selectedIds().length} items to</div>
                <input
                  type="text"
                  class="input compact"
                  style="width: 100%; margin: 4px 0 6px"
                  placeholder="Search destination page…"
                  value={moveQuery()}
                  ref={(el) => queueMicrotask(() => el.focus())}
                  onInput={(e) => setMoveQuery(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      setMoveMenuOpen(false);
                    }
                  }}
                />
                <div class="popover-list" style="max-height: 220px; overflow-y: auto">
                  <For each={moveDestinations()}>
                    {(dest) => (
                      <button
                        type="button"
                        class="popover-item"
                        onClick={() => {
                          const targets = selectedNodes();
                          setMoveMenuOpen(false);
                          setSelectedIds([]);
                          const batchMove = resolveBatchMoveNodes();
                          if (targets.length > 1 && batchMove) {
                            batchMove(targets, dest.id);
                            return;
                          }
                          for (const t of targets) {
                            props.onMoveNode?.(t, dest.id);
                          }
                        }}
                      >
                        <span class="base-view-icon">{viewIcon(pageViewOf(dest))}</span>
                        <span class="popover-item-label">{dest.title || "Untitled"}</span>
                      </button>
                    )}
                  </For>
                  <Show when={moveDestinations().length === 0}>
                    <div class="muted" style="padding: 6px 8px; font-size: 11.5px">
                      No matching destinations
                    </div>
                  </Show>
                </div>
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
