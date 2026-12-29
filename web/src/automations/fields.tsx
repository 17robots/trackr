import { createMemo, createSignal, For, Show } from "solid-js";
import { inputDefaults, matchPickOptions, type Automation, type AutomationInput } from "./model";
import type { Pair } from "./editorState";
import { createPointerHoverGuard } from "../pointerHoverGuard";
import { IconX } from "../Icons";

// Form controls shared by the automation editor, run prompt, form view and list.

export { inputDefaults };

export interface PickOption {
  value: string;
  label: string;
}

export function missingRequired(a: Automation, vals: Record<string, string>): string | null {
  for (const inp of a.inputs) if (inp.required && !(vals[inp.id] ?? "").trim()) return inp.label || inp.id;
  return null;
}

export function InputField(props: { input: AutomationInput; value: string; autofocus?: boolean; onInput: (v: string) => void }) {
  const inp = () => props.input;
  return (
    <div class="field">
      <label>
        <span>
          {inp().label || inp().id}
          {inp().required ? " *" : ""}
        </span>
      </label>
      <Show
        when={inp().type === "select"}
        fallback={
          <Show
            when={inp().type === "textarea"}
            fallback={
              <input
                class="input"
                autofocus={props.autofocus}
                type={inp().type === "date" ? "date" : inp().type === "number" ? "number" : "text"}
                value={props.value}
                onInput={(e) => props.onInput(e.currentTarget.value)}
              />
            }
          >
            <textarea class="input" rows={4} autofocus={props.autofocus} value={props.value} onInput={(e) => props.onInput(e.currentTarget.value)} />
          </Show>
        }
      >
        <select class="input" value={props.value} onChange={(e) => props.onInput(e.currentTarget.value)}>
          <For each={inp().choices ?? []}>{(c) => <option value={c}>{c}</option>}</For>
        </select>
      </Show>
    </div>
  );
}

export function TokenField(props: { secret: string; value: string; onInput: (v: string) => void }) {
  return (
    <div class="field">
      <label>
        <span>Token *</span>
        <span>the value of secret.{props.secret}</span>
      </label>
      <input class="input" type="password" autocomplete="off" value={props.value} onInput={(e) => props.onInput(e.currentTarget.value)} />
    </div>
  );
}

export function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function PairsEditor(props: {
  pairs: Pair[];
  keyLabel: string;
  valueLabel: string;
  keyPlaceholder?: string;
  valuePlaceholder?: string;
  addLabel: string;
  onChange: (fn: (pairs: Pair[]) => void) => void;
}) {
  return (
    <div class="auto-pairs">
      <Show when={props.pairs.length > 0}>
        <div class="auto-pair-row auto-pair-head">
          <span>{props.keyLabel}</span>
          <span>{props.valueLabel}</span>
          <span />
        </div>
      </Show>
      <For each={props.pairs}>
        {(p, i) => (
          <div class="auto-pair-row">
            <input
              class="input compact"
              value={p.k}
              placeholder={props.keyPlaceholder}
              onInput={(e) => {
                const v = e.currentTarget.value;
                props.onChange((ps) => {
                  ps[i()].k = v;
                });
              }}
            />
            <input
              class="input compact"
              value={p.v}
              placeholder={props.valuePlaceholder}
              onInput={(e) => {
                const v = e.currentTarget.value;
                props.onChange((ps) => {
                  ps[i()].v = v;
                });
              }}
            />
            <button type="button" class="icon-btn" title="Remove" onClick={() => props.onChange((ps) => void ps.splice(i(), 1))}><IconX size={14} /></button>
          </div>
        )}
      </For>
      <button type="button" class="ghost-tool" style="align-self: flex-start" onClick={() => props.onChange((ps) => void ps.push({ k: "", v: "" }))}>
        + {props.addLabel}
      </button>
    </div>
  );
}

export function Select(props: { label: string; value: string; options: PickOption[]; onChange: (v: string) => void; hint?: string }) {
  return (
    <div class="field">
      <label>
        <span>{props.label}</span>
        <Show when={props.hint}>
          <span>{props.hint}</span>
        </Show>
      </label>
      <select class="input compact" value={props.value} onChange={(e) => props.onChange(e.currentTarget.value)}>
        <For each={props.options}>{(o) => <option value={o.value}>{o.label}</option>}</For>
      </select>
    </div>
  );
}

/** A picker for long lists: type to search, arrows and Enter to choose. */
export function SearchSelect(props: { label: string; value: string; options: PickOption[]; placeholder: string; empty: string; onChange: (v: string) => void }) {
  const [query, setQuery] = createSignal("");
  const [open, setOpen] = createSignal(false);
  const [active, setActive] = createSignal(0);
  const hoverGuard = createPointerHoverGuard();
  const selected = () => props.options.find((o) => o.value === props.value);
  const matches = createMemo(() => matchPickOptions(props.options, query()));
  const choose = (o: PickOption) => {
    props.onChange(o.value);
    setQuery("");
    setOpen(false);
  };
  return (
    <div class="field auto-search-select">
      <label>
        <span>{props.label}</span>
      </label>
      <input
        class="input compact"
        role="combobox"
        aria-expanded={open() ? "true" : "false"}
        value={open() ? query() : (selected()?.label ?? "")}
        placeholder={selected()?.label ?? props.placeholder}
        onFocus={() => {
          hoverGuard.lock();
          setQuery("");
          setActive(0);
          setOpen(true);
        }}
        onInput={(e) => {
          hoverGuard.lock();
          setQuery(e.currentTarget.value);
          setActive(0);
          setOpen(true);
        }}
        onBlur={() => void setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            hoverGuard.lock();
            setActive((i) => Math.min(i + 1, matches().length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            hoverGuard.lock();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            const o = matches()[active()];
            if (o) {
              e.preventDefault();
              choose(o);
              e.currentTarget.blur();
            }
          } else if (e.key === "Escape" && open()) {
            // Close the list, not the editor.
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
            e.currentTarget.blur();
          }
        }}
      />
      <Show when={open()}>
        <div class="auto-search-list" role="listbox">
          <For each={matches()} fallback={<div class="muted auto-search-empty">{props.empty}</div>}>
            {(o, i) => (
              <div
                role="option"
                aria-selected={i() === active() ? "true" : "false"}
                class={i() === active() ? "auto-search-option active" : "auto-search-option"}
                onMouseMove={(e) => hoverGuard.onMove(e, () => void setActive(i()))}
                onMouseDown={(e) => {
                  // Before the input's blur closes the list.
                  e.preventDefault();
                  choose(o);
                }}
              >
                {o.label}
              </div>
            )}
          </For>
        </div>
      </Show>
    </div>
  );
}

export function TextField(props: {
  label: string;
  value: string;
  onInput: (v: string) => void;
  placeholder?: string;
  hint?: string;
  multiline?: boolean;
  mono?: boolean;
  type?: string;
}) {
  return (
    <div class="field">
      <label>
        <span>{props.label}</span>
        <Show when={props.hint}>
          <span>{props.hint}</span>
        </Show>
      </label>
      <Show
        when={props.multiline}
        fallback={
          <input
            class={props.mono ? "input compact mono-input" : "input compact"}
            type={props.type ?? "text"}
            value={props.value}
            placeholder={props.placeholder}
            onInput={(e) => props.onInput(e.currentTarget.value)}
          />
        }
      >
        <textarea
          class={props.mono ? "input mono-input" : "input"}
          rows={4}
          value={props.value}
          placeholder={props.placeholder}
          onInput={(e) => props.onInput(e.currentTarget.value)}
        />
      </Show>
    </div>
  );
}
