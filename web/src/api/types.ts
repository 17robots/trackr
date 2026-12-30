// Wire and domain types shared by the client and every helper module.

export interface Workspace {
  id: number;
  slug: string;
  name: string;
  settings_dcf?: string;
  created_at: string;
}


export interface BackupInfo {
  filename: string;
  path: string;
  size_bytes: number;
  created_at: string;
}

export interface RelaySyncStatus {
  enabled: boolean;
  relay_url: string;
  vault_uid: string;
  device_id: number;
  pulled_seq: number;
  pending: number;
  last_ok: number;
  last_error: string;
}

export interface RelayConnectInput {
  relay_url: string;
  email: string;
  password: string;
  passphrase: string;
  mode: "create" | "join";
  vault_uid?: string;
  device_name?: string;
  register?: boolean;
}

export interface RelayVaultOption {
  uid: string;
  name: string;
  unlocked: boolean;
  bytes_used: number;
  created_at: string;
}

export interface RelayDeviceInfo {
  device_id: number;
  name: string;
  revoked: boolean;
  created_at: string;
  last_seen: string;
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

/** Splits an optional `/` namespaced model name (`work/task` -> `{ namespace: "work", shortName: "task" }`). */
export function splitModelName(name: string): { namespace: string; shortName: string } {
  const idx = name.lastIndexOf("/");
  if (idx <= 0 || idx === name.length - 1) return { namespace: "", shortName: name };
  return { namespace: name.slice(0, idx), shortName: name.slice(idx + 1) };
}

/** Validates plain (`task`) or namespaced (`work/task`) model names, matching core `validate_model_name`. */
export function isValidModelName(raw: string): boolean {
  if (!raw || raw.trim() !== raw) return false;
  if (raw.startsWith("/") || raw.endsWith("/")) return false;
  const parts = raw.split("/");
  for (const seg of parts) {
    if (!seg || seg.trim() !== seg || seg === "." || seg === "..") return false;
    for (let i = 0; i < seg.length; i++) {
      const code = seg.charCodeAt(i);
      if (code < 32 || code === 127) return false;
    }
  }
  return true;
}

/** Formats a model name cleanly for plain-text contexts (`work / task` or `task`). */
export function formatModelDisplayName(name: string): string {
  const { namespace, shortName } = splitModelName(name);
  return namespace ? `${namespace} / ${shortName}` : shortName;
}

/**
 * Lexically resolve models visible to `scopeNodeId` by walking up its `parent_id` chain
 * to workspace-global models (`scope_node_id == null`). Innermost scope wins on same name.
 */
export function resolveModelsForScope(
  allModels: readonly Model[],
  scopeNodeId: number | null,
  nodesById: Map<number, TrackrNode>,
): Model[] {
  const chain: (number | null)[] = [];
  const visited = new Set<number>();
  let cur = scopeNodeId;
  let hops = 0;
  while (cur !== null && !visited.has(cur) && hops < 64) {
    visited.add(cur);
    chain.push(cur);
    cur = nodesById.get(cur)?.parent_id ?? null;
    hops += 1;
  }
  chain.push(null);

  const chosen = new Map<string, Model>();
  for (const sid of chain) {
    for (const m of allModels) {
      const mScope = m.scope_node_id ?? null;
      if (mScope === sid && !chosen.has(m.name)) {
        chosen.set(m.name, m);
      }
    }
  }
  return Array.from(chosen.values()).sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
  );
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
  /** Every node is a page. */
  kind: "page";
  title: string;
  body_md: string;
  /** True when the server omitted body_md to keep cold-boot payload & RAM small; fetched on open. */
  body_omitted?: boolean;
  view_mode: string;
  updated_at: string;
  models: string[];
  props: Record<string, PropValue>;
}

export interface PresenceViewer {
  client_id: string;
  name: string;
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
  /** Distinct node IDs that have ≥1 attachment (optional; enables skipping empty attachment GETs). */
  attachment_node_ids?: number[];
  /** Hash of workspace metadata (workspaces + models) for safe Delta-on-Boot validation. */
  meta_sig?: string;
}

export interface PageBlock {
  id: number;
  workspace_id: number;
  container_id: number;
  kind: string;
  config_dcf: string;
}

