import { parseFlatDcf, type AutomationInputType, type BaseFilterOp, type PageBlock, type PageView } from "../types";

/* ==================== Wire-format Types (v2 parity with web/src/automations/model.ts) ==================== */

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
  | "google_calendar"
  | "github_issues"
  | "todoist_tasks"
  | "linear_issues"
  | "rss_feed"
  | "custom_poll"
  | (string & {});
export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
export type ScheduleEvery = "minutes" | "hour" | "day" | "week";
export type AutomationRunPerm = "inherit" | "editors" | "owners" | "viewers" | "users";

export interface AutomationPermissions {
  run?: AutomationRunPerm;
  users?: string[];
}

export interface AutomationFilter {
  field: string;
  op: BaseFilterOp;
  value: string;
}

export interface PageScope {
  collectionBlock?: number;
  containerId?: number;
  directChildren?: boolean;
  collection?: string;
  model?: string;
}

export interface MatchSpec extends PageScope {
  filters?: AutomationFilter[];
  limit?: number;
}

export interface AutomationTriggerV2 {
  kind: TriggerKind;
  collectionBlock?: number;
  filters?: AutomationFilter[];
  runExisting?: boolean;
  containerId?: number;
  directChildren?: boolean;
  collection?: string;
  model?: string;
  prop?: string;
  to?: string;
  every?: ScheduleEvery;
  interval?: number;
  at?: string;
  days?: string;
  secret?: string;
  pageContext?: boolean;
  connection?: string;
  inputId?: number;
  providerEvent?: ProviderEventPreset;
  pollInterval?: number;
  pollUrl?: string;
  itemsPath?: string;
  idField?: string;
  cursorPath?: string;
}

