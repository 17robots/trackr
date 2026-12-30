// Domain, API, and connection types for Trackr Mobile.

import { encodeFlatDcf, parseFlatDcf, quoteDcfString } from "../../packages/shared/flatDcf";
export { encodeFlatDcf, parseFlatDcf, quoteDcfString };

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

export interface PublicAuthProvider {
  id: string;
  label?: string;
  name?: string;
  kind?: string;
  allow_linking?: boolean;
}

export interface PresenceViewer {
  client_id: string;
  name: string;
}

export interface SecretInfo {
  name: string;
  updated_at: string;
}

export interface SyncDeviceInfo {
  device: number;
  name: string;
  created_at?: string;
  last_seen?: string;
  revoked?: boolean;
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
  email_enabled?: boolean;
  auth_providers?: PublicAuthProvider[];
  user?: ServerUser | null;
  vaults?: ServerVault[];
  workspaces?: Workspace[];
  auth?: string;
  authRequired?: boolean;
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
  allowCleartextFallback?: boolean;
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
  meta_sig?: string;
  attachment_node_ids?: number[];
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

export type MoveTo =
  | { collection_block: number }
  | { page: number; tile?: boolean; after_block?: number; at_offset?: number };

export interface PageBeforeMove {
  id: number;
  parent_id: number | null;
  models: string[];
  props: Record<string, PropValue>;
}

export interface MovedPages {
  pages: PageBeforeMove[];
  steps: TrashStep[];
  made: PageBlock[];
  nodes: TrackrNode[];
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

export type TagColor =
  | "gray"
  | "brown"
  | "orange"
  | "yellow"
  | "green"
  | "blue"
  | "purple"
  | "pink"
  | "red";

export type RollupAgg =
  | "count"
  | "sum"
  | "avg"
  | "min"
  | "max"
  | "percent_done"
  | "show_original"
  | "show_unique"
  | "count_empty"
  | "percent_checked"
  | "earliest_date"
  | "latest_date";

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
  | "phone"
  | "relation"
  | "formula"
  | "rollup";

export interface CollectionFieldSpec {
  name: string;
  type: CollectionFieldType;
  choices?: string[];
  choiceColors?: Record<string, TagColor>;
  sourceCollectionId?: number;
  relationTarget?: string;
  twoWay?: boolean;
  reverseField?: string;
  reverseBlockId?: number;
  currencySymbol?: string;
  defaultValue?: string;
  formulaExpr?: string;
  rollupRelation?: string;
  rollupProp?: string;
  rollupAgg?: RollupAgg;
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

// Active workspace's Templates folder (`templates_node_id` in settings_dcf) and
// the O(1) set of descendant node IDs that count as templates.
let activeTemplatesFolderId: number | null = null;
let activeTemplateDescendantIds = new Set<number>();
let activeTemplateGroupPathById = new Map<number, string>();

export function setActiveTemplatesFolder(
  folderId: number | null,
  nodes: readonly TrackrNode[],
): void {
  activeTemplatesFolderId = folderId && folderId > 0 ? folderId : null;
  const nextIds = new Set<number>();
  const nextPaths = new Map<number, string>();
  if (activeTemplatesFolderId !== null) {
    const byId = new Map<number, TrackrNode>();
    for (let i = 0; i < nodes.length; i++) byId.set(nodes[i].id, nodes[i]);
    const root = byId.get(activeTemplatesFolderId);
    if (root && !isTrashedNode(root)) {
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (n.id === activeTemplatesFolderId || isTrashedNode(n)) continue;
        let cur = n.parent_id;
        let hops = 0;
        const segments: string[] = [];
        let underTemplates = false;
        while (cur !== null && hops < 64) {
          if (cur === activeTemplatesFolderId) {
            underTemplates = true;
            break;
          }
          const p = byId.get(cur);
          if (!p || isTrashedNode(p)) break;
          segments.push((p.title || "").trim() || "Untitled");
          cur = p.parent_id;
          hops += 1;
        }
        if (underTemplates) {
          nextIds.add(n.id);
          if (segments.length > 0) {
            segments.reverse();
            nextPaths.set(n.id, segments.join(" / "));
          }
        }
      }
    }
  }
  activeTemplateDescendantIds = nextIds;
  activeTemplateGroupPathById = nextPaths;
}

export function getActiveTemplatesFolderId(): number | null {
  return activeTemplatesFolderId;
}

export function isTemplatesFolderNode(node: TrackrNode | number | null | undefined): boolean {
  if (activeTemplatesFolderId === null || node == null) return false;
  const id = typeof node === "number" ? node : node.id;
  return id === activeTemplatesFolderId;
}

export function isTemplateDescendantId(nodeId: number | null | undefined): boolean {
  if (nodeId == null) return false;
  return activeTemplateDescendantIds.has(nodeId);
}

export function isLegacyTemplateNode(node: TrackrNode): boolean {
  const t = node.props?._page_template;
  return t === true || t === "true" || t === "1";
}

export function templateGroupPathOf(nodeId: number): string {
  return activeTemplateGroupPathById.get(nodeId) ?? "";
}

export function formatTemplateNodeDisplayName(node: TrackrNode): string {
  const groupPath = templateGroupPathOf(node.id);
  const title = (node.title || "").trim() || "Untitled Template";
  return groupPath ? `${groupPath} / ${title}` : title;
}

export const TEMPLATE_MARKER_PROPS = [
  "_page_template",
  "_template_collection",
  "_collection",
  "_trashed",
  "_trashed_at",
] as const;

export function isTemplateNode(node: TrackrNode): boolean {
  return activeTemplateDescendantIds.has(node.id) || isLegacyTemplateNode(node);
}

/**
 * Parses `default_page_template` from workspace `settings_dcf` (supporting web's canonical
 * `node_<id>` format as well as plain numeric IDs) and optionally verifies the target node
 * exists, is not trashed, and is still a template node.
 */
export function parseDefaultPageTemplateNodeId(
  settingsDcf: string | undefined,
  nodes?: readonly TrackrNode[],
): number | null {
  const raw = (parseFlatDcf(settingsDcf || "").default_page_template ?? "").trim();
  if (!raw) return null;
  let parsedId = NaN;
  if (raw.startsWith("node_")) {
    parsedId = Number(raw.slice(5).trim());
  } else if (/^\d+$/.test(raw)) {
    parsedId = Number(raw);
  }
  if (!Number.isInteger(parsedId) || parsedId <= 0) return null;
  if (nodes) {
    const hit = nodes.find((n) => n.id === parsedId);
    if (!hit || isTrashedNode(hit) || !isTemplateNode(hit)) return null;
  }
  return parsedId;
}

/**
 * Returns the workspace default template node ID when a new page creation should auto-apply it,
 * or `null` when creating inside the `Templates` folder, under a template, with an explicit
 * template/collection/model/non-text view, or with explicit body content.
 */
export function resolveAutoDefaultTemplateId(
  input: NewPageInput,
  defaultTemplateNodeId: number | null,
  nodes: readonly TrackrNode[],
): number | null {
  if (!defaultTemplateNodeId || defaultTemplateNodeId <= 0) return null;
  if (input.template !== undefined) return null;
  if (input.collection_block !== undefined) return null;
  if (input.table !== undefined) return null;
  if (Array.isArray(input.models) && input.models.length > 0) return null;
  const vm = (input.view_mode || "").trim();
  if (vm && vm !== "text" && vm !== "document") return null;
  if (typeof input.body_md === "string" && input.body_md.trim().length > 0) return null;
  if (input.parent_id != null) {
    if (isTemplatesFolderNode(input.parent_id) || isTemplateDescendantId(input.parent_id)) {
      return null;
    }
    const parent = nodes.find((n) => n.id === input.parent_id);
    if (parent && isTemplateNode(parent)) return null;
  }
  const tplNode = nodes.find((n) => n.id === defaultTemplateNodeId);
  if (!tplNode || isTrashedNode(tplNode) || !isTemplateNode(tplNode)) return null;
  return defaultTemplateNodeId;
}

/**
 * Selectable templates in the workspace: pages inside the `Templates` folder
 * (plus any unmigrated legacy `_page_template` pages), skipping empty grouping
 * folders that only exist to organize child templates.
 */
export function listSelectableTemplates(
  nodes: readonly TrackrNode[],
  allBlocks?: readonly { container_id: number }[],
): TrackrNode[] {
  const liveTemplates = nodes.filter((n) => isTemplateNode(n) && !isTrashedNode(n));
  const parentHasChildren = new Set<number>();
  for (const n of liveTemplates) {
    if (n.parent_id !== null) parentHasChildren.add(n.parent_id);
  }
  const hasBlocks = new Set<number>();
  if (allBlocks) {
    for (const b of allBlocks) hasBlocks.add(b.container_id);
  }
  return liveTemplates
    .filter((n) => {
      if (
        parentHasChildren.has(n.id) &&
        !(n.body_md || "").trim() &&
        (n.models?.length ?? 0) === 0 &&
        !hasBlocks.has(n.id)
      ) {
        return false;
      }
      return true;
    })
    .sort((a, b) =>
      formatTemplateNodeDisplayName(a).localeCompare(formatTemplateNodeDisplayName(b), undefined, {
        sensitivity: "base",
      }),
    );
}

export function isSidebarHidden(node: TrackrNode): boolean {
  const h = node.props?._sidebar_hidden;
  return h === true || h === "true" || h === "1";
}

export function isBackingList(node: TrackrNode): boolean {
  const b = node.props?._backing_list;
  return b === true || b === "true" || b === "1";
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

export function isVisiblePageBlock(block: PageBlock): boolean {
  const k = (block.kind || "").toLowerCase();
  return (
    k === "button" ||
    k === "page" ||
    k === "metric" ||
    k === "query" ||
    k === "tasks" ||
    k === "form" ||
    isCollectionBlock(block)
  );
}

export function isPageTile(block: { kind: string } | null | undefined): boolean {
  return (block?.kind || "").toLowerCase() === "page";
}

export function pageTileTargetId(cfg: Record<string, string>): number {
  const id = Number(cfg.node_id || 0);
  return Number.isFinite(id) && id > 0 ? id : 0;
}

export function pageTileDisplay(cfg: Record<string, string>): "link" | "card" | "seamless" {
  if (cfg.display === "seamless") return "seamless";
  if (cfg.display === "card") return "card";
  return "link";
}

export type TileDisplaySetting = "" | "card" | "seamless";

export function withTileDisplay(b: PageBlock, display: TileDisplaySetting): Record<string, string> {
  const cfg = parseFlatDcf(b.config_dcf);
  cfg.display = display;
  return cfg;
}

export function parseCsvIds(raw: string | undefined): number[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0);
}

export function parseCsvStrings(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function parseRelationIds(val: PropValue | undefined): number[] {
  if (typeof val === "number") return Number.isFinite(val) && val > 0 ? [val] : [];
  if (typeof val !== "string" || !val.trim()) return [];
  const trimmed = val.trim();
  const matches = trimmed.match(/\d+/g);
  if (!matches) return [];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const m of matches) {
    const n = Number(m);
    if (Number.isFinite(n) && n > 0 && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

export function descendantsOfPage(nodes: readonly TrackrNode[], rootId: number): TrackrNode[] {
  const childrenByParent = new Map<number, TrackrNode[]>();
  for (const n of nodes) {
    if (n.parent_id === null) continue;
    const arr = childrenByParent.get(n.parent_id);
    if (arr) arr.push(n);
    else childrenByParent.set(n.parent_id, [n]);
  }
  const out: TrackrNode[] = [];
  const visited = new Set<number>([rootId]);
  const stack: number[] = [rootId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    const kids = childrenByParent.get(cur);
    if (!kids) continue;
    for (const k of kids) {
      if (visited.has(k.id)) continue;
      visited.add(k.id);
      out.push(k);
      stack.push(k.id);
    }
  }
  return out;
}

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
  id?: string;
  field: string;
  op: BaseFilterOp;
  value: string;
  join?: "and" | "or";
  pinned?: boolean;
  disabled?: boolean;
}

export interface BaseSortRule {
  field: string;
  dir: "asc" | "desc";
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
  | "tracker"
  | "chart";

export type ChartKind = "bar" | "hbar" | "line" | "donut";
export type ChartMetric = "count" | "sum" | "avg" | "min" | "max";
export type TimelineZoom = "week" | "month" | "quarter";
export type PageView = "text" | "canvas" | "collection";

export interface SavedBaseView {
  id: string;
  name: string;
  type: BaseViewStyle | string;
  filters?: BaseFilter[];
  filterScript?: string;
  sortField?: string;
  sortDir?: "asc" | "desc";
  sorts?: BaseSortRule[];
  groupBy?: string;
  tableSubItemField?: string;
  tableWrapCells?: boolean;
  boardSwimlaneBy?: string;
  boardWipLimits?: Record<string, number>;
  locked?: boolean;
  dependsOnField?: string;
  /** Canonical desktop/web key for date grouping bucket. */
  groupByDateBucket?: "day" | "week" | "month";
  /** Legacy mobile key — read as fallback only; always write groupByDateBucket. */
  groupByGranularity?: "day" | "week" | "month";
  colSummaries?: Record<string, string>;
  highlightRules?: {
    id: string;
    field: string;
    op: BaseFilterOp;
    value: string;
    color: "red" | "amber" | "green" | "blue" | "purple" | "gray";
  }[];
  dateField?: string;
  calendarSpan?: "month" | "week" | "day";
  calendarSummaryCol?: string;
  calendarSummaryAgg?: "sum" | "avg" | "count" | "min" | "max";
  startDateField?: string;
  endDateField?: string;
  timelineZoom?: TimelineZoom;
  chronicleDateField?: string;
  chronicleLabelField?: string;
  chronicleEraField?: string;
  chronicleSummaryField?: string;
  chronicleOrientation?: "horizontal" | "vertical";
  chronicleScale?: "proportional" | "even";
  chartKind?: ChartKind;
  chartGroupBy?: string;
  chartSplitBy?: string;
  chartStackMode?: "stacked" | "grouped";
  chartMetric?: ChartMetric;
  chartValueField?: string;
  cardSize?: "md" | "lg";
  showExcerpt?: boolean;
  feedShowFull?: boolean;
  atlasMapUrl?: string;
  atlasXField?: string;
  atlasYField?: string;
  atlasColorField?: string;
  atlasLodField?: string;
  atlasLodEnabled?: boolean;
  matrixRowField?: string;
  matrixColField?: string;
  matrixMode?: "cards" | "pivot";
  matrixMetric?: ChartMetric;
  matrixValueField?: string;
  treeParentField?: string;
  graphLayout?: "force" | "hierarchy";
  graphEdgeField?: string;
  graphColorField?: string;
  heatmapDateField?: string;
  heatmapMetric?: "count" | "sum";
  heatmapValueField?: string;
  lightboxImageField?: string;
  hiddenCols?: string[];
  colOrder?: string[];
  colWidths?: Record<string, number>;
  pageLimit?: number;
}

export function pageViewOf(node: { view_mode?: string } | null | undefined): PageView {
  const s = String(node?.view_mode ?? "").trim();
  if (s === "canvas" || s === "collection" || s === "text") return s;
  return "text";
}

export function isCanvasPage(node: { view_mode?: string } | null | undefined): boolean {
  return pageViewOf(node) === "canvas";
}

export interface PageRowPolicy {
  enabled: boolean;
  create: "editors" | "owners" | "automations";
  edit: "editors" | "owners" | "automations";
  ownerField: string;
  lockField: string;
  lockValues: string;
  lockScope: "non_owners" | "all";
}

export interface PageAutomationPolicy {
  enabled: boolean;
  run: "editors" | "owners" | "viewers" | "users";
  users: string[];
}

export interface PagePolicy {
  row: PageRowPolicy;
  automation: PageAutomationPolicy;
}

export function defaultPagePolicy(): PagePolicy {
  return {
    row: {
      enabled: false,
      create: "editors",
      edit: "editors",
      ownerField: "",
      lockField: "",
      lockValues: "",
      lockScope: "non_owners",
    },
    automation: {
      enabled: false,
      run: "editors",
      users: [],
    },
  };
}

export function parsePagePolicy(node: Pick<TrackrNode, "props"> | null | undefined): PagePolicy | null {
  const raw = node?.props?._perm_policy;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const doc = JSON.parse(raw) as {
      row?: Partial<PageRowPolicy>;
      automation?: Partial<PageAutomationPolicy>;
    };
    if (!doc || typeof doc !== "object") return null;
    const r = doc.row ?? {};
    const a = doc.automation ?? {};
    const normCol = (v: unknown): "editors" | "owners" | "automations" =>
      v === "owners" || v === "automations" ? v : "editors";
    const normRun = (v: unknown): "editors" | "owners" | "viewers" | "users" =>
      v === "owners" || v === "viewers" || v === "users" ? v : "editors";
    return {
      row: {
        enabled: Boolean(r.enabled),
        create: normCol(r.create),
        edit: normCol(r.edit),
        ownerField: typeof r.ownerField === "string" ? r.ownerField.trim() : "",
        lockField: typeof r.lockField === "string" ? r.lockField.trim() : "",
        lockValues: typeof r.lockValues === "string" ? r.lockValues.trim() : "",
        lockScope: r.lockScope === "all" ? "all" : "non_owners",
      },
      automation: {
        enabled: Boolean(a.enabled),
        run: normRun(a.run),
        users: Array.isArray(a.users)
          ? a.users.map((u) => String(u).trim()).filter(Boolean)
          : [],
      },
    };
  } catch {
    return null;
  }
}

export function encodePagePolicy(policy: PagePolicy): string {
  return JSON.stringify({
    row: {
      enabled: Boolean(policy.row.enabled),
      create: policy.row.create,
      edit: policy.row.edit,
      ownerField: policy.row.ownerField.trim(),
      lockField: policy.row.lockField.trim(),
      lockValues: policy.row.lockField.trim() ? policy.row.lockValues.trim() : "",
      lockScope: policy.row.lockScope === "all" ? "all" : "non_owners",
    },
    automation: {
      enabled: Boolean(policy.automation.enabled),
      run: policy.automation.run,
      users:
        policy.automation.run === "users"
          ? policy.automation.users.map((u) => u.trim()).filter(Boolean)
          : [],
    },
  });
}

export function resolvePagePolicy(
  pageId: number | null | undefined,
  allNodes?: readonly TrackrNode[],
  nodesById?: ReadonlyMap<number, TrackrNode>,
): { policy: PagePolicy | null; sourceNode: TrackrNode | null; isDirect: boolean } {
  if (!pageId) {
    return { policy: null, sourceNode: null, isDirect: false };
  }
  let byId = nodesById;
  if (!byId) {
    if (!allNodes || allNodes.length === 0) {
      return { policy: null, sourceNode: null, isDirect: false };
    }
    const built = new Map<number, TrackrNode>();
    for (const n of allNodes) built.set(n.id, n);
    byId = built;
  }
  let cur: number | null = pageId;
  for (let depth = 0; depth < 64 && cur; depth++) {
    const node = byId.get(cur);
    if (!node) break;
    const pol = parsePagePolicy(node);
    if (pol) {
      return { policy: pol, sourceNode: node, isDirect: node.id === pageId };
    }
    const next: number | null = node.parent_id;
    if (!next || next === cur) break;
    cur = next;
  }
  return { policy: null, sourceNode: null, isDirect: false };
}

export function effectiveDateGroupBucket(
  v: Pick<SavedBaseView, "groupByDateBucket" | "groupByGranularity"> | null | undefined,
): "day" | "week" | "month" | undefined {
  return v?.groupByDateBucket ?? v?.groupByGranularity;
}

export function canUserCreateRow(
  policy: PagePolicy | null,
  isVaultOwner: boolean,
): { allowed: boolean; reason?: string } {
  if (!policy || !policy.row.enabled) return { allowed: true };
  if (policy.row.create === "automations") {
    return { allowed: false, reason: "Only automations can create rows in this collection." };
  }
  if (policy.row.create === "owners" && !isVaultOwner) {
    return { allowed: false, reason: "Only vault owners can create rows in this collection." };
  }
  return { allowed: true };
}

export function canUserEditRow(
  policy: PagePolicy | null,
  node: TrackrNode | null | undefined,
  opts: { isVaultOwner: boolean; username: string },
): { allowed: boolean; reason?: string } {
  if (!policy || !policy.row.enabled || !node) return { allowed: true };
  if (policy.row.edit === "automations") {
    return { allowed: false, reason: "Rows here can only be modified by automations." };
  }
  if (policy.row.edit === "owners" && !opts.isVaultOwner) {
    return { allowed: false, reason: "Only vault owners can edit rows here." };
  }
  // Lock field check
  const lockField = policy.row.lockField.trim();
  const lockVals = policy.row.lockValues
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (lockField && lockVals.length > 0) {
    const curVal = String(node.props?.[lockField] ?? "").trim().toLowerCase();
    if (curVal && lockVals.includes(curVal)) {
      if (policy.row.lockScope === "all" || !opts.isVaultOwner) {
        return {
          allowed: false,
          reason: `Locked because ${lockField} is "${String(node.props?.[lockField])}".`,
        };
      }
    }
  }
  // Owner field check
  const ownerField = policy.row.ownerField.trim();
  if (ownerField && !opts.isVaultOwner) {
    const rowOwner = String(node.props?.[ownerField] ?? "").trim().toLowerCase();
    const me = opts.username.trim().toLowerCase();
    if (rowOwner && (!me || rowOwner !== me)) {
      return {
        allowed: false,
        reason: `Only ${String(node.props?.[ownerField])} or vault owners can edit this row.`,
      };
    }
  }
  return { allowed: true };
}

export function canUserRunAutomation(
  policy: PagePolicy | null,
  automation: Automation,
  opts: { isVaultOwner: boolean; isViewer: boolean; username: string },
): { allowed: boolean; reason?: string } {
  const autoRun = automation.permissions?.run;
  const autoUsers = automation.permissions?.users ?? [];
  const effRun = autoRun || (policy?.automation.enabled ? policy.automation.run : "");
  const effUsers = autoRun ? autoUsers : (policy?.automation.users ?? []);
  if (!effRun) {
    if (opts.isViewer) return { allowed: false, reason: "View-only access cannot run automations." };
    return { allowed: true };
  }
  if (effRun === "viewers") return { allowed: true };
  if (effRun === "owners") {
    return opts.isVaultOwner
      ? { allowed: true }
      : { allowed: false, reason: "Only vault owners can run this automation." };
  }
  if (effRun === "users") {
    const me = opts.username.trim().toLowerCase();
    const match = opts.isVaultOwner || (me && effUsers.some((u) => u.trim().toLowerCase() === me));
    return match
      ? { allowed: true }
      : { allowed: false, reason: "You are not listed as an allowed runner for this automation." };
  }
  if (opts.isViewer) return { allowed: false, reason: "View-only access cannot run automations." };
  return { allowed: true };
}

export interface ReportSummary {
  id: number;
  containerId: number;
  name: string;
  kind: string;
}

export function parseReportBlock(block: PageBlock): ReportSummary | null {
  if (block.kind !== "report") return null;
  const cfg = parseFlatDcf(block.config_dcf);
  if (!cfg.report_json) return null;
  try {
    const p = JSON.parse(cfg.report_json) as { name?: string; kind?: string };
    return {
      id: block.id,
      containerId: block.container_id,
      name: p.name || cfg.title || "Untitled report",
      kind: p.kind || "pdf",
    };
  } catch {
    return null;
  }
}

export function parseSavedViews(cfg: Record<string, string>): SavedBaseView[] {
  if (cfg.views_json) {
    try {
      const parsed = JSON.parse(cfg.views_json) as SavedBaseView[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter((v) => v && typeof v.id === "string" && typeof v.name === "string");
      }
    } catch {
      // ignore malformed views_json
    }
  }
  return [];
}

export type AutomationInputType = "text" | "textarea" | "number" | "date" | "select";

export interface AutomationInput {
  id: string;
  label: string;
  type: AutomationInputType;
  choices?: string[];
  required?: boolean;
  default?: string;
}

export type ConnectionProvider = "outlook" | "google" | "github" | "slack" | "custom";
export type ConnectionAuthKind = "oauth2" | "bearer" | "api_key" | "none";

export interface ConnectionInfo {
  id?: number;
  name: string;
  provider: ConnectionProvider | string;
  auth_kind: ConnectionAuthKind | string;
  client_id: string;
  has_client_secret: boolean;
  authorize_url: string;
  token_url: string;
  scopes: string;
  has_token: boolean;
  has_refresh_token: boolean;
  expires_at: number;
  account_label: string;
  status?: "connected" | "disconnected" | "error" | string;
  last_error?: string;
  updated_at: string;
}

export interface UpsertConnectionInput {
  provider: ConnectionProvider | string;
  auth_kind: ConnectionAuthKind;
  client_id?: string;
  client_secret?: string;
  authorize_url?: string;
  token_url?: string;
  scopes?: string;
  access_token?: string;
  refresh_token?: string;
  account_label?: string;
}

export interface ConnectionResourceItem {
  id: string;
  label: string;
  meta?: string;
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

export interface AiCitation {
  id: number;
  title: string;
  snippet: string;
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

export interface AutomationTrigger {
  kind: string;
  filters?: BaseFilter[];
  secret?: string;
  pageContext?: boolean;
  connection?: string;
  inputId?: number;
  providerEvent?: string;
  pollInterval?: number;
  pollUrl?: string;
  itemsPath?: string;
  idField?: string;
  cursorPath?: string;
}

export interface Automation {
  id: number;
  containerId: number;
  name: string;
  description: string;
  enabled: boolean;
  trigger: AutomationTrigger;
  inputs: AutomationInput[];
  permissions?: { run?: string; users?: string[] };
  rawJson?: Record<string, unknown>;
}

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
  items?: number[];
}

export interface AutomationRun {
  id: number;
  automation_id: number;
  automation_name: string;
  trigger: string;
  status: "ok" | "error" | "capped";
  item_id: number | null;
  started_at: string;
  finished_at: string;
  summary: string;
  steps: AutomationRunStep[];
}

export function parseAutomationBlock(block: PageBlock): Automation | null {
  if (block.kind !== "automation") return null;
  const cfg = parseFlatDcf(block.config_dcf);
  if (!cfg.automation_json) return null;
  try {
    const p = JSON.parse(cfg.automation_json) as {
      version?: number;
      name?: string;
      description?: string;
      enabled?: boolean;
      trigger?: AutomationTrigger;
      inputs?: AutomationInput[];
    };
    if (p.version !== 2) return null;
      return {
        id: block.id,
        containerId: block.container_id,
        name: p.name || cfg.title || "Untitled automation",
        description: p.description || "",
        enabled: p.enabled !== false,
        trigger: p.trigger && typeof p.trigger.kind === "string" ? p.trigger : { kind: "manual" },
        inputs: Array.isArray(p.inputs) ? p.inputs : [],
        permissions:
          (p as { permissions?: { run?: string; users?: string[] } }).permissions,
        rawJson: p as Record<string, unknown>,
      };
  } catch {
    return null;
  }
}

export function monthStartIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  return `${y}-${m}-01`;
}

export function automationHasReportStep(a: Automation): boolean {
  const rawSteps = (a.rawJson as { steps?: { kind?: string }[] } | undefined)?.steps;
  if (!Array.isArray(rawSteps)) return false;
  return rawSteps.some((s) => s && s.kind === "generate_report");
}

export function automationNeedsInputs(a: Automation): boolean {
  const hasSecret = (a.trigger.kind === "form" || a.trigger.kind === "webhook") && Boolean(a.trigger.secret);
  const hasInputs =
    a.inputs.length > 0 &&
    (a.trigger.kind === "manual" || a.trigger.kind === "form" || a.trigger.kind === "webhook");
  return hasSecret || hasInputs;
}

export function automationInputDefaults(a: Automation): Record<string, string> {
  const today = todayIso();
  const monthStart = monthStartIso();
  const out: Record<string, string> = {};
  for (const inp of a.inputs) {
    let raw = inp.default ?? (inp.type === "select" ? inp.choices?.[0] ?? "" : "");
    raw = raw
      .replace(/\{\{\s*today\s*\}\}/gi, today)
      .replace(/\{\{\s*month_start\s*\}\}/gi, monthStart);
    out[inp.id] = raw;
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

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function todayIso(offsetDays = 0): string {
  const now = new Date();
  if (offsetDays !== 0) now.setDate(now.getDate() + offsetDays);
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

export function extractIsoDate(raw: PropValue | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const m = String(raw).trim().match(/(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

export function shiftIsoDate(iso: string, deltaDays: number): string {
  const m = (iso || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays);
  return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
}

export function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function slugifyHeading(text: string): string {
  return (text || "")
    .toLowerCase()
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, t, a) => (a || t).trim())
    .replace(/[*_~`]/g, "")
    .replace(/[^\p{L}\p{M}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

export function makeSnippet(text: string, idx: number, matchLen = 0): string {
  const start = Math.max(0, idx - 38);
  const end = Math.min(text.length, idx + matchLen + 56);
  const core = text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${core}${end < text.length ? "…" : ""}`;
}

export interface LineDiffEntry {
  kind: "same" | "add" | "del";
  text: string;
}

export function computeLineDiff(oldText: string, newText: string): LineDiffEntry[] {
  const a = oldText === "" ? [] : oldText.split(/\r?\n/);
  const b = newText === "" ? [] : newText.split(/\r?\n/);
  const m = a.length;
  const n = b.length;

  if (m * n > 350_000) {
    let start = 0;
    while (start < m && start < n && a[start] === b[start]) start += 1;
    let endA = m - 1;
    let endB = n - 1;
    while (endA >= start && endB >= start && a[endA] === b[endB]) {
      endA -= 1;
      endB -= 1;
    }
    const out: LineDiffEntry[] = [];
    for (let i = 0; i < start; i += 1) out.push({ kind: "same", text: a[i] });
    for (let i = start; i <= endA; i += 1) out.push({ kind: "del", text: a[i] });
    for (let i = start; i <= endB; i += 1) out.push({ kind: "add", text: b[i] });
    for (let i = endA + 1; i < m; i += 1) out.push({ kind: "same", text: a[i] });
    return out;
  }

  const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));
  for (let i = m - 1; i >= 0; i -= 1) {
    for (let j = n - 1; j >= 0; j -= 1) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: LineDiffEntry[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i] });
      i += 1;
      j += 1;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "del", text: a[i] });
      i += 1;
    } else {
      out.push({ kind: "add", text: b[j] });
      j += 1;
    }
  }
  while (i < m) out.push({ kind: "del", text: a[i++] });
  while (j < n) out.push({ kind: "add", text: b[j++] });
  return out;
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

/** Parse `aliases` / `alias` property on a node into clean alias strings. */
export function parseNodeAliases(node: TrackrNode): string[] {
  const raw =
    node.props?.aliases ??
    node.props?.alias ??
    node.props?.Aliases ??
    node.props?.Alias;
  if (raw === undefined || raw === null) return [];
  const text = String(raw).trim();
  if (!text) return [];
  if (text.startsWith("[") && text.endsWith("]")) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed.map((v) => String(v).trim()).filter(Boolean);
      }
    } catch {
      // fall through
    }
  }
  return text
    .split(/[,\n;|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface MobilePageComment {
  id: string;
  author: string;
  text: string;
  createdAt: string;
  resolved?: boolean;
  quote?: string;
  replies?: Array<{ id: string; author: string; text: string; createdAt: string }>;
}

export function parseMobilePageComments(raw: unknown): MobilePageComment[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: MobilePageComment[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : "";
      const text = typeof rec.text === "string" ? rec.text.trim() : "";
      if (!id || !text) continue;
      out.push({
        id,
        author: typeof rec.author === "string" && rec.author.trim() ? rec.author.trim() : "You",
        text,
        createdAt: typeof rec.createdAt === "string" ? rec.createdAt : "",
        resolved: rec.resolved === true,
        quote: typeof rec.quote === "string" && rec.quote.trim() ? rec.quote.trim() : undefined,
        replies: Array.isArray(rec.replies)
          ? (rec.replies as Array<{ id: string; author: string; text: string; createdAt: string }>)
          : undefined,
      });
    }
    return out;
  } catch {
    return [];
  }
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

export interface VaultMetaIndex {
  readonly byId: Map<number, TrackrNode>;
  readonly byParent: Map<number | null, TrackrNode[]>;
  readonly byTitleLower: Map<string, TrackrNode>;
  readonly resolvedLinkSet: Set<string>;
}

