// Automations: "when X happens, do Y". The server runs them (core/automations.dyn);
// this module is the web side of the same format: types, labels, defaults,
// and the one-time upgrade of older blocks (v1 automations, container Inputs,
// webhook Outputs and Integrations) into version-2 automations.

import { encodeFlatDcf, parseFlatDcf, type ContainerBlock } from "../api";
import type { PageView } from "../pageView";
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
  /** create_item: the older spelling of view, read once (container meant layout). */
  nodeKind?: string;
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
  /** Set by the one-time upgrade: the legacy block this automation replaced. */
  migratedFrom?: number;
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

export function parseAutomationBlock(block: ContainerBlock): Automation | null {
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
      steps: Array.isArray(p.steps) ? p.steps.filter((s) => STEP_META[s.kind]).map(withStepView) : [],
      ...(typeof p.migratedFrom === "number" ? { migratedFrom: p.migratedFrom } : {}),
    };
  } catch {
    return null;
  }
}

/** A step with the older nodeKind turned into a view, so it saves as view. */
function withStepView(s: AutomationStep): AutomationStep {
  if (s.nodeKind === undefined) return s;
  const { nodeKind, ...rest } = s;
  if (rest.view || nodeKind !== "container") return rest;
  return { ...rest, view: "layout" };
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

/* --- One-time upgrade of older blocks --- */

/** A secret the upgrade moved out of a block config (tokens and webhook URLs). */
export interface MigratedSecret {
  name: string;
  value: string;
}

export interface LegacyMigration {
  /**
   * Version-2 automation configs to write. blockId: rewrite that automation
   * block in place. sourceBlockId: the legacy block this replaces (delete it
   * once this is saved; buttons pointing at it are repointed). secrets: the
   * secrets this draft names, by their planned names.
   */
  automations: { blockId?: number; sourceBlockId?: number; containerId: number; draft: AutomationDraft; secrets: MigratedSecret[] }[];
  /** Legacy blocks to delete: every sourceBlockId, plus sources an earlier (interrupted) upgrade already replaced. */
  deleteBlocks: ContainerBlock[];
  /** Every planned secret; one per distinct value. */
  secrets: MigratedSecret[];
}

/** Old `step.N` meant the Nth item the run created; `steps.N` is the item step N created. */
function rewriteTemplate(tpl: string | undefined, createdSteps: number[] = []): string {
  return (tpl ?? "")
    .replace(/\{\{\s*trigger\.([^}\s]+)\s*\}\}/g, "{{item.$1}}")
    .replace(/\{\{\s*step\.(\d+)\.([^}\s]+)\s*\}\}/g, (_m, n: string, field: string) => {
      const step = createdSteps[Number(n) - 1];
      return step ? `{{steps.${step}.${field}}}` : "";
    })
    .replace(/\{\{\s*container\.title\s*\}\}/g, "");
}

function rewriteProps(props: Record<string, unknown> | undefined, createdSteps: number[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(props ?? {})) out[k] = rewriteTemplate(String(v ?? ""), createdSteps);
  return out;
}

/** Names secrets uniquely within one plan; the same value always gets the same name. */
class SecretNamer {
  private taken: Set<string>;
  private byValue = new Map<string, string>();
  constructor(
    existing: string[],
    private out: MigratedSecret[],
  ) {
    this.taken = new Set(existing);
  }
  name(base: string, value: string, mine: MigratedSecret[]): string {
    let name = this.byValue.get(value);
    if (!name) {
      const clean = base.toLowerCase().replace(/[^a-z0-9_.-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48) || "secret";
      name = clean;
      for (let i = 2; this.taken.has(name); i++) name = `${clean}_${i}`;
      this.taken.add(name);
      this.byValue.set(value, name);
      this.out.push({ name, value });
    }
    if (!mine.some((s) => s.name === name)) mine.push({ name, value });
    return name;
  }
}

/** Points every {{secret.from}} in a draft at {{secret.to}}. */
export function renameSecretRefs(draft: AutomationDraft, from: string, to: string): AutomationDraft {
  if (from === to) return draft;
  const esc = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`\\{\\{\\s*secret\\.${esc}\\s*\\}\\}`, "g");
  return JSON.parse(JSON.stringify(draft).replace(re, `{{secret.${to}}}`)) as AutomationDraft;
}

function parseJsonKey<T>(block: ContainerBlock, key: string): T | null {
  const raw = parseFlatDcf(block.config_dcf)[key];
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as unknown;
    return v && typeof v === "object" ? (v as T) : null;
  } catch {
    return null;
  }
}

