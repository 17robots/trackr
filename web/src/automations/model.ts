// Automations: "when X happens, do Y". The server runs them (core/automations.dyn);
// this module is the web side of the same format: types, labels, defaults,
// and the upgrade of older blocks (container Inputs, webhook Outputs and
// Integrations) into automations. Version-1 automations are upgraded by the
// server when the vault opens (core/automation_v1.dyn).

import { encodeFlatDcf, parseFlatDcf, type PageBlock } from "../api";
import type { PageView } from "../pageView";
import type { ReportKind } from "../reports";
import type { ReportParamDef } from "../reportStudio";

export type TriggerKind = "manual" | "form" | "webhook" | "item_created" | "prop_changed" | "schedule";
export type ScheduleEvery = "minutes" | "hour" | "day" | "week";

export interface AutomationTrigger {
  kind: TriggerKind;
  /** item_created / prop_changed: only items inside this container (any depth). 0 = anywhere. */
  containerId?: number;
  /** With containerId: only items placed directly in it, not in containers below it. */
  directChildren?: boolean;
  /** item_created / prop_changed: only items in this collection (their _collection tag). */
  collection?: string;
  /** item_created / prop_changed: only items with this model. */
  model?: string;
  /** prop_changed: the property to watch (empty = any), and optionally the value it must change to (any case). */
  prop?: string;
  to?: string;
  /** schedule */
  every?: ScheduleEvery;
  interval?: number;
  at?: string;
  days?: string;
  /** form / webhook: callers must send this secret's value as X-Trackr-Token or ?token=. */
  secret?: string;
}

export type InputType = "text" | "textarea" | "number" | "date" | "select";

/** A field asked for when the automation runs by hand, from a form, or sent by a webhook. */
export interface AutomationInput {
  id: string;
  label: string;
  type: InputType;
  choices?: string[];
  required?: boolean;
  default?: string;
}

export type StepKind = "create_item" | "update_item" | "send_webhook" | "import_url" | "notify" | "generate_report";

/** Where a generate_report step keeps the file: on the item that started the run, on a page, or attached to nothing. */
export type ReportSaveTo = "item" | "page" | "download";

export interface StepHeader {
  name: string;
  value: string;
}

export interface AutomationStep {
  kind: StepKind;
  // create_item / import_url: where items go
  containerId?: number;
  /** create_item: inside the page step N (1-based) created; wins over containerId. */
  containerStep?: number;
  collection?: string;
  model?: string;
  /** create_item: the new page's view; unset takes the default where it lands. */
  view?: PageView;
  // create_item / update_item
  title?: string;
  body?: string;
  props?: Record<string, string>;
  // update_item
  target?: "item" | "created";
  // send_webhook / import_url
  preset?: "generic" | "slack" | "discord" | "github";
  url?: string;
  headers?: StepHeader[];
  // send_webhook (generic)
  // body is reused as the JSON body template
  // send_webhook (slack / discord) and notify
  message?: string;
  // import_url
  itemsPath?: string;
  titleField?: string;
  keyField?: string;
  limit?: number;
  // generate_report: the report block, its param values ({{...}} templates;
  // empty = the param's default), where the file goes and its name.
  reportId?: number;
  params?: Record<string, string>;
  saveTo?: ReportSaveTo;
  pageId?: number;
  filename?: string;
}

export interface Automation {
  /** Block id (kind = "automation"). */
  id: number;
  /** The container the automation lives in; also the default place for new items. */
  containerId: number;
  name: string;
  description: string;
  enabled: boolean;
  trigger: AutomationTrigger;
  inputs: AutomationInput[];
  steps: AutomationStep[];
}

export type AutomationDraft = Omit<Automation, "id" | "containerId">;

/* --- Labels --- */

