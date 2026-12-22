import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import type { BaseFilter, SavedBaseView, TrackrNode } from "../api";
import { isZeroArgFilterOp, makeViewId } from "../collectionEngine";
import { compileFilterScript, filtersToScript, type FormulaVal } from "../formulas";
import { currentUser } from "../app/access";

export interface FilterPopoverProps {
  activeView: SavedBaseView;
  filterTab: "rules" | "script";
  filterableFields: string[];
  allColumns: string[];
  nodes: TrackrNode[];
  poolNodes: TrackrNode[];
  hostNode?: { id: number; title: string } | null;
  resolveScriptField: (node: TrackrNode, name: string, pool: TrackrNode[]) => FormulaVal;
  onSetFilterTab: (tab: "rules" | "script") => void;
  onPatchActiveView: (patch: Partial<SavedBaseView>) => void;
  onClose: () => void;
}

export function FilterPopover(props: FilterPopoverProps) {
  const [draftField, setDraftField] = createSignal(
    props.allColumns.length > 0 ? props.allColumns[0] : "title",
  );
  const [draftOp, setDraftOp] = createSignal<BaseFilter["op"]>("contains");
  const [draftVal, setDraftVal] = createSignal("");
  const [draftJoin, setDraftJoin] = createSignal<"and" | "or">("and");
  const isDraftDateField = () => {
    const f = draftField();
    if (/date|due|deadline|updated_at|created_at/i.test(f)) return true;
    return props.nodes.slice(0, 20).some((n) => {
      const v = n.props?.[f];
      return typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v.trim());
    });
  };
  const [filterScriptDraft, setFilterScriptDraft] = createSignal<string | null>(null);
  let filterScriptEl: HTMLTextAreaElement | undefined;
  let filterScriptTimer: number | undefined;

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

  function addFilter(ev: SubmitEvent) {
    ev.preventDefault();
    const zeroArg = isZeroArgFilterOp(draftOp());
    if (!zeroArg && !draftVal().trim()) return;
    const join = props.activeView.filters.length > 0 && draftJoin() === "or" ? "or" : undefined;
    const nextFilter: BaseFilter = {
      id: makeViewId(),
      field: draftField(),
      op: draftOp(),
      value: zeroArg ? "" : draftVal().trim(),
      ...(join ? { join } : {}),
    };
    props.onPatchActiveView({ filters: [...props.activeView.filters, nextFilter] });
    setDraftVal("");
  }

  function toggleFilterJoin(id: string) {
    props.onPatchActiveView({
      filters: props.activeView.filters.map((f) =>
        f.id === id ? { ...f, join: f.join === "or" ? "and" : "or" } : f,
      ),
    });
  }

  function removeFilter(id: string) {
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
      class="base-popover filter-popover"
      style="right: 0; min-width: 380px; max-width: 440px"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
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
                    <div class="popover-filter-row">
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
                      <span class="muted">{f.field}</span>
                      <span class="muted">{f.op.replace(/_/g, " ")}</span>
                      <strong>{f.value}</strong>
                      <button
                        type="button"
                        class="filter-x"
                        style="margin-left: auto"
                        onClick={() => removeFilter(f.id)}
                      >
                        ×
                      </button>
                    </div>
                  )}
                </For>
              </div>
            </Show>

            <form class="popover-filter-form" style="margin-top: 8px" onSubmit={addFilter}>
              <Show when={props.activeView.filters.length > 0}>
                <select
                  class="input compact"
                  style="width: 58px; flex-shrink: 0"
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
                value={draftField()}
                onChange={(e) => setDraftField(e.currentTarget.value)}
              >
                <For each={props.filterableFields}>{(f) => <option value={f}>{f}</option>}</For>
              </select>
              <select
                class="input compact"
                value={draftOp()}
                onChange={(e) => setDraftOp(e.currentTarget.value as BaseFilter["op"])}
              >
                <option value="is">is</option>
                <option value="is_not">is not</option>
                <option value="is_any_of">is any of</option>
                <option value="is_none_of">is none of</option>
                <option value="contains">contains</option>
                <option value="gt">&gt;</option>
                <option value="lt">&lt;</option>
                <option value="is_today">is today</option>
                <option value="is_overdue">is overdue</option>
                <option value="is_today_or_overdue">is today or overdue</option>
                <option value="this_week">this week</option>
                <option value="this_month">this month</option>
                <option value="last_week">last week</option>
                <option value="last_month">last month</option>
                <option value="is_empty">is empty</option>
                <option value="is_not_empty">is not empty</option>
              </select>
              <Show when={!isZeroArgFilterOp(draftOp())}>
                <input
                  class="input compact"
                  style="flex: 1; min-width: 96px"
                  autofocus
                  value={draftVal()}
                  onInput={(e) => setDraftVal(e.currentTarget.value)}
                  placeholder={
                    draftOp() === "is_any_of" || draftOp() === "is_none_of"
                      ? "a, b, c..."
                      : isDraftDateField()
                        ? "YYYY-MM-DD or today"
                        : "value, {{self}}, {{user}}..."
                  }
                />
                <Show
                  when={isDraftDateField()}
                  fallback={
                    <>
                      <button
                        type="button"
                        class="btn compact"
                        style="padding: 3px 6px; font-size: 11px; flex-shrink: 0"
                        title={
                          props.hostNode
                            ? `Match this page (${props.hostNode.title}) — works in templates & relations`
                            : "Match the host page (great for templates & relations)"
                        }
                        onClick={() => setDraftVal("{{self}}")}
                      >
                        {"{{self}}"}
                      </button>
                      <button
                        type="button"
                        class="btn compact"
                        style="padding: 3px 6px; font-size: 11px; flex-shrink: 0"
                        title={
                          currentUser()?.username
                            ? `Match current user (${currentUser()!.username})`
                            : "Match the signed-in user's username"
                        }
                        onClick={() => setDraftVal("{{user}}")}
                      >
                        {"{{user}}"}
                      </button>
                    </>
                  }
                >
                  <input
                    type="date"
                    class="input compact filter-date-pick"
                    title="Pick a date"
                    aria-label="Pick a date"
                    value={/^\d{4}-\d{2}-\d{2}$/.test(draftVal().trim()) ? draftVal().trim() : ""}
                    onChange={(e) => {
                      if (e.currentTarget.value) setDraftVal(e.currentTarget.value);
                    }}
                  />
                </Show>
              </Show>
              <button type="submit" class="btn primary compact">
                Add
              </button>
            </form>

            <Show when={props.activeView.filters.length > 0}>
              <div class="filter-rules-footer">
                <button
                  type="button"
                  class="link-btn"
                  style="font-size: 11.5px"
                  title="Convert visual rules into an editable filter script"
                  onClick={() => {
                    const generated = filtersToScript(props.activeView.filters);
                    const existing = activeFilterScriptText();
                    const combined =
                      existing && generated
                        ? `(${existing}) && (${generated})`
                        : generated || existing;
                    props.onPatchActiveView({ filters: [], filterScript: combined || undefined });
                    setFilterScriptDraft(combined);
                    props.onSetFilterTab("script");
                    queueMicrotask(() => filterScriptEl?.focus());
                  }}
                >
                  Convert rules to Script →
                </button>
                <button
                  type="button"
                  class="link-btn"
                  style="font-size: 11.5px"
                  onClick={() => props.onPatchActiveView({ filters: [] })}
                >
                  Clear rules
                </button>
              </div>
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
                { label: "me()", code: `== me()` },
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
