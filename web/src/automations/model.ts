// Automations: "when X happens, do Y". The server runs them (core/automations.dyn);
// this module is the web side of the same format: types, labels, defaults,
// and the one-time upgrade of older blocks (v1 automations, container Inputs,
// webhook Outputs and Integrations) into version-2 automations.

import { encodeFlatDcf, parseFlatDcf, type ContainerBlock } from "../api";

export type TriggerKind = "manual" | "form" | "webhook" | "item_created" | "prop_changed" | "schedule";
export type ScheduleEvery = "minutes" | "hour" | "day" | "week";

export interface AutomationTrigger {
  kind: TriggerKind;
  /** item_created / prop_changed: only items inside this container (any depth). 0 = anywhere. */
  containerId?: number;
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

export type StepKind = "create_item" | "update_item" | "send_webhook" | "import_url" | "notify";

export interface StepHeader {
  name: string;
  value: string;
}

export interface AutomationStep {
  kind: StepKind;
  // create_item / import_url: where items go
  containerId?: number;
  collection?: string;
  model?: string;
  nodeKind?: "item" | "doc" | "container";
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
  item_created: { label: "When an item is created", icon: "＋", hint: "Runs for new items, from the app, MCP, the API or imports." },
  prop_changed: { label: "When a property changes", icon: "✎", hint: "Runs when an item's property changes, optionally to one value." },
  schedule: { label: "On a schedule", icon: "◷", hint: "Runs every few minutes, hourly, daily or on chosen weekdays." },
};

export const STEP_META: Record<StepKind, { label: string; icon: string; hint: string }> = {
  create_item: { label: "Create an item", icon: "＋", hint: "Adds an item, page or container." },
  update_item: { label: "Update an item", icon: "✎", hint: "Changes the item that started the run, or the one a step created." },
  send_webhook: { label: "Send a message or webhook", icon: "⇤", hint: "Posts to Slack, Discord or any URL." },
  import_url: { label: "Import from a URL", icon: "⇩", hint: "Fetches a JSON list (e.g. GitHub issues) and adds or updates items." },
  notify: { label: "Show a notification", icon: "◉", hint: "Shows a message in Trackr and in the run history." },
};

export const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

/** The {{...}} values available to a step, for the editor's help line. */
export function templateVars(a: Pick<AutomationDraft, "trigger" | "inputs">, hasCreated: boolean): string[] {
  const vars: string[] = [];
  for (const inp of a.inputs) if (inp.id) vars.push(`input.${inp.id}`);
  if (a.trigger.kind === "webhook") vars.push("input.<any JSON field>");
  if (a.trigger.kind === "item_created" || a.trigger.kind === "prop_changed") {
    vars.push("item.title", "item.id", "item.<property>");
  }
  if (a.trigger.kind === "prop_changed") vars.push("change.from", "change.to");
  if (hasCreated) vars.push("created.title", "created.id");
  vars.push("today", "now", "automation", "secret.<name>");
  return vars;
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
  if (t.containerId) where.push(`in ${containerTitle(t.containerId) ?? "a container"}`);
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
      return `When an item is created${scope}`;
    case "prop_changed":
      return `When ${t.prop || "any property"} changes${t.to ? ` to “${t.to}”` : ""}${scope}`;
    case "schedule":
      return `On a schedule: ${describeSchedule(t)}`;
  }
}

/** Whether a run asks for inputs first (manual and form runs from the app). */
export function needsInputs(a: Automation): boolean {
  return a.inputs.length > 0 && (a.trigger.kind === "manual" || a.trigger.kind === "form" || a.trigger.kind === "webhook");
}

/* --- One-time upgrade of older blocks --- */

/** A secret the upgrade moved out of a block config (tokens and webhook URLs). */
export interface MigratedSecret {
  name: string;
  value: string;
}

