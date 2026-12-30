import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import {
  isMultiSelectField,
  relationCandidatesAny,
  relationTargetOf,
  type BaseFilter,
  type FormField,
  type SavedBaseView,
  type TrackrNode,
} from "../api";
import { isZeroArgFilterOp, makeViewId } from "../collectionEngine";
import { AMOUNT_OPS, DATE_EXPR_OPS } from "../filterEval";
import { compileFilterScript, filtersToScript, type FormulaVal } from "../formulas";
import { currentUser } from "../app/access";
import { usePopoverAlign } from "./popoverAlign";
import {
  FILTER_OPERATOR_OPTIONS,
  defaultFilterOpForField,
  filterOpLabel,
  filterOperatorsForField,
  formatFilterValueDisplay,
  inferFilterFieldKind,
  type FilterFieldKind,
} from "./filterOperators";

export {
  FILTER_OPERATOR_OPTIONS,
  defaultFilterOpForField,
  filterOpLabel,
  filterOperatorsForField,
  formatFilterValueDisplay,
  inferFilterFieldKind,
  type FilterFieldKind,
};

export interface FilterPopoverProps {
  activeView: SavedBaseView;
  filterTab: "rules" | "script";
  filterableFields: string[];
  allColumns: string[];
  nodes: TrackrNode[];
  poolNodes: TrackrNode[];
  hostNode?: { id: number; title: string } | null;
  fieldByCol?: (col: string) => FormField | undefined;
  choicesForCol?: (col: string) => string[];
  resolveScriptField: (node: TrackrNode, name: string, pool: TrackrNode[]) => FormulaVal;
  onToggleFilterPinned?: (id: string) => void;
  onToggleFilterEnabled?: (id: string) => void;
  onSetFilterTab: (tab: "rules" | "script") => void;
  onPatchActiveView: (patch: Partial<SavedBaseView>) => void;
  onClose: () => void;
}

