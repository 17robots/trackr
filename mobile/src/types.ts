// Domain, API, and connection types for Trackr Mobile.

export interface ServerUser {
  id: number;
  username: string;
  is_admin: boolean;
  can_create_vaults: boolean;
  mcp_allowed: boolean;
  disabled: boolean;
  created_at?: string;
}

export interface ServerVault {
  name: string;
  title: string;
  path: string; // e.g. "/v/personal"
  role?: string;
  shared?: boolean;
}

export interface ServerMeta {
  name?: string;
  version?: string;
  protocol?: string;
  mode?: "vaults" | string;
  desktop?: boolean;
  accounts?: boolean;
  setup_needed?: boolean;
  registration?: "open" | "invite" | "closed";
  sso_only?: boolean;
  user?: ServerUser | null;
  vaults?: ServerVault[];
  workspaces?: Workspace[];
  auth?: string;
}

export interface SavedServer {
  id: string;
  name: string;
  activeUrl: string;
  urls: string[];
  mode: "vaults" | "single";
  activeVault: string; // vault slug when mode === "vaults", "" when single
  activeVaultTitle: string;
  vaults: ServerVault[];
  token: string;
  username: string;
  addedAt: number;
}

export interface Workspace {
  id: number;
  slug: string;
  name: string;
  settings_dcf?: string;
  created_at: string;
}

export interface Model {
  id: number;
  workspace_id: number;
  scope_node_id?: number | null;
  name: string;
  schema_dcf: string;
  version: number;
  updated_at: string;
}

export interface FormField {
  name: string;
  widget:
    | "select"
    | "relation"
    | "date"
    | "datetime"
    | "url"
    | "email"
    | "checkbox"
    | "number"
    | "duration"
    | "size"
    | "tags"
    | "dcf"
    | "text";
  relation_model?: string;
  dcf_type: string;
  format: string;
  doc: string;
  required: boolean;
  default: string;
  min: string;
  max: string;
  choices: string[];
}

export interface ModelForm {
  model: string;
  version: number;
  fields: FormField[];
}

export type PropValue = string | number | boolean;

export interface TrackrNode {
  id: number;
  workspace_id: number;
  parent_id: number | null;
  kind: "page";
  title: string;
  body_md: string;
  body_omitted?: boolean;
  view_mode: string;
  updated_at: string;
  models: string[];
  props: Record<string, PropValue>;
}

export interface PageBlock {
  id: number;
  workspace_id: number;
  container_id: number;
  kind: string;
  config_dcf: string;
}

export interface WorkspaceBootstrapResponse {
  name: string;
  version: string;
  protocol: string;
  auth: string;
  workspace_id: number;
  event_seq: number;
  bodies_included: boolean;
  workspaces: Workspace[];
  models: Model[];
  forms_by_model_id: Record<string, ModelForm>;
  nodes: TrackrNode[];
  blocks: PageBlock[];
}

export interface Attachment {
  id: number;
  workspace_id: number;
  node_id: number | null;
  hash: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  url: string;
  created_at: string;
}

export interface NewPageInput {
  title: string;
  parent_id?: number | null;
  body_md?: string;
  view_mode?: string;
  models?: string[];
  props?: Record<string, PropValue | null>;
  collection_block?: number;
  template?: number;
  table?: { model?: string; open_in?: string; scope?: "" | "global" | "subtree" };
}

export interface MadePage {
  node: TrackrNode;
  blocks: PageBlock[];
  pages: TrackrNode[];
}

export interface TrashStep {
  stamp: string;
  blocks: number[];
  hosts: number[];
  nodes: TrackrNode[];
}

export interface TrashRestored {
  blocks: PageBlock[];
  hosts: number[];
  nodes: TrackrNode[];
}

export interface TrashedBlock {
  id: number;
  container_id: number;
  kind: string;
  config_dcf: string;
  trashed_at: string;
  host_title: string;
  host_trashed: boolean;
}

export type NotionColor =
  | "gray"
  | "brown"
  | "orange"
  | "yellow"
  | "green"
  | "blue"
  | "purple"
  | "pink"
  | "red";

export type CollectionFieldType =
  | "text"
  | "number"
  | "currency"
  | "rating"
  | "progress"
  | "select"
  | "multiselect"
  | "checkbox"
  | "date"
  | "url"
  | "email"
  | "relation";

export interface CollectionFieldSpec {
  name: string;
  type: CollectionFieldType;
  choices?: string[];
  choiceColors?: Record<string, NotionColor>;
  relationTarget?: string;
  currencySymbol?: string;
  defaultValue?: string;
}

const SYSTEM_PROP_SET = new Set<string>([
  "full_width",
  "icon",
  "cover",
  "description",
  "completed_dates",
  "source_format",
]);

export function isInternalPropKey(key: string): boolean {
  const k = key.trim();
  return !k || k.startsWith("_") || SYSTEM_PROP_SET.has(k);
}

