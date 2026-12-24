import {
  filterValueKind,
  itemTrigger,
  reportStepIssues,
  type AutomationFilter,
  type AutomationDraft,
  type AutomationInput,
  type AutomationPermissions,
  type AutomationRunPerm,
  type AutomationStep,
  type AutomationTrigger,
  type InputType,
  type ReportChoice,
} from "./model";
import { parseCsvStrings } from "../api";
import type { ReportParamDef } from "../reportStudio";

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
  enabled: boolean;
  trigger: AutomationTrigger;
  inputs: EditInput[];
  steps: EditStep[];
  runPerm: AutomationRunPerm;
  runUsersText: string;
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
  if (s.kind !== "create_item" || !out.copyItemProps) delete out.copyItemProps;
  const targeted = s.kind === "update_item" || s.kind === "trash_item" || s.kind === "move_item";
  if (!targeted) {
    delete out.target;
    delete out.relationField;
    delete out.match;
  }
  if (out.target !== "step") delete out.targetStep;
  if (out.target !== "relation") delete out.relationField;
  else out.relationField = out.relationField?.trim() || "";
  if (out.target !== "matches") delete out.match;
  else out.match = cleanMatch(out.match ?? {});
  if (s.kind !== "move_item") {
    delete out.toCollection;
    delete out.toPage;
  } else if (out.toCollection) delete out.toPage;
  if (s.kind === "send_webhook" || s.kind === "import_url") {
    out.headers = headers.filter((h) => h.k.trim()).map((h) => ({ name: h.k.trim(), value: h.v }));
    if (out.connection) out.connection = out.connection.trim() || undefined;
  } else if (s.kind === "connection_output" || s.kind === "ai_prompt") {
    if (out.connection) out.connection = out.connection.trim() || undefined;
    delete out.headers;
    delete out.method;
    if (s.kind === "ai_prompt") {
      delete out.outputId;
      delete out.actionKind;
    }
  } else {
    delete out.connection;
    delete out.method;
    delete out.outputId;
    delete out.actionKind;
  }
  if (s.kind !== "send_webhook" || out.preset !== "generic" || out.method === "POST") {
    delete out.method;
  }
  for (const key of Object.keys(out) as (keyof AutomationStep)[]) {
    if (out[key] === "" || out[key] === undefined) delete out[key];
  }
  return out;
}

/** Filter rows with a field, values trimmed. */
export function cleanFilters(rows: readonly AutomationFilter[] | undefined): AutomationFilter[] {
  return (rows ?? [])
    .filter((r) => r.field.trim())
    .map((r) => ({ field: r.field.trim(), op: r.op, value: filterValueKind(r.op) === "none" ? "" : r.value.trim() }));
}

function cleanMatch(m: NonNullable<AutomationStep["match"]>): NonNullable<AutomationStep["match"]> {
  const out: NonNullable<AutomationStep["match"]> = {};
  if (m.collectionBlock) out.collectionBlock = m.collectionBlock;
  else if (m.containerId) {
    out.containerId = m.containerId;
    if (m.directChildren) out.directChildren = true;
  }
  if (m.collection) out.collection = m.collection;
  if (m.model) out.model = m.model;
  const rows = cleanFilters(m.filters);
  if (rows.length) out.filters = rows;
  if (m.limit && m.limit !== 100) out.limit = Math.min(1000, Math.max(1, Math.round(m.limit)));
  return out;
}

export function toEditorState(d: AutomationDraft): EditorState {
  return {
    name: d.name,
    description: d.description,
    enabled: d.enabled,
    // "Also run for pages that match now" is a choice made at each save: it starts unticked.
    trigger: { ...d.trigger, filters: (d.trigger.filters ?? []).map((f) => ({ ...f })), runExisting: false },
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
    runPerm: d.permissions?.run ?? "inherit",
    runUsersText: (d.permissions?.users ?? []).join(", "),
  };
}