export interface AutomationInputV2 {
  id: string;
  label: string;
  type: AutomationInputType;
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

export type StepTarget = "item" | "created" | "step" | "relation" | "matches";
export type ReportSaveTo = "item" | "page" | "download";
export type WebhookPresetKind =
  | "generic"
  | "slack"
  | "discord"
  | "github"
  | "outlook_calendar"
  | "outlook_mail";

export interface StepHeader {
  name: string;
  value: string;
}

export interface AutomationStepV2 {
  kind: StepKind;
  containerId?: number;
  collectionBlock?: number;
  containerStep?: number;
  collection?: string;
  model?: string;
  view?: PageView;
  title?: string;
  body?: string;
  copyItemProps?: boolean;
  props?: Record<string, string>;
  target?: StepTarget;
  targetStep?: number;
  relationField?: string;
  match?: MatchSpec;
  toCollection?: number;
  toPage?: number;
  preset?: WebhookPresetKind;
  method?: HttpMethod;
  connection?: string;
  outputId?: number;
  actionKind?: string;
  url?: string;
  headers?: StepHeader[];
  message?: string;
  itemsPath?: string;
  titleField?: string;
  keyField?: string;
  limit?: number;
  reportId?: number;
  params?: Record<string, string>;
  saveTo?: ReportSaveTo;
  pageId?: number;
  filename?: string;
  prompt?: string;
  system?: string;
  mode?: string;
  maxTokens?: number;
  includeVaultSearch?: boolean;
  searchQuery?: string;
}

export interface AutomationDraftV2 {
  name: string;
  description: string;
  enabled: boolean;
  trigger: AutomationTriggerV2;
  inputs: AutomationInputV2[];
  steps: AutomationStepV2[];
  permissions?: AutomationPermissions;
}

export interface MatchPreview {
  items: { id: number; title: string }[];
  total: number;
  templated: number;
}


/* ==================== Internal Editable State ==================== */

export interface Pair {
  id: string;
  k: string;
  v: string;
}

export interface EditInput {
  uid: string;
  id: string;
  idTouched: boolean;
  label: string;
  type: AutomationInputType;
  choicesCsv: string;
  required: boolean;
  defaultVal: string;
}

export interface EditStep extends Omit<AutomationStepV2, "props" | "headers"> {
  uid: string;
  props: Pair[];
  headers: Pair[];
}

export interface PickerOption {
  value: string;
  label: string;
  sub?: string;
}

export type EditorTab = "trigger" | "inputs" | "steps" | "permissions";

/* ==================== Metadata & Constants ==================== */

export const TRIGGERS: { kind: TriggerKind; label: string; hint: string }[] = [
  { kind: "manual", label: "Manual", hint: "Run from the list, command palette, or a page button." },
  { kind: "form", label: "Form", hint: "Gives a shareable form link; each submission runs the steps." },
  { kind: "webhook", label: "Webhook", hint: "Another app POSTs JSON to a URL; JSON fields become inputs." },
  { kind: "item_created", label: "Page created", hint: "Runs for new pages created in the app, MCP, API, or imports." },
  { kind: "prop_changed", label: "Property changed", hint: "Runs when a property changes, optionally to a specific value." },
  { kind: "schedule", label: "Schedule", hint: "Runs every few minutes, hourly, daily, or on selected weekdays." },
  { kind: "items_match", label: "Pages match", hint: "Runs once for each page that starts matching the filters." },
  {
    kind: "connection_event",
    label: "External event",
    hint: "Local-first delta-sync for Outlook Mail, Outlook Calendar, GitHub, or any polling API.",
  },
];

export const STEPS: { kind: StepKind; label: string; hint: string }[] = [
  { kind: "create_item", label: "Create page", hint: "Add a page in a collection or under a container." },
  { kind: "update_item", label: "Update page", hint: "Set or clear properties and title on target pages." },
  { kind: "trash_item", label: "Trash pages", hint: "Move target pages to Trash (restorable)." },
  { kind: "move_item", label: "Move pages", hint: "Move target pages into a collection or under a page." },
  { kind: "connection_output", label: "Run connection output", hint: "Run a saved Outlook, GitHub, Google, Slack, or API output." },
  { kind: "ai_prompt", label: "Run AI prompt", hint: "Run a local or BYOK AI prompt; use {{steps.N.text}} in later steps." },
  { kind: "send_webhook", label: "Send webhook", hint: "Post to Slack, Discord, GitHub, or any JSON URL." },
  { kind: "import_url", label: "Import URL", hint: "Fetch a JSON list and upsert pages." },
  { kind: "notify", label: "Notify", hint: "Show a notification in Trackr and run history." },
  { kind: "generate_report", label: "Generate report", hint: "Render a saved report block and save/download it." },
];

export const FILTER_OPS: { op: BaseFilterOp; label: string; kind: "none" | "text" | "amount" | "date" }[] = [
  { op: "is", label: "is", kind: "text" },
  { op: "is_not", label: "is not", kind: "text" },
  { op: "is_any_of", label: "is any of", kind: "text" },
  { op: "is_none_of", label: "is none of", kind: "text" },
  { op: "contains", label: "contains", kind: "text" },
  { op: "is_empty", label: "is empty", kind: "none" },
  { op: "is_not_empty", label: "is not empty", kind: "none" },
  { op: "gt", label: "is more than", kind: "text" },
  { op: "lt", label: "is less than", kind: "text" },
  { op: "ago_more", label: "is more than ... ago", kind: "amount" },
  { op: "within_last", label: "is within the last", kind: "amount" },
  { op: "within_next", label: "is within the next", kind: "amount" },
  { op: "before", label: "is before", kind: "date" },
  { op: "after", label: "is after", kind: "date" },
  { op: "is_today", label: "is today", kind: "none" },
  { op: "is_overdue", label: "is before today", kind: "none" },
  { op: "is_today_or_overdue", label: "is today or overdue", kind: "none" },
  { op: "this_week", label: "is in the next 7 days", kind: "none" },
  { op: "this_month", label: "is this month", kind: "none" },
  { op: "last_week", label: "is last week", kind: "none" },
  { op: "last_month", label: "is last month", kind: "none" },
  { op: "unchanged_for", label: "unchanged for more than", kind: "amount" },
];

export const INPUT_TYPES: { type: AutomationInputType; label: string }[] = [
  { type: "text", label: "Text" },
  { type: "textarea", label: "Long text" },
  { type: "number", label: "Number" },
  { type: "date", label: "Date" },
  { type: "select", label: "Select" },
];

export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

export const RUN_PERMS: { value: AutomationRunPerm; label: string }[] = [
  { value: "inherit", label: "Inherit from page" },
  { value: "editors", label: "Editors & owners" },
  { value: "owners", label: "Owners only" },
  { value: "viewers", label: "Everyone (incl. viewers)" },
  { value: "users", label: "Specific users" },
];

/* ==================== Helpers ==================== */

let seq = 0;
export function uid(prefix = "au"): string {
  seq += 1;
  return `${prefix}_${Date.now().toString(36)}_${seq}`;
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

export function isItemTrigger(kind: TriggerKind): boolean {
  return kind === "item_created" || kind === "prop_changed" || kind === "items_match";
}

export function filterValKind(op: BaseFilterOp): "none" | "text" | "amount" | "date" {
  return FILTER_OPS.find((f) => f.op === op)?.kind ?? "text";
}

export function toPairs(rec?: Record<string, string>): Pair[] {
  return Object.entries(rec ?? {}).map(([k, v]) => ({ id: uid("p"), k, v }));
}

export function fromPairs(pairs: Pair[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of pairs) {
    if (p.k.trim()) out[p.k.trim()] = p.v;
  }
  return out;
}

export function blankStep(kind: StepKind, itemScoped: boolean): EditStep {
  const base: EditStep = { uid: uid("st"), kind, props: [], headers: [] };
  switch (kind) {
    case "create_item":
      return { ...base, title: "" };
    case "update_item":
      return { ...base, target: itemScoped ? "item" : "created" };
    case "trash_item":
      return { ...base, target: itemScoped ? "item" : "created" };
    case "move_item":
      return { ...base, target: itemScoped ? "item" : "created" };
    case "connection_output":
      return { ...base, params: {} };
    case "ai_prompt":
      return { ...base, connection: "", model: "", prompt: "Summarize {{item.title}}:\n\n{{item.body}}", includeVaultSearch: false };
    case "send_webhook":
      return {
        ...base,
        preset: "slack",
        url: "{{secret.slack_url}}",
        message: "",
      };
    case "import_url":
      return {
        ...base,
        preset: "github",
        url: "https://api.github.com/repos/OWNER/REPO/issues?state=open",
        headers: [{ id: uid("h"), k: "Authorization", v: "Bearer {{secret.github_token}}" }],
        titleField: "title",
        keyField: "id",
        props: [
          { id: uid("p"), k: "url", v: "html_url" },
          { id: uid("p"), k: "state", v: "state" },
        ],
        limit: 100,
      };
    case "notify":
      return { ...base, message: "" };
    case "generate_report":
      return { ...base, params: {}, saveTo: itemScoped ? "item" : "download" };
  }
}

export function cleanFilters(rows?: AutomationFilter[]): AutomationFilter[] {
  return (rows ?? [])
    .filter((r) => r.field.trim())
    .map((r) => ({
      field: r.field.trim(),
      op: r.op,
      value: filterValKind(r.op) === "none" ? "" : r.value.trim(),
    }));
}

export function cleanMatch(m: MatchSpec): MatchSpec {
  const out: MatchSpec = {};
  if (m.collectionBlock) out.collectionBlock = m.collectionBlock;
  else if (m.containerId) {
    out.containerId = m.containerId;
    if (m.directChildren) out.directChildren = true;
  }
  if (m.collection) out.collection = m.collection;
  if (m.model) out.model = m.model;
  const rows = cleanFilters(m.filters);
  if (rows.length) out.filters = rows;
  if (m.limit && m.limit !== 100) {
    out.limit = Math.min(1000, Math.max(1, Math.round(m.limit)));
  }
  return out;
}

export function cleanTrigger(t: AutomationTriggerV2): AutomationTriggerV2 {
  const out: AutomationTriggerV2 = { kind: t.kind };
  if (t.kind === "items_match" && t.collectionBlock) {
    out.collectionBlock = t.collectionBlock;
  }
  if (
    t.kind === "item_created" ||
    t.kind === "prop_changed" ||
    (t.kind === "items_match" && !t.collectionBlock)
  ) {
    if (t.containerId) out.containerId = t.containerId;
    if (t.containerId && t.directChildren) out.directChildren = true;
  }
  if (isItemTrigger(t.kind)) {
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
    if (out.every === "week") out.days = t.days ?? "";
  }
  if ((t.kind === "form" || t.kind === "webhook") && t.secret?.trim()) {
    out.secret = t.secret.trim();
  }
  if (t.kind === "manual" && t.pageContext) {
    out.pageContext = true;
  }
  if (t.kind === "connection_event") {
    if (t.connection?.trim()) out.connection = t.connection.trim();
    if (t.inputId) {
      out.inputId = Number(t.inputId);
      out.pollInterval = Math.max(1, Number(t.pollInterval) || 15);
    } else {
      out.providerEvent = t.providerEvent ?? "outlook_calendar";
      out.pollInterval = Math.max(1, Number(t.pollInterval) || 15);
      if (t.pollUrl?.trim()) out.pollUrl = t.pollUrl.trim();
      if (t.itemsPath?.trim()) out.itemsPath = t.itemsPath.trim();
      if (t.idField?.trim()) out.idField = t.idField.trim();
      if (t.cursorPath?.trim()) out.cursorPath = t.cursorPath.trim();
    }
    if (t.runExisting) out.runExisting = true;
  }
  return out;
}

export function serializeStep(s: EditStep): AutomationStepV2 {
  const { uid: _uid, props, headers, ...rest } = s;
  const out: AutomationStepV2 = { ...rest };
  if (s.kind === "create_item" || s.kind === "update_item" || s.kind === "import_url") {
    out.props = fromPairs(props);
  }
  const targeted = s.kind === "update_item" || s.kind === "trash_item" || s.kind === "move_item";
  if (!targeted) {
    delete out.target;
    delete out.match;
    delete out.targetStep;
    delete out.relationField;
  }
  if (out.target !== "step") delete out.targetStep;
  if (out.target !== "relation") delete out.relationField;
  else if (out.relationField) out.relationField = out.relationField.trim();
  if (out.target !== "matches") delete out.match;
  else out.match = cleanMatch(out.match ?? {});
  if (s.kind !== "create_item") delete out.copyItemProps;
  else if (!out.copyItemProps) delete out.copyItemProps;
  if (s.kind !== "send_webhook") delete out.method;
  if (s.kind !== "send_webhook" && s.kind !== "import_url" && s.kind !== "connection_output" && s.kind !== "ai_prompt") {
    delete out.connection;
  } else if (out.connection) {
    out.connection = out.connection.trim();
  }
  if (s.kind !== "connection_output") delete out.outputId;
  if (s.kind !== "move_item") {
    delete out.toCollection;
    delete out.toPage;
  } else if (out.toCollection) {
    delete out.toPage;
  }
  if (s.kind === "send_webhook" || s.kind === "import_url") {
    out.headers = headers
      .filter((h) => h.k.trim())
      .map((h) => ({ name: h.k.trim(), value: h.v }));
  }
  if ((s.kind === "generate_report" || s.kind === "connection_output") && out.params) {
    const cleanedParams: Record<string, string> = {};
    for (const [k, v] of Object.entries(out.params)) {
      if (k.trim() && v.trim()) cleanedParams[k.trim()] = v;
    }
    out.params = cleanedParams;
  }
  if (s.kind === "import_url" && out.limit !== undefined) {
    out.limit = Math.max(1, Math.round(Number(out.limit) || 100));
  }
  for (const key of Object.keys(out) as (keyof AutomationStepV2)[]) {
    if (out[key] === "" || out[key] === undefined) delete out[key];
  }
  return out;
}

export function parseBlockToDraft(block?: PageBlock | null): AutomationDraftV2 {
  if (block && block.kind === "automation") {
    const cfg = parseFlatDcf(block.config_dcf);
    if (cfg.automation_json) {
      try {
        const p = JSON.parse(cfg.automation_json) as Partial<AutomationDraftV2> & {
          version?: number;
        };
        if (p && typeof p === "object") {
          const validTriggerKind = TRIGGERS.some((t) => t.kind === p.trigger?.kind)
            ? (p.trigger!.kind as TriggerKind)
            : "manual";
          return {
            name: p.name || cfg.title || "",
            description: p.description || "",
            enabled: p.enabled !== false,
            trigger: {
              ...(p.trigger ?? {}),
              kind: validTriggerKind,
              filters: Array.isArray(p.trigger?.filters)
                ? p.trigger!.filters.map((f) => ({ ...f }))
                : [],
              runExisting: false,
            },
            inputs: Array.isArray(p.inputs) ? p.inputs : [],
            steps: Array.isArray(p.steps)
              ? p.steps.filter((s) => STEPS.some((m) => m.kind === s.kind))
              : [],
            permissions: p.permissions,
          };
        }
      } catch {
        // fallback to blank
      }
    }
  }
  return {
    name: "",
    description: "",
    enabled: true,
    trigger: { kind: "manual", filters: [] },
    inputs: [],
    steps: [{ kind: "create_item", title: "", props: {} }],
  };
}

export function parseReportParamsFromBlock(block: PageBlock): {
  id: number;
  name: string;
  kind: string;
  params: { key: string; label: string; type: string; defaultValue?: string }[];
} | null {
  if (block.kind !== "report") return null;
  const cfg = parseFlatDcf(block.config_dcf);
  if (!cfg.report_json) return null;
  try {
    const p = JSON.parse(cfg.report_json) as {
      name?: string;
      kind?: string;
      docSpec?: {
        params?: { key: string; label: string; type: string; defaultValue?: string }[];
      };
    };
    return {
      id: block.id,
      name: p.name || cfg.title || "Untitled report",
      kind: (p.kind || "pdf").toUpperCase(),
      params: Array.isArray(p.docSpec?.params) ? p.docSpec!.params : [],
    };
  } catch {
    return null;
  }
}

