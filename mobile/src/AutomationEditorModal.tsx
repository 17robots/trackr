import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { authHeaders, trackrApi, vaultApiBase } from "./api";
import { BottomSheet } from "./BottomSheet";
import {
  IconAlertCircle,
  IconArrowLeft,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconClock,
  IconCopy,
  IconEye,
  IconFileText,
  IconFilter,
  IconLink,
  IconList,
  IconLock,
  IconMove,
  IconPlay,
  IconPlus,
  IconSearch,
  IconSliders,
  IconTrash,
  IconZap,
} from "./Icons";
import { useTheme } from "./theme";
import {
  extractOutputParamNames,
  findInputKind,
  findOutputKind,
} from "./connectionCatalog";
import {
  encodeFlatDcf,
  isBackingList,
  isCollectionBlock,
  isInternalPropKey,
  isTemplateNode,
  isTrashedNode,
  parseCsvStrings,
  parseFlatDcf,
  type AiProviderConnection,
  type AutomationInputType,
  type BaseFilterOp,
  type ConnectionInputDef,
  type ConnectionOutputDef,
  type Model,
  type PageBlock,
  type PageView,
  type SavedServer,
  type TrackrNode,
} from "./types";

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

export interface AutomationEditorModalProps {
  visible: boolean;
  server: SavedServer;
  workspaceId: number;
  existingBlock?: PageBlock | null;
  initialDraft?: AutomationDraftV2 | null;
  connectionInputs?: ConnectionInputDef[];
  connectionOutputs?: ConnectionOutputDef[];
  hostPage?: TrackrNode | null;
  allNodes: TrackrNode[];
  allBlocks: PageBlock[];
  models: Model[];
  onClose: () => void;
  onSave: (configDcf: string, existingBlock?: PageBlock) => Promise<void> | void;
  onDelete?: (block: PageBlock) => Promise<void> | void;
  /** Render inline inside an existing Modal (avoids iOS stacked-Modal freezes). */
  inline?: boolean;
  /** Optional hook to register an Android back handler when rendered inline. */
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
}

/* ==================== Internal Editable State ==================== */

interface Pair {
  id: string;
  k: string;
  v: string;
}

interface EditInput {
  uid: string;
  id: string;
  idTouched: boolean;
  label: string;
  type: AutomationInputType;
  choicesCsv: string;
  required: boolean;
  defaultVal: string;
}

interface EditStep extends Omit<AutomationStepV2, "props" | "headers"> {
  uid: string;
  props: Pair[];
  headers: Pair[];
}

interface PickerOption {
  value: string;
  label: string;
  sub?: string;
}

type EditorTab = "trigger" | "inputs" | "steps" | "permissions";

/* ==================== Metadata & Constants ==================== */