function cleanTrigger(t: AutomationTrigger): AutomationTrigger {
  const out: AutomationTrigger = { kind: t.kind };
  if (t.kind === "items_match" && t.collectionBlock) out.collectionBlock = t.collectionBlock;
  if (t.kind === "item_created" || t.kind === "prop_changed" || (t.kind === "items_match" && !t.collectionBlock)) {
    if (t.containerId) out.containerId = t.containerId;
    if (t.containerId && t.directChildren) out.directChildren = true;
  }
  if (itemTrigger(t.kind)) {
    if (t.collection) out.collection = t.collection;
    if (t.model) out.model = t.model;
  }
  const rows = cleanFilters(t.filters);
  if (rows.length) out.filters = rows;
  if (t.kind === "items_match" && t.runExisting) out.runExisting = true;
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
  if (t.kind === "manual" && t.pageContext) out.pageContext = true;
  if (t.kind === "connection_event") {
    if (t.inputId && t.inputId > 0) {
      out.inputId = t.inputId;
      if (t.connection?.trim()) out.connection = t.connection.trim();
      out.pollInterval = Math.max(1, Math.round(Number(t.pollInterval) || 15));
    } else {
      out.providerEvent = t.providerEvent ?? "outlook_calendar";
      if (t.connection?.trim()) out.connection = t.connection.trim();
      out.pollInterval = Math.max(1, Math.round(Number(t.pollInterval) || 5));
      if (out.providerEvent === "custom_poll") {
        if (t.pollUrl?.trim()) out.pollUrl = t.pollUrl.trim();
        if (t.itemsPath?.trim()) out.itemsPath = t.itemsPath.trim();
        if (t.idField?.trim()) out.idField = t.idField.trim();
        if (t.cursorPath?.trim()) out.cursorPath = t.cursorPath.trim();
      }
    }
    if (t.runExisting) out.runExisting = true;
  }
  return out;
}

export function fromEditorState(s: EditorState): AutomationDraft {
  const asksInputs = s.trigger.kind === "manual" || s.trigger.kind === "form" || s.trigger.kind === "webhook";
  const users = s.runPerm === "users" ? parseCsvStrings(s.runUsersText) : [];
  const permissions: AutomationPermissions | undefined =
    s.runPerm !== "inherit"
      ? { run: s.runPerm, ...(users.length > 0 ? { users } : {}) }
      : undefined;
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
    ...(permissions ? { permissions } : {}),
  };
}

