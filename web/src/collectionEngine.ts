import {
  formulaExprOf,
  getNodeByIdMap,
  isComputedField,
  isCurrencyField,
  isInternalPropKey,
  isMultiSelectField,
  isProgressField,
  isRatingField,
  parseRelationIds,
  relationTargetOf,
  resolveDynamicSelectChoices,
  resolveRelationNodes,
  type BaseFilter,
  type BaseViewStyle,
  type ChartKind,
  type CollectionFieldSpec,
  type CollectionFieldType,
  type FormField,
  type ModelForm,
  type PageBlock,
  type PropValue,
  type TrackrNode,
} from "./api";
import {
  evaluateComputedField,
  getCompiledFormMeta,
  parseExtendedRollupSpec,
  type CompiledFieldMeta,
  type ExtendedRollupAgg,
} from "./formulas";
export { getCompiledFormMeta, type CompiledFieldMeta };
import {
  compileFilterPlan,
  detectFilterRecurrence,
  evalCompiledRow,
  NO_VALUE_OPS,
  systemClock,
  type CompiledFilterPlan,
  type CompiledFilterRow,
  type FilterClock,
} from "./filterEval";
import { pageViewOf, VIEW_LABELS } from "./pageView";

export const CORE_PROPERTY_TYPES: {
  type: CollectionFieldType;
  label: string;
  icon: string;
}[] = [
  { type: "text", label: "Text", icon: "Aa" },
  { type: "number", label: "Number", icon: "#" },
  { type: "currency", label: "Currency", icon: "$" },
  { type: "rating", label: "Rating", icon: "★" },
  { type: "progress", label: "Progress", icon: "▰" },
  { type: "select", label: "Select", icon: "◉" },
  { type: "multiselect", label: "Multi-Select", icon: "▤" },
  { type: "checkbox", label: "Checkbox", icon: "✓" },
  { type: "date", label: "Date", icon: "◷" },
  { type: "url", label: "URL", icon: "↗" },
  { type: "email", label: "Email", icon: "@" },
  { type: "relation", label: "Relation", icon: "⇄" },
];

export type ExtendedCollectionFieldType = CollectionFieldType | "formula" | "rollup";

export interface ExtendedCollectionFieldSpec extends Omit<CollectionFieldSpec, "type"> {
  type: ExtendedCollectionFieldType;
  formulaExpr?: string;
  rollupRelation?: string;
  rollupAgg?: ExtendedRollupAgg;
  rollupProp?: string;
}

export const COLLECTION_PROPERTY_TYPES: {
  type: ExtendedCollectionFieldType;
  label: string;
  icon: string;
}[] = [
  ...CORE_PROPERTY_TYPES,
  { type: "formula", label: "Formula", icon: "ƒ" },
  { type: "rollup", label: "Rollup", icon: "Σ" },
];

export function inferExtendedFieldType(f?: FormField): ExtendedCollectionFieldType {
  if (!f) return "text";
  if (formulaExprOf(f) !== null) return "formula";
  if (parseExtendedRollupSpec(f) !== null) return "rollup";
  return inferFieldType(f);
}

export function inferFieldType(f?: FormField): CollectionFieldType {
  if (!f) return "text";
  if (relationTargetOf(f)) return "relation";
  if (isMultiSelectField(f)) return "multiselect";
  if (isCurrencyField(f)) return "currency";
  if (isRatingField(f)) return "rating";
  if (isProgressField(f)) return "progress";
  if (f.widget === "select") return "select";
  if (f.widget === "checkbox") return "checkbox";
  if (f.widget === "date" || f.widget === "datetime") return "date";
  if (f.widget === "number") return "number";
  if (f.widget === "url") return "url";
  if (f.widget === "email") return "email";
  return "text";
}

export function propTypeIcon(f?: FormField): string {
  const t = inferExtendedFieldType(f);
  return COLLECTION_PROPERTY_TYPES.find((p) => p.type === t)?.icon ?? "Aa";
}