interface V1Automation {
  version?: number;
  name?: string;
  description?: string;
  enabled?: boolean;
  trigger?: { kind?: string; model?: string; field?: string; equals?: string };
  inputs?: { id?: string; name?: string; label?: string; type?: string; choices?: string; defaultVal?: string }[];
  steps?: Record<string, unknown>[];
}

function migrateV1Inputs(inputs: V1Automation["inputs"]): AutomationInput[] {
  return (inputs ?? []).map((i, idx) => ({
    id: (i.name || i.id || `field${idx + 1}`).trim(),
    label: i.label || i.name || `Field ${idx + 1}`,
    type: (["text", "number", "date", "select"].includes(i.type ?? "") ? i.type : "text") as InputType,
    choices: i.choices ? i.choices.split(",").map((c) => c.trim()).filter(Boolean) : undefined,
    default: i.defaultVal || undefined,
  }));
}

/**
 * v1 steps in order. Old runs numbered the items they created (step.N) and
 * put create_item steps without a container into the container the latest
 * create_container step made; both map onto version-2 step numbers.
 */
function migrateV1Steps(steps: Record<string, unknown>[], notes: string[]): AutomationStep[] {
  const out: AutomationStep[] = [];
  /** createdSteps[k] = the v2 step number (1-based) that created the (k+1)th item. */
  const createdSteps: number[] = [];
  let lastContainerStep = 0;
  for (const s of steps) {
    const str = (k: string) => (typeof s[k] === "string" ? (s[k] as string) : undefined);
    const num = (k: string) => (typeof s[k] === "number" && (s[k] as number) > 0 ? (s[k] as number) : undefined);
    const tpl = (k: string) => rewriteTemplate(str(k), createdSteps);
    switch (s.kind) {
      case "create_item":
      case "create_container": {
        const isContainer = s.kind === "create_container";
        if (isContainer && num("templateId")) notes.push("its layout template is no longer applied");
        const step: AutomationStep = {
          kind: "create_item",
          ...(isContainer ? { view: "layout" as const } : {}),
          title: tpl("title") || "New Page",
          body: tpl("body"),
          props: rewriteProps(s.props as Record<string, unknown> | undefined, createdSteps),
        };
        if (num("containerId")) step.containerId = num("containerId");
        else if (!isContainer && lastContainerStep) step.containerStep = lastContainerStep;
        if (str("model")) step.model = str("model");
        out.push(step);
        createdSteps.push(out.length);
        if (isContainer) lastContainerStep = out.length;
        break;
      }
      case "update_prop": {
        const target = str("target");
        if (target !== "trigger" && target !== "prev_step") {
          notes.push("a step that updated every matching page was removed");
          break;
        }
        const key = (str("propKey") || "").trim();
        if (!key) break;
        out.push({ kind: "update_item", target: target === "prev_step" ? "created" : "item", props: { [key]: tpl("propValue") } });
        break;
      }
      case "webhook":
        out.push({ kind: "send_webhook", preset: "generic", url: str("url") || "", headers: [], body: tpl("payloadJson") });
        break;
      case "notify":
        out.push({ kind: "notify", message: tpl("message") });
        break;
    }
  }
  return out;
}

function migrateV1Automation(p: V1Automation): AutomationDraft {
  const notes: string[] = [];
  const t = p.trigger ?? {};
  let trigger: AutomationTrigger = { kind: "manual" };
  if (t.kind === "node.created") trigger = { kind: "item_created", model: t.model || undefined };
  else if (t.kind === "prop.changed") {
    trigger = { kind: "prop_changed", model: t.model || undefined, prop: t.field || "", to: t.equals || undefined };
  } else if (t.kind === "webhook") trigger = { kind: "webhook" };
  const steps = migrateV1Steps(Array.isArray(p.steps) ? p.steps : [], notes);
  const note = notes.length ? `Upgraded: ${[...new Set(notes)].join("; ")}.` : "";
  return {
    name: p.name || "Automation",
    description: [p.description, note].filter(Boolean).join(" "),
    enabled: p.enabled !== false,
    trigger,
    inputs: migrateV1Inputs(p.inputs),
    steps,
  };
}

interface LegacyInput {
  name?: string;
  kind?: string;
  enabled?: boolean;
  description?: string;
  targetModel?: string;
  targetCollectionTag?: string;
  fields?: { id?: string; name?: string; label?: string; type?: string; choices?: string }[];
  titleField?: string;
  bodyField?: string;
}

