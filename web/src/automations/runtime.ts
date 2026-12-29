// Lightweight runtime essentials for parsing and triggering automations without
// pulling the 34 KB authoring/UI metadata & rule-describer module (`model.ts`) into eager boot.

import { parseFlatDcf, type BaseFilterOp, type PageBlock } from "../api";
import type { PageView } from "../pageView";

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
  preset?: "generic" | "slack" | "discord" | "github" | "outlook_calendar" | "outlook_mail";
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

const VALID_TRIGGER_KINDS = new Set<string>([
  "manual",
  "form",
  "webhook",
  "item_created",
  "prop_changed",
  "schedule",
  "items_match",
  "connection_event",
]);

const VALID_STEP_KINDS = new Set<string>([
  "create_item",
  "update_item",
  "trash_item",
  "move_item",
  "connection_output",
  "ai_prompt",
  "send_webhook",
  "import_url",
  "notify",
  "generate_report",
]);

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
      trigger: p.trigger && VALID_TRIGGER_KINDS.has(p.trigger.kind) ? p.trigger : { kind: "manual" },
      inputs: Array.isArray(p.inputs) ? p.inputs : [],
      steps: Array.isArray(p.steps) ? p.steps.filter((s) => VALID_STEP_KINDS.has(s.kind)) : [],
      ...(permissions ? { permissions } : {}),
      ...(deltaLastError ? { delta_last_error: deltaLastError } : {}),
    };
  } catch {
    return null;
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
