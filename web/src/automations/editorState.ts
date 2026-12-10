import {
  reportStepIssues,
  type AutomationDraft,
  type AutomationInput,
  type AutomationStep,
  type AutomationTrigger,
  type InputType,
  type ReportChoice,
} from "./model";
import { parseCsvStrings } from "../api";

// The automation editor edits a flat, form-friendly copy of a draft; these convert both ways.

export interface Pair {
  k: string;
  v: string;
}

interface EditInput {
  uid: string;
  id: string;
  idTouched: boolean;
  label: string;
  type: InputType;
  choicesText: string;
  required: boolean;
  default: string;
}

export type EditStep = Omit<AutomationStep, "props" | "headers"> & { uid: string; props: Pair[]; headers: Pair[] };

export interface EditorState {
  name: string;
  description: string;
  migratedFrom?: number;
  enabled: boolean;
  trigger: AutomationTrigger;
  inputs: EditInput[];
  steps: EditStep[];
}

let uidCounter = 0;
export function uid(): string {
  uidCounter += 1;
  return `u${uidCounter}`;
}

export function slug(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "field"
  );
}

export function toPairs(rec: Record<string, string> | undefined): Pair[] {
  return Object.entries(rec ?? {}).map(([k, v]) => ({ k, v }));
}

function fromPairs(pairs: Pair[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of pairs) if (p.k.trim()) out[p.k.trim()] = p.v;
  return out;
}

export function toEditStep(s: AutomationStep): EditStep {
  return {
    ...s,
    uid: uid(),
    props: toPairs(s.props),
    headers: (s.headers ?? []).map((h) => ({ k: h.name, v: h.value })),
  };
}

export function fromEditStep(s: EditStep): AutomationStep {
  const { uid: _uid, props, headers, ...rest } = s;
  const out: AutomationStep = { ...rest };
  if (s.kind === "create_item" || s.kind === "update_item" || s.kind === "import_url") out.props = fromPairs(props);
  if (s.kind === "send_webhook" || s.kind === "import_url") {
    out.headers = headers.filter((h) => h.k.trim()).map((h) => ({ name: h.k.trim(), value: h.v }));
  }
  for (const key of Object.keys(out) as (keyof AutomationStep)[]) {
    if (out[key] === "" || out[key] === undefined) delete out[key];
  }
  return out;
}

export function toEditorState(d: AutomationDraft): EditorState {
  return {
    name: d.name,
    description: d.description,
    migratedFrom: d.migratedFrom,
    enabled: d.enabled,
    trigger: { ...d.trigger },
    inputs: d.inputs.map((i) => ({
      uid: uid(),
      id: i.id,
      idTouched: i.id !== slug(i.label),
      label: i.label,
      type: i.type,
      choicesText: (i.choices ?? []).join(", "),
      required: Boolean(i.required),
      default: i.default ?? "",
    })),
    steps: d.steps.map(toEditStep),
  };
}

function cleanTrigger(t: AutomationTrigger): AutomationTrigger {
  const out: AutomationTrigger = { kind: t.kind };
  if (t.kind === "item_created" || t.kind === "prop_changed") {
    if (t.containerId) out.containerId = t.containerId;
    if (t.containerId && t.directChildren) out.directChildren = true;
    if (t.collection) out.collection = t.collection;
    if (t.model) out.model = t.model;
  }
  if (t.kind === "prop_changed") {
    if (t.prop?.trim()) out.prop = t.prop.trim();
    if (t.to?.trim()) out.to = t.to.trim();
  }
  if (t.kind === "schedule") {
    out.every = t.every ?? "day";
    if (out.every === "minutes") out.interval = Math.max(5, Number(t.interval) || 60);
    else out.at = t.at || (out.every === "hour" ? "0" : "09:00");
    // No default: validate() asks for a weekday instead of quietly picking one.
    if (out.every === "week") out.days = t.days ?? "";
  }
  if ((t.kind === "form" || t.kind === "webhook") && t.secret) out.secret = t.secret;
  return out;
}

export function fromEditorState(s: EditorState): AutomationDraft {
  const asksInputs = s.trigger.kind === "manual" || s.trigger.kind === "form" || s.trigger.kind === "webhook";
  return {
    name: s.name.trim(),
    description: s.description.trim(),
    enabled: s.enabled,
    trigger: cleanTrigger(s.trigger),
    inputs: asksInputs
      ? s.inputs
          .filter((i) => i.label.trim() || i.id.trim())
          .map((i) => {
            const out: AutomationInput = { id: i.id.trim() || slug(i.label), label: i.label.trim() || i.id.trim(), type: i.type };
            if (i.type === "select") out.choices = parseCsvStrings(i.choicesText);
            if (i.required) out.required = true;
            if (i.default.trim()) out.default = i.default;
            return out;
          })
      : [],
    steps: s.steps.map(fromEditStep),
    ...(s.migratedFrom !== undefined ? { migratedFrom: s.migratedFrom } : {}),
  };
}

export function validate(d: AutomationDraft, reports: ReportChoice[]): string | null {
  if (!d.name) return "Give the automation a name.";
  if (d.steps.length === 0) return "Add at least one step.";
  if (d.trigger.kind === "schedule" && d.trigger.every === "week" && !d.trigger.days) return "Pick at least one weekday.";
  const ids = new Set<string>();
  for (const inp of d.inputs) {
    if (ids.has(inp.id)) return `Two fields share the name “${inp.id}”.`;
    ids.add(inp.id);
    if (inp.type === "select" && !inp.choices?.length) return `Give “${inp.label}” some choices.`;
  }
  const itemTrigger = d.trigger.kind === "item_created" || d.trigger.kind === "prop_changed";
  for (const [i, s] of d.steps.entries()) {
    const n = `Step ${i + 1}`;
    const before = d.steps.slice(0, i);
    if (s.kind === "create_item" && !s.title?.trim()) return `${n}: the new page needs a title.`;
    if (s.kind === "create_item" && s.containerStep) {
      const host = before[s.containerStep - 1];
      if (!host || host.kind !== "create_item") return `${n}: step ${s.containerStep} no longer creates a page before it.`;
    }
    if (s.kind === "update_item" && (s.target ?? "item") === "item" && !itemTrigger) return `${n}: no item starts this run; update the item an earlier step created instead.`;
    if (s.kind === "update_item" && s.target === "created" && !before.some((b) => b.kind === "create_item")) return `${n}: no earlier step creates a page to update.`;
    if ((s.kind === "send_webhook" || s.kind === "import_url") && !s.url?.trim()) return `${n}: enter a URL.`;
    if (s.kind === "import_url" && !s.titleField?.trim()) return `${n}: choose the field to use as the title.`;
    if (s.kind === "notify" && !s.message?.trim()) return `${n}: write the message.`;
    if (s.kind === "generate_report") {
      const problem = reportStepIssues(s, reports, itemTrigger).errors[0];
      if (problem) return `${n}: ${problem}.`;
    }
    if (s.kind === "send_webhook" && s.preset === "generic" && s.body?.trim()) {
      // Template markers are replaced on the server; check the rest is JSON.
      try {
        JSON.parse(s.body.replace(/\{\{[^}]*\}\}/g, "x"));
      } catch {
        return `${n}: the body is not valid JSON.`;
      }
    }
  }
  return null;
}