export function buildComputedFieldDoc(spec: ExtendedCollectionFieldSpec): string {
  if (spec.type === "formula" && spec.formulaExpr?.trim()) {
    return `@formula(${spec.formulaExpr.trim()})`;
  }
  if (spec.type === "rollup" && spec.rollupRelation?.trim()) {
    const parts = [
      `relation=${spec.rollupRelation.trim()}`,
      `agg=${spec.rollupAgg || "count"}`,
    ];
    if (spec.rollupProp?.trim()) parts.push(`prop=${spec.rollupProp.trim()}`);
    return `@rollup(${parts.join(", ")})`;
  }
  return "";
}

export function parseHttpUrl(raw: string): { href: string; label: string } | null {
  const trimmed = raw.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) return null;
  try {
    const u = new URL(trimmed);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname) return null;
    const host = u.hostname.replace(/^www\./i, "");
    let path = u.pathname;
    try {
      path = decodeURIComponent(path);
    } catch {
      // Keep raw pathname if percent-encoding is malformed
    }
    path = path.replace(/\/+$/, "");
    const label = path && path !== "/" ? `${host}${path}` : host;
    return { href: u.href, label };
  } catch {
    return null;
  }
}

export interface ViewTypeMeta {
  type: BaseViewStyle;
  label: string;
  icon: string;
  description: string;
}

export const VIEW_TYPES: ViewTypeMeta[] = [
  { type: "atlas", label: "Atlas", icon: "⌖", description: "Pin pages on a custom map image or X/Y coordinate grid." },
  { type: "board", label: "Board", icon: "▥", description: "Kanban columns grouped by status, stage, or any property." },
  { type: "calendar", label: "Calendar", icon: "◷", description: "Month, week, or day schedule with drag-to-reschedule." },
  { type: "cards", label: "Cards", icon: "◫", description: "Visual card gallery with covers, excerpts, and key fields." },
  { type: "chart", label: "Chart", icon: "◔", description: "Bar, horizontal bar, line, or donut summaries of your data." },
  { type: "chronicle", label: "Chronicle", icon: "◈", description: "Zoomable historical or story timeline with eras & proportional spacing." },
  { type: "feed", label: "Feed", icon: "☰", description: "Scrollable journal or reading stream with inline Markdown bodies." },
  { type: "graph", label: "Graph", icon: "◎", description: "Force-directed or hierarchy map of wikilinks and relations." },
  { type: "heatmap", label: "Heatmap", icon: "▤", description: "52-week contribution & activity grid by date." },
  { type: "lightbox", label: "Lightbox", icon: "▣", description: "Full-bleed image stage with filmstrip for photos & visual media." },
  { type: "list", label: "List", icon: "≡", description: "Compact, scannable single-line index with property chips." },
  { type: "matrix", label: "Matrix", icon: "▦", description: "2D row × column grid — drag cards across cells or summarize as a pivot table." },
  { type: "split", label: "Split", icon: "◧", description: "Master-detail inbox: item list on the left, live note editor on the right." },
  { type: "table", label: "Table", icon: "⊞", description: "Spreadsheet-style rows & columns with inline editing and column totals." },
  { type: "timeline", label: "Timeline", icon: "▬", description: "Gantt-style schedule bars spanning start and end dates." },
  { type: "tracker", label: "Tracker", icon: "✓", description: "7-day daily check-in grid with streaks for habits & routines." },
  { type: "tree", label: "Tree", icon: "↳", description: "Nested parent-child hierarchy outline for structured pages." },
];

export function descriptionForViewType(t: BaseViewStyle): string {
  return VIEW_TYPES.find((v) => v.type === t)?.description ?? "";
}

export const CHART_KINDS: { kind: ChartKind; label: string }[] = [
  { kind: "bar", label: "Bar" },
  { kind: "hbar", label: "H-Bar" },
  { kind: "line", label: "Line" },
  { kind: "donut", label: "Donut" },
];

export function iconForViewType(t: BaseViewStyle): string {
  return VIEW_TYPES.find((v) => v.type === t)?.icon ?? "⊞";
}

export interface CachedNodePropKeys {
  /** Non-internal own keys whose value is not `""`. */
  readonly nonEmptyKeys: readonly string[];
  /** Non-internal own keys whose value is a `number`. */
  readonly numericKeys: readonly string[];
}