export const TRIGGER_META: Record<TriggerKind, { label: string; icon: string; hint: string }> = {
  manual: { label: "When I run it", icon: "▶", hint: "Run from the list, the command palette or a canvas button." },
  form: { label: "When a form is submitted", icon: "☰", hint: "Gives you a form link; each submission runs the steps." },
  webhook: { label: "When a webhook is called", icon: "⇥", hint: "Another app POSTs JSON to a URL; the JSON fields become inputs." },
  item_created: { label: "When a page is created", icon: "＋", hint: "Runs for new pages, from the app, MCP, the API or imports." },
  prop_changed: { label: "When a property changes", icon: "✎", hint: "Runs when a page's property changes, optionally to one value." },
  schedule: { label: "On a schedule", icon: "◷", hint: "Runs every few minutes, hourly, daily or on chosen weekdays." },
};

export const STEP_META: Record<StepKind, { label: string; icon: string; hint: string }> = {
  create_item: { label: "Create a page", icon: "＋", hint: "Adds a page, in a collection or under a page." },
  update_item: { label: "Update a page", icon: "✎", hint: "Changes the page that started the run, or the one a step created." },
  send_webhook: { label: "Send a message or webhook", icon: "⇤", hint: "Posts to Slack, Discord or any URL." },
  import_url: { label: "Import from a URL", icon: "⇩", hint: "Fetches a JSON list (e.g. GitHub issues) and adds or updates pages." },
  notify: { label: "Show a notification", icon: "◉", hint: "Shows a message in Trackr and in the run history." },
  generate_report: { label: "Generate a report", icon: "▤", hint: "Renders a saved report and keeps the file on a page or for download." },
};

export const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** The {{...}} values available to a step, for the editor's help line. */
export function templateVars(a: Pick<AutomationDraft, "trigger" | "inputs">, hasCreated: boolean, hasReport = false): string[] {
  const vars: string[] = [];
  for (const inp of a.inputs) if (inp.id) vars.push(`input.${inp.id}`);
  if (a.trigger.kind === "webhook") vars.push("input.<any JSON field>");
  if (a.trigger.kind === "item_created" || a.trigger.kind === "prop_changed") {
    vars.push("item.title", "item.id", "item.<property>");
  }
  if (a.trigger.kind === "prop_changed") vars.push("change.from", "change.to");
  if (hasCreated) vars.push("created.title", "created.id", "steps.<n>.title");
  if (hasReport) vars.push("steps.<n>.file_url", "steps.<n>.filename", "steps.<n>.text");
  vars.push("today", "now", "automation", "secret.<name>");
  return vars;
}

/** {{secret.NAME}} names in a text. */
export function secretRefs(text: string): string[] {
  return [...text.matchAll(/\{\{\s*secret\.([A-Za-z0-9_.-]+)\s*\}\}/g)].map((m) => m[1]);
}

/** Steps that use a secret where the server leaves it empty (anything but a webhook or import URL and headers). */
export function misplacedSecretSteps(steps: AutomationStep[]): number[] {
  const out: number[] = [];
  steps.forEach((s, i) => {
    const { url: _url, headers: _headers, ...rest } = s;
    const allowed = s.kind === "send_webhook" || s.kind === "import_url";
    const text = JSON.stringify(allowed ? rest : s);
    if (secretRefs(text).length > 0) out.push(i + 1);
  });
  return out;
}

/* --- Block encoding --- */

export function parseAutomationBlock(block: PageBlock): Automation | null {
  if (block.kind !== "automation") return null;
  const cfg = parseFlatDcf(block.config_dcf);
  if (!cfg.automation_json) return null;
  try {
    const p = JSON.parse(cfg.automation_json) as Partial<AutomationDraft> & { version?: number };
    if (p.version !== 2) return null;
    return {
      id: block.id,
      containerId: block.container_id,
      name: p.name || cfg.title || "Untitled automation",
      description: p.description || "",
      enabled: p.enabled !== false,
      trigger: p.trigger && TRIGGER_META[p.trigger.kind] ? p.trigger : { kind: "manual" },
      inputs: Array.isArray(p.inputs) ? p.inputs : [],
      steps: Array.isArray(p.steps) ? p.steps.filter((s) => STEP_META[s.kind]) : [],
    };
  } catch {
    return null;
  }
}

