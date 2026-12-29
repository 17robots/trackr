import { createSignal, For, Show } from "solid-js";
import { AMOUNT_UNITS, FILTER_OPS, fieldLabel, filterValueKind, type AutomationFilter, type PageScope } from "./model";
import type { MatchPreview } from "../api";
import type { PickOption } from "./fields";
import { IconX } from "../Icons";

// The automation builder's filter rows (field, op, value with amount and
// relative-date inputs), its page scope picker and its "Preview matches".

/** "1 month" -> { n: "1", unit: "months" }. */
function splitAmount(v: string): { n: string; unit: string } {
  const m = /^(\d+)\s*([A-Za-z]+)$/.exec(v.trim());
  if (!m) return { n: "1", unit: "days" };
  const word = m[2].toLowerCase().replace(/s$/, "");
  const unit = AMOUNT_UNITS.find((u) => u.startsWith(word === "min" ? "minute" : word)) ?? "days";
  return { n: m[1], unit };
}

function joinAmount(n: string, unit: string): string {
  const count = Math.max(0, Math.round(Number(n) || 0));
  return `${count} ${count === 1 ? unit.replace(/s$/, "") : unit}`;
}

/** "today + 7 days" -> base today, offset 7, unit days; "2026-05-01 - 1 month" -> base the date. */
function splitDateExpr(v: string): { base: string; offset: string; unit: string } {
  const m = /^(today|now|\d{4}-\d{2}-\d{2})(?:\s*([+-])\s*(\d+)\s*([A-Za-z]+))?$/i.exec(v.trim());
  if (!m) return { base: "today", offset: "0", unit: "days" };
  const a = m[3] ? splitAmount(`${m[3]} ${m[4]}`) : { n: "0", unit: "days" };
  return { base: m[1].toLowerCase(), offset: m[2] === "-" ? `-${a.n}` : a.n, unit: a.unit };
}

function joinDateExpr(base: string, offset: string, unit: string): string {
  const n = Math.round(Number(offset) || 0);
  if (n === 0) return base;
  return `${base} ${n < 0 ? "-" : "+"} ${joinAmount(String(Math.abs(n)), unit)}`;
}

function AmountInput(props: { value: string; onChange: (v: string) => void }) {
  const parts = () => splitAmount(props.value);
  return (
    <span class="auto-amount">
      <input
        class="input compact auto-amount-n"
        type="number"
        min="0"
        value={parts().n}
        aria-label="Amount"
        onInput={(e) => props.onChange(joinAmount(e.currentTarget.value, parts().unit))}
      />
      <select class="input compact" value={parts().unit} aria-label="Unit" onChange={(e) => props.onChange(joinAmount(parts().n, e.currentTarget.value))}>
        <For each={AMOUNT_UNITS}>{(u) => <option value={u}>{u}</option>}</For>
      </select>
    </span>
  );
}

function DateExprInput(props: { value: string; onChange: (v: string) => void }) {
  const parts = () => splitDateExpr(props.value);
  const isDate = () => /^\d{4}-/.test(parts().base);
  return (
    <span class="auto-amount">
      <select
        class="input compact"
        aria-label="From"
        value={isDate() ? "date" : parts().base}
        onChange={(e) => {
          const v = e.currentTarget.value;
          const base = v === "date" ? new Date().toISOString().slice(0, 10) : v;
          props.onChange(joinDateExpr(base, parts().offset, parts().unit));
        }}
      >
        <option value="today">today</option>
        <option value="now">now</option>
        <option value="date">a date…</option>
      </select>
      <Show when={isDate()}>
        <input class="input compact" type="date" value={parts().base} onInput={(e) => props.onChange(joinDateExpr(e.currentTarget.value || "today", parts().offset, parts().unit))} />
      </Show>
      <input
        class="input compact auto-amount-n"
        type="number"
        value={parts().offset}
        title="Plus or minus (e.g. 7 or -7)"
        aria-label="Plus or minus"
        onInput={(e) => props.onChange(joinDateExpr(parts().base, e.currentTarget.value, parts().unit))}
      />
      <select class="input compact" value={parts().unit} aria-label="Unit" onChange={(e) => props.onChange(joinDateExpr(parts().base, parts().offset, e.currentTarget.value))}>
        <For each={AMOUNT_UNITS}>{(u) => <option value={u}>{u}</option>}</For>
      </select>
    </span>
  );
}