export function FilterPopover(props: FilterPopoverProps) {
  const initialField = props.allColumns.length > 0 ? props.allColumns[0] : "title";
  const [draftField, setDraftField] = createSignal(initialField);
  const [draftOp, setDraftOp] = createSignal<string>(
    defaultFilterOpForField(initialField, props.fieldByCol?.(initialField), props.nodes),
  );
  const [draftVal, setDraftVal] = createSignal("");
  const [draftJoin, setDraftJoin] = createSignal<"and" | "or">("and");
  const [editingRuleId, setEditingRuleId] = createSignal<string | null>(null);
  const [editField, setEditField] = createSignal("");
  const [editOp, setEditOp] = createSignal<string>("is");
  const [editVal, setEditVal] = createSignal("");
  const [confirmConvert, setConfirmConvert] = createSignal(false);
  const [convertedBackup, setConvertedBackup] = createSignal<{
    filters: BaseFilter[];
    prevScript: string | undefined;
  } | null>(null);

  const isDateFieldName = (f: string) =>
    inferFilterFieldKind(f, props.fieldByCol?.(f), props.nodes) === "date";

  const draftOpOptions = createMemo(() =>
    filterOperatorsForField(draftField(), props.fieldByCol?.(draftField()), props.nodes, draftOp()),
  );
  const editOpOptions = createMemo(() =>
    filterOperatorsForField(editField(), props.fieldByCol?.(editField()), props.nodes, editOp()),
  );
  const [filterScriptDraft, setFilterScriptDraft] = createSignal<string | null>(null);
  let filterScriptEl: HTMLTextAreaElement | undefined;
  let filterScriptTimer: number | undefined;
  const popoverPos = usePopoverAlign(520, () => [props.activeView.filters.length, props.filterTab]);

  onCleanup(() => {
    if (filterScriptTimer !== undefined) window.clearTimeout(filterScriptTimer);
  });

  const activeFilterScriptText = () => (props.activeView.filterScript ?? "").trim();
  const liveFilterScriptText = () =>
    filterScriptDraft() !== null ? filterScriptDraft()! : (props.activeView.filterScript ?? "");

  const compiledDraftScript = createMemo(() => compileFilterScript(liveFilterScriptText()));

  const draftScriptMatchCount = createMemo(() => {
    const compiled = compiledDraftScript();
    if (!compiled.ok) return null;
    if (compiled.empty) return props.nodes.length;
    const pool = props.poolNodes;
    const activeUsername = currentUser()?.username ?? "";
    let count = 0;
    for (const n of props.nodes) {
      if (
        compiled.test(n, {
          allNodes: pool,
          currentUser: activeUsername,
          hostNode: props.hostNode ?? undefined,
          resolveField: (nd, name) => props.resolveScriptField(nd, name, pool),
        })
      ) {
        count++;
      }
    }
    return count;
  });

  function renderTypedValueControl(
    field: () => string,
    op: () => string,
    val: () => string,
    setVal: (next: string) => void,
    autoFocus = false,
  ) {
    const fld = () => props.fieldByCol?.(field());
    const fieldKind = () => inferFilterFieldKind(field(), fld(), props.nodes);
    const isAmount = () => AMOUNT_OPS.has(op());
    const isDateExpr = () => DATE_EXPR_OPS.has(op()) || isDateFieldName(field());
    const isNumberField = () => fieldKind() === "number" && !isAmount() && !DATE_EXPR_OPS.has(op());
    const isCheck = () => fieldKind() === "checkbox" && !isAmount() && !DATE_EXPR_OPS.has(op());
    const relTarget = () => (!isAmount() && !DATE_EXPR_OPS.has(op()) && fld() ? relationTargetOf(fld()!) : null);
    const isSelectLike = () => {
      const f = fld();
      if (!f || isAmount() || DATE_EXPR_OPS.has(op())) return false;
      return f.widget === "select" || isMultiSelectField(f);
    };
    const choices = () => (isSelectLike() ? (props.choicesForCol?.(field()) ?? fld()?.choices ?? []) : []);
    const isSingleChoiceOp = () =>
      op() === "is" || op() === "is_not" || op() === "contains" || op() === "does_not_contain";

    if (isAmount()) {
      return (
        <input
          class="input compact"
          style="flex: 1; min-width: 96px"
          autofocus={autoFocus}
          value={val()}
          onInput={(e) => setVal(e.currentTarget.value)}
          placeholder="e.g. 7 days, 2 weeks, 1 month"
        />
      );
    }

    if (isCheck()) {
      return (
        <select
          class="input compact"
          style="flex: 1; min-width: 96px"
          value={val()}
          onChange={(e) => setVal(e.currentTarget.value)}
        >
          <option value="">Choose…</option>
          <option value="true">Checked</option>
          <option value="false">Unchecked</option>
        </select>
      );
    }

    if (relTarget()) {
      const candidates = () => relationCandidatesAny(props.poolNodes, relTarget()!).slice(0, 60);
      return (
        <div class="row" style="flex: 1; gap: 4px; min-width: 120px">
          <input
            class="input compact"
            style="flex: 1; min-width: 84px"
            list={`filter-rel-list-${field().replace(/\W+/g, "_")}`}
            autofocus={autoFocus}
            value={val()}
            onInput={(e) => setVal(e.currentTarget.value)}
            placeholder="Page title or This page…"
          />
          <datalist id={`filter-rel-list-${field().replace(/\W+/g, "_")}`}>
            <option value="{{self}}">This page</option>
            <For each={candidates()}>
              {(c) => <option value={c.title} />}
            </For>
          </datalist>
          <button
            type="button"
            class={val() === "{{self}}" ? "btn compact active" : "btn compact"}
            style="padding: 3px 6px; font-size: 11px; flex-shrink: 0"
            title={
              props.hostNode
                ? `Match this page (${props.hostNode.title})`
                : "Match the host page"
            }
            onClick={() => setVal("{{self}}")}
          >
            This page
          </button>
        </div>
      );
    }

    if (isSelectLike() && choices().length > 0 && isSingleChoiceOp()) {
      return (
        <select
          class="input compact"
          style="flex: 1; min-width: 96px"
          value={val()}
          onChange={(e) => setVal(e.currentTarget.value)}
        >
          <option value="">Select {field()}…</option>
          <For each={choices()}>{(ch) => <option value={ch}>{ch}</option>}</For>
          <Show when={val() && !choices().includes(val())}>
            <option value={val()}>{val()}</option>
          </Show>
        </select>
      );
    }

    return (
      <>
        <input
          class="input compact"
          style="flex: 1; min-width: 96px"
          autofocus={autoFocus}
          value={val()}
          onInput={(e) => setVal(e.currentTarget.value)}
          placeholder={
            op() === "is_any_of" || op() === "is_none_of"
              ? choices().length > 0
                ? choices().slice(0, 3).join(", ")
                : "a, b, c..."
              : isDateExpr()
                ? "YYYY-MM-DD or today"
                : isNumberField()
                  ? "Enter number…"
                  : "Enter value…"
          }
        />
        <Show
          when={isDateExpr()}
          fallback={
            <Show when={!isNumberField()}>
              <button
                type="button"
                class={val() === "{{self}}" ? "btn compact active" : "btn compact"}
                style="padding: 3px 6px; font-size: 11px; flex-shrink: 0"
                title={
                  props.hostNode
                    ? `Match this page (${props.hostNode.title}) — works in templates & relations`
                    : "Match the host page (great for templates & relations)"
                }
                onClick={() => setVal("{{self}}")}
              >
                This page
              </button>
              <button
                type="button"
                class={val() === "{{user}}" ? "btn compact active" : "btn compact"}
                style="padding: 3px 6px; font-size: 11px; flex-shrink: 0"
                title={
                  currentUser()?.username
                    ? `Match current user (${currentUser()!.username}) — same as me() in Script`
                    : "Match the signed-in user — same as me() in Script"
                }
                onClick={() => setVal("{{user}}")}
              >
                Me
              </button>
            </Show>
          }
        >
          <input
            type="date"
            class="input compact filter-date-pick"
            title="Pick a date"
            aria-label="Pick a date"
            value={/^\d{4}-\d{2}-\d{2}$/.test(val().trim()) ? val().trim() : ""}
            onChange={(e) => {
              if (e.currentTarget.value) setVal(e.currentTarget.value);
            }}
          />
        </Show>
      </>
    );
  }

  function addFilter(ev: SubmitEvent) {
    ev.preventDefault();
    const op = draftOp();
    const zeroArg = isZeroArgFilterOp(op as BaseFilter["op"]);
    if (!zeroArg && !draftVal().trim()) return;
    const join = props.activeView.filters.length > 0 && draftJoin() === "or" ? "or" : undefined;
    const nextFilter: BaseFilter = {
      id: makeViewId(),
      field: draftField(),
      op: op as BaseFilter["op"],
      value: zeroArg ? "" : draftVal().trim(),
      ...(join ? { join } : {}),
    };
    props.onPatchActiveView({ filters: [...props.activeView.filters, nextFilter] });
    setDraftVal("");
  }

  function startEditRule(f: BaseFilter) {
    setEditingRuleId(f.id);
    setEditField(f.field);
    setEditOp(f.op);
    setEditVal(f.value ?? "");
  }

  function commitEditRule(id: string) {
    const op = editOp();
    const zeroArg = isZeroArgFilterOp(op as BaseFilter["op"]);
    if (!zeroArg && !editVal().trim()) return;
    props.onPatchActiveView({
      filters: props.activeView.filters.map((f) =>
        f.id === id
          ? {
              ...f,
              field: editField(),
              op: op as BaseFilter["op"],
              value: zeroArg ? "" : editVal().trim(),
            }
          : f,
      ),
    });
    setEditingRuleId(null);
  }

  function toggleFilterJoin(id: string) {
    props.onPatchActiveView({
      filters: props.activeView.filters.map((f) =>
        f.id === id ? { ...f, join: f.join === "or" ? "and" : "or" } : f,
      ),
    });
  }

  function togglePinned(id: string) {
    if (props.onToggleFilterPinned) {
      props.onToggleFilterPinned(id);
    } else {
      props.onPatchActiveView({
        filters: props.activeView.filters.map((f) =>
          f.id === id ? { ...f, pinned: !f.pinned } : f,
        ),
      });
    }
  }

  function toggleEnabled(id: string) {
    if (props.onToggleFilterEnabled) {
      props.onToggleFilterEnabled(id);
    } else {
      props.onPatchActiveView({
        filters: props.activeView.filters.map((f) =>
          f.id === id ? { ...f, disabled: !f.disabled } : f,
        ),
      });
    }
  }

  function removeFilter(id: string) {
    if (editingRuleId() === id) setEditingRuleId(null);
    props.onPatchActiveView({
      filters: props.activeView.filters.filter((f) => f.id !== id),
    });
  }

  function applyFilterScript(raw: string) {
    if (filterScriptTimer !== undefined) {
      window.clearTimeout(filterScriptTimer);
      filterScriptTimer = undefined;
    }
    const trimmed = raw.trim();
    const compiled = compileFilterScript(trimmed);
    if (!compiled.ok) return false;
    props.onPatchActiveView({ filterScript: trimmed || undefined });
    setFilterScriptDraft(null);
    return true;
  }

  function clearFilterScript() {
    if (filterScriptTimer !== undefined) {
      window.clearTimeout(filterScriptTimer);
      filterScriptTimer = undefined;
    }
    setFilterScriptDraft(null);
    props.onPatchActiveView({ filterScript: undefined });
  }

  function insertIntoFilterScript(snippet: string) {
    const cur = liveFilterScriptText();
    if (filterScriptEl) {
      const start = filterScriptEl.selectionStart ?? cur.length;
      const end = filterScriptEl.selectionEnd ?? cur.length;
      const prefix = start > 0 && !/[\s(]$/.test(cur.slice(0, start)) ? " " : "";
      const next = cur.slice(0, start) + prefix + snippet + cur.slice(end);
      setFilterScriptDraft(next);
      const caret = start + prefix.length + snippet.length;
      queueMicrotask(() => {
        filterScriptEl?.focus();
        filterScriptEl?.setSelectionRange(caret, caret);
      });
    } else {
      const sep = cur.trim() && !/(&&|\|\||and|or|\()$/i.test(cur.trim()) ? " && " : "";
      setFilterScriptDraft(cur + sep + snippet);
    }
  }

  return (
    <div
      ref={popoverPos.ref}
      class="base-popover filter-popover"
      style={`${popoverPos.alignStyle()}; width: max-content; min-width: 480px; max-width: min(640px, calc(100vw - 24px))`}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          if (confirmConvert()) {
            setConfirmConvert(false);
            return;
          }
          if (editingRuleId() !== null) {
            setEditingRuleId(null);
            return;
          }
          props.onClose();
        }
      }}
    >
      <div class="popover-head-row">
        <div class="popover-label" style="margin: 0">
          Filter · {props.activeView.name}
        </div>
        <div class="segmented filter-mode-tabs">
          <button
            type="button"
            class={props.filterTab === "rules" ? "active" : ""}
            onClick={() => props.onSetFilterTab("rules")}
          >
            Rules
            <Show when={props.activeView.filters.length > 0}>
              <span class="filter-tab-count">{props.activeView.filters.length}</span>
            </Show>
          </button>
          <button
            type="button"
            class={props.filterTab === "script" ? "active" : ""}
            onClick={() => {
              props.onSetFilterTab("script");
              queueMicrotask(() => filterScriptEl?.focus());
            }}
          >
            ƒ Script
            <Show when={activeFilterScriptText().length > 0}>
              <span class="filter-tab-dot" />
            </Show>
          </button>
        </div>
      </div>

      <Show
        when={props.filterTab === "script"}
        fallback={
          <>
            <Show when={props.activeView.filters.length > 0}>
              <div class="popover-list" style="margin-top: 8px; margin-bottom: 6px">
                <For each={props.activeView.filters}>
                  {(f, idx) => (
                    <Show
                      when={editingRuleId() === f.id}
                      fallback={
                        <div
                          class={f.disabled ? "popover-filter-row is-disabled" : "popover-filter-row"}
                        >
                          <Show when={idx() > 0}>
                            <button
                              type="button"
                              class={f.join === "or" ? "filter-join-btn is-or" : "filter-join-btn"}
                              title="Toggle AND / OR combinator (AND binds tighter than OR)"
                              onClick={() => toggleFilterJoin(f.id)}
                            >
                              {f.join === "or" ? "OR" : "AND"}
                            </button>
                          </Show>
                          <button
                            type="button"
                            class={f.pinned ? "filter-pin active" : "filter-pin"}
                            title={f.pinned ? "Unpin from quick-filter bar" : "Pin to quick-filter bar"}
                            onClick={() => togglePinned(f.id)}
                          >
                            ★
                          </button>
                          <input
                            type="checkbox"
                            class="filter-enable-chk"
                            checked={!f.disabled}
                            title={f.disabled ? "Resume filter rule" : "Pause filter rule"}
                            onChange={() => toggleEnabled(f.id)}
                          />
                          <button
                            type="button"
                            class="filter-rule-edit-btn"
                            title="Click to edit rule inline"
                            onClick={() => startEditRule(f)}
                          >
                            <span class="muted">{f.field}</span>{" "}
                            <span class="muted">{filterOpLabel(f.op)}</span>{" "}
                            <Show when={f.value}>
                              <strong title={f.value === "{{self}}" || f.value === "{{user}}" ? f.value : undefined}>
                                {formatFilterValueDisplay(f.value)}
                              </strong>
                            </Show>
                          </button>
                          <button
                            type="button"
                            class="filter-x"
                            style="margin-left: auto"
                            title="Remove filter"
                            onClick={() => removeFilter(f.id)}
                          >
                            ×
                          </button>
                        </div>
                      }
                    >
                      <form
                        class="popover-filter-form filter-rule-inline-edit"
                        onSubmit={(e) => {
                          e.preventDefault();
                          commitEditRule(f.id);
                        }}
                      >
                        <select
                          class="input compact"
                          value={editField()}
                          onChange={(e) => {
                            const nextField = e.currentTarget.value;
                            setEditField(nextField);
                            const nextFld = props.fieldByCol?.(nextField);
                            const validOps = filterOperatorsForField(nextField, nextFld, props.nodes);
                            if (!validOps.some((o) => o.value === editOp())) {
                              setEditOp(defaultFilterOpForField(nextField, nextFld, props.nodes));
                              setEditVal("");
                            }
                          }}
                        >
                          <For each={props.filterableFields}>
                            {(col) => <option value={col}>{col}</option>}
                          </For>
                        </select>
                        <select
                          class="input compact"
                          value={editOp()}
                          onChange={(e) => setEditOp(e.currentTarget.value)}
                        >
                          <For each={editOpOptions()}>
                            {(opt) => <option value={opt.value}>{opt.label}</option>}
                          </For>
                        </select>
                        <Show when={!isZeroArgFilterOp(editOp() as BaseFilter["op"])}>
                          {renderTypedValueControl(editField, editOp, editVal, setEditVal, true)}
                        </Show>
                        <button type="submit" class="btn primary compact">
                          Save
                        </button>
                        <button
                          type="button"
                          class="popover-ghost"
                          onClick={() => setEditingRuleId(null)}
                        >
                          Cancel
                        </button>
                      </form>
                    </Show>
                  )}
                </For>
              </div>
            </Show>

            <form class="popover-filter-form" style="margin-top: 8px" onSubmit={addFilter}>
              <Show when={props.activeView.filters.length > 0}>
                <select
                  class="input compact"
                  style="width: 66px; flex-shrink: 0"
                  aria-label="Combine with previous filter"
                  value={draftJoin()}
                  onChange={(e) => setDraftJoin(e.currentTarget.value as "and" | "or")}
                >
                  <option value="and">AND</option>
                  <option value="or">OR</option>
                </select>
              </Show>
              <select
                class="input compact"
                style="min-width: 0; max-width: 128px; flex: 0 1 auto"
                value={draftField()}
                onChange={(e) => {
                  const nextField = e.currentTarget.value;
                  setDraftField(nextField);
                  const nextFld = props.fieldByCol?.(nextField);
                  const validOps = filterOperatorsForField(nextField, nextFld, props.nodes);
                  const kind = inferFilterFieldKind(nextField, nextFld, props.nodes);
                  if (!validOps.some((o) => o.value === draftOp()) || kind === "checkbox" || kind === "select") {
                    setDraftOp(defaultFilterOpForField(nextField, nextFld, props.nodes));
                    setDraftVal("");
                  }
                }}
              >
                <For each={props.filterableFields}>{(f) => <option value={f}>{f}</option>}</For>
              </select>
              <select
                class="input compact"
                style="min-width: 0; max-width: 132px; flex: 0 1 auto"
                value={draftOp()}
                onChange={(e) => setDraftOp(e.currentTarget.value)}
              >
                <For each={draftOpOptions()}>
                  {(opt) => <option value={opt.value}>{opt.label}</option>}
                </For>
              </select>
              <Show when={!isZeroArgFilterOp(draftOp() as BaseFilter["op"])}>
                {renderTypedValueControl(draftField, draftOp, draftVal, setDraftVal, true)}
              </Show>
              <button type="submit" class="btn primary compact">
                Add
              </button>
            </form>

            <Show when={props.activeView.filters.length > 0}>
              <Show
                when={confirmConvert()}
                fallback={
                  <div class="filter-rules-footer">
                    <button
                      type="button"
                      class="link-btn"
                      title="Convert visual rules into an editable filter script (one-way conversion)"
                      onClick={() => setConfirmConvert(true)}
                    >
                      Convert rules to Script →
                    </button>
                    <button
                      type="button"
                      class="link-btn"
                      onClick={() => props.onPatchActiveView({ filters: [] })}
                    >
                      Clear rules
                    </button>
                  </div>
                }
              >
                <div
                  class="filter-rules-footer"
                  style="gap: 8px; align-items: center; flex-wrap: wrap; background: var(--subtle-bg); border: 1px solid var(--border); border-radius: 6px; padding: 6px 8px; margin-top: 8px"
                >
                  <span style="font-size: 11.5px; color: var(--text-soft); flex: 1; min-width: 180px">
                    Convert {props.activeView.filters.length}{" "}
                    {props.activeView.filters.length === 1 ? "rule" : "rules"} to Script? Visual rules will be cleared.
                  </span>
                  <div class="row" style="gap: 4px">
                    <button
                      type="button"
                      class="btn compact primary"
                      onClick={() => {
                        const prevFilters = [...props.activeView.filters];
                        const prevScript = props.activeView.filterScript;
                        const generated = filtersToScript(prevFilters);
                        const existing = activeFilterScriptText();
                        const combined =
                          existing && generated
                            ? `(${existing}) && (${generated})`
                            : generated || existing;
                        setConvertedBackup({ filters: prevFilters, prevScript });
                        setConfirmConvert(false);
                        props.onPatchActiveView({ filters: [], filterScript: combined || undefined });
                        setFilterScriptDraft(combined);
                        props.onSetFilterTab("script");
                        queueMicrotask(() => filterScriptEl?.focus());
                      }}
                    >
                      Convert
                    </button>
                    <button
                      type="button"
                      class="btn compact"
                      onClick={() => setConfirmConvert(false)}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              </Show>
            </Show>
          </>
        }
      >
        <div class="filter-script-box">
          <textarea
            ref={(el) => {
              filterScriptEl = el;
              queueMicrotask(() => el.focus());
              requestAnimationFrame(() => el.focus());
            }}
            class="input filter-script-input"
            rows={3}
            spellcheck={false}
            value={liveFilterScriptText()}
            placeholder={`status != "Done" && (priority == "High" || is_overdue(due))`}
            onInput={(e) => {
              const val = e.currentTarget.value;
              setFilterScriptDraft(val);
              if (filterScriptTimer !== undefined) {
                window.clearTimeout(filterScriptTimer);
              }
              filterScriptTimer = window.setTimeout(() => {
                const res = compileFilterScript(val);
                if (res.ok) {
                  props.onPatchActiveView({ filterScript: val.trim() || undefined });
                }
              }, 300);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                e.stopPropagation();
                if (filterScriptTimer !== undefined) {
                  window.clearTimeout(filterScriptTimer);
                }
                if (applyFilterScript(liveFilterScriptText())) {
                  props.onClose();
                }
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                props.onClose();
              }
            }}
          />

          <div class="filter-script-status">
            <Show
              when={compiledDraftScript().ok}
              fallback={
                <span class="filter-script-err">
                  ✕{" "}
                  {!compiledDraftScript().ok
                    ? (compiledDraftScript() as { ok: false; error: string }).error
                    : ""}
                </span>
              }
            >
              <span class="filter-script-ok">
                ✓ Matches {draftScriptMatchCount() ?? props.nodes.length} of{" "}
                {props.nodes.length}
              </span>
            </Show>
            <div class="row" style="gap: 4px">
              <Show when={convertedBackup()}>
                {(backup) => (
                  <button
                    type="button"
                    class="btn compact"
                    title="Revert conversion and restore previous visual rules"
                    onClick={() => {
                      const b = backup();
                      if (filterScriptTimer !== undefined) {
                        window.clearTimeout(filterScriptTimer);
                        filterScriptTimer = undefined;
                      }
                      setFilterScriptDraft(null);
                      setConvertedBackup(null);
                      props.onPatchActiveView({
                        filters: b.filters,
                        filterScript: b.prevScript,
                      });
                      props.onSetFilterTab("rules");
                    }}
                  >
                    ↩ Restore rules
                  </button>
                )}
              </Show>
              <Show when={liveFilterScriptText().trim().length > 0}>
                <button
                  type="button"
                  class="btn compact"
                  onClick={() => clearFilterScript()}
                >
                  Clear
                </button>
              </Show>
              <button
                type="button"
                class="btn primary compact"
                disabled={!compiledDraftScript().ok}
                onClick={() => {
                  if (applyFilterScript(liveFilterScriptText())) {
                    props.onClose();
                  }
                }}
              >
                Done
              </button>
            </div>
          </div>

          <div class="filter-script-chips">
            <span class="filter-chips-label">Fields:</span>
            <For each={["title", "body", ...props.allColumns]}>
              {(col) => {
                const token = /^[A-Za-z_][A-Za-z0-9_]*$/.test(col)
                  ? col
                  : `prop(${JSON.stringify(col)})`;
                return (
                  <button
                    type="button"
                    class="filter-chip"
                    title={`Insert ${token}`}
                    onClick={() => insertIntoFilterScript(token)}
                  >
                    {col}
                  </button>
                );
              }}
            </For>
          </div>

          <div class="filter-script-chips">
            <span class="filter-chips-label">Snippets:</span>
            <For
              each={[
                { label: "Me — me()", code: `== me()` },
                { label: "contains()", code: `contains(title, "")` },
                { label: "in()", code: `in(status, "Todo", "Doing")` },
                { label: "is_overdue()", code: `is_overdue(due)` },
                { label: "days_until()", code: `days_until(due) <= 7` },
                { label: "matches()", code: `matches(title, "^Q[1-4]")` },
                { label: "has_tag()", code: `has_tag("urgent")` },
                { label: "empty()", code: `!empty(status)` },
              ]}
            >
              {(sn) => (
                <button
                  type="button"
                  class="filter-chip snippet"
                  title={`Insert ${sn.code}`}
                  onClick={() => insertIntoFilterScript(sn.code)}
                >
                  {sn.label}
                </button>
              )}
            </For>
          </div>

          <div class="popover-footer-hint">
            <span>&& || ! · and or not · == != &gt; &lt;</span>
            <span>⌘↵ done · Esc</span>
          </div>
        </div>
      </Show>
    </div>
  );
}