export function isTrashedNode(node: TrackrNode): boolean {
  const t = node.props?._trashed;
  return t === true || t === "true" || t === "1";
}

export function isTemplateNode(node: TrackrNode): boolean {
  const t = node.props?._page_template;
  return t === true || t === "true" || t === "1";
}

export function isCollectionPage(node: TrackrNode): boolean {
  return (node.view_mode || "").trim() === "collection";
}

export function isCollectionRow(node: TrackrNode): boolean {
  const tag = node.props?._collection;
  return typeof tag === "string" && tag.trim().length > 0;
}

export function isCollectionBlock(block: PageBlock): boolean {
  const k = (block.kind || "").toLowerCase();
  return k === "collection" || k === "table" || k === "base" || k === "database";
}

export function parseFlatDcf(text: string): Record<string, string> {
  if (!text) return {};
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("//")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const rawVal = line.slice(eq + 1).trim();
    if (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) {
      let decoded = "";
      for (let i = 1; i < rawVal.length - 1; i++) {
        const ch = rawVal[i];
        if (ch === "\\" && i + 1 < rawVal.length - 1) {
          const next = rawVal[++i];
          if (next === "n") decoded += "\n";
          else if (next === "t") decoded += "\t";
          else decoded += next;
        } else {
          decoded += ch;
        }
      }
      out[key] = decoded;
    } else {
      out[key] = rawVal;
    }
  }
  return out;
}

export function parseCollectionFields(cfg: Record<string, string>): CollectionFieldSpec[] {
  if (!cfg.fields_json) return [];
  try {
    const parsed = JSON.parse(cfg.fields_json) as CollectionFieldSpec[];
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (f) => f && typeof f.name === "string" && f.name.trim().length > 0 && !isInternalPropKey(f.name),
      );
    }
  } catch {
    // ignore malformed json
  }
  return [];
}

export function parseCheckboxValue(val: PropValue | undefined): boolean {
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val !== 0;
  if (typeof val === "string") {
    const s = val.trim().toLowerCase();
    return s === "true" || s === "1" || s === "yes" || s === "on" || s === "done";
  }
  return false;
}

export function todayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function formatRelativeDate(iso: string): string {
  if (!iso) return "";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso.slice(0, 10);
  const diff = Math.max(0, Date.now() - ms);
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return iso.slice(0, 10);
}

export function pillColorsForValue(
  raw: string,
  mode: "dark" | "light",
): { bg: string; fg: string; border: string } {
  const s = (raw || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const isLight = mode === "light";

  if (["done", "complete", "completed", "shipped", "approved", "active", "success", "published", "low", "resolved"].includes(s)) {
    return isLight
      ? { bg: "rgba(5, 150, 105, 0.12)", fg: "#047857", border: "rgba(5, 150, 105, 0.28)" }
      : { bg: "rgba(52, 211, 153, 0.14)", fg: "#6ee7b7", border: "rgba(52, 211, 153, 0.30)" };
  }
  if (["in_progress", "doing", "working", "review", "in_review", "testing", "open", "next"].includes(s)) {
    return isLight
      ? { bg: "rgba(37, 99, 235, 0.10)", fg: "#1d4ed8", border: "rgba(37, 99, 235, 0.26)" }
      : { bg: "rgba(96, 165, 250, 0.15)", fg: "#93c5fd", border: "rgba(96, 165, 250, 0.32)" };
  }
  if (["medium", "waiting", "paused", "on_hold", "hold", "warning", "soon"].includes(s)) {
    return isLight
      ? { bg: "rgba(217, 119, 6, 0.12)", fg: "#b45309", border: "rgba(217, 119, 6, 0.28)" }
      : { bg: "rgba(251, 191, 36, 0.14)", fg: "#fcd34d", border: "rgba(251, 191, 36, 0.30)" };
  }
  if (["high", "urgent", "critical", "blocked", "bug", "error", "failed", "cancelled", "canceled", "overdue"].includes(s)) {
    return isLight
      ? { bg: "rgba(220, 38, 38, 0.10)", fg: "#b91c1c", border: "rgba(220, 38, 38, 0.26)" }
      : { bg: "rgba(248, 113, 113, 0.15)", fg: "#fca5a5", border: "rgba(248, 113, 113, 0.32)" };
  }
  if (["idea", "design", "research", "epic", "feature"].includes(s)) {
    return isLight
      ? { bg: "rgba(124, 58, 237, 0.10)", fg: "#6d28d9", border: "rgba(124, 58, 237, 0.26)" }
      : { bg: "rgba(192, 132, 252, 0.15)", fg: "#d8b4fe", border: "rgba(192, 132, 252, 0.30)" };
  }
  return isLight
    ? { bg: "rgba(15, 23, 42, 0.06)", fg: "#334155", border: "rgba(15, 23, 42, 0.14)" }
    : { bg: "rgba(255, 255, 255, 0.07)", fg: "#cbd5e1", border: "rgba(255, 255, 255, 0.14)" };
}