export function validate(d: AutomationDraft, reports: ReportChoice[]): string | null {
  if (!d.name) return "Give the automation a name.";
  if (d.steps.length === 0) return "Add at least one step.";
  if (d.trigger.kind === "schedule" && d.trigger.every === "week" && !d.trigger.days) return "Pick at least one weekday.";
  if (d.trigger.kind === "connection_event" && !d.trigger.inputId && d.trigger.providerEvent === "custom_poll" && !d.trigger.pollUrl?.trim()) {
    return "Enter the JSON endpoint URL to poll.";
  }
  const ids = new Set<string>();
  for (const inp of d.inputs) {
    if (ids.has(inp.id)) return `Two fields share the name “${inp.id}”.`;
    ids.add(inp.id);
    if (inp.type === "select" && !inp.choices?.length) return `Give “${inp.label}” some choices.`;
  }
  const fromItem = itemTrigger(d.trigger.kind) || (d.trigger.kind === "manual" && Boolean(d.trigger.pageContext));
  if (d.permissions?.run === "users" && !(d.permissions.users?.length)) {
    return "Enter at least one username allowed to run this automation.";
  }
  if (d.trigger.kind === "items_match" && !d.trigger.filters?.length) return "Add at least one filter the pages must match.";
  const rowProblem = (rows: AutomationFilter[] | undefined, where: string): string | null => {
    for (const r of rows ?? []) {
      const kind = filterValueKind(r.op);
      if (kind !== "none" && !r.value.trim()) return `${where}: give “${r.field}” a value to compare with.`;
      if (kind === "amount" && !/^\d+\s*(minute|min|hour|day|week|month|year)s?$/i.test(r.value.trim())) return `${where}: “${r.value}” is not an amount like 1 day or 2 weeks.`;
    }
    return null;
  };
  const triggerRows = rowProblem(d.trigger.filters, d.trigger.kind === "items_match" ? "Filters" : "Only if");
  if (triggerRows) return triggerRows;
  for (const [i, s] of d.steps.entries()) {
    const n = `Step ${i + 1}`;
    const before = d.steps.slice(0, i);
    if (s.kind === "create_item" && !s.title?.trim() && !s.copyItemProps) return `${n}: the new page needs a title.`;
    if (s.kind === "create_item" && s.containerStep) {
      const host = before[s.containerStep - 1];
      if (!host || host.kind !== "create_item") return `${n}: step ${s.containerStep} no longer creates a page before it.`;
    }
    const targeted = s.kind === "update_item" || s.kind === "trash_item" || s.kind === "move_item";
    if (targeted && (s.target ?? "item") === "item" && !fromItem) return `${n}: no page starts this run; act on a page an earlier step created, or on pages that match.`;
    if (targeted && s.target === "relation" && !fromItem) return `${n}: no page starts this run to follow a relation field from.`;
    if (targeted && s.target === "relation" && !s.relationField?.trim()) return `${n}: choose which relation field points to the linked page.`;
    if (targeted && s.target === "created" && !before.some((b) => b.kind === "create_item")) return `${n}: no earlier step creates a page.`;
    if (targeted && s.target === "step" && before[(s.targetStep ?? 0) - 1]?.kind !== "create_item") return `${n}: step ${s.targetStep ?? "?"} does not create a page before this one.`;
    if (targeted && s.target === "matches") {
      const m = s.match ?? {};
      if (!m.collectionBlock && !m.containerId && !m.collection && !m.model && !m.filters?.length) return `${n}: say which pages: a collection, a page, or filters.`;
      const problem = rowProblem(m.filters, n);
      if (problem) return problem;
    }
    if (s.kind === "move_item" && !s.toCollection && !s.toPage) return `${n}: choose where to move the pages.`;
    if (s.kind === "connection_output" && !(s.outputId && s.outputId > 0)) return `${n}: choose a saved connection output.`;
    if ((s.kind === "send_webhook" || s.kind === "import_url") && !s.url?.trim()) return `${n}: enter a URL.`;
    if (s.kind === "import_url" && !s.titleField?.trim()) return `${n}: choose the field to use as the title.`;
    if (s.kind === "notify" && !s.message?.trim()) return `${n}: write the message.`;
    if (s.kind === "generate_report") {
      const problem = reportStepIssues(s, reports, fromItem).errors[0];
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

/**
 * Adds automation inputs for any unwired report parameters on `st.steps[stepIndex]`
 * and binds those report params to `{{input.<id>}}`. Returns how many params were wired.
 */
export function syncReportParamsToInputs(
  st: EditorState,
  stepIndex: number,
  reportParams: readonly ReportParamDef[],
): { wired: number; added: number } {
  const step = st.steps[stepIndex];
  if (!step || step.kind !== "generate_report") return { wired: 0, added: 0 };
  const nextParams: Record<string, string> = { ...(step.params ?? {}) };
  let wired = 0;
  let added = 0;
  for (const p of reportParams) {
    const key = p.key.trim();
    if (!key) continue;
    if ((nextParams[key] ?? "").trim()) continue;
    const inputId = key.replace(/[^A-Za-z0-9_]/g, "_") || slug(p.label || key);
    const existing = st.inputs.find((inp) => inp.id === inputId);
    if (!existing) {
      const staticChoices = (p.choices ?? "").trim();
      const inputType: InputType =
        p.type === "date"
          ? "date"
          : p.type === "number"
            ? "number"
            : p.type === "select" && staticChoices
              ? "select"
              : "text";
      st.inputs.push({
        uid: uid(),
        id: inputId,
        idTouched: true,
        label: p.label || key,
        type: inputType,
        choicesText: inputType === "select" ? staticChoices : "",
        required: false,
        default: p.defaultValue ?? "",
      });
      added += 1;
    }
    nextParams[key] = `{{input.${inputId}}}`;
    wired += 1;
  }
  if (wired > 0) step.params = nextParams;
  return { wired, added };
}
