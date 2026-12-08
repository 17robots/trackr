import { For } from "solid-js";
import {
  choiceColorsOf,
  formatMultiValue,
  isMultiSelectField,
  multiSelectChoicesOf,
  notionColorForValue,
  parseMultiValue,
  relationCandidates,
  relationTargetOf,
  type FormField,
  type PropValue,
  type TrackrNode,
} from "../api";
import { DateRangeInput } from "../InlineCellEditors";

export function focusInput(el: HTMLInputElement | HTMLTextAreaElement, select = false) {
  queueMicrotask(() => {
    el.focus();
    if (select && el instanceof HTMLInputElement) el.select();
    requestAnimationFrame(() => {
      el.focus();
      if (select && el instanceof HTMLInputElement) el.select();
    });
  });
}

export function coerceFieldValue(
  field: FormField,
  raw: string | boolean,
): PropValue | undefined {
  if (field.widget === "checkbox") return Boolean(raw);
  const s = String(raw).trim();
  if (s === "") return undefined;
  if (field.widget === "number" || field.widget === "relation" || relationTargetOf(field)) {
    const n = Number(s);
    return Number.isNaN(n) ? s : n;
  }
  return s;
}

export function renderDcfField(
  f: FormField,
  getVal: () => string | boolean | undefined,
  setVal: (v: string | boolean) => void,
  allNodes?: TrackrNode[],
  excludeNodeId?: number,
) {
  const relTarget = relationTargetOf(f);
  if (relTarget) {
    const candidates = relationCandidates(allNodes ?? [], relTarget, excludeNodeId);
    return (
      <select
        class="input"
        value={String(getVal() ?? "")}
        onChange={(e) => setVal(e.currentTarget.value)}
      >
        <option value="">— None ({relTarget}) —</option>
        <For each={candidates}>
          {(cand) => <option value={String(cand.id)}>{cand.title}</option>}
        </For>
      </select>
    );
  }
  if (isMultiSelectField(f)) {
    const opts = multiSelectChoicesOf(f);
    const colMap = choiceColorsOf(f);
    const selected = () => parseMultiValue(getVal() as PropValue | undefined);
    return (
      <div class="source-chip-list">
        <For each={opts}>
          {(opt) => {
            const active = () => selected().includes(opt);
            const color = notionColorForValue(opt, colMap);
            return (
              <button
                type="button"
                class={`npill npill-${color} clickable ${active() ? "multi-on" : "multi-off"}`}
                onClick={() => {
                  const cur = selected();
                  const next = cur.includes(opt) ? cur.filter((x) => x !== opt) : [...cur, opt];
                  setVal(formatMultiValue(next, f.dcf_type));
                }}
              >
                <span>{active() ? "✓" : "+"}</span>
                <span>{opt}</span>
              </button>
            );
          }}
        </For>
      </div>
    );
  }
  if (f.widget === "select") {
    return (
      <select
        class="input"
        value={String(getVal() ?? f.default ?? "")}
        onChange={(e) => setVal(e.currentTarget.value)}
      >
        <For each={f.choices}>{(c) => <option value={c}>{c}</option>}</For>
      </select>
    );
  }
  if (f.widget === "checkbox") {
    return (
      <input
        type="checkbox"
        checked={Boolean(getVal() ?? f.default === "true")}
        onChange={(e) => setVal(e.currentTarget.checked)}
      />
    );
  }
  if (f.widget === "date") {
    return (
      <DateRangeInput
        value={String(getVal() ?? f.default ?? "")}
        compact={true}
        onChange={(nextVal) => setVal(nextVal)}
      />
    );
  }
  const t =
    f.widget === "number"
      ? "number"
      : f.widget === "url"
        ? "url"
        : f.widget === "email"
          ? "email"
          : "text";
  return (
    <input
      class="input"
      type={t}
      min={f.min || undefined}
      max={f.max || undefined}
      value={String(getVal() ?? "")}
      placeholder={f.default || f.format || f.dcf_type}
      onInput={(e) => setVal(e.currentTarget.value)}
    />
  );
}

/* --- New Container Modal (Sidebar & Sub-Containers: name only, zero clutter) --- */

export const CONTAINER_BLUEPRINTS: {
  id: string;
  label: string;
  icon: string;
  defaultTitle: string;
  description: string;
}[] = [
  {
    id: "blank",
    label: "Blank",
    icon: "□",
    defaultTitle: "",
    description: "Empty container canvas",
  },
  {
    id: "project_hub",
    label: "Project Hub",
    icon: "▣",
    defaultTitle: "Project Hub",
    description: "Tasks board + table, action button, and project brief note",
  },
  {
    id: "personal_hq",
    label: "Personal HQ",
    icon: "✦",
    defaultTitle: "Personal HQ",
    description: "Today's Note button, priorities tracker, and daily focus checklist",
  },
  {
    id: "wiki",
    label: "Wiki / World",
    icon: "¶",
    defaultTitle: "Wiki",
    description: "Full-page Obsidian-style entries collection and index note",
  },
  {
    id: "crm_pipeline",
    label: "CRM Pipeline",
    icon: "@",
    defaultTitle: "CRM Pipeline",
    description: "Contacts & deals board, quick-add button, and outreach playbook",
  },
];