export function encodeAutomationConfig(def: AutomationDraft): string {
  return encodeFlatDcf({
    title: def.name,
    automation_json: JSON.stringify({ version: 2, ...def }),
  });
}

/* --- Defaults --- */

export function blankAutomation(): AutomationDraft {
  return {
    name: "",
    description: "",
    enabled: true,
    trigger: { kind: "manual" },
    inputs: [],
    steps: [blankStep("create_item")],
  };
}

export function blankStep(kind: StepKind): AutomationStep {
  switch (kind) {
    case "create_item":
      return { kind, title: "", props: {} };
    case "update_item":
      return { kind, target: "item", props: {} };
    case "send_webhook":
      return { kind, preset: "slack", url: "{{secret.slack_url}}", message: "", headers: [] };
    case "import_url":
      return {
        kind,
        preset: "github",
        url: "https://api.github.com/repos/OWNER/REPO/issues?state=open",
        headers: [{ name: "Authorization", value: "Bearer {{secret.github_token}}" }],
        titleField: "title",
        keyField: "id",
        props: { url: "html_url", state: "state" },
        limit: 100,
      };
    case "notify":
      return { kind, message: "" };
    case "generate_report":
      return { kind, params: {}, saveTo: "download" };
  }
}

/** Starting points for the Import step's preset picker. */
export function importPreset(preset: "github" | "generic"): Partial<AutomationStep> {
  if (preset === "github") return blankStep("import_url");
  return {
    preset: "generic",
    url: "https://",
    headers: [],
    itemsPath: "",
    titleField: "title",
    keyField: "id",
    props: {},
  };
}

/** Starting points for the Webhook step's preset picker. */
export function webhookPreset(preset: "slack" | "discord" | "generic"): Partial<AutomationStep> {
  if (preset === "generic") {
    return {
      preset,
      url: "https://",
      headers: [],
      body: '{\n  "title": "{{item.title}}",\n  "automation": "{{automation}}"\n}',
    };
  }
  return { preset, url: `{{secret.${preset}_url}}`, headers: [], message: "" };
}

/* --- Report steps --- */

/** A report a generate_report step can render, as the editor lists it. */
export interface ReportChoice {
  id: number;
  name: string;
  params: ReportParamDef[];
}

/** A saved report a generate_report step can render. */
export interface ReportOption extends ReportChoice {
  kind: ReportKind;
  /** The format, e.g. "Markdown" (REPORT_KIND_META). */
  kindLabel: string;
  containerId: number;
  containerTitle: string;
}

/** One row of the report step's param table: the report's params, then values for params it no longer has. */
export interface ReportParamRow {
  key: string;
  label: string;
  type: string;
  defaultValue: string;
  template: string;
  removed: boolean;
}

export function reportParamRows(params: ReportParamDef[], values: Record<string, string> = {}): ReportParamRow[] {
  const rows: ReportParamRow[] = params.map((p) => ({
    key: p.key,
    label: p.label || p.key,
    type: p.type,
    defaultValue: p.defaultValue ?? "",
    template: values[p.key] ?? "",
    removed: false,
  }));
  const known = new Set(params.map((p) => p.key));
  for (const [key, template] of Object.entries(values)) {
    if (!known.has(key)) rows.push({ key, label: key, type: "text", defaultValue: "", template, removed: true });
  }
  return rows;
}

/**
 * What is wrong with a generate_report step. Errors stop the save; warnings
 * (the report or one of its params was removed since) are shown in the editor.
 */