export interface VaultConnection {
  label: string;
  url: string;
}

export type BaseViewStyle =
  | "table"
  | "cards"
  | "board"
  | "list"
  | "split"
  | "feed"
  | "calendar"
  | "timeline"
  | "chronicle"
  | "atlas"
  | "matrix"
  | "tree"
  | "graph"
  | "heatmap"
  | "lightbox"
  | "chart"
  | "tracker";

export type ChartKind = "bar" | "hbar" | "line" | "donut";
export type ChartMetric = "count" | "sum" | "avg" | "min" | "max";
export type ChartStackMode = "stacked" | "grouped";
export type TimelineZoom = "week" | "month" | "quarter";
export type CalendarSpan = "month" | "week" | "day";
export type DateGroupBucket = "day" | "week" | "month";
export type ChronicleOrientation = "horizontal" | "vertical";
export type ChronicleScale = "proportional" | "even";
export type MatrixMode = "cards" | "pivot";
export type GraphLayoutMode = "force" | "hierarchy";

export type CollectionLabelCondition =
  | "always"
  | "all_match"
  | "any_match"
  | "none_match"
  | "count_eq"
  | "count_lt"
  | "count_gte"
  | "sum_lt"
  | "sum_gte";

export interface CollectionLabelSpec {
  id: string;
  text: string;
  color: ViewHighlightColor;
  condition: CollectionLabelCondition;
  /** Property name for *_match and sum_* conditions. */
  field?: string;
  /** Filter op for *_match conditions. */
  op?: BaseFilterOp;
  /** Filter value or numeric threshold. */
  value?: string;
}

/** A filter row's op (core/filters.dyn and web/src/filterEval.ts read them the same). */
export type BaseFilterOp =
  | "is"
  | "is_not"
  | "is_any_of"
  | "is_none_of"
  | "contains"
  | "gt"
  | "lt"
  | "is_today"
  | "is_overdue"
  | "is_today_or_overdue"
  | "this_week"
  | "this_month"
  | "last_week"
  | "last_month"
  | "is_empty"
  | "is_not_empty"
  | "ago_more"
  | "within_last"
  | "within_next"
  | "unchanged_for"
  | "before"
  | "after";

export interface BaseFilter {
  id: string;
  field: string;
  op: BaseFilterOp;
  value: string;
  join?: "and" | "or";
  pinned?: boolean;
  disabled?: boolean;
}

export type ColumnSummaryAgg =
  | "none"
  | "count"
  | "filled"
  | "empty"
  | "pct_filled"
  | "unique"
  | "sum"
  | "avg"
  | "min"
  | "max"
  | "checked"
  | "pct_checked";

export interface BaseSortRule {
  field: string;
  dir: "asc" | "desc";
}

export type ViewHighlightColor = "red" | "amber" | "green" | "blue" | "purple" | "gray";

export interface ViewHighlightRule {
  id: string;
  field: string;
  op: BaseFilterOp;
  value: string;
  color: ViewHighlightColor;
}

