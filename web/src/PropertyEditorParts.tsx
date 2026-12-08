import { createSignal, For, Show } from "solid-js";
import {
  ALL_NOTION_COLORS,
  notionColorForValue,
  parseMultiValue,
  relationCandidates,
  type CollectionFieldType,
  type NotionColor,
  type TrackrNode,
} from "./api";
export { CORE_PROPERTY_TYPES } from "./collectionEngine";

export type PropertyDefaultType =
  | CollectionFieldType
  | "integer"
  | "datetime"
  | "duration"
  | "tags";

export type OptionDraft = {
  id: string;
  origLabel?: string;
  label: string;
  color: NotionColor;
};

let optDraftSeq = 0;
export function nextOptDraftId(): string {
  optDraftSeq += 1;
  return `opt_${optDraftSeq}`;
}

export function makeOptionDrafts(
  choices: string[],
  customColors?: Record<string, NotionColor>,
): OptionDraft[] {
  const seen = new Set<string>();
  const out: OptionDraft[] = [];
  for (const raw of choices) {
    const label = raw.trim();
    if (!label || seen.has(label)) continue;
    seen.add(label);
    out.push({
      id: nextOptDraftId(),
      origLabel: label,
      label,
      color: notionColorForValue(label, customColors),
    });
  }
  return out;
}

export function optionDraftsToResult(drafts: OptionDraft[]): {
  choices: string[];
  choiceColors: Record<string, NotionColor>;
  choiceRenames: Record<string, string>;
} {
  const choices: string[] = [];
  const choiceColors: Record<string, NotionColor> = {};
  const choiceRenames: Record<string, string> = {};
  const seen = new Set<string>();
  for (const d of drafts) {
    const clean = d.label.trim().replace(/,/g, "");
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    choices.push(clean);
    choiceColors[clean] = d.color;
    if (d.origLabel && d.origLabel !== clean) {
      choiceRenames[d.origLabel] = clean;
    }
  }
  return { choices, choiceColors, choiceRenames };
}

export function SelectOptionsEditor(p: {
  items: OptionDraft[];
  allowReorder?: boolean;
  onChange: (next: OptionDraft[]) => void;
}) {
  const [newLabel, setNewLabel] = createSignal("");
  const [colorPickerId, setColorPickerId] = createSignal<string | null>(null);

  function addOption() {
    const raw = newLabel().trim();
    if (!raw) return;
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) {
      setNewLabel("");
      return;
    }
    const existing = new Set(p.items.map((x) => x.label.trim().toLowerCase()));
    const additions: OptionDraft[] = [];
    for (const part of parts) {
      if (existing.has(part.toLowerCase())) continue;
      existing.add(part.toLowerCase());
      additions.push({
        id: nextOptDraftId(),
        label: part,
        color: notionColorForValue(part),
      });
    }
    if (additions.length > 0) {
      p.onChange([...p.items, ...additions]);
    }
    setNewLabel("");
  }

  function moveOption(idx: number, dir: -1 | 1) {
    const target = idx + dir;
    if (target < 0 || target >= p.items.length) return;
    const next = [...p.items];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    p.onChange(next);
  }

  return (
    <div class="opt-editor-wrap">
      <div class="opt-editor-head">
        <span>Options</span>
        <span class="muted" style="font-size: 10.5px">
          click dot for color
        </span>
      </div>
      <Show when={p.items.length > 0}>
        <div class="opt-editor-list">
          <For each={p.items}>
            {(item, idx) => {
              const pickerOpen = () => colorPickerId() === item.id;
              return (
                <div class="opt-editor-item">
                  <div class="opt-editor-row">
                    <button
                      type="button"
                      class={`opt-color-trigger npill-${item.color}`}
                      title="Change color"
                      onClick={() => setColorPickerId(pickerOpen() ? null : item.id)}
                    >
                      <span class={`status-mini-dot ndot-${item.color}`} />
                    </button>
                    <input
                      class="opt-label-input"
                      value={item.label}
                      placeholder="Option name..."
                      onInput={(e) => {
                        const val = e.currentTarget.value;
                        p.onChange(
                          p.items.map((x) => (x.id === item.id ? { ...x, label: val } : x)),
                        );
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                      }}
                    />
                    <Show when={p.allowReorder && p.items.length > 1}>
                      <button
                        type="button"
                        class="icon-btn opt-move-btn"
                        title="Move up"
                        disabled={idx() === 0}
                        onClick={() => moveOption(idx(), -1)}
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        class="icon-btn opt-move-btn"
                        title="Move down"
                        disabled={idx() === p.items.length - 1}
                        onClick={() => moveOption(idx(), 1)}
                      >
                        ↓
                      </button>
                    </Show>
                    <button
                      type="button"
                      class="icon-btn danger-hover"
                      title={`Remove "${item.label}"`}
                      onClick={() => {
                        if (colorPickerId() === item.id) setColorPickerId(null);
                        p.onChange(p.items.filter((x) => x.id !== item.id));
                      }}
                    >
                      ×
                    </button>
                  </div>
                  <Show when={pickerOpen()}>
                    <div class="opt-swatch-row">
                      <For each={ALL_NOTION_COLORS}>
                        {(c) => (
                          <button
                            type="button"
                            class={
                              item.color === c
                                ? `opt-swatch ndot-${c} swatch-selected`
                                : `opt-swatch ndot-${c}`
                            }
                            title={c}
                            onClick={() => {
                              p.onChange(
                                p.items.map((x) => (x.id === item.id ? { ...x, color: c } : x)),
                              );
                              setColorPickerId(null);
                            }}
                          />
                        )}
                      </For>
                    </div>
                  </Show>
                </div>
              );
            }}
          </For>
        </div>
      </Show>
      <div class="opt-add-row">
        <input
          class="input compact"
          style="flex: 1; min-width: 0"
          value={newLabel()}
          onInput={(e) => setNewLabel(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addOption();
            }
          }}
          placeholder="+ Add option (Enter)..."
        />
        <button
          type="button"
          class="btn compact"
          disabled={!newLabel().trim()}
          onClick={addOption}
        >
          +
        </button>
      </div>
    </div>
  );
}