const EMPTY_PROP_KEYS: readonly string[] = [];
const nodePropKeysCache = new WeakMap<Record<string, PropValue>, CachedNodePropKeys>();

/**
 * Caches per-props-object non-empty and numeric key extraction in a WeakMap so
 * unchanged nodes in large (5k+ row) collections cost O(1) instead of allocating
 * `Object.keys` / `Object.entries` on every single-row edit.
 */
export function getCachedNodePropKeys(propsObj: Record<string, PropValue> | null | undefined): CachedNodePropKeys {
  if (!propsObj) {
    return { nonEmptyKeys: EMPTY_PROP_KEYS, numericKeys: EMPTY_PROP_KEYS };
  }
  const hit = nodePropKeysCache.get(propsObj);
  if (hit) return hit;
  let nonEmptyKeys: string[] | null = null;
  let numericKeys: string[] | null = null;
  for (const k in propsObj) {
    if (!Object.prototype.hasOwnProperty.call(propsObj, k)) continue;
    if (isInternalPropKey(k)) continue;
    const v = propsObj[k];
    if (v !== "") {
      if (!nonEmptyKeys) nonEmptyKeys = [];
      nonEmptyKeys.push(k);
    }
    if (typeof v === "number") {
      if (!numericKeys) numericKeys = [];
      numericKeys.push(k);
    }
  }
  const entry: CachedNodePropKeys = {
    nonEmptyKeys: nonEmptyKeys ?? EMPTY_PROP_KEYS,
    numericKeys: numericKeys ?? EMPTY_PROP_KEYS,
  };
  nodePropKeysCache.set(propsObj, entry);
  return entry;
}

export function collectColumns(
  nodes: TrackrNode[],
  modelForm?: ModelForm,
  extraColumns?: string[],
  showPageColumn?: boolean,
  showCollectionColumn?: boolean,
): string[] {
  const cols: string[] = [];
  const seen = new Set<string>();
  if (showCollectionColumn) {
    seen.add("collection");
    cols.push("collection");
  }
  if (showPageColumn) {
    seen.add("page");
    cols.push("page");
  }
  if (modelForm) {
    for (const f of modelForm.fields) {
      if (!isInternalPropKey(f.name) && !seen.has(f.name)) {
        seen.add(f.name);
        cols.push(f.name);
      }
    }
  }
  if (extraColumns) {
    for (const c of extraColumns) {
      const name = c.trim();
      if (name && !isInternalPropKey(name) && !seen.has(name)) {
        seen.add(name);
        cols.push(name);
      }
    }
  }
  for (let i = 0; i < nodes.length; i++) {
    const keys = getCachedNodePropKeys(nodes[i].props).nonEmptyKeys;
    for (let j = 0; j < keys.length; j++) {
      const k = keys[j];
      if (!seen.has(k)) {
        seen.add(k);
        cols.push(k);
      }
    }
  }
  return cols;
}

function parentTitleOf(node: TrackrNode, allNodes?: TrackrNode[]): string {
  if (node.parent_id === null || !allNodes) return "Root";
  return getNodeByIdMap(allNodes).get(node.parent_id)?.title ?? "Workspace";
}

export function fieldValueOf(
  node: TrackrNode,
  field: string,
  allNodes?: TrackrNode[],
  form?: ModelForm,
  formsByModel?: Record<string, ModelForm>,
  collectionNameByNodeId?: ReadonlyMap<number, string>,
): string {
  if (field === "title") return node.title;
  if (field === "view") return VIEW_LABELS[pageViewOf(node)];
  if (field === "updated_at") return node.updated_at;
  if (field === "page") return parentTitleOf(node, allNodes);
  if (field === "collection") {
    return collectionNameByNodeId?.get(node.id) ?? parentTitleOf(node, allNodes);
  }
  const meta = form ? getCompiledFormMeta(form).get(field) : undefined;
  if (meta && meta.isComputed) {
    const res = evaluateComputedField(node, meta.field, allNodes ?? [], formsByModel, meta);
    return res ? res.display : "";
  }
  const v = node.props[field];
  if (v === undefined) return "";
  if (meta && meta.relationTarget && allNodes) {
    const targets = resolveRelationNodes(getNodeByIdMap(allNodes), v);
    if (targets.length > 0) return targets.map((t) => t.title).join(", ");
  }
  return String(v);
}

