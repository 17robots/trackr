// Automations: "when X happens, do Y". The server runs them (core/automations.dyn);
// this module is the web side of the same format: types, labels, defaults,
// and the upgrade of older blocks (container Inputs, webhook Outputs and
// Integrations) into automations. Version-1 automations are upgraded by the
// server when the vault opens (core/automation_v1.dyn).

import { encodeFlatDcf, parseFlatDcf, type BaseFilterOp, type PageBlock } from "../api";
import { monthStartIso, todayIso } from "../dates";
import type { PageView } from "../pageView";
import type { ReportKind } from "../reports";
import type { ReportParamDef } from "../reportStudio";

export type TriggerKind =
  | "manual"
  | "form"
  | "webhook"
  | "item_created"
  | "prop_changed"
  | "schedule"
  | "items_match"
  | "connection_event";
export type ProviderEventPreset =
  | "outlook_mail"
  | "outlook_calendar"
  | "github_issues"
  | "google_calendar"
  | "google_gmail"
  | "slack_messages"
  | "todoist_tasks"
  | "linear_issues"
  | "json_feed"
  | "custom_poll"
  | (string & {});
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type ScheduleEvery = "minutes" | "hour" | "day" | "week";
export type AutomationRunPerm = "inherit" | "editors" | "owners" | "viewers" | "users";

export interface AutomationPermissions {
  run?: AutomationRunPerm;
  /** Allowed usernames when run === "users". */
  users?: string[];
}

/** One filter row (core/filters.dyn; the format views use); `join: "or"` starts an OR branch. */
export interface AutomationFilter {
  field: string;
  op: BaseFilterOp;
  value: string;
  join?: "and" | "or";
}

/** The pages a trigger or a step's match looks at. */
export interface PageScope {
  /** A collection block's rows. */
  collectionBlock?: number;
  /** Pages inside this page (any depth), or only directly in it with directChildren. */
  containerId?: number;
  directChildren?: boolean;
  /** Pages with this _collection tag. */
  collection?: string;
  /** Pages with this model. */
  model?: string;
}

/** A step's "pages that match": a scope, filters (values may use {{...}}) and a cap. */
export interface MatchSpec extends PageScope {
  filters?: AutomationFilter[];
  /** At most this many pages per run (default 100, at most 1000). */
  limit?: number;
}

export interface AutomationTrigger {
  kind: TriggerKind;
  /** items_match: the pages it watches (a collection block's rows). */
  collectionBlock?: number;
  /** items_match: what a page must match; on any other trigger, "Only if". */
  filters?: AutomationFilter[];
  /** items_match: also run, once saved, for pages that match already. */
  runExisting?: boolean;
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
  /** manual: when true, steps may act on "item" (the page whose button fired the automation). */
  pageContext?: boolean;
  /** connection_event: local-first delta-sync polling for Outlook / GitHub / external APIs. */
  connection?: string;
  /** Optional saved Input Studio record id (overrides providerEvent / pollUrl). */
  inputId?: number;
  providerEvent?: ProviderEventPreset;
  pollInterval?: number;
  pollUrl?: string;
  itemsPath?: string;
  idField?: string;
  cursorPath?: string;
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

export type StepKind =
  | "create_item"
  | "update_item"
  | "trash_item"
  | "move_item"
  | "connection_output"
  | "ai_prompt"
  | "send_webhook"
  | "import_url"
  | "notify"
  | "generate_report";

/** The pages update_item, trash_item and move_item act on. */
export type StepTarget = "item" | "created" | "step" | "relation" | "matches";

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
  /** create_item: a row of this collection block (its tag, model, row view and row template). */
  collectionBlock?: number;
  /** create_item: inside the page step N (1-based) created; wins over containerId. */
  containerStep?: number;
  collection?: string;
  model?: string;
  /** create_item: the new page's view; unset takes the default where it lands. */
  view?: PageView;
  // create_item / update_item
  title?: string;
  body?: string;
  /** create_item: copy all non-internal properties from the triggering page before applying overrides. */
  copyItemProps?: boolean;
  props?: Record<string, string>;
  // update_item / trash_item / move_item: which pages
  target?: StepTarget;
  /** target "step": the page step N (1-based) created. */
  targetStep?: number;
  /** target "relation": follow page ID(s) stored in this relation field on the triggering page. */
  relationField?: string;
  /** target "matches": the pages that match. */
  match?: MatchSpec;
  // move_item: into a collection block, or under a page
  toCollection?: number;
  toPage?: number;
  // send_webhook / import_url / connection_output
  preset?: "generic" | "slack" | "discord" | "github" | "outlook_calendar" | "outlook_mail";
  /** send_webhook (generic): HTTP method (defaults to POST). */
  method?: HttpMethod;
  /** send_webhook / import_url / connection_output: managed Connection name (auto-attaches fresh Bearer token). */
  connection?: string;
  /** connection_output: saved Output Studio record id. */
  outputId?: number;
  /** connection_output: optional inline action kind override. */
  actionKind?: string;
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
  // ai_prompt: run a local or BYOK AI completion step
  prompt?: string;
  system?: string;
  mode?: string;
  maxTokens?: number;
  includeVaultSearch?: boolean;
  searchQuery?: string;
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
  permissions?: AutomationPermissions;
  /** Last error reported by connection_event delta-sync polling, if any. */
  delta_last_error?: string;
}