export interface SavedBaseView {
  id: string;
  name: string;
  type: BaseViewStyle;
  filters: BaseFilter[];
  filterScript?: string;
  sortField: string;
  sortDir: "asc" | "desc";
  sorts?: BaseSortRule[];
  hiddenCols?: string[];
  colOrder?: string[];
  colWidths?: Record<string, number>;
  colSummaries?: Record<string, ColumnSummaryAgg>;
  manualOrder?: number[];
  groupBy?: string;
  /** When grouping by a date field, bucket by day, week, or month. */
  groupByDateBucket?: DateGroupBucket;
  /** Board view: optional horizontal swimlane grouping field. */
  boardSwimlaneBy?: string;
  /** Board view: per-column WIP limits (column value -> max card count). */
  boardWipLimits?: Record<string, number>;
  /** Table view: optional sub-item hierarchy field ("_parent" for parent_id or a relation field name). */
  tableSubItemField?: string;
  /** Table view: wrap long cell text across multiple lines instead of truncating. */
  tableWrapCells?: boolean;
  /** Timeline view: optional relation field name for finish-to-start dependency arrows. */
  timelineDependencyField?: string;
  /** Timeline view: auto-shift downstream dependent bars when dragging a blocker later. */
  timelineAutoShiftDeps?: boolean;
  cardSize?: "md" | "lg";
  showExcerpt?: boolean;
  /** Max items to render before showing a "Show more" button (0 or omitted = show all). */
  pageLimit?: number;
  dateField?: string;
  startDateField?: string;
  endDateField?: string;
  /** Calendar view: persisted Month / Week / Day mode. */
  calendarSpan?: CalendarSpan;
  /** Calendar view: event color-coding mode ("auto" uses source collection when merged). */
  calendarColorBy?: "auto" | "collection" | "status";
  /** Calendar view: bottom summary footer column & aggregation (e.g. sum Hours for the week). */
  calendarSummaryCol?: string;
  calendarSummaryAgg?: ColumnSummaryAgg;
  timelineZoom?: TimelineZoom;
  chronicleOrientation?: ChronicleOrientation;
  chronicleScale?: ChronicleScale;
  chronicleDateField?: string;
  chronicleLabelField?: string;
  chronicleEraField?: string;
  chronicleSummaryField?: string;
  chartKind?: ChartKind;
  chartGroupBy?: string;
  chartSplitBy?: string;
  chartStackMode?: ChartStackMode;
  chartMetric?: ChartMetric;
  chartValueField?: string;
  /** Feed view: expand full Markdown bodies by default. */
  feedShowFull?: boolean;
  /** Atlas pin map settings. */
  atlasMapUrl?: string;
  atlasXField?: string;
  atlasYField?: string;
  atlasColorField?: string;
  /** Optional field controlling pin Level of Detail (tier name like Major/Mid/Detail or numeric min zoom). */
  atlasLodField?: string;
  /** When false, show all pins regardless of zoom level. Defaults to true. */
  atlasLodEnabled?: boolean;
  /** Matrix 2D cross-tab settings. */
  matrixRowField?: string;
  matrixColField?: string;
  matrixMode?: MatrixMode;
  matrixMetric?: ChartMetric;
  matrixValueField?: string;
  /** Tree outline settings (empty = page parent_id). */
  treeParentField?: string;
  /** Collection-scoped Relation Graph settings. */
  graphLayout?: GraphLayoutMode;
  graphEdgeField?: string;
  graphColorField?: string;
  /** Year Heatmap settings. */
  heatmapDateField?: string;
  heatmapMetric?: "count" | "sum";
  heatmapValueField?: string;
  /** Gallery / Lightbox strip settings. */
  lightboxImageField?: string;
  /** Per-view conditional row/card highlight rules (first match wins). */
  highlightRules?: ViewHighlightRule[];
  /** When true, hides/locks view configuration controls (filters, sorts, columns, grouping) against accidental edits. */
  locked?: boolean;
}

export function effectiveSortsOf(v: SavedBaseView): BaseSortRule[] {
  if (Array.isArray(v.sorts) && v.sorts.length > 0) {
    return v.sorts.map((s) => ({
      field: s.field || "title",
      dir: s.dir === "desc" ? "desc" : "asc",
    }));
  }
  if (v.sortField === "manual") return [];
  return [{ field: v.sortField || "title", dir: v.sortDir === "desc" ? "desc" : "asc" }];
}


export function isTrashedNode(node: TrackrNode): boolean {
  const t = node.props?._trashed;
  return t === true || t === "true" || t === "1";
}

/** Whether a standalone page or collection is tucked away in the Sidebar's Hidden drawer. */
export function isSidebarHidden(node: { props?: Record<string, PropValue> } | null | undefined): boolean {
  const h = node?.props?._sidebar_hidden;
  return h === true || h === "true" || h === "1";
}

/**
 * Whether a collection is a private column backing list scoped under its host
 * collection/page (kept out of the sidebar tree, global Hidden drawer, and parent rows).
 */