export function DefaultValueEditor(p: {
  type: PropertyDefaultType;
  value: string;
  options: OptionDraft[];
  relationTarget: string;
  allNodes: TrackrNode[];
  onChange: (next: string) => void;
}) {
  const cleanOpts = () =>
    p.options
      .map((o) => ({ label: o.label.trim().replace(/,/g, ""), color: o.color }))
      .filter((o) => o.label.length > 0);

  return (
    <div class="default-val-box">
      <div class="opt-editor-head">
        <span>Default value</span>
        <Show when={p.value.trim() !== "" && p.type !== "checkbox"}>
          <button
            type="button"
            class="popover-ghost"
            style="padding: 0 4px; font-size: 11px"
            onClick={() => p.onChange("")}
          >
            Clear
          </button>
        </Show>
      </div>

      <Show when={p.type === "select"}>
        <select
          class="input compact"
          value={p.value}
          onChange={(e) => p.onChange(e.currentTarget.value)}
        >
          <option value="">No default</option>
          <For each={cleanOpts()}>
            {(o) => <option value={o.label}>{o.label}</option>}
          </For>
        </select>
      </Show>

      <Show when={p.type === "multiselect"}>
        <Show
          when={cleanOpts().length > 0}
          fallback={
            <div class="muted" style="font-size: 11.5px">
              Add options above to pick defaults.
            </div>
          }
        >
          <div class="default-multi-pills">
            <For each={cleanOpts()}>
              {(o) => {
                const selected = () => parseMultiValue(p.value).includes(o.label);
                return (
                  <button
                    type="button"
                    class={`npill npill-${o.color} clickable ${selected() ? "multi-on" : "multi-off"}`}
                    onClick={() => {
                      const cur = parseMultiValue(p.value);
                      const next = cur.includes(o.label)
                        ? cur.filter((x) => x !== o.label)
                        : [...cur, o.label];
                      p.onChange(next.join(", "));
                    }}
                  >
                    <span>{selected() ? "✓" : "+"}</span>
                    <span>{o.label}</span>
                  </button>
                );
              }}
            </For>
          </div>
        </Show>
      </Show>

      <Show when={p.type === "checkbox"}>
        <label class="popover-check-row" style="padding: 2px 0">
          <input
            type="checkbox"
            checked={p.value === "true"}
            onChange={(e) => p.onChange(e.currentTarget.checked ? "true" : "")}
          />
          <span>Checked by default</span>
        </label>
      </Show>

      <Show when={p.type === "date"}>
        <div class="row" style="gap: 5px">
          <button
            type="button"
            class={p.value.toLowerCase() === "today" ? "btn compact primary" : "btn compact"}
            title="Automatically set to today's date when creating new items"
            onClick={() => p.onChange(p.value.toLowerCase() === "today" ? "" : "today")}
          >
            Today
          </button>
          <input
            type="date"
            class="input compact"
            style="flex: 1; min-width: 0"
            value={p.value.toLowerCase() === "today" ? "" : p.value}
            onInput={(e) => p.onChange(e.currentTarget.value)}
          />
        </div>
      </Show>

      <Show when={p.type === "datetime"}>
        <input
          type="datetime-local"
          class="input compact"
          value={p.value}
          onInput={(e) => p.onChange(e.currentTarget.value)}
        />
      </Show>

      <Show when={p.type === "relation"}>
        <select
          class="input compact"
          value={p.value}
          onChange={(e) => p.onChange(e.currentTarget.value)}
        >
          <option value="">No default</option>
          <For each={relationCandidates(p.allNodes, p.relationTarget || "any")}>
            {(cand) => <option value={String(cand.id)}>{cand.title}</option>}
          </For>
        </select>
      </Show>

      <Show
        when={
          p.type === "text" ||
          p.type === "number" ||
          p.type === "integer" ||
          p.type === "url" ||
          p.type === "email" ||
          p.type === "duration" ||
          p.type === "tags"
        }
      >
        <input
          class="input compact"
          name="search"
          autocomplete="off"
          data-bwignore="true"
          data-1p-ignore="true"
          data-lpignore="true"
          data-form-type="other"
          type={
            p.type === "number" || p.type === "integer"
              ? "number"
              : p.type === "url"
                ? "url"
                : p.type === "email"
                  ? "email"
                  : "search"
          }
          step={p.type === "integer" ? "1" : undefined}
          value={p.value}
          onInput={(e) => p.onChange(e.currentTarget.value)}
          placeholder={
            p.type === "duration"
              ? "e.g. 30m, 2h"
              : p.type === "tags"
                ? "e.g. alpha, beta"
                : "Optional default..."
          }
        />
      </Show>
    </div>
  );
}