export type AutomationDraft = Omit<Automation, "id" | "containerId" | "delta_last_error">;

/* --- Labels --- */

export const TRIGGER_META: Record<TriggerKind, { label: string; icon: string; hint: string }> = {
  manual: { label: "When I run it", icon: "play", hint: "Run from the list, the command palette or a canvas button." },
  form: { label: "When a form is submitted", icon: "list", hint: "Gives you a form link; each submission runs the steps." },
  webhook: { label: "When a webhook is called", icon: "⇥", hint: "Another app POSTs JSON to a URL; the JSON fields become inputs." },
  item_created: { label: "When a page is created", icon: "plus", hint: "Runs for new pages, from the app, MCP, the API or imports." },
  prop_changed: { label: "When a property changes", icon: "pencil", hint: "Runs when a page's property changes, optionally to one value." },
  schedule: { label: "On a schedule", icon: "clock", hint: "Runs every few minutes, hourly, daily or on chosen weekdays." },
  items_match: {
    label: "When pages match filters",
    icon: "⧩",
    hint: "Runs once for each page that starts matching, checked on every change and every minute, so time passing counts (a date a month old, Done for a day). A page that stops matching and matches again runs again.",
  },
  connection_event: {
    label: "When an external app event arrives",
    icon: "⇄",
    hint: "Polls Outlook, GitHub, or any JSON endpoint using delta-sync on the home server — works completely locally without exposing a public webhook URL.",
  },
};