/** Rows of field, op and value; all must hold. */
export function FilterRows(props: {
  rows: AutomationFilter[];
  fields: string[];
  addLabel: string;
  /** A hint under the rows, e.g. that values may use {{item.id}}. */
  hint?: string;
  set: (fn: (rows: AutomationFilter[]) => void) => void;
}) {
  const listId = `auto-fields-${Math.random().toString(36).slice(2, 8)}`;
  return (
    <div class="auto-filters">
      <datalist id={listId}>
        <For each={props.fields}>{(f) => <option value={f}>{fieldLabel(f)}</option>}</For>
      </datalist>
      <For each={props.rows}>
        {(row, i) => (
          <div class="auto-filter-row" data-testid="auto-filter-row">
            <Show when={i() > 0}>
              <button
                type="button"
                class={row.join === "or" ? "filter-join-btn is-or" : "filter-join-btn"}
                title="Toggle AND / OR branch"
                onClick={() =>
                  props.set((rows) => {
                    rows[i()].join = rows[i()].join === "or" ? "and" : "or";
                  })
                }
              >
                {row.join === "or" ? "OR" : "AND"}
              </button>
            </Show>
            <input
              class="input compact"
              list={listId}
              value={row.field}
              placeholder="Field"
              aria-label="Field"
              onInput={(e) => {
                const v = e.currentTarget.value;
                props.set((rows) => void (rows[i()].field = v));
              }}
            />
            <select
              class="input compact"
              value={row.op}
              aria-label="Condition"
              onChange={(e) => {
                const op = e.currentTarget.value as AutomationFilter["op"];
                props.set((rows) => {
                  const was = filterValueKind(rows[i()].op);
                  rows[i()].op = op;
                  const now = filterValueKind(op);
                  if (now !== was) rows[i()].value = now === "amount" ? "1 day" : now === "date" ? "today" : "";
                });
              }}
            >
              <For each={FILTER_OPS}>{(o) => <option value={o.op}>{o.label}</option>}</For>
            </select>
            <Show when={filterValueKind(row.op) === "text"}>
              <input
                class="input compact"
                value={row.value}
                placeholder="Value"
                aria-label="Value"
                onInput={(e) => {
                  const v = e.currentTarget.value;
                  props.set((rows) => void (rows[i()].value = v));
                }}
              />
            </Show>
            <Show when={filterValueKind(row.op) === "amount"}>
              <AmountInput value={row.value} onChange={(v) => props.set((rows) => void (rows[i()].value = v))} />
            </Show>
            <Show when={filterValueKind(row.op) === "date"}>
              <DateExprInput value={row.value} onChange={(v) => props.set((rows) => void (rows[i()].value = v))} />
            </Show>
            <Show when={filterValueKind(row.op) === "none"}>
              <span />
            </Show>
            <button type="button" class="icon-btn" title="Remove" onClick={() => props.set((rows) => void rows.splice(i(), 1))}><IconX size={14} /></button>
          </div>
        )}
      </For>
      <button type="button" class="ghost-tool" style="align-self: flex-start" onClick={() => props.set((rows) => void rows.push({ field: "", op: "is", value: "" }))}>
        + {props.addLabel}
      </button>
      <Show when={props.hint && props.rows.length > 0}>
        <div class="muted auto-hint">{props.hint}</div>
      </Show>
    </div>
  );
}

/** "Pages from": a collection's rows, or pages in a page. */
export function ScopePicker(props: {
  scope: PageScope;
  collectionBlocks: PickOption[];
  pages: PickOption[];
  label: string;
  anyLabel: string;
  set: (fn: (s: PageScope) => void) => void;
}) {
  const value = () => (props.scope.collectionBlock ? `col:${props.scope.collectionBlock}` : props.scope.containerId ? `page:${props.scope.containerId}` : "");
  return (
    <>
      <div class="field">
        <label>
          <span>{props.label}</span>
        </label>
        <select
          class="input compact"
          value={value()}
          aria-label={props.label}
          onChange={(e) => {
            const v = e.currentTarget.value;
            props.set((s) => {
              s.collectionBlock = v.startsWith("col:") ? Number(v.slice(4)) : undefined;
              s.containerId = v.startsWith("page:") ? Number(v.slice(5)) : undefined;
              if (!s.containerId) s.directChildren = undefined;
            });
          }}
        >
          <option value="">{props.anyLabel}</option>
          <optgroup label="Collections">
            <For each={props.collectionBlocks}>{(o) => <option value={`col:${o.value}`}>{o.label}</option>}</For>
          </optgroup>
          <optgroup label="Pages inside">
            <For each={props.pages}>{(o) => <option value={`page:${o.value}`}>{o.label}</option>}</For>
          </optgroup>
        </select>
      </div>
      <Show when={props.scope.containerId}>
        <label class="req-toggle auto-direct-toggle">
          <input type="checkbox" checked={Boolean(props.scope.directChildren)} onChange={(e) => props.set((s) => void (s.directChildren = e.currentTarget.checked || undefined))} />
          <span>Only pages directly in it (not deeper)</span>
        </label>
      </Show>
    </>
  );
}

/** "Preview matches": the pages a scope and filters pick now (read only). */
export function PreviewMatches(props: { spec: () => Record<string, unknown>; preview: (spec: Record<string, unknown>) => Promise<MatchPreview>; onOpen?: (id: number) => void }) {
  const [result, setResult] = createSignal<MatchPreview | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal("");
  async function run() {
    setBusy(true);
    setError("");
    try {
      setResult(await props.preview({ ...props.spec(), limit: 20 }));
    } catch (e) {
      setResult(null);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div class="auto-preview">
      <button type="button" class="btn compact" disabled={busy()} onClick={() => void run()}>
        {busy() ? "Looking…" : "Preview matches"}
      </button>
      <Show when={error()}>
        <span class="auto-warning">{error()}</span>
      </Show>
      <Show when={result()}>
        {(r) => (
          <div class="auto-preview-result" data-testid="auto-preview-result">
            <span class="muted">
              {r().total === 0 ? "No pages match now." : `${r().total} ${r().total === 1 ? "page matches" : "pages match"} now${r().total > r().items.length ? ` (first ${r().items.length})` : ""}:`}
            </span>
            <For each={r().items}>
              {(it) => (
                <Show
                  when={props.onOpen}
                  fallback={<span class="auto-var static">{it.title || `#${it.id}`}</span>}
                >
                  <button type="button" class="auto-var" title="Open" onClick={() => props.onOpen?.(it.id)}>
                    {it.title || `#${it.id}`}
                  </button>
                </Show>
              )}
            </For>
            <Show when={r().templated > 0}>
              <span class="muted">
                ({r().templated} {r().templated === 1 ? "filter uses" : "filters use"} {"{{…}}"}, filled in at run time, so {r().templated === 1 ? "it is" : "they are"} left out here.)
              </span>
            </Show>
          </div>
        )}
      </Show>
    </div>
  );
}