export interface LegacyMigration {
  /** Version-2 automation configs to write: `blockId` set = rewrite that block in place. */
  /** blockId: rewrite that automation block in place. sourceBlockId: the block this replaces (buttons pointing at it are repointed). */
  automations: { blockId?: number; sourceBlockId?: number; containerId: number; draft: AutomationDraft }[];
  /** Old input / webhook-output / integration blocks to delete once their automations exist. */
  deleteBlocks: ContainerBlock[];
  secrets: MigratedSecret[];
}

function rewriteTemplate(tpl: string | undefined): string {
  return (tpl ?? "")
    .replace(/\{\{\s*trigger\.([^}\s]+)\s*\}\}/g, "{{item.$1}}")
    .replace(/\{\{\s*step\.\d+\.([^}\s]+)\s*\}\}/g, "{{created.$1}}")
    .replace(/\{\{\s*container\.title\s*\}\}/g, "");
}

function rewriteProps(props: Record<string, unknown> | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(props ?? {})) out[k] = rewriteTemplate(String(v ?? ""));
  return out;
}

function secretName(base: string, taken: Set<string>): string {
  const clean = base.toLowerCase().replace(/[^a-z0-9_.-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48) || "secret";
  let name = clean;
  for (let i = 2; taken.has(name); i++) name = `${clean}_${i}`;
  taken.add(name);
  return name;
}

function parseJsonKey<T>(block: ContainerBlock, key: string): T | null {
  const raw = parseFlatDcf(block.config_dcf)[key];
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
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

function migrateV1Step(s: Record<string, unknown>, notes: string[]): AutomationStep | null {
  const str = (k: string) => (typeof s[k] === "string" ? (s[k] as string) : undefined);
  const num = (k: string) => (typeof s[k] === "number" ? (s[k] as number) : undefined);
  switch (s.kind) {
    case "create_item":
    case "create_container":
      if (s.kind === "create_container" && num("templateId")) notes.push("its layout template is no longer applied");
      return {
        kind: "create_item",
        nodeKind: s.kind === "create_container" ? "container" : str("nodeKind") === "doc" ? "doc" : "item",
        containerId: num("containerId"),
        model: str("model"),
        title: rewriteTemplate(str("title")),
        body: rewriteTemplate(str("body")),
        props: rewriteProps(s.props as Record<string, unknown> | undefined),
      };
    case "update_prop": {
      const target = str("target");
      if (target !== "trigger" && target !== "prev_step") {
        notes.push("a step that updated every matching item was removed");
        return null;
      }
      const key = (str("propKey") || "").trim();
      if (!key) return null;
      return {
        kind: "update_item",
        target: target === "prev_step" ? "created" : "item",
        props: { [key]: rewriteTemplate(str("propValue")) },
      };
    }
    case "webhook":
      return {
        kind: "send_webhook",
        preset: "generic",
        url: str("url") || "",
        headers: [],
        body: rewriteTemplate(str("payloadJson")),
      };
    case "notify":
      return { kind: "notify", message: rewriteTemplate(str("message")) };
    default:
      return null;
  }
}

function migrateV1Automation(p: V1Automation): AutomationDraft {
  const notes: string[] = [];
  const t = p.trigger ?? {};
  let trigger: AutomationTrigger = { kind: "manual" };
  if (t.kind === "node.created") trigger = { kind: "item_created", model: t.model || undefined };
  else if (t.kind === "prop.changed") {
    trigger = { kind: "prop_changed", model: t.model || undefined, prop: t.field || "", to: t.equals || undefined };
  } else if (t.kind === "webhook") trigger = { kind: "webhook" };
  const steps = (p.steps ?? []).map((s) => migrateV1Step(s, notes)).filter((s): s is AutomationStep => s !== null);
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

function migrateWebhookOutput(block: ContainerBlock, p: LegacyOutput, secrets: MigratedSecret[], taken: Set<string>): AutomationDraft {
  const name = p.name || "Webhook";
  let trigger: AutomationTrigger = { kind: "manual" };
  if (p.event === "node.created" || !p.event) {
    trigger = { kind: "item_created", containerId: block.container_id, collection: p.sourceCollectionTag || undefined };
  } else if (p.event === "prop.changed") {
    trigger = {
      kind: "prop_changed",
      containerId: block.container_id,
      prop: p.filterField || "",
      to: p.filterEquals || undefined,
    };
  }
  const preset = p.kind === "slack" || p.kind === "discord" ? p.kind : "generic";
  let url = p.url || "";
  if (url && preset !== "generic") {
    const s = secretName(`${name}_url`, taken);
    secrets.push({ name: s, value: url });
    url = `{{secret.${s}}}`;
  }
  const headers: StepHeader[] = [];
  if (p.authHeader) {
    const s = secretName(`${name}_auth`, taken);
    secrets.push({ name: s, value: p.authHeader });
    headers.push({ name: "Authorization", value: `{{secret.${s}}}` });
  }
  const step: AutomationStep =
    preset === "generic"
      ? { kind: "send_webhook", preset, url, headers, body: rewriteTemplate(p.payloadTemplate) }
      : { kind: "send_webhook", preset, url, headers, message: rewriteTemplate(p.payloadTemplate) || "{{item.title}}" };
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

function migrateIntegration(block: ContainerBlock, p: LegacyIntegration, secrets: MigratedSecret[], taken: Set<string>): AutomationDraft | null {
  const name = p.name || "Integration";
  const headers: StepHeader[] = [];
  if (p.authToken) {
    const s = secretName(`${name}_token`, taken);
    secrets.push({ name: s, value: p.authToken });
    headers.push({ name: "Authorization", value: `Bearer {{secret.${s}}}` });
  }
  if (p.provider === "slack" || p.provider === "discord") {
    if (!p.endpoint) return null;
    const s = secretName(`${name}_url`, taken);
    secrets.push({ name: s, value: p.endpoint });
    return {
      name,
      description: "",
      enabled: p.enabled !== false,
      trigger: { kind: "manual" },
      inputs: [],
      steps: [{ kind: "send_webhook", preset: p.provider, url: `{{secret.${s}}}`, headers: [], message: "Hello from Trackr" }],
    };
  }
  if (!p.endpoint) return null;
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

/**
 * Plans the upgrade of every legacy block. Document outputs (reports) are not
 * touched here. `existingSecrets` keeps generated secret names unique.
 */
export function planLegacyMigration(blocks: ContainerBlock[], existingSecrets: string[]): LegacyMigration {
  const plan: LegacyMigration = { automations: [], deleteBlocks: [], secrets: [] };
  const taken = new Set(existingSecrets);
  for (const b of blocks) {
    if (b.kind === "automation") {
      const p = parseJsonKey<V1Automation>(b, "automation_json");
      if (p && p.version !== 2) plan.automations.push({ blockId: b.id, containerId: b.container_id, draft: migrateV1Automation(p) });
    } else if (b.kind === "input") {
      const p = parseJsonKey<LegacyInput>(b, "input_json");
      if (p) plan.automations.push({ sourceBlockId: b.id, containerId: b.container_id, draft: migrateInputBlock(b, p) });
      plan.deleteBlocks.push(b);
    } else if (b.kind === "output") {
      const p = parseJsonKey<LegacyOutput>(b, "output_json");
      if (p && (p.kind === "webhook" || p.kind === "slack" || p.kind === "discord")) {
        plan.automations.push({ sourceBlockId: b.id, containerId: b.container_id, draft: migrateWebhookOutput(b, p, plan.secrets, taken) });
        plan.deleteBlocks.push(b);
      }
    } else if (b.kind === "integration") {
      const p = parseJsonKey<LegacyIntegration>(b, "integration_json");
      const draft = p ? migrateIntegration(b, p, plan.secrets, taken) : null;
      if (draft) plan.automations.push({ sourceBlockId: b.id, containerId: b.container_id, draft });
      plan.deleteBlocks.push(b);
    }
  }
  return plan;
}