export const STEP_META: Record<StepKind, { label: string; icon: string; hint: string }> = {
  create_item: { label: "Create a page", icon: "plus", hint: "Adds a page, in a collection or under a page." },
  update_item: { label: "Update a page", icon: "pencil", hint: "Sets fields (dates like today + 7 days) or clears them, on the page that started the run, one a step created, or pages that match." },
  trash_item: { label: "Move pages to Trash", icon: "trash", hint: "Puts the pages in Trash as one step; they can be restored." },
  move_item: { label: "Move pages", icon: "⇢", hint: "Moves the pages into a collection or under a page." },
  connection_output: {
    label: "Run a connection output",
    icon: "⇄",
    hint: "Runs a configured Output Studio action (Outlook email/event, GitHub issue/comment, Slack message, or API action).",
  },
  ai_prompt: {
    label: "Run AI prompt",
    icon: "✦",
    hint: "Runs a prompt against Ollama/LM Studio, Claude, OpenAI, or Gemini; reference the output in later steps with {{steps.N.text}}.",
  },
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
  if (a.trigger.kind === "webhook" || a.trigger.kind === "connection_event") {
    vars.push("input.<field>", "input.<nested.path>");
  }
  if (
    a.trigger.kind === "item_created" ||
    a.trigger.kind === "prop_changed" ||
    a.trigger.kind === "items_match" ||
    (a.trigger.kind === "manual" && a.trigger.pageContext)
  ) {
    vars.push("item.title", "item.id", "item.<property>");
  }
  if (a.trigger.kind === "prop_changed") vars.push("change.from", "change.to");
  if (hasCreated) vars.push("created.title", "created.id", "steps.<n>.title");
  if (hasReport) vars.push("steps.<n>.file_url", "steps.<n>.filename", "steps.<n>.text");
  vars.push("user", "today", "now", "automation", "secret.<name>");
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
    const rawPerms = p.permissions;
    let permissions: AutomationPermissions | undefined;
    if (rawPerms && typeof rawPerms === "object") {
      const run = rawPerms.run;
      const validRun: AutomationRunPerm | undefined =
        run === "owners" || run === "viewers" || run === "users" || run === "editors" ? run : undefined;
      const users = Array.isArray(rawPerms.users)
        ? rawPerms.users.map((u) => String(u).trim()).filter(Boolean)
        : undefined;
      if (validRun || (users && users.length > 0)) {
        permissions = { run: validRun ?? "editors", ...(users && users.length > 0 ? { users } : {}) };
      }
    }
    const rawDeltaErr =
      (block as { delta_last_error?: unknown }).delta_last_error ??
      cfg.delta_last_error ??
      (p as { delta_last_error?: unknown }).delta_last_error;
    const deltaLastError = typeof rawDeltaErr === "string" ? rawDeltaErr.trim() : "";
    return {
      id: block.id,
      containerId: block.container_id,
      name: p.name || cfg.title || "Untitled automation",
      description: p.description || "",
      enabled: p.enabled !== false,
      trigger: p.trigger && TRIGGER_META[p.trigger.kind] ? p.trigger : { kind: "manual" },
      inputs: Array.isArray(p.inputs) ? p.inputs : [],
      steps: Array.isArray(p.steps) ? p.steps.filter((s) => STEP_META[s.kind]) : [],
      ...(permissions ? { permissions } : {}),
      ...(deltaLastError ? { delta_last_error: deltaLastError } : {}),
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
    case "trash_item":
      return { kind, target: "item" };
    case "move_item":
      return { kind, target: "item" };
    case "connection_output":
      return { kind, params: {} };
    case "ai_prompt":
      return {
        kind,
        connection: "",
        model: "",
        system: "",
        prompt: "Summarize {{item.title}}:\n\n{{item.body}}",
        maxTokens: 1024,
        includeVaultSearch: false,
      };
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
export function importPreset(
  preset: "github" | "outlook_calendar" | "outlook_mail" | "generic",
): Partial<AutomationStep> {
  if (preset === "github") return blankStep("import_url");
  if (preset === "outlook_calendar") {
    return {
      preset: "outlook_calendar",
      url: "https://graph.microsoft.com/v1.0/me/events?$top=50&$select=id,subject,start,end,webLink",
      headers: [],
      itemsPath: "value",
      titleField: "subject",
      keyField: "id",
      props: { Date: "start.dateTime", End: "end.dateTime", Link: "webLink" },
    };
  }
  if (preset === "outlook_mail") {
    return {
      preset: "outlook_mail",
      url: "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$top=25&$select=id,subject,from,receivedDateTime,webLink",
      headers: [],
      itemsPath: "value",
      titleField: "subject",
      keyField: "id",
      props: { From: "from.emailAddress.address", Received: "receivedDateTime", Link: "webLink" },
    };
  }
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
    case "items_match":
      return `When a page${scope} starts matching ${t.filters?.length ?? 0} ${t.filters?.length === 1 ? "filter" : "filters"}`;
    case "connection_event": {
      if (t.inputId) {
        return `When saved input #${t.inputId} fires${t.connection ? ` (${t.connection})` : ""}`;
      }
      const ev =
        t.providerEvent === "outlook_mail"
          ? "Outlook mail arrives"
          : t.providerEvent === "outlook_calendar"
            ? "Outlook calendar changes"
            : t.providerEvent === "github_issues"
              ? "GitHub issues arrive"
              : "external events arrive";
      return `When ${ev}${t.connection ? ` (${t.connection})` : ""}`;
    }
  }
}

/** Whether runs need the token named by the trigger's secret (form and webhook triggers only). */
export function needsToken(a: Pick<AutomationDraft, "trigger">): boolean {
  return (a.trigger.kind === "form" || a.trigger.kind === "webhook") && Boolean(a.trigger.secret);
}

/** Whether a manual run has a generate_report step whose filename wasn't already set in the automation. */
export function needsReportFilename(a: Pick<AutomationDraft, "trigger" | "steps">): boolean {
  if (a.trigger.kind !== "manual" && a.trigger.kind !== "form" && a.trigger.kind !== "webhook") return false;
  return a.steps.some((s) => s.kind === "generate_report" && !(s.filename ?? "").trim());
}

/** Whether a run asks for inputs first (manual and form runs from the app). */
export function needsInputs(a: Automation): boolean {
  return (
    needsToken(a) ||
    needsReportFilename(a) ||
    (a.inputs.length > 0 && (a.trigger.kind === "manual" || a.trigger.kind === "form" || a.trigger.kind === "webhook"))
  );
}

/** Whether an automation can be started by hand (item triggers need an item event). */
export function runsByHand(a: Pick<AutomationDraft, "trigger">): boolean {
  return !itemTrigger(a.trigger.kind);
}

/** Whether a page starts every run (so steps can act on "the page that started the run"). */
export function itemTrigger(kind: TriggerKind): boolean {
  return kind === "item_created" || kind === "prop_changed" || kind === "items_match";
}

/**
 * The run prompt and the form pass a typed token to run() under this input
 * key; run() sends it as the token, never as an input.
 */
export const RUN_TOKEN_KEY = "__trackr_token";

/** Optional filename typed in the run prompt when a generate_report step has no preset filename. */
export const RUN_FILENAME_KEY = "__trackr_filename";

/** Initial form values for an automation's inputs, resolving `{{today}}` and `{{month_start}}`. */
export function inputDefaults(a: Pick<Automation, "inputs">): Record<string, string> {
  const today = todayIso();
  const monthStart = monthStartIso();
  const out: Record<string, string> = {};
  for (const inp of a.inputs) {
    let raw = inp.default ?? (inp.type === "select" ? (inp.choices?.[0] ?? "") : "");
    raw = raw
      .replace(/\{\{\s*today\s*\}\}/gi, today)
      .replace(/\{\{\s*month_start\s*\}\}/gi, monthStart);
    out[inp.id] = raw;
  }
  return out;
}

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

/* --- Filters and rule summaries --- */

export type FilterValueKind = "none" | "text" | "amount" | "date";

/** The ops a filter row offers, as the builder lists them. */
export const FILTER_OPS: { op: BaseFilterOp; label: string; value: FilterValueKind }[] = [
  { op: "is", label: "is", value: "text" },
  { op: "is_not", label: "is not", value: "text" },
  { op: "is_any_of", label: "is any of", value: "text" },
  { op: "is_none_of", label: "is none of", value: "text" },
  { op: "contains", label: "contains", value: "text" },
  { op: "is_empty", label: "is empty", value: "none" },
  { op: "is_not_empty", label: "is not empty", value: "none" },
  { op: "gt", label: "is more than", value: "text" },
  { op: "lt", label: "is less than", value: "text" },
  { op: "ago_more", label: "is more than … ago", value: "amount" },
  { op: "within_last", label: "is within the last", value: "amount" },
  { op: "within_next", label: "is within the next", value: "amount" },
  { op: "before", label: "is before", value: "date" },
  { op: "after", label: "is after", value: "date" },
  { op: "is_today", label: "is today", value: "none" },
  { op: "is_overdue", label: "is before today", value: "none" },
  { op: "is_today_or_overdue", label: "is today or overdue", value: "none" },
  { op: "this_week", label: "is in the next 7 days", value: "none" },
  { op: "this_month", label: "is this month", value: "none" },
  { op: "last_week", label: "is last week", value: "none" },
  { op: "last_month", label: "is last month", value: "none" },
  { op: "unchanged_for", label: "has been the same for more than", value: "amount" },
];

export function filterValueKind(op: string): FilterValueKind {
  return FILTER_OPS.find((o) => o.op === op)?.value ?? "text";
}

export const AMOUNT_UNITS = ["minutes", "hours", "days", "weeks", "months", "years"] as const;

/** A field's name as a summary reads it. */
export function fieldLabel(field: string): string {
  if (field === "title") return "Title";
  if (field === "created_at") return "Created";
  if (field === "updated_at") return "Last edited";
  return field || "(a field)";
}

const quote = (v: string) => `“${v}”`;
const canonYes = (v: string) => {
  const t = v.trim().toLowerCase();
  if (t === "yes" || t === "true" || t === "checked") return "Yes";
  if (t === "no" || t === "false" || t === "unchecked") return "No";
  return null;
};
const shownValue = (v: string) => canonYes(v) ?? quote(v.trim());

/** One row in words: “Date is more than 1 month ago”. */
export function describeFilter(f: AutomationFilter): string {
  const name = fieldLabel(f.field);
  const v = f.value.trim();
  switch (f.op) {
    case "is": return `${name} is ${shownValue(v)}`;
    case "is_not": return `${name} is not ${shownValue(v)}`;
    case "is_any_of": return `${name} is any of ${quote(v)}`;
    case "is_none_of": return `${name} is none of ${quote(v)}`;
    case "contains": return `${name} contains ${quote(v)}`;
    case "gt": return `${name} is more than ${v}`;
    case "lt": return `${name} is less than ${v}`;
    case "is_empty": return `${name} is empty`;
    case "is_not_empty": return `${name} is set`;
    case "is_today": return `${name} is today`;
    case "is_today_or_overdue": return `${name} is today or overdue`;
    case "is_overdue": return `${name} is before today`;
    case "this_week": return `${name} is in the next 7 days`;
    case "this_month": return `${name} is this month`;
    case "last_week": return `${name} is last week`;
    case "last_month": return `${name} is last month`;
    case "ago_more": return f.field === "created_at" ? `created more than ${v} ago` : f.field === "updated_at" ? `last edited more than ${v} ago` : `${name} is more than ${v} ago`;
    case "within_last": return `${name} is within the last ${v}`;
    case "within_next": return `${name} is within the next ${v}`;
    case "before": return `${name} is before ${v}`;
    case "after": return `${name} is after ${v}`;
    case "unchanged_for": return `${name} has not changed for more than ${v}`;
  }
}

/** Rows in words, joined with “and”; “Done is Yes” and “Done unchanged for 1 day” read as one: “Done has been Yes for more than 1 day”. */
export function describeFilters(rows: readonly AutomationFilter[]): string {
  const used = new Set<number>();
  const parts: string[] = [];
  rows.forEach((r, i) => {
    if (used.has(i)) return;
    if (r.op === "is") {
      const j = rows.findIndex((x, k) => k !== i && !used.has(k) && x.op === "unchanged_for" && x.field === r.field);
      if (j >= 0) {
        used.add(j);
        parts.push(`${fieldLabel(r.field)} has been ${shownValue(r.value)} for more than ${rows[j].value.trim()}`);
        return;
      }
    }
    if (r.op === "unchanged_for") {
      const j = rows.findIndex((x, k) => k > i && !used.has(k) && x.op === "is" && x.field === r.field);
      if (j >= 0) {
        used.add(j);
        parts.push(`${fieldLabel(r.field)} has been ${shownValue(rows[j].value)} for more than ${r.value.trim()}`);
        return;
      }
    }
    parts.push(describeFilter(r));
  });
  return parts.join(" and ");
}

export interface RuleNames {
  page: (id: number) => string | undefined;
  collectionBlock: (id: number) => string | undefined;
}

function scopeWords(s: PageScope, names: RuleNames): string {
  const where: string[] = [];
  if (s.collectionBlock) where.push(`in ${names.collectionBlock(s.collectionBlock) ?? "a collection"}`);
  if (s.containerId) where.push(`${s.directChildren ? "directly in" : "in"} ${names.page(s.containerId) ?? "a page"}`);
  if (s.collection) where.push(`in collection “${s.collection}”`);
  if (s.model) where.push(`with model ${s.model}`);
  return where.join(" ");
}

function targetWords(st: AutomationStep, names: RuleNames): string {
  switch (st.target ?? "item") {
    case "created": return "the page it created";
    case "step": return `the page step ${st.targetStep ?? "?"} created`;
    case "relation": return `the page linked in ${st.relationField || "a field"}`;
    case "matches": {
      const m = st.match ?? {};
      const where = scopeWords(m, names);
      const rows = m.filters?.length ? ` where ${describeFilters(m.filters)}` : "";
      return `every page${where ? ` ${where}` : ""}${rows}`;
    }
    default: return "it";
  }
}

function stepWords(st: AutomationStep, names: RuleNames): string {
  switch (st.kind) {
    case "create_item": return `create “${st.title || "a page"}”`;
    case "update_item": {
      const sets = Object.entries(st.props ?? {}).map(([k, v]) => (v.trim() ? `${k} to ${v.trim()}` : `clear ${k}`));
      if (st.title?.trim()) sets.unshift(`title to ${st.title.trim()}`);
      return `set ${sets.length ? sets.join(", ") : "nothing"} on ${targetWords(st, names)}`;
    }
    case "trash_item": return `move ${targetWords(st, names)} to Trash`;
    case "move_item": {
      const to = st.toCollection ? names.collectionBlock(st.toCollection) ?? "a collection" : st.toPage ? names.page(st.toPage) ?? "a page" : "(choose where)";
      return `move ${targetWords(st, names)} to ${to}`;
    }
    case "ai_prompt": {
      const via = st.connection ? ` via ${st.connection}` : "";
      return `run AI prompt${via}`;
    }
    case "connection_output": return st.connection ? `run ${st.connection} output` : "run a connection output";
    case "send_webhook": return st.preset === "slack" ? "post to Slack" : st.preset === "discord" ? "post to Discord" : "send a webhook";
    case "import_url": return "import from a URL";
    case "notify": return "show a notification";
    case "generate_report": return "generate a report";
  }
}

/** The whole rule in one plain-English line, for the builder. */
export function describeRule(d: Pick<AutomationDraft, "trigger" | "steps">, names: RuleNames): string {
  const t = d.trigger;
  const rows = t.filters ?? [];
  let when: string;
  if (t.kind === "items_match") {
    const where = scopeWords(t, names);
    when = `When ${rows.length ? describeFilters(rows) : "(add a filter)"} (${where ? `pages ${where}` : "any page"})`;
  } else {
    when = describeTrigger(t, names.page);
    if (rows.length) when += `, only if ${describeFilters(rows)}`;
  }
  const steps = d.steps.map((st) => stepWords(st, names));
  return `${when}: ${steps.length ? steps.join(", then ") : "(add a step)"}.`;
}