function migrateInputBlock(block: ContainerBlock, p: LegacyInput): AutomationDraft {
  const inputs = migrateV1Inputs(p.fields?.map((f) => ({ ...f, defaultVal: undefined })));
  const titleField = p.titleField || "title";
  const bodyField = p.bodyField || "body";
  if (!inputs.some((i) => i.id === titleField)) inputs.unshift({ id: titleField, label: "Title", type: "text", required: true });
  const props: Record<string, string> = {};
  for (const i of inputs) if (i.id !== titleField && i.id !== bodyField) props[i.id] = `{{input.${i.id}}}`;
  return {
    name: p.name || "Form",
    description: p.description || "",
    enabled: p.enabled !== false,
    trigger: { kind: p.kind === "webhook_in" ? "webhook" : "form" },
    inputs,
    steps: [
      {
        kind: "create_item",
        containerId: block.container_id,
        collection: p.targetCollectionTag || undefined,
        model: p.targetModel || undefined,
        title: `{{input.${titleField}}}`,
        body: inputs.some((i) => i.id === bodyField) ? `{{input.${bodyField}}}` : "",
        props,
      },
    ],
  };
}

interface LegacyOutput {
  name?: string;
  kind?: string;
  enabled?: boolean;
  event?: string;
  sourceCollectionTag?: string;
  filterField?: string;
  filterEquals?: string;
  url?: string;
  authHeader?: string;
  payloadTemplate?: string;
}

/**
 * An old output's auth field as the old sender used it: "Name: value" set that
 * header; anything else was the Authorization header, with "Bearer " added
 * unless it already started with it. The value moves into a secret.
 */
function outputAuthHeader(raw: string, secret: (value: string) => string): StepHeader | null {
  const h = raw.trim();
  if (!h) return null;
  const colon = h.indexOf(":");
  if (colon > 0) return { name: h.slice(0, colon).trim(), value: `{{secret.${secret(h.slice(colon + 1).trim())}}}` };
  const token = h.startsWith("Bearer ") ? h.slice(7) : h;
  return { name: "Authorization", value: `Bearer {{secret.${secret(token)}}}` };
}

/** An old integration token: sent as is when it started with "Bearer " or "token ", else as "Bearer <token>". */
function integrationAuthHeader(raw: string, secret: (value: string) => string): StepHeader | null {
  const tok = raw.trim();
  if (!tok) return null;
  for (const scheme of ["Bearer ", "token "]) {
    if (tok.startsWith(scheme)) return { name: "Authorization", value: `${scheme}{{secret.${secret(tok.slice(scheme.length))}}}` };
  }
  return { name: "Authorization", value: `Bearer {{secret.${secret(tok)}}}` };
}

function migrateWebhookOutput(block: ContainerBlock, p: LegacyOutput, secret: (base: string, value: string) => string): AutomationDraft {
  const name = p.name || "Webhook";
  // Old outputs fired only for items placed directly in their container.
  let trigger: AutomationTrigger = { kind: "manual" };
  if (p.event === "node.created" || !p.event) {
    trigger = { kind: "item_created", containerId: block.container_id, directChildren: true, collection: p.sourceCollectionTag || undefined };
  } else if (p.event === "prop.changed") {
    trigger = {
      kind: "prop_changed",
      containerId: block.container_id,
      directChildren: true,
      prop: p.filterField || "",
      to: p.filterEquals || undefined,
    };
  }
  const template = rewriteTemplate(p.payloadTemplate);
  // A payload template was the whole request body for every kind, so a
  // templated Slack or Discord output becomes a generic JSON POST.
  const preset = (p.kind === "slack" || p.kind === "discord") && !p.payloadTemplate?.trim() ? p.kind : "generic";
  let url = p.url || "";
  if (url && p.kind !== "webhook") url = `{{secret.${secret(`${name}_url`, url)}}}`;
  const headers: StepHeader[] = [];
  const auth = outputAuthHeader(p.authHeader ?? "", (v) => secret(`${name}_auth`, v));
  if (auth) headers.push(auth);
  const step: AutomationStep =
    preset === "generic"
      ? { kind: "send_webhook", preset, url, headers, body: template }
      : { kind: "send_webhook", preset, url, headers, message: "{{item.title}}" };
  return { name, description: "", enabled: p.enabled !== false, trigger, inputs: [], steps: [step] };
}