export function isStatusLikeCol(col: string, field?: FormField): boolean {
  if (field?.widget === "select") return true;
  const low = col.toLowerCase();
  return low === "status" || low === "priority" || low === "stage" || low === "state" || low === "tag";
}

export function isZeroArgFilterOp(op: BaseFilter["op"]): boolean {
  return NO_VALUE_OPS.has(op);
}

export interface FilterHostContext {
  id: number;
  title: string;
}

const SELF_TOKEN_ONLY_RE = /^\s*\{\{\s*(?:self|page)\s*\}\}\s*$/i;
const SELF_TOKEN_ANY_RE = /\{\{\s*(?:self|page)(?:\.id)?\s*\}\}/i;

export function isSelfFilterToken(value: string): boolean {
  return SELF_TOKEN_ONLY_RE.test(value);
}

/** Resolves dynamic filter tokens: `{{user}}`, `{{self}}` / `{{page}}`, `{{self.id}}` / `{{page.id}}`. */
export function resolveFilterValue(
  value: string,
  currentUsername = "",
  hostPage?: FilterHostContext | null,
): string {
  if (!value || !value.includes("{{")) return value;
  return value
    .replace(/\{\{\s*user\s*\}\}/gi, currentUsername)
    .replace(/\{\{\s*(?:self|page)\.id\s*\}\}/gi, hostPage ? String(hostPage.id) : "")
    .replace(/\{\{\s*(?:self|page)\s*\}\}/gi, hostPage ? hostPage.title : "");
}

const USER_TOKEN_RE = /\{\{\s*user\s*\}\}/i;

interface CollectionFilterRowMeta {
  hasSelfToken: boolean;
  isSelfOnly: boolean;
  listHasSelf: boolean;
}

export interface CompiledCollectionFilterPlan {
  plan: CompiledFilterPlan<CollectionFilterRowMeta>;
  hostPage: FilterHostContext | null;
}

type CollectionFilterInput = Pick<BaseFilter, "field" | "op" | "value" | "disabled" | "join"> & {
  id?: string;
};

/**
 * Compiles collection filters once per render/evaluation pass: hoists `clock` + `today`,
 * pre-resolves `{{user}}` / `{{self}}` tokens, pre-parses date expressions & token sets,
 * and skips `detectFilterRecurrence` unless recurrence-capable operators exist.
 */
export function compileCollectionFilterPlan(
  filters: readonly CollectionFilterInput[],
  opts?: {
    clock?: FilterClock;
    currentUsername?: string;
    hostPage?: FilterHostContext | null;
  },
): CompiledCollectionFilterPlan {
  const currentUsername = opts?.currentUsername ?? "";
  const hostPage = opts?.hostPage ?? null;
  const userBlank = !currentUsername.trim();
  const plan = compileFilterPlan<CollectionFilterRowMeta>(filters, {
    clock: opts?.clock,
    skipEmptyFieldOrOp: false,
    resolveValue: (rawVal, row) => {
      const hasUserToken = rawVal.includes("{{") && USER_TOKEN_RE.test(rawVal);
      const hasSelfToken = rawVal.includes("{{") && SELF_TOKEN_ANY_RE.test(rawVal);
      const resolvedVal =
        hasUserToken || hasSelfToken
          ? resolveFilterValue(rawVal, currentUsername, hostPage)
          : rawVal;
      const forceFalse =
        ((hasUserToken && userBlank) || (hasSelfToken && !hostPage)) &&
        !resolvedVal.trim() &&
        (row.op === "is" || row.op === "contains" || row.op === "is_any_of");
      const isSelfOnly = hasSelfToken && isSelfFilterToken(rawVal);
      const listHasSelf =
        hasSelfToken &&
        !isSelfOnly &&
        (row.op === "is_any_of" || row.op === "is_none_of") &&
        rawVal.split(",").some((tok) => isSelfFilterToken(tok));
      return {
        value: resolvedVal,
        forceFalse,
        meta: { hasSelfToken, isSelfOnly, listHasSelf },
      };
    },
  });
  return { plan, hostPage };
}