const TRIGGERS: { kind: TriggerKind; label: string; hint: string }[] = [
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

const STEPS: { kind: StepKind; label: string; hint: string }[] = [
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

const FILTER_OPS: { op: BaseFilterOp; label: string; kind: "none" | "text" | "amount" | "date" }[] = [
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

const INPUT_TYPES: { type: AutomationInputType; label: string }[] = [
  { type: "text", label: "Text" },
  { type: "textarea", label: "Long text" },
  { type: "number", label: "Number" },
  { type: "date", label: "Date" },
  { type: "select", label: "Select" },
];

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

const RUN_PERMS: { value: AutomationRunPerm; label: string }[] = [
  { value: "inherit", label: "Inherit from page" },
  { value: "editors", label: "Editors & owners" },
  { value: "owners", label: "Owners only" },
  { value: "viewers", label: "Everyone (incl. viewers)" },
  { value: "users", label: "Specific users" },
];

/* ==================== Helpers ==================== */

let seq = 0;
function uid(prefix = "au"): string {
  seq += 1;
  return `${prefix}_${Date.now().toString(36)}_${seq}`;
}

function slug(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "field"
  );
}

function isItemTrigger(kind: TriggerKind): boolean {
  return kind === "item_created" || kind === "prop_changed" || kind === "items_match";
}

function filterValKind(op: BaseFilterOp): "none" | "text" | "amount" | "date" {
  return FILTER_OPS.find((f) => f.op === op)?.kind ?? "text";
}

function toPairs(rec?: Record<string, string>): Pair[] {
  return Object.entries(rec ?? {}).map(([k, v]) => ({ id: uid("p"), k, v }));
}

function fromPairs(pairs: Pair[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of pairs) {
    if (p.k.trim()) out[p.k.trim()] = p.v;
  }
  return out;
}

function blankStep(kind: StepKind, itemScoped: boolean): EditStep {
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

function cleanFilters(rows?: AutomationFilter[]): AutomationFilter[] {
  return (rows ?? [])
    .filter((r) => r.field.trim())
    .map((r) => ({
      field: r.field.trim(),
      op: r.op,
      value: filterValKind(r.op) === "none" ? "" : r.value.trim(),
    }));
}

function cleanMatch(m: MatchSpec): MatchSpec {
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

function serializeStep(s: EditStep): AutomationStepV2 {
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

function parseBlockToDraft(block?: PageBlock | null): AutomationDraftV2 {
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

function parseReportParamsFromBlock(block: PageBlock): {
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

/* ==================== Component ==================== */

export function AutomationEditorModal({
  visible,
  server,
  workspaceId,
  existingBlock,
  initialDraft,
  connectionInputs: propConnectionInputs,
  connectionOutputs: propConnectionOutputs,
  hostPage,
  allNodes,
  allBlocks,
  models,
  onClose,
  onSave,
  onDelete,
  inline = false,
  onRegisterBackHandler,
}: AutomationEditorModalProps) {
  const { theme } = useTheme();
  const [tab, setTab] = useState<EditorTab>("trigger");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [trigger, setTriggerState] = useState<AutomationTriggerV2>({ kind: "manual", filters: [] });
  const [inputs, setInputs] = useState<EditInput[]>([]);
  const [steps, setSteps] = useState<EditStep[]>([]);
  const [runPerm, setRunPerm] = useState<AutomationRunPerm>("inherit");
  const [runUsersCsv, setRunUsersCsv] = useState("");
  const [expandedStepUid, setExpandedStepUid] = useState<string | null>(null);
  const [numDrafts, setNumDrafts] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Preview Matches state
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewErr, setPreviewErr] = useState("");
  const [previewRes, setPreviewRes] = useState<MatchPreview | null>(null);

  // Generic Picker BottomSheet state
  const [connectionNames, setConnectionNames] = useState<string[]>([]);
  const [aiProviders, setAiProviders] = useState<AiProviderConnection[]>([]);
  const [fetchedInputs, setFetchedInputs] = useState<ConnectionInputDef[]>([]);
  const [fetchedOutputs, setFetchedOutputs] = useState<ConnectionOutputDef[]>([]);
  const connectionInputs = propConnectionInputs ?? fetchedInputs;
  const connectionOutputs = propConnectionOutputs ?? fetchedOutputs;
  const [pickerState, setPickerState] = useState<{
    title: string;
    options: PickerOption[];
    selected: string;
    onPick: (val: string) => void;
  } | null>(null);
  const pickerStateRef = useRef(pickerState);
  pickerStateRef.current = pickerState;
  const [pickerQuery, setPickerQuery] = useState("");

  useEffect(() => {
    if (!inline || !visible || !onRegisterBackHandler) return;
    onRegisterBackHandler(() => {
      if (pickerStateRef.current) {
        setPickerState(null);
        return true;
      }
      return false;
    });
    return () => onRegisterBackHandler(null);
  }, [inline, visible, onRegisterBackHandler]);

  useEffect(() => {
    if (!visible) {
      setPickerState(null);
      return;
    }
    void trackrApi
      .listConnections(server, workspaceId)
      .then((res) => setConnectionNames((res.connections ?? []).map((c) => c.name)))
      .catch(() => {});
    void trackrApi
      .listAiProviders(server, workspaceId)
      .then((res) => setAiProviders(res.connections ?? []))
      .catch(() => setAiProviders([]));
    if (!propConnectionInputs) {
      void trackrApi
        .listConnectionInputs(server, workspaceId)
        .then((res) => setFetchedInputs(res.inputs ?? []))
        .catch(() => {});
    }
    if (!propConnectionOutputs) {
      void trackrApi
        .listConnectionOutputs(server, workspaceId)
        .then((res) => setFetchedOutputs(res.outputs ?? []))
        .catch(() => {});
    }
    const d = existingBlock ? parseBlockToDraft(existingBlock) : initialDraft ? initialDraft : parseBlockToDraft(null);
    setTab("trigger");
    setName(d.name);
    setDescription(d.description);
    setEnabled(d.enabled);
    setTriggerState({ ...d.trigger, filters: d.trigger.filters ?? [] });
    setInputs(
      d.inputs.map((i) => ({
        uid: uid("in"),
        id: i.id,
        idTouched: i.id !== slug(i.label),
        label: i.label,
        type: i.type,
        choicesCsv: (i.choices ?? []).join(", "),
        required: Boolean(i.required),
        defaultVal: i.default ?? "",
      })),
    );
    const editSteps: EditStep[] = d.steps.map((st) => ({
      ...st,
      uid: uid("st"),
      props: toPairs(st.props),
      headers: (st.headers ?? []).map((h) => ({ id: uid("h"), k: h.name, v: h.value })),
    }));
    setSteps(editSteps);
    setExpandedStepUid(editSteps[0]?.uid ?? null);
    setRunPerm(d.permissions?.run ?? "inherit");
    setRunUsersCsv((d.permissions?.users ?? []).join(", "));
    setError("");
    setSaving(false);
    setPreviewRes(null);
    setPreviewErr("");
    setNumDrafts({});
  }, [visible, existingBlock, initialDraft]);

  const activePages = useMemo(
    () =>
      allNodes
        .filter((n) => !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n))
        .sort((a, b) => (a.title || "").localeCompare(b.title || "")),
    [allNodes],
  );

  const pageTitleById = useMemo(() => {
    const map = new Map<number, string>();
    for (const n of allNodes) map.set(n.id, n.title || `Page #${n.id}`);
    return map;
  }, [allNodes]);

  const collectionBlockOptions = useMemo<PickerOption[]>(() => {
    return allBlocks
      .filter((b) => isCollectionBlock(b))
      .map((b) => {
        const cfg = parseFlatDcf(b.config_dcf);
        const title = cfg.title || cfg.collection_tag || `Collection #${b.id}`;
        const host = pageTitleById.get(b.container_id) || "";
        return {
          value: String(b.id),
          label: title,
          sub: host ? `on ${host}` : undefined,
        };
      });
  }, [allBlocks, pageTitleById]);

  const collectionTagOptions = useMemo<PickerOption[]>(() => {
    const set = new Set<string>();
    for (const b of allBlocks) {
      if (!isCollectionBlock(b)) continue;
      const tag = (parseFlatDcf(b.config_dcf).collection_tag || "").trim();
      if (tag) set.add(tag);
    }
    for (const n of activePages) {
      const tag = String(n.props?._collection ?? "").trim();
      if (tag) set.add(tag);
    }
    return Array.from(set)
      .sort()
      .map((t) => ({ value: t, label: t }));
  }, [allBlocks, activePages]);

  const pageOptions = useMemo<PickerOption[]>(
    () =>
      activePages.map((n) => ({
        value: String(n.id),
        label: n.title || `Page #${n.id}`,
        sub: n.models?.length ? n.models.join(", ") : undefined,
      })),
    [activePages],
  );

  const modelOptions = useMemo<PickerOption[]>(
    () => models.map((m) => ({ value: m.name, label: m.name })),
    [models],
  );

  const reportOptions = useMemo(() => {
    return allBlocks
      .map((b) => parseReportParamsFromBlock(b))
      .filter((r): r is NonNullable<typeof r> => Boolean(r));
  }, [allBlocks]);

  const knownFields = useMemo<string[]>(() => {
    const set = new Set<string>(["title", "updated_at", "created_at"]);
    for (const n of activePages) {
      for (const k of Object.keys(n.props ?? {})) {
        if (!isInternalPropKey(k)) set.add(k);
      }
    }
    return Array.from(set).sort();
  }, [activePages]);

  const asksInputs =
    trigger.kind === "manual" || trigger.kind === "form" || trigger.kind === "webhook";
  const itemScoped =
    isItemTrigger(trigger.kind) || (trigger.kind === "manual" && Boolean(trigger.pageContext));

  const templateVars = useMemo(() => {
    const vars: string[] = [];
    for (const i of inputs) {
      if (i.id.trim()) vars.push(`input.${i.id.trim()}`);
    }
    if (trigger.kind === "webhook") vars.push("input.field");
    if (itemScoped) vars.push("item.title", "item.id", "item.status");
    if (trigger.kind === "prop_changed") vars.push("change.from", "change.to");
    if (steps.some((s) => s.kind === "create_item")) vars.push("created.title", "created.id");
    if (steps.some((s) => s.kind === "generate_report")) {
      vars.push("steps.1.file_url", "steps.1.filename");
    }
    vars.push("user", "today", "now", "automation");
    return vars;
  }, [inputs, trigger.kind, itemScoped, steps]);

  const openPicker = (
    title: string,
    options: PickerOption[],
    selected: string,
    onPick: (v: string) => void,
  ) => {
    setPickerQuery("");
    setPickerState({ title, options, selected, onPick });
  };

  const filteredPickerOptions = useMemo(() => {
    if (!pickerState) return [];
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return pickerState.options;
    return pickerState.options.filter(
      (o) =>
        o.label.toLowerCase().includes(q) ||
        (o.sub && o.sub.toLowerCase().includes(q)) ||
        o.value.toLowerCase().includes(q),
    );
  }, [pickerState, pickerQuery]);

  const updateTrigger = (patch: Partial<AutomationTriggerV2>) => {
    const next = { ...trigger, ...patch };
    setTriggerState(next);
    const nextItemScoped =
      isItemTrigger(next.kind) || (next.kind === "manual" && Boolean(next.pageContext));
    if (!nextItemScoped) {
      setSteps((prevSteps) =>
        prevSteps.map((st) => {
          const targeted =
            st.kind === "update_item" || st.kind === "trash_item" || st.kind === "move_item";
          if (targeted && (st.target ?? "item") === "item") {
            return { ...st, target: "created" };
          }
          if (st.kind === "generate_report" && st.saveTo === "item") {
            return { ...st, saveTo: "download" };
          }
          return st;
        }),
      );
    }
  };

  const updateStep = (uidVal: string, patch: Partial<EditStep>) => {
    setSteps((prev) => prev.map((s) => (s.uid === uidVal ? { ...s, ...patch } : s)));
  };

  const moveStep = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= steps.length) return;
    void Haptics.selectionAsync();
    setSteps((prev) => {
      const next = [...prev];
      const [item] = next.splice(index, 1);
      next.splice(target, 0, item);
      return next;
    });
  };

  const buildDraft = (): AutomationDraftV2 => {
    const users = runPerm === "users" ? parseCsvStrings(runUsersCsv) : [];
    const permissions: AutomationPermissions | undefined =
      runPerm !== "inherit"
        ? { run: runPerm, ...(users.length > 0 ? { users } : {}) }
        : undefined;
    return {
      name: name.trim(),
      description: description.trim(),
      enabled,
      trigger: cleanTrigger(trigger),
      inputs: asksInputs
        ? inputs
            .filter((i) => i.label.trim() || i.id.trim())
            .map((i) => {
              const out: AutomationInputV2 = {
                id: i.id.trim() || slug(i.label),
                label: i.label.trim() || i.id.trim(),
                type: i.type,
              };
              if (i.type === "select") out.choices = parseCsvStrings(i.choicesCsv);
              if (i.required) out.required = true;
              if (i.defaultVal.trim()) out.default = i.defaultVal;
              return out;
            })
        : [],
      steps: steps.map(serializeStep),
      ...(permissions ? { permissions } : {}),
    };
  };

  const validateDraft = (d: AutomationDraftV2): string | null => {
    if (!d.name) return "Give the automation a name.";
    if (d.steps.length === 0) return "Add at least one step.";
    if (d.trigger.kind === "schedule" && d.trigger.every === "week" && !d.trigger.days) {
      return "Pick at least one weekday for the weekly schedule.";
    }
    if (d.trigger.kind === "items_match" && !d.trigger.filters?.length) {
      return "Add at least one filter for 'Pages match' trigger.";
    }
    if (d.trigger.kind === "connection_event") {
      if (!d.trigger.inputId) {
        if (!d.trigger.connection?.trim()) return "Choose a Connection for External event trigger.";
        if (d.trigger.providerEvent === "custom_poll" && !d.trigger.pollUrl?.trim()) {
          return "Enter a Poll URL for Custom poll.";
        }
      }
    }
    if (d.permissions?.run === "users" && !(d.permissions.users?.length)) {
      return "Enter at least one username for 'Specific users' permission.";
    }
    const inputIds = new Set<string>();
    for (const inp of d.inputs) {
      if (inputIds.has(inp.id)) return `Duplicate input id "${inp.id}".`;
      inputIds.add(inp.id);
      if (inp.type === "select" && !inp.choices?.length) {
        return `Input "${inp.label}" needs comma-separated choices.`;
      }
    }
    for (let i = 0; i < d.steps.length; i++) {
      const s = d.steps[i];
      const n = `Step ${i + 1}`;
      if (s.kind === "create_item" && !s.title?.trim() && !s.copyItemProps) {
        return `${n}: Create page needs a title.`;
      }
      if (
        (s.kind === "update_item" || s.kind === "trash_item" || s.kind === "move_item") &&
        s.target === "relation" &&
        !s.relationField?.trim()
      ) {
        return `${n}: Enter the relation field name for linked page target.`;
      }
      if (s.kind === "move_item" && !s.toCollection && !s.toPage) {
        return `${n}: Choose a destination collection or page.`;
      }
      if (s.kind === "connection_output" && !s.outputId) {
        return `${n}: Choose a saved connection output.`;
      }
      if ((s.kind === "send_webhook" || s.kind === "import_url") && !s.url?.trim()) {
        return `${n}: Enter a URL.`;
      }
      if (s.kind === "import_url" && !s.titleField?.trim()) {
        return `${n}: Enter the JSON field used as title.`;
      }
      if (s.kind === "notify" && !s.message?.trim()) {
        return `${n}: Enter a notification message.`;
      }
      if (s.kind === "generate_report" && !s.reportId) {
        return `${n}: Choose a report to generate.`;
      }
      if (s.kind === "generate_report" && s.saveTo === "page" && !s.pageId) {
        return `${n}: Choose the page to attach the report to.`;
      }
    }
    return null;
  };

  const handleSave = async () => {
    const draft = buildDraft();
    const problem = validateDraft(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setError("");
    setSaving(true);
    try {
      const configDcf = encodeFlatDcf({
        title: draft.name,
        automation_json: JSON.stringify({ version: 2, ...draft }),
      });
      await onSave(configDcf, existingBlock ?? undefined);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = () => {
    if (!existingBlock || !onDelete) return;
    Alert.alert(
      `Delete "${name || "automation"}"?`,
      "This automation block will be moved to Trash.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setSaving(true);
              try {
                await onDelete(existingBlock);
                onClose();
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              } finally {
                setSaving(false);
              }
            })();
          },
        },
      ],
    );
  };

  const runPreviewMatches = async (customSpec?: Record<string, unknown>) => {
    setPreviewBusy(true);
    setPreviewErr("");
    try {
      const t = cleanTrigger(trigger);
      const spec: Record<string, unknown> = customSpec ?? {
        ...(t.collectionBlock ? { collectionBlock: t.collectionBlock } : {}),
        ...(t.containerId ? { containerId: t.containerId } : {}),
        ...(t.directChildren ? { directChildren: true } : {}),
        ...(t.collection ? { collection: t.collection } : {}),
        ...(t.model ? { model: t.model } : {}),
        ...(t.filters && t.filters.length > 0 ? { filters: t.filters } : {}),
        limit: 20,
      };
      const url = `${vaultApiBase(server)}/api/v1/workspaces/${workspaceId}/automations/preview`;
      const res = await fetch(url, {
        method: "POST",
        headers: authHeaders(server.token, { "Content-Type": "application/json" }),
        body: JSON.stringify(spec),
      });
      const text = await res.text();
      if (!res.ok) {
        let msg = text || `HTTP ${res.status}`;
        try {
          const parsed = JSON.parse(text) as { error?: string };
          if (parsed.error) msg = parsed.error;
        } catch {
          // ignore
        }
        throw new Error(msg);
      }
      const data = JSON.parse(text) as MatchPreview;
      setPreviewRes(data);
    } catch (e) {
      setPreviewRes(null);
      setPreviewErr(e instanceof Error ? e.message : String(e));
    } finally {
      setPreviewBusy(false);
    }
  };

  /* ---- Reusable Filter Rows Editor ---- */
  const renderFilterRows = (
    rows: AutomationFilter[],
    onChange: (next: AutomationFilter[]) => void,
    addLabel: string,
  ) => (
    <View style={{ gap: 8 }}>
      {rows.map((row, idx) => {
        const opMeta = FILTER_OPS.find((o) => o.op === row.op) ?? FILTER_OPS[0];
        return (
          <View
            key={`filter_row_${idx}`}
            style={[styles.subCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
          >
            <View style={styles.rowBetween}>
              <Text style={[styles.smallLabel, { color: theme.textMuted }]}>Filter #{idx + 1}</Text>
              <Pressable
                onPress={() => onChange(rows.filter((_, i) => i !== idx))}
                hitSlop={6}
              >
                <IconTrash size={14} color={theme.err} />
              </Pressable>
            </View>
            <View style={styles.rowGap}>
              <TextInput
                style={[
                  styles.input,
                  { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                ]}
                value={row.field}
                onChangeText={(v) =>
                  onChange(rows.map((r, i) => (i === idx ? { ...r, field: v } : r)))
                }
                placeholder="Field (e.g. status, due)"
                placeholderTextColor={theme.textDim}
                autoCapitalize="none"
              />
              <Pressable
                style={[styles.pickerChip, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                onPress={() =>
                  openPicker(
                    "Pick Field",
                    knownFields.map((f) => ({ value: f, label: f })),
                    row.field,
                    (val) => onChange(rows.map((r, i) => (i === idx ? { ...r, field: val } : r))),
                  )
                }
              >
                <IconList size={14} color={theme.textSoft} />
              </Pressable>
            </View>

            <Pressable
              style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
              onPress={() =>
                openPicker(
                  "Condition",
                  FILTER_OPS.map((o) => ({ value: o.op, label: o.label })),
                  row.op,
                  (val) => {
                    const nextOp = val as BaseFilterOp;
                    const nextKind = filterValKind(nextOp);
                    onChange(
                      rows.map((r, i) =>
                        i === idx
                          ? {
                              ...r,
                              op: nextOp,
                              value:
                                nextKind === "none"
                                  ? ""
                                  : nextKind === "amount" && !r.value
                                    ? "1 day"
                                    : nextKind === "date" && !r.value
                                      ? "today"
                                      : r.value,
                            }
                          : r,
                      ),
                    );
                  },
                )
              }
            >
              <Text style={[styles.selectTxt, { color: theme.text }]}>{opMeta.label}</Text>
              <IconChevronDown size={14} color={theme.textMuted} />
            </Pressable>

            {opMeta.kind !== "none" ? (
              <TextInput
                style={[
                  styles.input,
                  { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                ]}
                value={row.value}
                onChangeText={(v) =>
                  onChange(rows.map((r, i) => (i === idx ? { ...r, value: v } : r)))
                }
                placeholder={
                  opMeta.kind === "amount"
                    ? "e.g. 1 day, 2 weeks, 30 minutes"
                    : opMeta.kind === "date"
                      ? "today, today + 7 days, or YYYY-MM-DD"
                      : "Comparison value"
                }
                placeholderTextColor={theme.textDim}
                autoCapitalize="none"
              />
            ) : null}
          </View>
        );
      })}
      <Pressable
        style={[styles.dashedBtn, { borderColor: theme.borderStrong }]}
        onPress={() => onChange([...rows, { field: "", op: "is", value: "" }])}
      >
        <IconPlus size={14} color={theme.accent} />
        <Text style={[styles.dashedBtnTxt, { color: theme.accent }]}>{addLabel}</Text>
      </Pressable>
    </View>
  );

  /* ---- Reusable Key-Value Pairs Editor ---- */
  const renderPairsEditor = (
    pairs: Pair[],
    onChange: (next: Pair[]) => void,
    keyPlaceholder: string,
    valPlaceholder: string,
    addLabel: string,
  ) => (
    <View style={{ gap: 6 }}>
      {pairs.map((p, idx) => (
        <View key={p.id} style={styles.pairRow}>
          <TextInput
            style={[
              styles.input,
              { flex: 0.9, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
            ]}
            value={p.k}
            onChangeText={(v) =>
              onChange(pairs.map((x, i) => (i === idx ? { ...x, k: v } : x)))
            }
            placeholder={keyPlaceholder}
            placeholderTextColor={theme.textDim}
            autoCapitalize="none"
          />
          <TextInput
            style={[
              styles.input,
              { flex: 1.2, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
            ]}
            value={p.v}
            onChangeText={(v) =>
              onChange(pairs.map((x, i) => (i === idx ? { ...x, v } : x)))
            }
            placeholder={valPlaceholder}
            placeholderTextColor={theme.textDim}
            autoCapitalize="none"
          />
          <Pressable
            onPress={() => onChange(pairs.filter((_, i) => i !== idx))}
            style={styles.pairDelBtn}
            hitSlop={6}
          >
            <IconTrash size={14} color={theme.err} />
          </Pressable>
        </View>
      ))}
      <Pressable
        style={[styles.dashedBtn, { borderColor: theme.borderStrong }]}
        onPress={() => onChange([...pairs, { id: uid("p"), k: "", v: "" }])}
      >
        <IconPlus size={14} color={theme.accent} />
        <Text style={[styles.dashedBtnTxt, { color: theme.accent }]}>{addLabel}</Text>
      </Pressable>
    </View>
  );

  /* ---- Step Target Picker (update/trash/move) ---- */
  const renderTargetSection = (st: EditStep, stepIndex: number) => {
    const earlierCreates = steps
      .slice(0, stepIndex)
      .map((s, j) => ({ s, stepNum: j + 1 }))
      .filter((x) => x.s.kind === "create_item");

    const targets: { key: StepTarget; label: string }[] = [
      ...(itemScoped ? [{ key: "item" as StepTarget, label: "Trigger item" }] : []),
      ...(itemScoped ? [{ key: "relation" as StepTarget, label: "Linked page" }] : []),
      { key: "created", label: "Last created" },
      ...(earlierCreates.length > 0 ? [{ key: "step" as StepTarget, label: "Step N" }] : []),
      { key: "matches", label: "Pages that match" },
    ];

    const curTarget = st.target ?? (itemScoped ? "item" : "created");

    return (
      <View style={{ gap: 8 }}>
        <Text style={[styles.label, { color: theme.textMuted }]}>TARGET PAGES</Text>
        <View style={styles.pillRow}>
          {targets.map((t) => {
            const active = curTarget === t.key;
            return (
              <Pressable
                key={t.key}
                style={[
                  styles.choicePill,
                  {
                    backgroundColor: active ? theme.accentBg : theme.bgInput,
                    borderColor: active ? theme.accent : theme.border,
                  },
                ]}
                onPress={() => {
                  const patch: Partial<EditStep> = { target: t.key };
                  if (t.key === "step" && !st.targetStep && earlierCreates[0]) {
                    patch.targetStep = earlierCreates[0].stepNum;
                  }
                  if (t.key === "matches" && !st.match) {
                    patch.match = { filters: [], limit: 100 };
                  }
                  updateStep(st.uid, patch);
                }}
              >
                <Text style={[styles.choicePillTxt, { color: active ? theme.accent : theme.textSoft }]}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {curTarget === "relation" ? (
          <View style={{ gap: 6 }}>
            <Text style={[styles.smallLabel, { color: theme.textMuted }]}>
              RELATION FIELD ON TRIGGER PAGE
            </Text>
            <TextInput
              style={[
                styles.input,
                { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
              ]}
              value={st.relationField ?? ""}
              onChangeText={(v) => updateStep(st.uid, { relationField: v })}
              placeholder="e.g. Project, Linked Copy, Client"
              placeholderTextColor={theme.textDim}
            />
          </View>
        ) : null}

        {curTarget === "step" && earlierCreates.length > 0 ? (
          <View style={styles.pillRow}>
            {earlierCreates.map(({ stepNum }) => {
              const active = st.targetStep === stepNum;
              return (
                <Pressable
                  key={stepNum}
                  style={[
                    styles.choicePill,
                    {
                      backgroundColor: active ? theme.accentBg : theme.bgInput,
                      borderColor: active ? theme.accent : theme.border,
                    },
                  ]}
                  onPress={() => updateStep(st.uid, { targetStep: stepNum })}
                >
                  <Text style={[styles.choicePillTxt, { color: active ? theme.accent : theme.textSoft }]}>
                    Page from Step {stepNum}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {curTarget === "matches" ? (
          <View style={[styles.subCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
            <Text style={[styles.smallLabel, { color: theme.textMuted }]}>MATCH SCOPE</Text>
            <Pressable
              style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
              onPress={() =>
                openPicker(
                  "Match Collection Block",
                  [{ value: "", label: "Any collection" }, ...collectionBlockOptions],
                  String(st.match?.collectionBlock ?? ""),
                  (val) =>
                    updateStep(st.uid, {
                      match: {
                        ...(st.match ?? {}),
                        collectionBlock: val ? Number(val) : undefined,
                        containerId: val ? undefined : st.match?.containerId,
                      },
                    }),
                )
              }
            >
              <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                {st.match?.collectionBlock
                  ? collectionBlockOptions.find((o) => o.value === String(st.match?.collectionBlock))
                      ?.label ?? `Collection #${st.match.collectionBlock}`
                  : "Collection: Any"}
              </Text>
              <IconChevronDown size={14} color={theme.textMuted} />
            </Pressable>

            {!st.match?.collectionBlock ? (
              <Pressable
                style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                onPress={() =>
                  openPicker(
                    "Match Inside Page",
                    [{ value: "", label: "Any page" }, ...pageOptions],
                    String(st.match?.containerId ?? ""),
                    (val) =>
                      updateStep(st.uid, {
                        match: {
                          ...(st.match ?? {}),
                          containerId: val ? Number(val) : undefined,
                          directChildren: val ? st.match?.directChildren : undefined,
                        },
                      }),
                  )
                }
              >
                <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                  {st.match?.containerId
                    ? `Inside: ${pageTitleById.get(st.match.containerId) ?? `#${st.match.containerId}`}`
                    : "Container page: Any"}
                </Text>
                <IconChevronDown size={14} color={theme.textMuted} />
              </Pressable>
            ) : null}

            <View style={styles.rowGap}>
              <Text style={[styles.smallLabel, { color: theme.textMuted }]}>Max pages:</Text>
              <TextInput
                style={[
                  styles.input,
                  { width: 84, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                ]}
                keyboardType="numeric"
                value={numDrafts[`match_limit:${st.uid}`] ?? String(st.match?.limit ?? 100)}
                onChangeText={(v) => {
                  const key = `match_limit:${st.uid}`;
                  setNumDrafts((prev) => ({ ...prev, [key]: v }));
                  const trimmed = v.trim();
                  const parsed = Number(trimmed);
                  updateStep(st.uid, {
                    match: {
                      ...(st.match ?? {}),
                      limit:
                        trimmed === "" || !Number.isFinite(parsed) || parsed < 1
                          ? undefined
                          : Math.min(1000, Math.round(parsed)),
                    },
                  });
                }}
                onBlur={() => {
                  const key = `match_limit:${st.uid}`;
                  const raw = numDrafts[key];
                  if (raw === undefined) return;
                  const parsed = Number(raw.trim());
                  const clamped =
                    Number.isFinite(parsed) && parsed >= 1
                      ? Math.min(1000, Math.round(parsed))
                      : 100;
                  updateStep(st.uid, {
                    match: { ...(st.match ?? {}), limit: clamped },
                  });
                  setNumDrafts((prev) => {
                    const next = { ...prev };
                    delete next[key];
                    return next;
                  });
                }}
              />
            </View>

            {renderFilterRows(
              st.match?.filters ?? [],
              (nextFilters) =>
                updateStep(st.uid, {
                  match: { ...(st.match ?? {}), filters: nextFilters },
                }),
              "Add match filter",
            )}

            <Pressable
              style={[styles.outlineBtn, { borderColor: theme.accentBorder, backgroundColor: theme.accentBg }]}
              onPress={() => {
                setTab("permissions");
                void runPreviewMatches({ ...(st.match ?? {}), limit: 20 });
              }}
            >
              <IconEye size={13} color={theme.accent} />
              <Text style={[styles.outlineBtnTxt, { color: theme.accent }]}>Preview step matches</Text>
            </Pressable>
          </View>
        ) : null}
      </View>
    );
  };

  /* ---- Render Modal ---- */
  if (inline && !visible) return null;

  const content = (
      <SafeAreaView style={[styles.root, { backgroundColor: theme.bg }]} edges={["top", "bottom"]}>
        {/* Header */}
        <View style={[styles.header, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
          <Pressable onPress={onClose} style={styles.headerBtn} hitSlop={8}>
            <IconArrowLeft size={20} color={theme.textSoft} />
          </Pressable>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[styles.headerTitle, { color: theme.text }]} numberOfLines={1}>
              {existingBlock ? "Edit Automation" : "New Automation"}
            </Text>
            {hostPage ? (
              <Text style={[styles.headerSub, { color: theme.textMuted }]} numberOfLines={1}>
                on {hostPage.title || "Current page"}
              </Text>
            ) : null}
          </View>
          {existingBlock && onDelete ? (
            <Pressable onPress={handleDelete} disabled={saving} style={styles.headerBtn} hitSlop={8}>
              <IconTrash size={17} color={theme.err} />
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => void handleSave()}
            disabled={saving}
            style={[styles.saveBtn, { backgroundColor: theme.accent, opacity: saving ? 0.6 : 1 }]}
          >
            {saving ? (
              <ActivityIndicator size="small" color={theme.accentText} />
            ) : (
              <>
                <IconCheck size={14} color={theme.accentText} />
                <Text style={[styles.saveBtnTxt, { color: theme.accentText }]}>Save</Text>
              </>
            )}
          </Pressable>
        </View>

        {/* Sub-Tabs */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={[styles.tabScroll, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}
          contentContainerStyle={styles.tabRow}
        >
          {(
            [
              { id: "trigger", label: "Trigger", icon: IconZap },
              { id: "inputs", label: `Inputs (${inputs.length})`, icon: IconSliders },
              { id: "steps", label: `Steps (${steps.length})`, icon: IconPlay },
              { id: "permissions", label: "Perms & Preview", icon: IconLock },
            ] as const
          ).map((t) => {
            const active = tab === t.id;
            const IconComp = t.icon;
            return (
              <Pressable
                key={t.id}
                style={[
                  styles.tabChip,
                  {
                    backgroundColor: active ? theme.accentBg : "transparent",
                    borderColor: active ? theme.accent : "transparent",
                  },
                ]}
                onPress={() => setTab(t.id)}
              >
                <IconComp size={14} color={active ? theme.accent : theme.textMuted} />
                <Text style={[styles.tabChipTxt, { color: active ? theme.accent : theme.textSoft }]}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {error ? (
          <View style={[styles.errorBar, { backgroundColor: theme.errBg, borderBottomColor: theme.err }]}>
            <IconAlertCircle size={15} color={theme.err} />
            <Text style={[styles.errorTxt, { color: theme.err }]}>{error}</Text>
          </View>
        ) : null}

        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === "ios" ? "padding" : undefined}
        >
          <ScrollView
            style={{ flex: 1 }}
            contentContainerStyle={styles.scrollContent}
            keyboardShouldPersistTaps="handled"
          >
            {/* ================= TAB 1: TRIGGER ================= */}
            {tab === "trigger" ? (
              <>
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  <View style={styles.rowBetween}>
                    <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                      AUTOMATION DETAILS
                    </Text>
                    <View style={styles.rowGap}>
                      <Text style={[styles.smallLabel, { color: enabled ? theme.ok : theme.textMuted }]}>
                        {enabled ? "Enabled" : "Paused"}
                      </Text>
                      <Switch
                        value={enabled}
                        onValueChange={setEnabled}
                        trackColor={{ false: theme.borderStrong, true: theme.accent }}
                      />
                    </View>
                  </View>
                  <TextInput
                    style={[
                      styles.input,
                      { marginTop: 8, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                    ]}
                    value={name}
                    onChangeText={setName}
                    placeholder="Automation name (e.g. Triage new bugs)"
                    placeholderTextColor={theme.textDim}
                  />
                  <TextInput
                    style={[
                      styles.input,
                      { marginTop: 8, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                    ]}
                    value={description}
                    onChangeText={setDescription}
                    placeholder="Optional description"
                    placeholderTextColor={theme.textDim}
                  />
                </View>

                {/* Trigger Kind Picker */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  <Text style={[styles.label, { color: theme.textMuted }]}>WHEN (TRIGGER)</Text>
                  <View style={styles.pillRow}>
                    {TRIGGERS.map((tr) => {
                      const active = trigger.kind === tr.kind;
                      return (
                        <Pressable
                          key={tr.kind}
                          style={[
                            styles.choicePill,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            updateTrigger({ kind: tr.kind });
                          }}
                        >
                          <Text style={[styles.choicePillTxt, { color: active ? theme.accent : theme.textSoft }]}>
                            {tr.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Text style={[styles.hintTxt, { color: theme.textMuted, marginTop: 8 }]}>
                    {TRIGGERS.find((t) => t.kind === trigger.kind)?.hint}
                  </Text>

                  {/* Manual: pageContext */}
                  {trigger.kind === "manual" ? (
                    <View style={[styles.switchRow, { marginTop: 12 }]}>
                      <View style={{ flex: 1 }}>
                        <Text style={[styles.switchLabel, { color: theme.text }]}>
                          Acts on current page (pageContext)
                        </Text>
                        <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                          Enables targeting "Trigger item" and {"{{item.*}}"} variables.
                        </Text>
                      </View>
                      <Switch
                        value={Boolean(trigger.pageContext)}
                        onValueChange={(v) => updateTrigger({ pageContext: v || undefined })}
                        trackColor={{ false: theme.borderStrong, true: theme.accent }}
                      />
                    </View>
                  ) : null}

                  {/* Connection Event: local-first delta-sync & saved Input Studio picker */}
                  {trigger.kind === "connection_event" ? (() => {
                    const activeSavedInput = trigger.inputId
                      ? connectionInputs.find((x) => x.id === trigger.inputId)
                      : undefined;
                    const savedKindSpec = activeSavedInput
                      ? findInputKind(activeSavedInput.event_kind)
                      : null;
                    return (
                    <View style={{ marginTop: 12, gap: 10 }}>
                      {connectionInputs.length > 0 ? (
                        <>
                          <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                            SAVED INPUTS (INPUT STUDIO)
                          </Text>
                          <Pressable
                            style={[
                              styles.selectRow,
                              { backgroundColor: theme.bgInput, borderColor: trigger.inputId ? theme.accentBorder : theme.border },
                            ]}
                            onPress={() =>
                              openPicker(
                                "Choose Saved Input",
                                [
                                  { value: "", label: "Use built-in preset below" },
                                  ...connectionInputs.map((inp) => ({
                                    value: String(inp.id),
                                    label: `${inp.connection_name ? `${inp.connection_name} → ` : ""}${inp.name}`,
                                    sub: findInputKind(inp.event_kind).label,
                                  })),
                                ],
                                trigger.inputId ? String(trigger.inputId) : "",
                                (val) => {
                                  if (!val) {
                                    updateTrigger({ inputId: undefined });
                                    return;
                                  }
                                  const id = Number(val) || undefined;
                                  const found = connectionInputs.find((x) => x.id === id);
                                  updateTrigger({
                                    inputId: id,
                                    connection: found?.connection_name || trigger.connection,
                                    pollInterval:
                                      Number(found?.config?.pollInterval) || trigger.pollInterval || 15,
                                  });
                                },
                              )
                            }
                          >
                            <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                              {activeSavedInput
                                ? `${activeSavedInput.connection_name ? `${activeSavedInput.connection_name} → ` : ""}${activeSavedInput.name}`
                                : "Choose a saved input (optional)…"}
                            </Text>
                            <IconChevronDown size={14} color={theme.textMuted} />
                          </Pressable>
                        </>
                      ) : null}

                      {activeSavedInput && savedKindSpec ? (
                        <View
                          style={{
                            borderTopWidth: StyleSheet.hairlineWidth,
                            borderBottomWidth: StyleSheet.hairlineWidth,
                            borderColor: theme.border,
                            paddingVertical: 8,
                            gap: 6,
                          }}
                        >
                          <Text style={[styles.hintTxt, { color: theme.textSoft }]}>
                            Using <Text style={{ fontWeight: "700", color: theme.text }}>{activeSavedInput.name}</Text> ({savedKindSpec.label})
                            {activeSavedInput.connection_name ? ` via ${activeSavedInput.connection_name}` : ""}.
                          </Text>
                          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5 }}>
                            {savedKindSpec.variables.map((v) => (
                              <View
                                key={v.name}
                                style={{
                                  backgroundColor: theme.accentBg,
                                  paddingHorizontal: 6,
                                  paddingVertical: 2,
                                  borderRadius: 4,
                                }}
                              >
                                <Text
                                  style={{
                                    color: theme.accent,
                                    fontSize: 11,
                                    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
                                  }}
                                >
                                  {`{{input.${v.name}}}`}
                                </Text>
                              </View>
                            ))}
                          </View>
                        </View>
                      ) : (
                        <>
                          <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                            BUILT-IN EVENT SOURCE
                          </Text>
                          <View style={styles.pillRow}>
                            {(
                              [
                                { id: "outlook_calendar", label: "Outlook Calendar" },
                                { id: "outlook_mail", label: "Outlook Mail" },
                                { id: "github_issues", label: "GitHub Issues" },
                                { id: "custom_poll", label: "Custom Poll" },
                              ] as { id: ProviderEventPreset; label: string }[]
                            ).map((ev) => {
                              const active = (trigger.providerEvent ?? "outlook_calendar") === ev.id;
                              return (
                                <Pressable
                                  key={ev.id}
                                  style={[
                                    styles.choicePill,
                                    {
                                      backgroundColor: active ? theme.accentBg : theme.bgInput,
                                      borderColor: active ? theme.accent : theme.border,
                                    },
                                  ]}
                                  onPress={() => updateTrigger({ inputId: undefined, providerEvent: ev.id })}
                                >
                                  <Text
                                    style={[
                                      styles.choicePillTxt,
                                      { color: active ? theme.accent : theme.textSoft },
                                    ]}
                                  >
                                    {ev.label}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>

                          <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                            CONNECTION
                          </Text>
                          {connectionNames.length > 0 ? (
                            <Pressable
                              style={[
                                styles.selectRow,
                                { backgroundColor: theme.bgInput, borderColor: theme.border },
                              ]}
                              onPress={() =>
                                openPicker(
                                  "Choose Connection",
                                  connectionNames.map((n) => ({ value: n, label: n })),
                                  trigger.connection ?? "",
                                  (val) => updateTrigger({ connection: val || undefined }),
                                )
                              }
                            >
                              <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                                {trigger.connection || "Select a managed connection..."}
                              </Text>
                              <IconChevronDown size={14} color={theme.textMuted} />
                            </Pressable>
                          ) : (
                            <TextInput
                              style={[
                                styles.input,
                                { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                              ]}
                              value={trigger.connection ?? ""}
                              onChangeText={(v) => updateTrigger({ connection: v || undefined })}
                              placeholder="Connection name (e.g. Outlook)"
                              placeholderTextColor={theme.textDim}
                            />
                          )}
                        </>
                      )}

                      <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                        POLL EVERY (MINUTES)
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        keyboardType="numeric"
                        value={numDrafts.pollInterval ?? String(trigger.pollInterval ?? 15)}
                        onChangeText={(v) => {
                          setNumDrafts((prev) => ({ ...prev, pollInterval: v }));
                          const trimmed = v.trim();
                          const parsed = Number(trimmed);
                          updateTrigger({
                            pollInterval:
                              trimmed === "" || !Number.isFinite(parsed) || parsed < 1
                                ? undefined
                                : Math.round(parsed),
                          });
                        }}
                        onBlur={() => {
                          const raw = numDrafts.pollInterval;
                          if (raw === undefined) return;
                          const parsed = Number(raw.trim());
                          updateTrigger({
                            pollInterval: Number.isFinite(parsed) && parsed >= 1 ? Math.round(parsed) : 15,
                          });
                          setNumDrafts((prev) => {
                            const next = { ...prev };
                            delete next.pollInterval;
                            return next;
                          });
                        }}
                        placeholder="15"
                        placeholderTextColor={theme.textDim}
                      />

                      {!trigger.inputId &&
                      (trigger.providerEvent === "custom_poll" ||
                        trigger.providerEvent === "github_issues") ? (
                        <>
                          <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                            POLL URL
                          </Text>
                          <TextInput
                            style={[
                              styles.monoInput,
                              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={trigger.pollUrl ?? ""}
                            onChangeText={(v) => updateTrigger({ pollUrl: v || undefined })}
                            placeholder={
                              trigger.providerEvent === "github_issues"
                                ? "https://api.github.com/repos/OWNER/REPO/issues"
                                : "https://api.example.com/events"
                            }
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                        </>
                      ) : null}

                      {!trigger.inputId && trigger.providerEvent === "custom_poll" ? (
                        <>
                          <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                            ITEMS PATH / ID FIELD / CURSOR PATH
                          </Text>
                          <TextInput
                            style={[
                              styles.monoInput,
                              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={trigger.itemsPath ?? ""}
                            onChangeText={(v) => updateTrigger({ itemsPath: v || undefined })}
                            placeholder="items path (e.g. value or data.items)"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                          <TextInput
                            style={[
                              styles.monoInput,
                              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={trigger.idField ?? ""}
                            onChangeText={(v) => updateTrigger({ idField: v || undefined })}
                            placeholder="unique id field (default: id)"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                          <TextInput
                            style={[
                              styles.monoInput,
                              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={trigger.cursorPath ?? ""}
                            onChangeText={(v) => updateTrigger({ cursorPath: v || undefined })}
                            placeholder="cursor path (optional, e.g. @odata.deltaLink)"
                            placeholderTextColor={theme.textDim}
                            autoCapitalize="none"
                          />
                        </>
                      ) : null}

                      <View style={styles.switchRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.switchLabel, { color: theme.text }]}>
                            Import existing items on first poll
                          </Text>
                          <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                            Processes items already returned on the initial poll instead of only new ones.
                          </Text>
                        </View>
                        <Switch
                          value={Boolean(trigger.runExisting)}
                          onValueChange={(v) => updateTrigger({ runExisting: v || undefined })}
                          trackColor={{ false: theme.borderStrong, true: theme.accent }}
                        />
                      </View>
                    </View>
                    );
                  })() : null}

                  {/* Form / Webhook: secret */}
                  {(trigger.kind === "form" || trigger.kind === "webhook") ? (
                    <View style={{ marginTop: 12 }}>
                      <Text style={[styles.label, { color: theme.textMuted }]}>
                        SECRET NAME (OPTIONAL TOKEN)
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        value={trigger.secret ?? ""}
                        onChangeText={(v) => updateTrigger({ secret: v || undefined })}
                        placeholder="Secret name (empty = anyone with link)"
                        placeholderTextColor={theme.textDim}
                        autoCapitalize="none"
                      />
                    </View>
                  ) : null}

                  {/* items_match: collectionBlock + runExisting */}
                  {trigger.kind === "items_match" ? (
                    <View style={{ marginTop: 12, gap: 10 }}>
                      <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                        COLLECTION BLOCK
                      </Text>
                      <Pressable
                        style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                        onPress={() =>
                          openPicker(
                            "Watch Collection Block",
                            [{ value: "", label: "Any / pick container page below" }, ...collectionBlockOptions],
                            String(trigger.collectionBlock ?? ""),
                            (val) =>
                              updateTrigger({
                                collectionBlock: val ? Number(val) : undefined,
                                containerId: val ? undefined : trigger.containerId,
                              }),
                          )
                        }
                      >
                        <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                          {trigger.collectionBlock
                            ? collectionBlockOptions.find(
                                (o) => o.value === String(trigger.collectionBlock),
                              )?.label ?? `Collection #${trigger.collectionBlock}`
                            : "None (use page / collection / model below)"}
                        </Text>
                        <IconChevronDown size={14} color={theme.textMuted} />
                      </Pressable>

                      <View style={styles.switchRow}>
                        <View style={{ flex: 1 }}>
                          <Text style={[styles.switchLabel, { color: theme.text }]}>
                            Also run on already-matching pages
                          </Text>
                          <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                            Runs once right after saving for pages that already match.
                          </Text>
                        </View>
                        <Switch
                          value={Boolean(trigger.runExisting)}
                          onValueChange={(v) => updateTrigger({ runExisting: v || undefined })}
                          trackColor={{ false: theme.borderStrong, true: theme.accent }}
                        />
                      </View>
                    </View>
                  ) : null}

                  {/* Scope fields for item_created / prop_changed / items_match */}
                  {isItemTrigger(trigger.kind) ? (
                    <View style={{ marginTop: 12, gap: 10 }}>
                      {!(trigger.kind === "items_match" && trigger.collectionBlock) ? (
                        <>
                          <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                            CONTAINER PAGE
                          </Text>
                          <Pressable
                            style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                            onPress={() =>
                              openPicker(
                                "Inside Page",
                                [{ value: "", label: "Anywhere in workspace" }, ...pageOptions],
                                String(trigger.containerId ?? ""),
                                (val) =>
                                  updateTrigger({
                                    containerId: val ? Number(val) : undefined,
                                    directChildren: val ? trigger.directChildren : undefined,
                                  }),
                              )
                            }
                          >
                            <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                              {trigger.containerId
                                ? pageTitleById.get(trigger.containerId) ?? `Page #${trigger.containerId}`
                                : "Anywhere in workspace"}
                            </Text>
                            <IconChevronDown size={14} color={theme.textMuted} />
                          </Pressable>

                          {trigger.containerId ? (
                            <View style={styles.switchRow}>
                              <Text style={[styles.switchLabel, { color: theme.textSoft }]}>
                                Only direct children (not nested deeper)
                              </Text>
                              <Switch
                                value={Boolean(trigger.directChildren)}
                                onValueChange={(v) =>
                                  updateTrigger({ directChildren: v || undefined })
                                }
                                trackColor={{ false: theme.borderStrong, true: theme.accent }}
                              />
                            </View>
                          ) : null}
                        </>
                      ) : null}

                      <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                        COLLECTION TAG (OPTIONAL)
                      </Text>
                      <Pressable
                        style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                        onPress={() =>
                          openPicker(
                            "Collection Tag",
                            [{ value: "", label: "Any collection" }, ...collectionTagOptions],
                            trigger.collection ?? "",
                            (val) => updateTrigger({ collection: val || undefined }),
                          )
                        }
                      >
                        <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                          {trigger.collection || "Any collection"}
                        </Text>
                        <IconChevronDown size={14} color={theme.textMuted} />
                      </Pressable>

                      <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                        MODEL (OPTIONAL)
                      </Text>
                      <Pressable
                        style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                        onPress={() =>
                          openPicker(
                            "Model",
                            [{ value: "", label: "Any model" }, ...modelOptions],
                            trigger.model ?? "",
                            (val) => updateTrigger({ model: val || undefined }),
                          )
                        }
                      >
                        <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                          {trigger.model || "Any model"}
                        </Text>
                        <IconChevronDown size={14} color={theme.textMuted} />
                      </Pressable>
                    </View>
                  ) : null}

                  {/* prop_changed: prop & to */}
                  {trigger.kind === "prop_changed" ? (
                    <View style={{ marginTop: 12, gap: 8 }}>
                      <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                        WATCH PROPERTY
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        value={trigger.prop ?? ""}
                        onChangeText={(v) => updateTrigger({ prop: v })}
                        placeholder="Property name (empty = any property)"
                        placeholderTextColor={theme.textDim}
                        autoCapitalize="none"
                      />
                      <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                        CHANGED TO VALUE (OPTIONAL)
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        value={trigger.to ?? ""}
                        onChangeText={(v) => updateTrigger({ to: v })}
                        placeholder="e.g. done (empty = any new value)"
                        placeholderTextColor={theme.textDim}
                        autoCapitalize="none"
                      />
                    </View>
                  ) : null}

                  {/* schedule: every, interval, at, days */}
                  {trigger.kind === "schedule" ? (
                    <View style={{ marginTop: 12, gap: 10 }}>
                      <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                        FREQUENCY
                      </Text>
                      <View style={styles.pillRow}>
                        {(
                          [
                            { id: "minutes", label: "Minutes" },
                            { id: "hour", label: "Hourly" },
                            { id: "day", label: "Daily" },
                            { id: "week", label: "Weekly" },
                          ] as const
                        ).map((ev) => {
                          const active = (trigger.every ?? "day") === ev.id;
                          return (
                            <Pressable
                              key={ev.id}
                              style={[
                                styles.choicePill,
                                {
                                  backgroundColor: active ? theme.accentBg : theme.bgInput,
                                  borderColor: active ? theme.accent : theme.border,
                                },
                              ]}
                              onPress={() => updateTrigger({ every: ev.id })}
                            >
                              <IconClock size={12} color={active ? theme.accent : theme.textSoft} />
                              <Text
                                style={[
                                  styles.choicePillTxt,
                                  { color: active ? theme.accent : theme.textSoft },
                                ]}
                              >
                                {ev.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>

                      {(trigger.every ?? "day") === "minutes" ? (
                        <View style={styles.rowGap}>
                          <Text style={[styles.switchLabel, { color: theme.textSoft }]}>Every</Text>
                          <TextInput
                            style={[
                              styles.input,
                              { width: 80, backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            keyboardType="numeric"
                            value={numDrafts.scheduleInterval ?? String(trigger.interval ?? 60)}
                            onChangeText={(v) => {
                              setNumDrafts((prev) => ({ ...prev, scheduleInterval: v }));
                              const trimmed = v.trim();
                              const parsed = Number(trimmed);
                              updateTrigger({
                                interval:
                                  trimmed === "" || !Number.isFinite(parsed) || parsed < 1
                                    ? undefined
                                    : Math.round(parsed),
                              });
                            }}
                            onBlur={() => {
                              const raw = numDrafts.scheduleInterval;
                              if (raw === undefined) return;
                              const parsed = Number(raw.trim());
                              updateTrigger({
                                interval: Number.isFinite(parsed) && parsed >= 1 ? Math.max(5, Math.round(parsed)) : 60,
                              });
                              setNumDrafts((prev) => {
                                const next = { ...prev };
                                delete next.scheduleInterval;
                                return next;
                              });
                            }}
                          />
                          <Text style={[styles.switchLabel, { color: theme.textSoft }]}>
                            minutes (min 5)
                          </Text>
                        </View>
                      ) : (
                        <View>
                          <Text style={[styles.label, { color: theme.textMuted }]}>
                            {(trigger.every ?? "day") === "hour" ? "MINUTE OF HOUR (0-59)" : "TIME (HH:MM)"}
                          </Text>
                          <TextInput
                            style={[
                              styles.input,
                              { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                            ]}
                            value={trigger.at ?? ((trigger.every ?? "day") === "hour" ? "0" : "09:00")}
                            onChangeText={(v) => updateTrigger({ at: v })}
                            placeholder={(trigger.every ?? "day") === "hour" ? "0" : "09:00"}
                            placeholderTextColor={theme.textDim}
                          />
                        </View>
                      )}

                      {(trigger.every ?? "day") === "week" ? (
                        <View>
                          <Text style={[styles.label, { color: theme.textMuted }]}>WEEKDAYS</Text>
                          <View style={styles.pillRow}>
                            {WEEKDAYS.map((day) => {
                              const current = parseCsvStrings(trigger.days);
                              const active = current.includes(day);
                              return (
                                <Pressable
                                  key={day}
                                  style={[
                                    styles.choicePill,
                                    {
                                      backgroundColor: active ? theme.accentBg : theme.bgInput,
                                      borderColor: active ? theme.accent : theme.border,
                                    },
                                  ]}
                                  onPress={() => {
                                    const next = active
                                      ? current.filter((d) => d !== day)
                                      : [...current, day];
                                    updateTrigger({ days: next.join(",") });
                                  }}
                                >
                                  <Text
                                    style={[
                                      styles.choicePillTxt,
                                      { color: active ? theme.accent : theme.textSoft },
                                    ]}
                                  >
                                    {day.toUpperCase()}
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                </View>

                {/* Trigger Filters */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  <View style={styles.rowBetween}>
                    <View style={styles.rowGap}>
                      <IconFilter size={14} color={theme.accent} />
                      <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                        {trigger.kind === "items_match"
                          ? "MATCH FILTERS (REQUIRED)"
                          : "ONLY IF FILTERS (OPTIONAL)"}
                      </Text>
                    </View>
                  </View>
                  <View style={{ marginTop: 10 }}>
                    {renderFilterRows(
                      trigger.filters ?? [],
                      (next) => updateTrigger({ filters: next }),
                      "Add trigger filter",
                    )}
                  </View>
                </View>
              </>
            ) : null}

            {/* ================= TAB 2: INPUTS ================= */}
            {tab === "inputs" ? (
              <>
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  <Text style={[styles.label, { color: theme.textMuted }]}>
                    MANUAL / FORM / WEBHOOK PARAMETERS
                  </Text>
                  <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                    {asksInputs
                      ? "Asked when run by hand, shown on the form, or read from webhook JSON."
                      : `Current trigger (${trigger.kind}) does not collect user inputs. Switch to Manual, Form, or Webhook to use inputs.`}
                  </Text>
                </View>

                {inputs.map((inp, idx) => (
                  <View
                    key={inp.uid}
                    style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 8 }]}
                  >
                    <View style={styles.rowBetween}>
                      <Text style={[styles.cardTitle, { color: theme.text }]}>
                        Input #{idx + 1} · {inp.id ? `{{input.${inp.id}}}` : "(unnamed)"}
                      </Text>
                      <Pressable
                        onPress={() => setInputs((prev) => prev.filter((x) => x.uid !== inp.uid))}
                        hitSlop={6}
                      >
                        <IconTrash size={15} color={theme.err} />
                      </Pressable>
                    </View>

                    <Text style={[styles.smallLabel, { color: theme.textMuted }]}>LABEL</Text>
                    <TextInput
                      style={[
                        styles.input,
                        { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                      ]}
                      value={inp.label}
                      onChangeText={(v) =>
                        setInputs((prev) =>
                          prev.map((x) =>
                            x.uid === inp.uid
                              ? { ...x, label: v, id: x.idTouched ? x.id : slug(v) }
                              : x,
                          ),
                        )
                      }
                      placeholder="e.g. Customer Name"
                      placeholderTextColor={theme.textDim}
                    />

                    <Text style={[styles.smallLabel, { color: theme.textMuted }]}>VARIABLE ID</Text>
                    <TextInput
                      style={[
                        styles.input,
                        { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                      ]}
                      value={inp.id}
                      onChangeText={(v) =>
                        setInputs((prev) =>
                          prev.map((x) =>
                            x.uid === inp.uid ? { ...x, id: v, idTouched: true } : x,
                          ),
                        )
                      }
                      placeholder="customer_name"
                      placeholderTextColor={theme.textDim}
                      autoCapitalize="none"
                    />

                    <Text style={[styles.smallLabel, { color: theme.textMuted }]}>TYPE</Text>
                    <View style={styles.pillRow}>
                      {INPUT_TYPES.map((it) => {
                        const active = inp.type === it.type;
                        return (
                          <Pressable
                            key={it.type}
                            style={[
                              styles.choicePill,
                              {
                                backgroundColor: active ? theme.accentBg : theme.bgInput,
                                borderColor: active ? theme.accent : theme.border,
                              },
                            ]}
                            onPress={() =>
                              setInputs((prev) =>
                                prev.map((x) => (x.uid === inp.uid ? { ...x, type: it.type } : x)),
                              )
                            }
                          >
                            <Text
                              style={[
                                styles.choicePillTxt,
                                { color: active ? theme.accent : theme.textSoft },
                              ]}
                            >
                              {it.label}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>

                    {inp.type === "select" ? (
                      <>
                        <Text style={[styles.smallLabel, { color: theme.textMuted }]}>
                          CHOICES (COMMA-SEPARATED)
                        </Text>
                        <TextInput
                          style={[
                            styles.input,
                            { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                          ]}
                          value={inp.choicesCsv}
                          onChangeText={(v) =>
                            setInputs((prev) =>
                              prev.map((x) => (x.uid === inp.uid ? { ...x, choicesCsv: v } : x)),
                            )
                          }
                          placeholder="Option A, Option B, Option C"
                          placeholderTextColor={theme.textDim}
                        />
                      </>
                    ) : null}

                    <Text style={[styles.smallLabel, { color: theme.textMuted }]}>
                      DEFAULT VALUE (OPTIONAL)
                    </Text>
                    <TextInput
                      style={[
                        styles.input,
                        { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                      ]}
                      value={inp.defaultVal}
                      onChangeText={(v) =>
                        setInputs((prev) =>
                          prev.map((x) => (x.uid === inp.uid ? { ...x, defaultVal: v } : x)),
                        )
                      }
                      placeholder={inp.type === "date" ? "{{today}} or {{month_start}}" : "Optional default"}
                      placeholderTextColor={theme.textDim}
                    />

                    <View style={styles.switchRow}>
                      <Text style={[styles.switchLabel, { color: theme.text }]}>Required</Text>
                      <Switch
                        value={inp.required}
                        onValueChange={(v) =>
                          setInputs((prev) =>
                            prev.map((x) => (x.uid === inp.uid ? { ...x, required: v } : x)),
                          )
                        }
                        trackColor={{ false: theme.borderStrong, true: theme.accent }}
                      />
                    </View>
                  </View>
                ))}

                <Pressable
                  style={[styles.dashedBtn, { borderColor: theme.accentBorder }]}
                  onPress={() =>
                    setInputs((prev) => [
                      ...prev,
                      {
                        uid: uid("in"),
                        id: "",
                        idTouched: false,
                        label: "",
                        type: "text",
                        choicesCsv: "",
                        required: false,
                        defaultVal: "",
                      },
                    ])
                  }
                >
                  <IconPlus size={15} color={theme.accent} />
                  <Text style={[styles.dashedBtnTxt, { color: theme.accent }]}>Add input parameter</Text>
                </Pressable>

                {/* Template variables reference */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  <Text style={[styles.label, { color: theme.textMuted }]}>
                    TEMPLATE VARIABLES (TAP TO COPY)
                  </Text>
                  <View style={styles.pillRow}>
                    {templateVars.map((v) => (
                      <Pressable
                        key={v}
                        style={[styles.choicePill, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                        onPress={() => {
                          void Clipboard.setStringAsync(`{{${v}}}`);
                          void Haptics.selectionAsync();
                        }}
                      >
                        <IconCopy size={11} color={theme.textMuted} />
                        <Text style={[styles.monoChipTxt, { color: theme.textSoft }]}>{`{{${v}}}`}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              </>
            ) : null}

            {/* ================= TAB 3: STEPS ================= */}
            {tab === "steps" ? (
              <>
                {steps.length === 0 ? (
                  <View style={[styles.emptyCard, { borderColor: theme.border }]}>
                    <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                      No steps yet. Add a step below.
                    </Text>
                  </View>
                ) : (
                  steps.map((st, idx) => {
                    const meta = STEPS.find((m) => m.kind === st.kind) ?? STEPS[0];
                    const isOpen = expandedStepUid === st.uid;
                    const earlierCreates = steps
                      .slice(0, idx)
                      .map((s, j) => ({ s, stepNum: j + 1 }))
                      .filter((x) => x.s.kind === "create_item");
                    const selectedReport = reportOptions.find((r) => r.id === st.reportId);

                    return (
                      <View
                        key={st.uid}
                        style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}
                      >
                        {/* Step Header */}
                        <View style={styles.fieldRowTop}>
                          <Pressable
                            style={styles.fieldToggleMain}
                            onPress={() => setExpandedStepUid(isOpen ? null : st.uid)}
                          >
                            {isOpen ? (
                              <IconChevronDown size={15} color={theme.textMuted} />
                            ) : (
                              <IconChevronRight size={15} color={theme.textMuted} />
                            )}
                            <View style={{ flex: 1, minWidth: 0 }}>
                              <Text style={[styles.cardTitle, { color: theme.text }]} numberOfLines={1}>
                                {idx + 1}. {meta.label}
                              </Text>
                              <Text style={[styles.hintTxt, { color: theme.textMuted }]} numberOfLines={1}>
                                {st.title || st.message || st.url || selectedReport?.name || meta.hint}
                              </Text>
                            </View>
                          </Pressable>

                          <View style={styles.reorderGroup}>
                            <Pressable
                              disabled={idx === 0}
                              onPress={() => moveStep(idx, -1)}
                              style={[styles.smallIconBtn, { borderColor: theme.border, opacity: idx === 0 ? 0.35 : 1 }]}
                            >
                              <Text style={[styles.smallBtnTxt, { color: theme.textSoft }]}>Up</Text>
                            </Pressable>
                            <Pressable
                              disabled={idx === steps.length - 1}
                              onPress={() => moveStep(idx, 1)}
                              style={[
                                styles.smallIconBtn,
                                { borderColor: theme.border, opacity: idx === steps.length - 1 ? 0.35 : 1 },
                              ]}
                            >
                              <Text style={[styles.smallBtnTxt, { color: theme.textSoft }]}>Dn</Text>
                            </Pressable>
                            <Pressable
                              onPress={() => setSteps((prev) => prev.filter((x) => x.uid !== st.uid))}
                              style={[styles.smallIconBtn, { borderColor: theme.border }]}
                            >
                              <IconTrash size={13} color={theme.err} />
                            </Pressable>
                          </View>
                        </View>

                        {/* Step Body */}
                        {isOpen ? (
                          <View style={[styles.expandedBox, { borderTopColor: theme.border, gap: 10 }]}>
                            {/* 1. create_item */}
                            {st.kind === "create_item" ? (
                              <>
                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  COLLECTION BLOCK (OPTIONAL)
                                </Text>
                                <Pressable
                                  style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                                  onPress={() =>
                                    openPicker(
                                      "Create as row in collection",
                                      [{ value: "", label: "None (use container page below)" }, ...collectionBlockOptions],
                                      String(st.collectionBlock ?? ""),
                                      (val) =>
                                        updateStep(st.uid, {
                                          collectionBlock: val ? Number(val) : undefined,
                                        }),
                                    )
                                  }
                                >
                                  <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                                    {st.collectionBlock
                                      ? collectionBlockOptions.find(
                                          (o) => o.value === String(st.collectionBlock),
                                        )?.label ?? `Collection #${st.collectionBlock}`
                                      : "None (use container page)"}
                                  </Text>
                                  <IconChevronDown size={14} color={theme.textMuted} />
                                </Pressable>

                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  CONTAINER PAGE
                                </Text>
                                <Pressable
                                  style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                                  onPress={() =>
                                    openPicker(
                                      "Create Inside",
                                      [
                                        { value: "", label: "This automation's page" },
                                        ...earlierCreates.map(({ stepNum }) => ({
                                          value: `step:${stepNum}`,
                                          label: `Page created by Step ${stepNum}`,
                                        })),
                                        ...pageOptions,
                                      ],
                                      st.containerStep
                                        ? `step:${st.containerStep}`
                                        : String(st.containerId ?? ""),
                                      (val) => {
                                        if (val.startsWith("step:")) {
                                          updateStep(st.uid, {
                                            containerStep: Number(val.slice(5)),
                                            containerId: undefined,
                                          });
                                        } else {
                                          updateStep(st.uid, {
                                            containerStep: undefined,
                                            containerId: val ? Number(val) : undefined,
                                          });
                                        }
                                      },
                                    )
                                  }
                                >
                                  <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                                    {st.containerStep
                                      ? `Page created by Step ${st.containerStep}`
                                      : st.containerId
                                        ? pageTitleById.get(st.containerId) ?? `Page #${st.containerId}`
                                        : "This automation's page"}
                                  </Text>
                                  <IconChevronDown size={14} color={theme.textMuted} />
                                </Pressable>

                                <View style={styles.rowGap}>
                                  <Pressable
                                    style={[
                                      styles.selectRow,
                                      { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border },
                                    ]}
                                    onPress={() =>
                                      openPicker(
                                        "Collection Tag",
                                        [{ value: "", label: "No tag" }, ...collectionTagOptions],
                                        st.collection ?? "",
                                        (val) => updateStep(st.uid, { collection: val || undefined }),
                                      )
                                    }
                                  >
                                    <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                                      {st.collection ? `Tag: ${st.collection}` : "Tag: None"}
                                    </Text>
                                    <IconChevronDown size={14} color={theme.textMuted} />
                                  </Pressable>
                                  <Pressable
                                    style={[
                                      styles.selectRow,
                                      { flex: 1, backgroundColor: theme.bgInput, borderColor: theme.border },
                                    ]}
                                    onPress={() =>
                                      openPicker(
                                        "Model",
                                        [{ value: "", label: "No model" }, ...modelOptions],
                                        st.model ?? "",
                                        (val) => updateStep(st.uid, { model: val || undefined }),
                                      )
                                    }
                                  >
                                    <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                                      {st.model ? `Model: ${st.model}` : "Model: None"}
                                    </Text>
                                    <IconChevronDown size={14} color={theme.textMuted} />
                                  </Pressable>
                                </View>

                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  PAGE VIEW
                                </Text>
                                <View style={styles.pillRow}>
                                  {(["text", "canvas", "collection"] as PageView[]).map((vw) => {
                                    const active = (st.view ?? "text") === vw;
                                    return (
                                      <Pressable
                                        key={vw}
                                        style={[
                                          styles.choicePill,
                                          {
                                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                                            borderColor: active ? theme.accent : theme.border,
                                          },
                                        ]}
                                        onPress={() => updateStep(st.uid, { view: vw })}
                                      >
                                        <Text
                                          style={[
                                            styles.choicePillTxt,
                                            { color: active ? theme.accent : theme.textSoft },
                                          ]}
                                        >
                                          {vw}
                                        </Text>
                                      </Pressable>
                                    );
                                  })}
                                </View>

                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  TITLE TEMPLATE
                                </Text>
                                <TextInput
                                  style={[
                                    styles.input,
                                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                  ]}
                                  value={st.title ?? ""}
                                  onChangeText={(v) => updateStep(st.uid, { title: v })}
                                  placeholder={
                                    st.copyItemProps
                                      ? "Leave blank to reuse triggering page title"
                                      : "{{input.title}} or New task"
                                  }
                                  placeholderTextColor={theme.textDim}
                                />

                                {itemScoped ? (
                                  <View style={styles.switchRow}>
                                    <View style={{ flex: 1 }}>
                                      <Text style={[styles.switchLabel, { color: theme.text }]}>
                                        Copy all properties from triggering page
                                      </Text>
                                      <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                                        Clones fields before applying overrides below.
                                      </Text>
                                    </View>
                                    <Switch
                                      value={Boolean(st.copyItemProps)}
                                      onValueChange={(v) =>
                                        updateStep(st.uid, { copyItemProps: v || undefined })
                                      }
                                      trackColor={{ false: theme.borderStrong, true: theme.accent }}
                                    />
                                  </View>
                                ) : null}

                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  BODY TEMPLATE (MARKDOWN)
                                </Text>
                                <TextInput
                                  style={[
                                    styles.textArea,
                                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                  ]}
                                  multiline
                                  textAlignVertical="top"
                                  value={st.body ?? ""}
                                  onChangeText={(v) => updateStep(st.uid, { body: v })}
                                  placeholder="Optional page body..."
                                  placeholderTextColor={theme.textDim}
                                />

                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  PROPERTIES
                                </Text>
                                {renderPairsEditor(
                                  st.props,
                                  (next) => updateStep(st.uid, { props: next }),
                                  "status",
                                  "todo",
                                  "Add property",
                                )}
                              </>
                            ) : null}

                            {/* 2. update_item */}
                            {st.kind === "update_item" ? (
                              <>
                                {renderTargetSection(st, idx)}
                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  NEW TITLE (OPTIONAL)
                                </Text>
                                <TextInput
                                  style={[
                                    styles.input,
                                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                  ]}
                                  value={st.title ?? ""}
                                  onChangeText={(v) => updateStep(st.uid, { title: v })}
                                  placeholder="Leave blank to keep existing title"
                                  placeholderTextColor={theme.textDim}
                                />
                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  PROPERTIES TO SET (EMPTY VALUE CLEARS)
                                </Text>
                                {renderPairsEditor(
                                  st.props,
                                  (next) => updateStep(st.uid, { props: next }),
                                  "status",
                                  "done or today + 7 days",
                                  "Add property update",
                                )}
                              </>
                            ) : null}

                            {/* 3. trash_item */}
                            {st.kind === "trash_item" ? (
                              <>
                                {renderTargetSection(st, idx)}
                                <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                                  Target pages are moved to Trash in one undoable step.
                                </Text>
                              </>
                            ) : null}

                            {/* 4. move_item */}
                            {st.kind === "move_item" ? (
                              <>
                                {renderTargetSection(st, idx)}
                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  MOVE DESTINATION
                                </Text>
                                <Pressable
                                  style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                                  onPress={() =>
                                    openPicker(
                                      "Move To Collection or Page",
                                      [
                                        ...collectionBlockOptions.map((c) => ({
                                          value: `col:${c.value}`,
                                          label: `Collection: ${c.label}`,
                                          sub: c.sub,
                                        })),
                                        ...pageOptions.map((p) => ({
                                          value: `page:${p.value}`,
                                          label: `Page: ${p.label}`,
                                          sub: p.sub,
                                        })),
                                      ],
                                      st.toCollection
                                        ? `col:${st.toCollection}`
                                        : st.toPage
                                          ? `page:${st.toPage}`
                                          : "",
                                      (val) => {
                                        if (val.startsWith("col:")) {
                                          updateStep(st.uid, {
                                            toCollection: Number(val.slice(4)),
                                            toPage: undefined,
                                          });
                                        } else if (val.startsWith("page:")) {
                                          updateStep(st.uid, {
                                            toCollection: undefined,
                                            toPage: Number(val.slice(5)),
                                          });
                                        }
                                      },
                                    )
                                  }
                                >
                                  <IconMove size={14} color={theme.textMuted} />
                                  <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                                    {st.toCollection
                                      ? `Collection: ${
                                          collectionBlockOptions.find(
                                            (c) => c.value === String(st.toCollection),
                                          )?.label ?? `#${st.toCollection}`
                                        }`
                                      : st.toPage
                                        ? `Page: ${pageTitleById.get(st.toPage) ?? `#${st.toPage}`}`
                                        : "Choose collection or page..."}
                                  </Text>
                                  <IconChevronDown size={14} color={theme.textMuted} />
                                </Pressable>
                              </>
                            ) : null}

                            {/* 4b. ai_prompt */}
                            {st.kind === "ai_prompt" ? (() => {
                              const AI_MODE_OPTIONS: PickerOption[] = [
                                { value: "", label: "Custom prompt" },
                                { value: "summarize", label: "Summarize" },
                                { value: "tasks", label: "Extract tasks" },
                                { value: "improve", label: "Improve writing" },
                                { value: "fix_grammar", label: "Fix grammar" },
                                { value: "explain", label: "Explain" },
                                { value: "translate", label: "Translate" },
                                { value: "continue", label: "Continue writing" },
                              ];
                              const aiConnOptions: PickerOption[] = [
                                { value: "", label: "Default AI provider (auto)" },
                                ...aiProviders.map((p) => ({
                                  value: p.name,
                                  label: `${p.allow_local ? "⌂ " : ""}${p.name}`,
                                  sub: [p.provider, p.default_model].filter(Boolean).join(" · "),
                                })),
                              ];
                              if (
                                st.connection &&
                                !aiConnOptions.some((opt) => opt.value === st.connection)
                              ) {
                                aiConnOptions.push({
                                  value: st.connection,
                                  label: st.connection,
                                  sub: "Saved connection",
                                });
                              }
                              const activeModeLabel =
                                AI_MODE_OPTIONS.find((m) => m.value === (st.mode ?? ""))?.label ??
                                (st.mode || "Custom prompt");
                              const activeConnObj = aiProviders.find((p) => p.name === st.connection);
                              return (
                                <View style={{ gap: 8 }}>
                                  <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                    AI CONNECTION
                                  </Text>
                                  <Pressable
                                    style={[
                                      styles.selectRow,
                                      { backgroundColor: theme.bgInput, borderColor: theme.border },
                                    ]}
                                    onPress={() => {
                                      setPickerQuery("");
                                      setPickerState({
                                        title: "AI Connection",
                                        options: aiConnOptions,
                                        selected: st.connection ?? "",
                                        onPick: (val) => updateStep(st.uid, { connection: val }),
                                      });
                                    }}
                                  >
                                    <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                                      {st.connection
                                        ? `${activeConnObj?.allow_local ? "⌂ " : ""}${st.connection}${
                                            activeConnObj?.default_model ? ` · ${activeConnObj.default_model}` : ""
                                          }`
                                        : "Default AI provider (auto)"}
                                    </Text>
                                    <IconChevronDown size={14} color={theme.textMuted} />
                                  </Pressable>

                                  <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                    PRESET MODE
                                  </Text>
                                  <Pressable
                                    style={[
                                      styles.selectRow,
                                      { backgroundColor: theme.bgInput, borderColor: theme.border },
                                    ]}
                                    onPress={() => {
                                      setPickerQuery("");
                                      setPickerState({
                                        title: "AI Preset Mode",
                                        options: AI_MODE_OPTIONS,
                                        selected: st.mode ?? "",
                                        onPick: (val) => updateStep(st.uid, { mode: val || undefined }),
                                      });
                                    }}
                                  >
                                    <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                                      {activeModeLabel}
                                    </Text>
                                    <IconChevronDown size={14} color={theme.textMuted} />
                                  </Pressable>

                                  <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                    MODEL OVERRIDE (OPTIONAL)
                                  </Text>
                                  <TextInput
                                    style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                    value={st.model ?? ""}
                                    onChangeText={(v) => updateStep(st.uid, { model: v })}
                                    placeholder={
                                      activeConnObj?.default_model
                                        ? `Default: ${activeConnObj.default_model}`
                                        : "llama3.2 / claude-sonnet-4-5 / gpt-4o-mini"
                                    }
                                    placeholderTextColor={theme.textMuted}
                                    autoCapitalize="none"
                                    autoCorrect={false}
                                  />

                                  <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                    PROMPT
                                  </Text>
                                  <TextInput
                                    style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text, minHeight: 72, textAlignVertical: "top" }]}
                                    multiline
                                    value={st.prompt ?? ""}
                                    onChangeText={(v) => updateStep(st.uid, { prompt: v })}
                                    placeholder="Summarize {{item.title}} and list next steps…"
                                    placeholderTextColor={theme.textMuted}
                                  />

                                  <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                    SYSTEM INSTRUCTION (OPTIONAL)
                                  </Text>
                                  <TextInput
                                    style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text, minHeight: 52, textAlignVertical: "top" }]}
                                    multiline
                                    value={st.system ?? ""}
                                    onChangeText={(v) => updateStep(st.uid, { system: v })}
                                    placeholder="Be concise and format as Markdown bullets."
                                    placeholderTextColor={theme.textMuted}
                                  />

                                  <View
                                    style={{
                                      flexDirection: "row",
                                      alignItems: "center",
                                      justifyContent: "space-between",
                                      gap: 10,
                                      paddingVertical: 4,
                                    }}
                                  >
                                    <Text style={{ flex: 1, fontSize: 12.5, color: theme.text }}>
                                      Include relevant vault notes as context (Ask Vault retrieval)
                                    </Text>
                                    <Switch
                                      value={Boolean(st.includeVaultSearch)}
                                      onValueChange={(v) => updateStep(st.uid, { includeVaultSearch: v })}
                                      trackColor={{ false: theme.borderStrong, true: theme.accent }}
                                    />
                                  </View>

                                  {st.includeVaultSearch ? (
                                    <>
                                      <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                        VAULT SEARCH QUERY (OPTIONAL — DEFAULTS TO PROMPT)
                                      </Text>
                                      <TextInput
                                        style={[styles.input, { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text }]}
                                        value={st.searchQuery ?? ""}
                                        onChangeText={(v) => updateStep(st.uid, { searchQuery: v })}
                                        placeholder="{{item.title}}"
                                        placeholderTextColor={theme.textMuted}
                                      />
                                    </>
                                  ) : null}

                                  <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
                                    Use {"{{steps.N.text}}"} in later steps to insert the AI output.
                                  </Text>
                                </View>
                              );
                            })() : null}

                            {st.kind === "connection_output" ? (() => {
                              const selectedOut = connectionOutputs.find((o) => o.id === st.outputId);
                              const paramNames = selectedOut ? extractOutputParamNames(selectedOut.config) : [];
                              const outSpec = selectedOut ? findOutputKind(selectedOut.action_kind) : null;
                              return (
                                <View style={{ gap: 8 }}>
                                  <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                    SAVED OUTPUT
                                  </Text>
                                  <Pressable
                                    style={[
                                      styles.selectRow,
                                      { backgroundColor: theme.bgInput, borderColor: theme.border },
                                    ]}
                                    onPress={() =>
                                      openPicker(
                                        "Choose Saved Output",
                                        connectionOutputs.map((o) => ({
                                          value: String(o.id),
                                          label: `${o.connection_name ? `${o.connection_name} → ` : ""}${o.name}`,
                                          sub: findOutputKind(o.action_kind).label,
                                        })),
                                        st.outputId ? String(st.outputId) : "",
                                        (val) => {
                                          const id = Number(val) || undefined;
                                          const found = connectionOutputs.find((o) => o.id === id);
                                          updateStep(st.uid, {
                                            outputId: id,
                                            connection: found?.connection_name || undefined,
                                            params: st.params ?? {},
                                          });
                                        },
                                      )
                                    }
                                  >
                                    <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                                      {selectedOut
                                        ? `${selectedOut.connection_name ? `${selectedOut.connection_name} → ` : ""}${selectedOut.name}`
                                        : "Choose a saved output…"}
                                    </Text>
                                    <IconChevronDown size={14} color={theme.textMuted} />
                                  </Pressable>

                                  {connectionOutputs.length === 0 ? (
                                    <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                                      No saved outputs yet — create one under Automations → Outputs (or inside a Connection).
                                    </Text>
                                  ) : null}

                                  {paramNames.map((pname) => (
                                    <View
                                      key={pname}
                                      style={{
                                        flexDirection: "row",
                                        alignItems: "center",
                                        gap: 8,
                                        borderBottomWidth: StyleSheet.hairlineWidth,
                                        borderBottomColor: theme.rowSep,
                                        paddingVertical: 4,
                                      }}
                                    >
                                      <Text
                                        style={{
                                          width: 96,
                                          fontSize: 12,
                                          color: theme.textMuted,
                                          fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
                                        }}
                                        numberOfLines={1}
                                      >
                                        → {pname}
                                      </Text>
                                      <TextInput
                                        style={[
                                          styles.input,
                                          {
                                            flex: 1,
                                            backgroundColor: theme.bgInput,
                                            borderColor: theme.border,
                                            color: theme.text,
                                          },
                                        ]}
                                        value={st.params?.[pname] ?? ""}
                                        onChangeText={(v) =>
                                          updateStep(st.uid, {
                                            params: { ...(st.params ?? {}), [pname]: v },
                                          })
                                        }
                                        placeholder={`Value or {{input.${pname}}} / {{item.title}}`}
                                        placeholderTextColor={theme.textDim}
                                      />
                                    </View>
                                  ))}

                                  {outSpec ? (
                                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 5, alignItems: "center" }}>
                                      <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                                        Returns:
                                      </Text>
                                      {outSpec.returns.map((r) => (
                                        <View
                                          key={r.name}
                                          style={{
                                            backgroundColor: theme.accentBg,
                                            paddingHorizontal: 6,
                                            paddingVertical: 2,
                                            borderRadius: 4,
                                          }}
                                        >
                                          <Text
                                            style={{
                                              color: theme.accent,
                                              fontSize: 11,
                                              fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
                                            }}
                                          >
                                            {`steps.<n>.${r.name}`}
                                          </Text>
                                        </View>
                                      ))}
                                    </View>
                                  ) : null}
                                </View>
                              );
                            })() : null}

                            {/* 5. send_webhook */}
                            {st.kind === "send_webhook" ? (
                              <>
                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  PRESET
                                </Text>
                                <View style={styles.pillRow}>
                                  {(
                                    [
                                      "slack",
                                      "discord",
                                      "github",
                                      "outlook_calendar",
                                      "outlook_mail",
                                      "generic",
                                    ] as WebhookPresetKind[]
                                  ).map(
                                    (pr) => {
                                      const active = (st.preset ?? "generic") === pr;
                                      return (
                                        <Pressable
                                          key={pr}
                                          style={[
                                            styles.choicePill,
                                            {
                                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                                              borderColor: active ? theme.accent : theme.border,
                                            },
                                          ]}
                                          onPress={() => {
                                            if (pr === "slack" || pr === "discord") {
                                              updateStep(st.uid, {
                                                preset: pr,
                                                url: `{{secret.${pr}_url}}`,
                                                message: st.message || "",
                                              });
                                            } else if (pr === "github") {
                                              updateStep(st.uid, {
                                                preset: "github",
                                                method: "POST",
                                                url: "https://api.github.com/repos/OWNER/REPO/dispatches",
                                                headers: [
                                                  {
                                                    id: uid("h"),
                                                    k: "Authorization",
                                                    v: "Bearer {{secret.github_token}}",
                                                  },
                                                ],
                                                body:
                                                  st.body ||
                                                  '{\n  "event_type": "trackr",\n  "client_payload": { "title": "{{item.title}}" }\n}',
                                              });
                                            } else if (pr === "outlook_calendar") {
                                              updateStep(st.uid, {
                                                preset: "outlook_calendar",
                                                method: "POST",
                                                connection: st.connection || connectionNames[0] || "Outlook",
                                                url: "https://graph.microsoft.com/v1.0/me/events",
                                                body:
                                                  st.body ||
                                                  '{\n  "subject": "{{item.title}}",\n  "start": { "dateTime": "{{item.Date}}", "timeZone": "UTC" },\n  "end": { "dateTime": "{{item.End}}", "timeZone": "UTC" }\n}',
                                              });
                                            } else if (pr === "outlook_mail") {
                                              updateStep(st.uid, {
                                                preset: "outlook_mail",
                                                method: "POST",
                                                connection: st.connection || connectionNames[0] || "Outlook",
                                                url: "https://graph.microsoft.com/v1.0/me/sendMail",
                                                body:
                                                  st.body ||
                                                  '{\n  "message": {\n    "subject": "{{item.title}}",\n    "body": { "contentType": "Text", "content": "{{item.body}}" },\n    "toRecipients": [{ "emailAddress": { "address": "{{item.To}}" } }]\n  }\n}',
                                              });
                                            } else {
                                              updateStep(st.uid, {
                                                preset: "generic",
                                                url: st.url?.startsWith("http") ? st.url : "https://",
                                                body:
                                                  st.body ||
                                                  '{\n  "title": "{{item.title}}",\n  "automation": "{{automation}}"\n}',
                                              });
                                            }
                                          }}
                                        >
                                          <Text
                                            style={[
                                              styles.choicePillTxt,
                                              { color: active ? theme.accent : theme.textSoft },
                                            ]}
                                          >
                                            {pr === "outlook_calendar"
                                              ? "Outlook Cal"
                                              : pr === "outlook_mail"
                                                ? "Outlook Mail"
                                                : pr}
                                          </Text>
                                        </Pressable>
                                      );
                                    },
                                  )}
                                </View>

                                {st.preset !== "slack" && st.preset !== "discord" ? (
                                  <>
                                    <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                      HTTP METHOD
                                    </Text>
                                    <View style={styles.pillRow}>
                                      {(["POST", "PUT", "PATCH", "GET", "DELETE"] as HttpMethod[]).map((m) => {
                                        const active = (st.method ?? "POST") === m;
                                        return (
                                          <Pressable
                                            key={m}
                                            style={[
                                              styles.choicePill,
                                              {
                                                backgroundColor: active ? theme.accentBg : theme.bgInput,
                                                borderColor: active ? theme.accent : theme.border,
                                              },
                                            ]}
                                            onPress={() => updateStep(st.uid, { method: m })}
                                          >
                                            <Text
                                              style={[
                                                styles.choicePillTxt,
                                                { color: active ? theme.accent : theme.textSoft },
                                              ]}
                                            >
                                              {m}
                                            </Text>
                                          </Pressable>
                                        );
                                      })}
                                    </View>

                                    <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                      MANAGED CONNECTION (OPTIONAL AUTO-AUTH)
                                    </Text>
                                    {connectionNames.length > 0 ? (
                                      <Pressable
                                        style={[
                                          styles.selectRow,
                                          { backgroundColor: theme.bgInput, borderColor: theme.border },
                                        ]}
                                        onPress={() =>
                                          openPicker(
                                            "Managed Connection",
                                            [
                                              { value: "", label: "None (use headers / secrets)" },
                                              ...connectionNames.map((n) => ({ value: n, label: n })),
                                            ],
                                            st.connection ?? "",
                                            (val) => updateStep(st.uid, { connection: val || undefined }),
                                          )
                                        }
                                      >
                                        <Text style={[styles.selectTxt, { color: theme.text }]}>
                                          {st.connection || "None (manual headers)"}
                                        </Text>
                                        <IconChevronDown size={14} color={theme.textMuted} />
                                      </Pressable>
                                    ) : (
                                      <TextInput
                                        style={[
                                          styles.input,
                                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                        ]}
                                        value={st.connection ?? ""}
                                        onChangeText={(v) =>
                                          updateStep(st.uid, { connection: v || undefined })
                                        }
                                        placeholder="Optional connection name (e.g. Outlook)"
                                        placeholderTextColor={theme.textDim}
                                      />
                                    )}
                                  </>
                                ) : null}

                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  WEBHOOK URL
                                </Text>
                                <TextInput
                                  style={[
                                    styles.monoInput,
                                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                  ]}
                                  value={st.url ?? ""}
                                  onChangeText={(v) => updateStep(st.uid, { url: v })}
                                  placeholder="https://... or {{secret.webhook_url}}"
                                  placeholderTextColor={theme.textDim}
                                  autoCapitalize="none"
                                />

                                {(st.preset === "slack" || st.preset === "discord") ? (
                                  <>
                                    <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                      MESSAGE
                                    </Text>
                                    <TextInput
                                      style={[
                                        styles.textArea,
                                        { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                      ]}
                                      multiline
                                      textAlignVertical="top"
                                      value={st.message ?? ""}
                                      onChangeText={(v) => updateStep(st.uid, { message: v })}
                                      placeholder="New item: {{item.title}}"
                                      placeholderTextColor={theme.textDim}
                                    />
                                  </>
                                ) : (
                                  <>
                                    <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                      JSON BODY TEMPLATE
                                    </Text>
                                    <TextInput
                                      style={[
                                        styles.monoArea,
                                        { backgroundColor: theme.bgCode, borderColor: theme.border, color: theme.text },
                                      ]}
                                      multiline
                                      textAlignVertical="top"
                                      autoCapitalize="none"
                                      autoCorrect={false}
                                      value={st.body ?? ""}
                                      onChangeText={(v) => updateStep(st.uid, { body: v })}
                                      placeholder='{"title": "{{item.title}}"}'
                                      placeholderTextColor={theme.textDim}
                                    />
                                  </>
                                )}

                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  HTTP HEADERS
                                </Text>
                                {renderPairsEditor(
                                  st.headers,
                                  (next) => updateStep(st.uid, { headers: next }),
                                  "Authorization",
                                  "Bearer {{secret.token}}",
                                  "Add header",
                                )}
                              </>
                            ) : null}

                            {/* 6. import_url */}
                            {st.kind === "import_url" ? (
                              <>
                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  SOURCE PRESET
                                </Text>
                                <View style={styles.pillRow}>
                                  {(["github", "outlook_calendar", "outlook_mail", "generic"] as const).map((pr) => {
                                    const active = (st.preset ?? "generic") === pr;
                                    return (
                                      <Pressable
                                        key={pr}
                                        style={[
                                          styles.choicePill,
                                          {
                                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                                            borderColor: active ? theme.accent : theme.border,
                                          },
                                        ]}
                                        onPress={() => {
                                          if (pr === "github") {
                                            updateStep(st.uid, {
                                              preset: "github",
                                              url: "https://api.github.com/repos/OWNER/REPO/issues?state=open",
                                              headers: [
                                                {
                                                  id: uid("h"),
                                                  k: "Authorization",
                                                  v: "Bearer {{secret.github_token}}",
                                                },
                                              ],
                                              itemsPath: "",
                                              titleField: "title",
                                              keyField: "id",
                                              props: [
                                                { id: uid("p"), k: "url", v: "html_url" },
                                                { id: uid("p"), k: "state", v: "state" },
                                              ],
                                            });
                                          } else if (pr === "outlook_calendar") {
                                            updateStep(st.uid, {
                                              preset: "outlook_calendar",
                                              connection: st.connection || connectionNames[0] || "Outlook",
                                              url: "https://graph.microsoft.com/v1.0/me/events?$top=50",
                                              headers: [],
                                              itemsPath: "value",
                                              titleField: "subject",
                                              keyField: "id",
                                              props: [
                                                { id: uid("p"), k: "Date", v: "start.dateTime" },
                                                { id: uid("p"), k: "End", v: "end.dateTime" },
                                                { id: uid("p"), k: "Outlook ID", v: "id" },
                                              ],
                                            });
                                          } else if (pr === "outlook_mail") {
                                            updateStep(st.uid, {
                                              preset: "outlook_mail",
                                              connection: st.connection || connectionNames[0] || "Outlook",
                                              url: "https://graph.microsoft.com/v1.0/me/messages?$top=50",
                                              headers: [],
                                              itemsPath: "value",
                                              titleField: "subject",
                                              keyField: "id",
                                              props: [
                                                { id: uid("p"), k: "From", v: "from.emailAddress.address" },
                                                { id: uid("p"), k: "Received", v: "receivedDateTime" },
                                                { id: uid("p"), k: "Message ID", v: "id" },
                                              ],
                                            });
                                          } else {
                                            updateStep(st.uid, {
                                              preset: "generic",
                                              url: "https://",
                                              headers: [],
                                              itemsPath: "",
                                              titleField: "title",
                                              keyField: "id",
                                            });
                                          }
                                        }}
                                      >
                                        <Text
                                          style={[
                                            styles.choicePillTxt,
                                            { color: active ? theme.accent : theme.textSoft },
                                          ]}
                                        >
                                          {pr === "github"
                                            ? "GitHub issues"
                                            : pr === "outlook_calendar"
                                              ? "Outlook Cal"
                                              : pr === "outlook_mail"
                                                ? "Outlook Mail"
                                                : "Any JSON URL"}
                                        </Text>
                                      </Pressable>
                                    );
                                  })}
                                </View>

                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  MANAGED CONNECTION (OPTIONAL AUTO-AUTH)
                                </Text>
                                {connectionNames.length > 0 ? (
                                  <Pressable
                                    style={[
                                      styles.selectRow,
                                      { backgroundColor: theme.bgInput, borderColor: theme.border },
                                    ]}
                                    onPress={() =>
                                      openPicker(
                                        "Managed Connection",
                                        [
                                          { value: "", label: "None (use headers / secrets)" },
                                          ...connectionNames.map((n) => ({ value: n, label: n })),
                                        ],
                                        st.connection ?? "",
                                        (val) => updateStep(st.uid, { connection: val || undefined }),
                                      )
                                    }
                                  >
                                    <Text style={[styles.selectTxt, { color: theme.text }]}>
                                      {st.connection || "None (manual headers)"}
                                    </Text>
                                    <IconChevronDown size={14} color={theme.textMuted} />
                                  </Pressable>
                                ) : (
                                  <TextInput
                                    style={[
                                      styles.input,
                                      { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                    ]}
                                    value={st.connection ?? ""}
                                    onChangeText={(v) =>
                                      updateStep(st.uid, { connection: v || undefined })
                                    }
                                    placeholder="Optional connection name (e.g. Outlook)"
                                    placeholderTextColor={theme.textDim}
                                  />
                                )}

                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  JSON ENDPOINT URL
                                </Text>
                                <TextInput
                                  style={[
                                    styles.monoInput,
                                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                  ]}
                                  value={st.url ?? ""}
                                  onChangeText={(v) => updateStep(st.uid, { url: v })}
                                  placeholder="https://api.example.com/items"
                                  placeholderTextColor={theme.textDim}
                                  autoCapitalize="none"
                                />

                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  HEADERS
                                </Text>
                                {renderPairsEditor(
                                  st.headers,
                                  (next) => updateStep(st.uid, { headers: next }),
                                  "Authorization",
                                  "Bearer {{secret.token}}",
                                  "Add header",
                                )}

                                <View style={styles.rowGap}>
                                  <View style={{ flex: 1 }}>
                                    <Text style={[styles.smallLabel, { color: theme.textMuted }]}>LIST PATH</Text>
                                    <TextInput
                                      style={[
                                        styles.monoInput,
                                        { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                      ]}
                                      value={st.itemsPath ?? ""}
                                      onChangeText={(v) => updateStep(st.uid, { itemsPath: v })}
                                      placeholder="data.items"
                                      placeholderTextColor={theme.textDim}
                                      autoCapitalize="none"
                                    />
                                  </View>
                                  <View style={{ flex: 1 }}>
                                    <Text style={[styles.smallLabel, { color: theme.textMuted }]}>LIMIT</Text>
                                    <TextInput
                                      style={[
                                        styles.input,
                                        { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                      ]}
                                      keyboardType="numeric"
                                      value={numDrafts[`step_limit:${st.uid}`] ?? String(st.limit ?? 100)}
                                      onChangeText={(v) => {
                                        const key = `step_limit:${st.uid}`;
                                        setNumDrafts((prev) => ({ ...prev, [key]: v }));
                                        const trimmed = v.trim();
                                        const parsed = Number(trimmed);
                                        updateStep(st.uid, {
                                          limit:
                                            trimmed === "" || !Number.isFinite(parsed) || parsed < 1
                                              ? undefined
                                              : Math.round(parsed),
                                        });
                                      }}
                                      onBlur={() => {
                                        const key = `step_limit:${st.uid}`;
                                        const raw = numDrafts[key];
                                        if (raw === undefined) return;
                                        const parsed = Number(raw.trim());
                                        updateStep(st.uid, {
                                          limit: Number.isFinite(parsed) && parsed >= 1 ? Math.round(parsed) : 100,
                                        });
                                        setNumDrafts((prev) => {
                                          const next = { ...prev };
                                          delete next[key];
                                          return next;
                                        });
                                      }}
                                    />
                                  </View>
                                </View>

                                <View style={styles.rowGap}>
                                  <View style={{ flex: 1 }}>
                                    <Text style={[styles.smallLabel, { color: theme.textMuted }]}>TITLE FIELD</Text>
                                    <TextInput
                                      style={[
                                        styles.monoInput,
                                        { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                      ]}
                                      value={st.titleField ?? ""}
                                      onChangeText={(v) => updateStep(st.uid, { titleField: v })}
                                      placeholder="title"
                                      placeholderTextColor={theme.textDim}
                                      autoCapitalize="none"
                                    />
                                  </View>
                                  <View style={{ flex: 1 }}>
                                    <Text style={[styles.smallLabel, { color: theme.textMuted }]}>UNIQUE KEY</Text>
                                    <TextInput
                                      style={[
                                        styles.monoInput,
                                        { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                      ]}
                                      value={st.keyField ?? ""}
                                      onChangeText={(v) => updateStep(st.uid, { keyField: v })}
                                      placeholder="id"
                                      placeholderTextColor={theme.textDim}
                                      autoCapitalize="none"
                                    />
                                  </View>
                                </View>

                                <Pressable
                                  style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                                  onPress={() =>
                                    openPicker(
                                      "Import Into Page",
                                      [{ value: "", label: "This automation's page" }, ...pageOptions],
                                      String(st.containerId ?? ""),
                                      (val) => updateStep(st.uid, { containerId: val ? Number(val) : undefined }),
                                    )
                                  }
                                >
                                  <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                                    {st.containerId
                                      ? `Into: ${pageTitleById.get(st.containerId) ?? `#${st.containerId}`}`
                                      : "Into: This automation's page"}
                                  </Text>
                                  <IconChevronDown size={14} color={theme.textMuted} />
                                </Pressable>

                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  PROPERTY MAPPINGS (PROP = JSON FIELD)
                                </Text>
                                {renderPairsEditor(
                                  st.props,
                                  (next) => updateStep(st.uid, { props: next }),
                                  "url",
                                  "html_url",
                                  "Add mapping",
                                )}
                              </>
                            ) : null}

                            {/* 7. notify */}
                            {st.kind === "notify" ? (
                              <>
                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  NOTIFICATION MESSAGE
                                </Text>
                                <TextInput
                                  style={[
                                    styles.textArea,
                                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                  ]}
                                  multiline
                                  textAlignVertical="top"
                                  value={st.message ?? ""}
                                  onChangeText={(v) => updateStep(st.uid, { message: v })}
                                  placeholder="Created {{created.title}}"
                                  placeholderTextColor={theme.textDim}
                                />
                              </>
                            ) : null}

                            {/* 8. generate_report */}
                            {st.kind === "generate_report" ? (
                              <>
                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  REPORT BLOCK
                                </Text>
                                <Pressable
                                  style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                                  onPress={() =>
                                    openPicker(
                                      "Select Report",
                                      reportOptions.map((r) => ({
                                        value: String(r.id),
                                        label: `${r.name} (${r.kind})`,
                                      })),
                                      String(st.reportId ?? ""),
                                      (val) =>
                                        updateStep(st.uid, {
                                          reportId: val ? Number(val) : undefined,
                                          params: {},
                                        }),
                                    )
                                  }
                                >
                                  <IconFileText size={14} color={theme.textMuted} />
                                  <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                                    {selectedReport
                                      ? `${selectedReport.name} (${selectedReport.kind})`
                                      : reportOptions.length === 0
                                        ? "No reports in workspace"
                                        : "Choose a report..."}
                                  </Text>
                                  <IconChevronDown size={14} color={theme.textMuted} />
                                </Pressable>

                                {selectedReport && selectedReport.params.length > 0 ? (
                                  <View style={{ gap: 6 }}>
                                    <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                      REPORT PARAMETER VALUES
                                    </Text>
                                    {selectedReport.params.map((rp) => (
                                      <View key={rp.key} style={{ gap: 3 }}>
                                        <Text style={[styles.smallLabel, { color: theme.textSoft }]}>
                                          {rp.label || rp.key} ({rp.type})
                                        </Text>
                                        <TextInput
                                          style={[
                                            styles.input,
                                            { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                          ]}
                                          value={st.params?.[rp.key] ?? ""}
                                          onChangeText={(v) =>
                                            updateStep(st.uid, {
                                              params: { ...(st.params ?? {}), [rp.key]: v },
                                            })
                                          }
                                          placeholder={rp.defaultValue || `{{input.${rp.key}}}`}
                                          placeholderTextColor={theme.textDim}
                                        />
                                      </View>
                                    ))}
                                  </View>
                                ) : null}

                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  SAVE TO
                                </Text>
                                <View style={styles.pillRow}>
                                  {(
                                    [
                                      ...(itemScoped ? [{ id: "item" as ReportSaveTo, label: "Trigger item" }] : []),
                                      { id: "page" as ReportSaveTo, label: "Specific page" },
                                      { id: "download" as ReportSaveTo, label: "Download only" },
                                    ]
                                  ).map((opt) => {
                                    const active = (st.saveTo ?? "download") === opt.id;
                                    return (
                                      <Pressable
                                        key={opt.id}
                                        style={[
                                          styles.choicePill,
                                          {
                                            backgroundColor: active ? theme.accentBg : theme.bgInput,
                                            borderColor: active ? theme.accent : theme.border,
                                          },
                                        ]}
                                        onPress={() => updateStep(st.uid, { saveTo: opt.id })}
                                      >
                                        <Text
                                          style={[
                                            styles.choicePillTxt,
                                            { color: active ? theme.accent : theme.textSoft },
                                          ]}
                                        >
                                          {opt.label}
                                        </Text>
                                      </Pressable>
                                    );
                                  })}
                                </View>

                                {st.saveTo === "page" ? (
                                  <Pressable
                                    style={[styles.selectRow, { backgroundColor: theme.bgInput, borderColor: theme.border }]}
                                    onPress={() =>
                                      openPicker(
                                        "Attach Report to Page",
                                        pageOptions,
                                        String(st.pageId ?? ""),
                                        (val) => updateStep(st.uid, { pageId: val ? Number(val) : undefined }),
                                      )
                                    }
                                  >
                                    <Text style={[styles.selectTxt, { color: theme.text }]} numberOfLines={1}>
                                      {st.pageId
                                        ? pageTitleById.get(st.pageId) ?? `Page #${st.pageId}`
                                        : "Choose page..."}
                                    </Text>
                                    <IconChevronDown size={14} color={theme.textMuted} />
                                  </Pressable>
                                ) : null}

                                <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                                  FILENAME (OPTIONAL)
                                </Text>
                                <TextInput
                                  style={[
                                    styles.input,
                                    { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                                  ]}
                                  value={st.filename ?? ""}
                                  onChangeText={(v) => updateStep(st.uid, { filename: v })}
                                  placeholder="e.g. report-{{today}}"
                                  placeholderTextColor={theme.textDim}
                                />
                              </>
                            ) : null}
                          </View>
                        ) : null}
                      </View>
                    );
                  })
                )}

                {/* Add Step Palette */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border }]}>
                  <Text style={[styles.label, { color: theme.textMuted }]}>ADD STEP</Text>
                  <View style={styles.pillRow}>
                    {STEPS.map((sm) => (
                      <Pressable
                        key={sm.kind}
                        style={[styles.choicePill, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}
                        onPress={() => {
                          void Haptics.selectionAsync();
                          const created = blankStep(sm.kind, itemScoped);
                          setSteps((prev) => [...prev, created]);
                          setExpandedStepUid(created.uid);
                        }}
                      >
                        <IconPlus size={12} color={theme.accent} />
                        <Text style={[styles.choicePillTxt, { color: theme.text }]}>{sm.label}</Text>
                      </Pressable>
                    ))}
                  </View>
                </View>
              </>
            ) : null}

            {/* ================= TAB 4: PERMISSIONS & PREVIEW ================= */}
            {tab === "permissions" ? (
              <>
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 10 }]}>
                  <View style={styles.rowGap}>
                    <IconLock size={15} color={theme.accent} />
                    <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                      RUN PERMISSIONS
                    </Text>
                  </View>
                  <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                    Controls who can manually trigger or submit this automation. Enforced by the server.
                  </Text>
                  <View style={styles.pillRow}>
                    {RUN_PERMS.map((rp) => {
                      const active = runPerm === rp.value;
                      return (
                        <Pressable
                          key={rp.value}
                          style={[
                            styles.choicePill,
                            {
                              backgroundColor: active ? theme.accentBg : theme.bgInput,
                              borderColor: active ? theme.accent : theme.border,
                            },
                          ]}
                          onPress={() => setRunPerm(rp.value)}
                        >
                          <Text
                            style={[
                              styles.choicePillTxt,
                              { color: active ? theme.accent : theme.textSoft },
                            ]}
                          >
                            {rp.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>

                  {runPerm === "users" ? (
                    <View>
                      <Text style={[styles.label, { color: theme.textMuted }]}>
                        ALLOWED USERNAMES (COMMA-SEPARATED)
                      </Text>
                      <TextInput
                        style={[
                          styles.input,
                          { backgroundColor: theme.bgInput, borderColor: theme.border, color: theme.text },
                        ]}
                        value={runUsersCsv}
                        onChangeText={setRunUsersCsv}
                        placeholder="alice, bob"
                        placeholderTextColor={theme.textDim}
                        autoCapitalize="none"
                      />
                    </View>
                  ) : null}
                </View>

                {/* Preview Matches */}
                <View style={[styles.card, { backgroundColor: theme.bgCard, borderColor: theme.border, gap: 10 }]}>
                  <View style={styles.rowBetween}>
                    <View style={styles.rowGap}>
                      <IconEye size={15} color={theme.accent} />
                      <Text style={[styles.label, { color: theme.textMuted, marginBottom: 0 }]}>
                        LIVE MATCH PREVIEW
                      </Text>
                    </View>
                  </View>
                  <Text style={[styles.hintTxt, { color: theme.textMuted }]}>
                    Queries the server read-only with your current trigger scope and filters to see which pages match right now.
                  </Text>

                  <Pressable
                    disabled={previewBusy}
                    onPress={() => void runPreviewMatches()}
                    style={[
                      styles.primaryActionBtn,
                      { backgroundColor: theme.accent, opacity: previewBusy ? 0.65 : 1 },
                    ]}
                  >
                    {previewBusy ? (
                      <ActivityIndicator size="small" color={theme.accentText} />
                    ) : (
                      <IconSearch size={14} color={theme.accentText} />
                    )}
                    <Text style={[styles.saveBtnTxt, { color: theme.accentText }]}>
                      {previewBusy ? "Checking..." : "Preview matches"}
                    </Text>
                  </Pressable>

                  {previewErr ? (
                    <View style={[styles.subCard, { backgroundColor: theme.errBg, borderColor: theme.err }]}>
                      <Text style={[styles.hintTxt, { color: theme.err }]}>{previewErr}</Text>
                    </View>
                  ) : null}

                  {previewRes ? (
                    <View style={[styles.subCard, { backgroundColor: theme.bgElevated, borderColor: theme.border }]}>
                      <Text style={[styles.cardTitle, { color: theme.text }]}>
                        {previewRes.total === 0
                          ? "No pages match right now."
                          : `${previewRes.total} ${previewRes.total === 1 ? "page matches" : "pages match"}${
                              previewRes.total > previewRes.items.length
                                ? ` (showing first ${previewRes.items.length})`
                                : ""
                            }`}
                      </Text>
                      {previewRes.items.length > 0 ? (
                        <View style={[styles.pillRow, { marginTop: 8 }]}>
                          {previewRes.items.map((it) => (
                            <View
                              key={it.id}
                              style={[styles.choicePill, { backgroundColor: theme.bgCard, borderColor: theme.border }]}
                            >
                              <IconLink size={11} color={theme.textMuted} />
                              <Text style={[styles.choicePillTxt, { color: theme.text }]}>
                                {it.title || `#${it.id}`}
                              </Text>
                            </View>
                          ))}
                        </View>
                      ) : null}
                      {previewRes.templated > 0 ? (
                        <Text style={[styles.hintTxt, { color: theme.textMuted, marginTop: 8 }]}>
                          {previewRes.templated}{" "}
                          {previewRes.templated === 1 ? "filter uses" : "filters use"} {"{{...}}"}{" "}
                          template values and was skipped during preview.
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </View>
              </>
            ) : null}
          </ScrollView>
        </KeyboardAvoidingView>

        {/* Searchable Option Picker BottomSheet */}
        <BottomSheet
          visible={Boolean(pickerState)}
          onClose={() => setPickerState(null)}
          title={pickerState?.title ?? "Select"}
          heightFraction={0.72}
          inline
        >
          <View style={styles.pickerBody}>
            {(pickerState?.options.length ?? 0) > 6 ? (
              <View style={[styles.searchBox, { backgroundColor: theme.bgInput, borderColor: theme.border }]}>
                <IconSearch size={14} color={theme.textMuted} />
                <TextInput
                  style={[styles.searchInput, { color: theme.text }]}
                  value={pickerQuery}
                  onChangeText={setPickerQuery}
                  placeholder="Filter options..."
                  placeholderTextColor={theme.textDim}
                  autoCapitalize="none"
                />
              </View>
            ) : null}
            <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled">
              {filteredPickerOptions.map((opt) => {
                const active = pickerState?.selected === opt.value;
                return (
                  <Pressable
                    key={`${opt.value}_${opt.label}`}
                    style={[
                      styles.pickerRow,
                      {
                        borderBottomColor: theme.rowSep,
                        backgroundColor: active ? theme.accentBg : "transparent",
                      },
                    ]}
                    onPress={() => {
                      pickerState?.onPick(opt.value);
                      setPickerState(null);
                    }}
                  >
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text
                        style={[
                          styles.pickerRowTitle,
                          { color: active ? theme.accent : theme.text },
                        ]}
                        numberOfLines={1}
                      >
                        {opt.label}
                      </Text>
                      {opt.sub ? (
                        <Text style={[styles.hintTxt, { color: theme.textMuted }]} numberOfLines={1}>
                          {opt.sub}
                        </Text>
                      ) : null}
                    </View>
                    {active ? <IconCheck size={15} color={theme.accent} /> : null}
                  </Pressable>
                );
              })}
              {filteredPickerOptions.length === 0 ? (
                <Text style={[styles.hintTxt, { color: theme.textMuted, padding: 16, textAlign: "center" }]}>
                  No matching options.
                </Text>
              ) : null}
            </ScrollView>
          </View>
        </BottomSheet>
      </SafeAreaView>
  );

  if (inline) {
    return (
      <View
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: theme.bg, zIndex: 50, elevation: 16 },
        ]}
      >
        {content}
      </View>
    );
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={() => (pickerState ? setPickerState(null) : onClose())}
    >
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerBtn: {
    width: 34,
    height: 34,
    borderRadius: 9,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitle: { fontSize: 16, fontWeight: "600" },
  headerSub: { fontSize: 11.5, marginTop: 1 },
  saveBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderRadius: 9,
  },
  saveBtnTxt: { fontSize: 13.5, fontWeight: "600" },
  tabScroll: {
    flexGrow: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tabRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  tabChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  tabChipTxt: { fontSize: 12.5, fontWeight: "600" },
  errorBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  errorTxt: { flex: 1, fontSize: 12.5, fontWeight: "500" },
  scrollContent: { padding: 14, gap: 12, paddingBottom: 42 },
  card: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 13,
  },
  subCard: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 10,
    gap: 8,
  },
  emptyCard: {
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: "dashed",
    padding: 18,
    alignItems: "center",
  },
  cardTitle: { fontSize: 14.5, fontWeight: "600" },
  label: {
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.4,
    marginBottom: 6,
  },
  smallLabel: { fontSize: 11, fontWeight: "600" },
  hintTxt: { fontSize: 12, lineHeight: 17 },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 14,
  },
  monoInput: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 13,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  textArea: {
    minHeight: 76,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 13.5,
  },
  monoArea: {
    minHeight: 96,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    padding: 10,
    fontSize: 12.5,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  rowGap: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  pillRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    gap: 6,
  },
  choicePill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  choicePillTxt: { fontSize: 12.5, fontWeight: "500" },
  monoChipTxt: {
    fontSize: 11.5,
    fontFamily: Platform.OS === "ios" ? "Menlo" : "monospace",
  },
  selectRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 11,
    paddingVertical: 10,
  },
  selectTxt: { flex: 1, fontSize: 13.5 },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  switchLabel: { fontSize: 13.5, fontWeight: "500" },
  pickerChip: {
    width: 38,
    height: 38,
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  dashedBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 9,
    borderRadius: 9,
    borderWidth: 1,
    borderStyle: "dashed",
  },
  dashedBtnTxt: { fontSize: 13, fontWeight: "600" },
  pairRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  pairDelBtn: {
    padding: 6,
  },
  fieldRowTop: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  fieldToggleMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minWidth: 0,
  },
  reorderGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  smallIconBtn: {
    paddingHorizontal: 7,
    paddingVertical: 5,
    borderRadius: 7,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  smallBtnTxt: { fontSize: 11, fontWeight: "600" },
  expandedBox: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  outlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  outlineBtnTxt: { fontSize: 12.5, fontWeight: "600" },
  primaryActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 9,
    alignSelf: "flex-start",
  },
  pickerBody: {
    flex: 1,
    paddingHorizontal: 14,
    paddingTop: 10,
    gap: 8,
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 9,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  searchInput: { flex: 1, fontSize: 14, padding: 0 },
  pickerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 11,
    paddingHorizontal: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  pickerRowTitle: { fontSize: 14, fontWeight: "500" },
});