interface LegacyIntegration {
  name?: string;
  provider?: string;
  direction?: string;
  enabled?: boolean;
  endpoint?: string;
  authToken?: string;
  targetModel?: string;
  targetCollectionTag?: string;
}

function migrateIntegration(block: ContainerBlock, p: LegacyIntegration, secret: (base: string, value: string) => string): AutomationDraft | null {
  const name = p.name || "Integration";
  if (!p.endpoint) return null;
  const headers: StepHeader[] = [];
  const auth = integrationAuthHeader(p.authToken ?? "", (v) => secret(`${name}_token`, v));
  if (auth) headers.push(auth);
  if (p.provider === "slack" || p.provider === "discord") {
    const url = secret(`${name}_url`, p.endpoint);
    return {
      name,
      description: "",
      enabled: p.enabled !== false,
      trigger: { kind: "manual" },
      inputs: [],
      steps: [{ kind: "send_webhook", preset: p.provider, url: `{{secret.${url}}}`, headers, message: "Hello from Trackr" }],
    };
  }
  return {
    name,
    description: p.provider === "linear" ? "Upgraded: Linear's GraphQL API is not supported; point this at a JSON list URL." : "",
    enabled: p.enabled !== false,
    trigger: { kind: "manual" },
    inputs: [],
    steps: [
      {
        kind: "import_url",
        preset: p.provider === "github" ? "github" : "generic",
        url: p.endpoint,
        headers,
        containerId: block.container_id,
        collection: p.targetCollectionTag || undefined,
        model: p.targetModel || undefined,
        titleField: "title",
        keyField: "id",
        props: p.provider === "github" ? { url: "html_url", state: "state" } : {},
        limit: 100,
      },
    ],
  };
}

function isWebhookOutput(p: LegacyOutput | null): p is LegacyOutput {
  return p !== null && (p.kind === "webhook" || p.kind === "slack" || p.kind === "discord");
}

/**
 * Plans the upgrade of every legacy block. Document outputs (reports) are not
 * touched here, and blocks whose config does not parse are left alone. A
 * source some automation already records as `migratedFrom` is only deleted,
 * so a retried or concurrent upgrade never duplicates it. `existingSecrets`
 * keeps planned secret names off names already in use.
 */
export function planLegacyMigration(blocks: ContainerBlock[], existingSecrets: string[] = []): LegacyMigration {
  const plan: LegacyMigration = { automations: [], deleteBlocks: [], secrets: [] };
  const namer = new SecretNamer(existingSecrets, plan.secrets);
  const done = new Set<number>();
  for (const b of blocks) {
    const from = b.kind === "automation" ? parseAutomationBlock(b)?.migratedFrom : undefined;
    if (from !== undefined) done.add(from);
  }
  const replace = (b: ContainerBlock, build: (secret: (base: string, value: string) => string) => AutomationDraft | null) => {
    if (done.has(b.id)) {
      plan.deleteBlocks.push(b);
      return;
    }
    const secrets: MigratedSecret[] = [];
    const draft = build((base, value) => namer.name(base, value, secrets));
    if (draft) plan.automations.push({ sourceBlockId: b.id, containerId: b.container_id, draft: { ...draft, migratedFrom: b.id }, secrets });
    plan.deleteBlocks.push(b);
  };
  for (const b of blocks) {
    if (b.kind === "automation") {
      const p = parseJsonKey<V1Automation>(b, "automation_json");
      if (p && p.version !== 2) plan.automations.push({ blockId: b.id, containerId: b.container_id, draft: migrateV1Automation(p), secrets: [] });
    } else if (b.kind === "input") {
      const p = parseJsonKey<LegacyInput>(b, "input_json");
      if (p) replace(b, () => migrateInputBlock(b, p));
    } else if (b.kind === "output" || b.kind === "report") {
      const p = parseJsonKey<LegacyOutput>(b, "report_json") ?? parseJsonKey<LegacyOutput>(b, "output_json");
      if (isWebhookOutput(p)) replace(b, (secret) => migrateWebhookOutput(b, p, secret));
    } else if (b.kind === "integration") {
      const p = parseJsonKey<LegacyIntegration>(b, "integration_json");
      if (p) replace(b, (secret) => migrateIntegration(b, p, secret));
    }
  }
  return plan;
}

/** Whether planLegacyMigration has anything to do. */
export function hasLegacyBlocks(blocks: ContainerBlock[]): boolean {
  const plan = planLegacyMigration(blocks);
  return plan.automations.length > 0 || plan.deleteBlocks.length > 0;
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