function compiledRowMatchesWithHost(
  node: TrackrNode,
  row: CompiledFilterRow<CollectionFilterRowMeta>,
  allNodes: TrackrNode[] | undefined,
  form: ModelForm | undefined,
  formsByModel: Record<string, ModelForm> | undefined,
  clock: FilterClock,
  collectionNameByNodeId: ReadonlyMap<number, string> | undefined,
  hostPage: FilterHostContext | null,
  rec: ReturnType<typeof detectFilterRecurrence>,
): boolean {
  if (row.kind === "force_false") return false;
  const raw = fieldValueOf(node, row.field, allNodes, form, formsByModel, collectionNameByNodeId);
  const has =
    row.field in node.props ||
    row.field === "title" ||
    row.field === "updated_at" ||
    row.field === "page" ||
    row.field === "collection";
  const baseMatch = evalCompiledRow(raw, row, clock, node.updated_at, has, rec);

  // Relation-aware `{{self}}` / `{{page}}` match: also match stored target node IDs
  // so single relations, multi-relations, and renamed pages all resolve reliably.
  const meta = row.meta;
  if (hostPage && meta?.hasSelfToken) {
    const selfIdHit = parseRelationIds(node.props[row.field]).includes(hostPage.id);
    if (meta.isSelfOnly) {
      if (row.op === "is" || row.op === "contains") return baseMatch || selfIdHit;
      if (row.op === "is_not") return baseMatch && !selfIdHit;
    } else if (meta.listHasSelf) {
      if (row.op === "is_any_of") return baseMatch || selfIdHit;
      return baseMatch && !selfIdHit;
    }
  }
  return baseMatch;
}

/** Evaluates a pre-compiled collection filter plan against one node. */
export function matchesCompiledFilters(
  node: TrackrNode,
  compiled: CompiledCollectionFilterPlan,
  allNodes?: TrackrNode[],
  form?: ModelForm,
  formsByModel?: Record<string, ModelForm>,
  collectionNameByNodeId?: ReadonlyMap<number, string>,
): boolean {
  const { plan, hostPage } = compiled;
  if (!plan.hasEnabled) return true;
  const rec = plan.needsRecurrence ? detectFilterRecurrence(node.props) : null;
  let hasEnabled = false;
  let groupOk = true;
  const rows = plan.rows;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (hasEnabled && row.join === "or") {
      if (groupOk) return true;
      groupOk = true;
    }
    hasEnabled = true;
    if (!groupOk) continue;
    if (
      !compiledRowMatchesWithHost(
        node,
        row,
        allNodes,
        form,
        formsByModel,
        plan.clock,
        collectionNameByNodeId,
        hostPage,
        rec,
      )
    ) {
      groupOk = false;
    }
  }
  return !hasEnabled || groupOk;
}

interface CachedMatchesPlan {
  compiled: CompiledCollectionFilterPlan;
  clock: FilterClock | undefined;
  nowSec: number;
  username: string;
  hostId: number | null;
  hostTitle: string;
  sig: string;
}

const matchesFiltersPlanCache = new WeakMap<
  readonly CollectionFilterInput[],
  CachedMatchesPlan
>();

function filterListSig(filters: readonly CollectionFilterInput[]): string {
  let sig = "";
  for (let i = 0; i < filters.length; i++) {
    const f = filters[i];
    sig += `${f.disabled ? "1" : "0"}|${f.field}|${f.op}|${f.value}|${f.join ?? ""}\x1f`;
  }
  return sig;
}

/**
 * Whether a page passes the filter rows: the one evaluator
 * (filterEval.ts, as core/filters.dyn on the server) over the field's value
 * as a view shows it, with OR-group combinators (`join: "or"`).
 * `clock` is now in this browser's zone unless given.
 */