export function isBackingList(node: { props?: Record<string, PropValue> } | null | undefined): boolean {
  const b = node?.props?._backing_list;
  return b === true || b === "true" || b === "1";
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

/** A file a step stored (generate_report): an attachment, served at `url`. */
export interface AutomationRunFile {
  id: number;
  url: string;
  filename: string;
  mime: string;
  size: number;
}

export interface AutomationRunStep {
  kind: string;
  ok: boolean;
  message: string;
  file?: AutomationRunFile;
  /** The pages the step touched. */
  items?: number[];
}

/** One recorded automation run (server-side history). */
export interface AutomationRun {
  id: number;
  automation_id: number;
  automation_name: string;
  trigger: string;
  /** capped: it ran, but a step left out pages past its limit. */
  status: "ok" | "error" | "capped";
  item_id: number | null;
  started_at: string;
  finished_at: string;
  summary: string;
  steps: AutomationRunStep[];
}

export interface SecretInfo {
  name: string;
  updated_at: string;
}

export type ConnectionProvider =
  | "outlook"
  | "google"
  | "github"
  | "slack"
  | "ollama"
  | "anthropic"
  | "openai"
  | "gemini"
  | "custom";
export type ConnectionAuthKind = "oauth2" | "bearer" | "api_key" | "none";

export interface ConnectionInfo {
  id: number;
  name: string;
  provider: ConnectionProvider | string;
  auth_kind: ConnectionAuthKind | string;
  client_id: string;
  authorize_url: string;
  token_url: string;
  scopes: string;
  account_label: string;
  status: "connected" | "disconnected" | "error" | string;
  last_error: string;
  has_client_secret: boolean;
  has_token: boolean;
  has_refresh_token: boolean;
  expires_at: number;
  updated_at: string;
}

export interface UpsertConnectionInput {
  provider: ConnectionProvider | string;
  auth_kind: ConnectionAuthKind | string;
  client_id?: string;
  client_secret?: string;
  authorize_url?: string;
  token_url?: string;
  scopes?: string;
  access_token?: string;
  refresh_token?: string;
  expires_at?: number;
  account_label?: string;
}

export interface ConnectionResourceItem {
  id: string;
  label: string;
}

export interface ConnectionResourceGroup {
  key: string;
  label: string;
  items: ConnectionResourceItem[];
}

export interface ConnectionResources {
  ok: boolean;
  provider?: string;
  connection?: string;
  connected?: boolean;
  account?: string;
  timezone?: string;
  synced_at?: string;
  groups: ConnectionResourceGroup[];
  error?: string;
}

export interface ConnectionInputDef {
  id: number;
  workspace_id: number;
  connection_name: string;
  container_id: number;
  name: string;
  event_kind: string;
  config: Record<string, unknown>;
  updated_at: string;
}

export interface SaveConnectionInputPayload {
  connection_name: string;
  container_id?: number;
  name: string;
  event_kind: string;
  config: Record<string, unknown>;
}

export interface TestConnectionInputResult {
  ok: boolean;
  url?: string;
  total_fetched?: number;
  samples?: Array<{ variables: Record<string, string> }>;
  error?: string;
}

export interface ConnectionOutputDef {
  id: number;
  workspace_id: number;
  connection_name: string;
  container_id: number;
  name: string;
  action_kind: string;
  config: Record<string, unknown>;
  updated_at: string;
}

export interface SaveConnectionOutputPayload {
  connection_name: string;
  container_id?: number;
  name: string;
  action_kind: string;
  config: Record<string, unknown>;
}

export interface TestConnectionOutputResult {
  ok: boolean;
  sent?: boolean;
  status?: number;
  method?: string;
  url?: string;
  body?: string;
  returns?: Record<string, string>;
  error?: string;
}

export type IntegrationPackTier = "official" | "community" | "custom";

export interface IntegrationPackAuth {
  kinds?: string[];
  default_kind?: ConnectionAuthKind | string;
  authorize_url?: string;
  token_url?: string;
  scopes?: string;
  header_name?: string;
  header_prefix?: string;
  headers?: Array<{ name: string; value: string }>;
}

export interface IntegrationPackAiConfig {
  protocol: "openai_compat" | "anthropic" | "gemini" | string;
  default_base_url?: string;
  default_model?: string;
  models?: string[];
}

export interface IntegrationStarterRecipe {
  id: string;
  name: string;
  description: string;
  category?: string;
  trigger: Record<string, unknown>;
  steps: Array<Record<string, unknown>>;
}

export interface IntegrationPackManifest {
  schema_version?: number;
  id: string;
  name: string;
  tier?: IntegrationPackTier | string;
  version?: string;
  author?: string;
  description?: string;
  category?: string;
  allowed_hosts: string[];
  allow_local_network?: boolean;
  native_provider?: string;
  ai?: IntegrationPackAiConfig;
  starter_recipes?: IntegrationStarterRecipe[];
  auth?: IntegrationPackAuth;
  resources?: Array<Record<string, unknown>>;
  inputs?: Array<Record<string, unknown>>;
  outputs?: Array<Record<string, unknown>>;
}

export interface AiProviderConnection {
  name: string;
  provider: string;
  status: string;
  protocol: string;
  base_url: string;
  default_model: string;
  allow_local: boolean;
  account_label: string;
}

export interface AiProvidersResponse {
  default_connection: string;
  connections: AiProviderConnection[];
  packs: IntegrationPackInfo[];
}

export interface AiChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AiCitation {
  id: number;
  title: string;
  snippet: string;
}

export interface AiCompleteInput {
  connection?: string;
  model?: string;
  system?: string;
  prompt: string;
  context?: string;
  mode?: "summarize" | "continue" | "improve" | "fix_grammar" | "tasks" | "explain" | "translate" | "";
  history?: AiChatMessage[];
  max_tokens?: number;
  temperature_pct?: number;
}

export interface AiAskVaultInput {
  connection?: string;
  model?: string;
  question: string;
  active_node_id?: number;
  max_sources?: number;
  history?: AiChatMessage[];
}

export interface AiResponse {
  ok: boolean;
  answer: string;
  text: string;
  model: string;
  connection: string;
  provider: string;
  error?: string;
  citations: AiCitation[];
}

export interface IntegrationPackInfo {
  id: string;
  name: string;
  tier: IntegrationPackTier | string;
  version: string;
  author: string;
  description: string;
  source_url: string;
  enabled: boolean;
  installed: boolean;
  updated_at: string;
  manifest: IntegrationPackManifest;
}

export interface CommunityRegistryEntry {
  id: string;
  name: string;
  version?: string;
  author?: string;
  description?: string;
  category?: string;
  manifest_url: string;
  repo_url?: string;
  allowed_hosts?: string[];
}

export interface CommunityRegistryResponse {
  ok: boolean;
  offline?: boolean;
  registry_url: string;
  entries: CommunityRegistryEntry[];
}

export type PublishMode = "single" | "site";
export type PublishTheme = "auto" | "dark" | "light";

export interface PageShareConfig {
  shared: boolean;
  token?: string;
  workspace_id?: number;
  node_id?: number;
  node_title?: string;
  mode?: PublishMode;
  slug?: string;
  site_title?: string;
  site_description?: string;
  custom_domain?: string;
  theme?: PublishTheme;
  accent_color?: string;
  custom_css?: string;
  show_nav?: boolean;
  show_toc?: boolean;
  show_graph?: boolean;
  show_backlinks?: boolean;
  show_search?: boolean;
  show_properties?: boolean;
  allow_indexing?: boolean;
  exclude_drafts?: boolean;
  excluded_node_ids_json?: string;
  has_password?: boolean;
  expires_at?: string;
  auto_update?: boolean;
  remote_host_url?: string;
  remote_site_slug?: string;
  has_remote_token?: boolean;
  last_synced_at?: string;
  created_at?: string;
  updated_at?: string;
}

export interface PageSharePatch {
  mode?: PublishMode;
  slug?: string;
  site_title?: string;
  site_description?: string;
  custom_domain?: string;
  theme?: PublishTheme;
  accent_color?: string;
  custom_css?: string;
  show_nav?: boolean;
  show_toc?: boolean;
  show_graph?: boolean;
  show_backlinks?: boolean;
  show_search?: boolean;
  show_properties?: boolean;
  allow_indexing?: boolean;
  exclude_drafts?: boolean;
  excluded_node_ids?: number[];
  password?: string;
  clear_password?: boolean;
  expires_at?: string;
  auto_update?: boolean;
  remote_host_url?: string;
  remote_site_slug?: string;
  remote_api_token?: string;
  clear_remote_api_token?: boolean;
}

export interface PublishPushResult {
  ok: boolean;
  pushed: number;
  skipped: number;
  removed: number;
  blobs_uploaded: number;
  total_pages: number;
  synced_at: string;
  remote_url: string;
}