export function reportStepIssues(step: AutomationStep, reports: ReportChoice[], itemTrigger: boolean): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!step.reportId) errors.push("choose a report");
  else {
    const report = reports.find((r) => r.id === step.reportId);
    if (!report) warnings.push("the report it renders was deleted");
    else for (const row of reportParamRows(report.params, step.params)) if (row.removed) warnings.push(`the report has no param “${row.key}” any more`);
  }
  if (secretRefs(JSON.stringify([step.params ?? {}, step.filename ?? ""])).length > 0) errors.push("report values can't use secrets (the file may be shared)");
  if (step.saveTo === "item" && !itemTrigger) errors.push("no item starts this run; attach the file to a page or keep it for download");
  if (step.saveTo === "page" && !step.pageId) errors.push("choose the page to attach the file to");
  return { errors, warnings };
}

/* --- Human-readable summaries --- */

export function describeSchedule(t: AutomationTrigger): string {
  const at = t.at || "09:00";
  switch (t.every) {
    case "minutes":
      return `every ${Math.max(5, t.interval || 60)} minutes`;
    case "hour":
      return `every hour at :${String(at).replace(/^.*:/, "").padStart(2, "0")}`;
    case "week": {
      const days = (t.days || "").split(",").map((d) => d.trim()).filter(Boolean);
      return `every ${days.length ? days.join(", ") : "(no days)"} at ${at}`;
    }
    default:
      return `every day at ${at}`;
  }
}

export function describeTrigger(t: AutomationTrigger, containerTitle: (id: number) => string | undefined): string {
  const where: string[] = [];
  if (t.containerId) where.push(`in ${containerTitle(t.containerId) ?? "a page"}`);
  if (t.collection) where.push(`in collection “${t.collection}”`);
  if (t.model) where.push(`with model ${t.model}`);
  const scope = where.length ? ` ${where.join(" ")}` : "";
  switch (t.kind) {
    case "manual":
      return "When you run it";
    case "form":
      return "When the form is submitted";
    case "webhook":
      return "When its webhook is called";
    case "item_created":
      return `When a page is created${scope}`;
    case "prop_changed":
      return `When ${t.prop || "any property"} changes${t.to ? ` to “${t.to}”` : ""}${scope}`;
    case "schedule":
      return `On a schedule: ${describeSchedule(t)}`;
  }
}

/** Whether runs need the token named by the trigger's secret (form and webhook triggers only). */
export function needsToken(a: Pick<AutomationDraft, "trigger">): boolean {
  return (a.trigger.kind === "form" || a.trigger.kind === "webhook") && Boolean(a.trigger.secret);
}

/** Whether a run asks for inputs first (manual and form runs from the app). */
export function needsInputs(a: Automation): boolean {
  return needsToken(a) || (a.inputs.length > 0 && (a.trigger.kind === "manual" || a.trigger.kind === "form" || a.trigger.kind === "webhook"));
}

/** Whether an automation can be started by hand (item triggers need an item event). */
export function runsByHand(a: Pick<AutomationDraft, "trigger">): boolean {
  return a.trigger.kind !== "item_created" && a.trigger.kind !== "prop_changed";
}

/**
 * The run prompt and the form pass a typed token to run() under this input
 * key; run() sends it as the token, never as an input.
 */
export const RUN_TOKEN_KEY = "__trackr_token";

/**
 * Options whose label contains every word of the query (any order, any case), best first:
 * labels that start with the query, then shorter labels. Returns at most `limit` options.
 */
export function matchPickOptions<T extends { label: string }>(options: readonly T[], query: string, limit = 50): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return options.slice(0, limit);
  const words = q.split(/\s+/);
  const hits = options.filter((o) => {
    const label = o.label.toLowerCase();
    return words.every((w) => label.includes(w));
  });
  const rank = (o: T) => (o.label.toLowerCase().startsWith(q) ? 0 : 1);
  return hits.sort((a, b) => rank(a) - rank(b) || a.label.length - b.label.length).slice(0, limit);
}