export function matchesFilters(
  node: TrackrNode,
  filters: readonly CollectionFilterInput[],
  allNodes?: TrackrNode[],
  form?: ModelForm,
  formsByModel?: Record<string, ModelForm>,
  clock?: FilterClock,
  collectionNameByNodeId?: ReadonlyMap<number, string>,
  currentUsername = "",
  hostPage?: FilterHostContext | null,
): boolean {
  if (filters.length === 0) return true;
  const nowSec = clock ? -1 : Math.floor(Date.now() / 1000);
  const hostId = hostPage ? hostPage.id : null;
  const hostTitle = hostPage ? hostPage.title : "";
  const sig = filterListSig(filters);
  const cached = matchesFiltersPlanCache.get(filters);
  let compiled: CompiledCollectionFilterPlan;
  if (
    cached &&
    cached.sig === sig &&
    cached.username === currentUsername &&
    cached.hostId === hostId &&
    cached.hostTitle === hostTitle &&
    (clock ? cached.clock === clock : cached.clock === undefined && cached.nowSec === nowSec)
  ) {
    compiled = cached.compiled;
  } else {
    compiled = compileCollectionFilterPlan(filters, {
      clock: clock ?? systemClock(),
      currentUsername,
      hostPage,
    });
    matchesFiltersPlanCache.set(filters, {
      compiled,
      clock,
      nowSec,
      username: currentUsername,
      hostId,
      hostTitle,
      sig,
    });
  }
  return matchesCompiledFilters(node, compiled, allNodes, form, formsByModel, collectionNameByNodeId);
}

/** Board / group-by label for items with no value in the grouped property. */
export const UNASSIGNED_GROUP = "Unassigned";

/** The property value a card gets when it lands in a board column: empty for the Unassigned column. */
export function groupValueForColumn(colName: string): string {
  return colName === UNASSIGNED_GROUP ? "" : colName;
}

export function boardGrouping(
  nodes: TrackrNode[],
  modelForm?: ModelForm,
  customGroupBy?: string,
  allNodes?: TrackrNode[],
  collectionNameByNodeId?: ReadonlyMap<number, string>,
  allBlocks?: PageBlock[],
  formsByModel?: Record<string, ModelForm>,
) {
  const defaultSelect = modelForm?.fields.find((f) => f.widget === "select");
  const groupKey = customGroupBy?.trim() || defaultSelect?.name || "status";
  const matchedField = modelForm?.fields.find((f) => f.name === groupKey);
  const isComputed = Boolean(matchedField && isComputedField(matchedField));
  const isRelation = Boolean(matchedField && relationTargetOf(matchedField));
  const dynChoices =
    matchedField && allNodes && allBlocks
      ? resolveDynamicSelectChoices(matchedField, allNodes, allBlocks).choices
      : [];
  const staticChoices = matchedField?.widget === "select" ? matchedField.choices : [];
  const choices =
    dynChoices.length > 0
      ? [...dynChoices, ...staticChoices.filter((c) => !dynChoices.some((d) => d.toLowerCase() === c.toLowerCase()))]
      : staticChoices;

  const buckets = new Map<string, TrackrNode[]>();
  const groupRawValues = new Map<string, PropValue>();
  for (const c of choices) buckets.set(c, []);

  for (const n of nodes) {
    let bucket: string;
    if (groupKey === "view") {
      bucket = VIEW_LABELS[pageViewOf(n)];
    } else if (groupKey === "page") {
      bucket = parentTitleOf(n, allNodes);
    } else if (groupKey === "collection") {
      bucket = collectionNameByNodeId?.get(n.id) ?? parentTitleOf(n, allNodes);
    } else {
      const resolved = fieldValueOf(
        n,
        groupKey,
        allNodes,
        modelForm,
        formsByModel,
        collectionNameByNodeId,
      ).trim();
      bucket = resolved !== "" ? resolved : UNASSIGNED_GROUP;
      if (bucket !== UNASSIGNED_GROUP && !groupRawValues.has(bucket)) {
        const raw = n.props[groupKey];
        if (raw !== undefined && raw !== null && raw !== "") {
          groupRawValues.set(bucket, raw);
        }
      }
    }
    const list = buckets.get(bucket) ?? [];
    list.push(n);
    buckets.set(bucket, list);
  }

  return {
    groupKey,
    choices,
    isRelation,
    groupRawValues,
    isEditableProp:
      groupKey !== "view" &&
      groupKey !== "page" &&
      groupKey !== "collection" &&
      !isComputed,
    columns: Array.from(buckets.entries()),
  };
}

export function makeViewId(): string {
  return `v_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

