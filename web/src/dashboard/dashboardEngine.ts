import {
  descendantsOfPage,
  isBackingList,
  isTemplateNode,
  isTrashedNode,
  parseCsvIds,
  parseDateRange,
  parseRelationIds,
  resolveCollectionNodes,
  type BaseFilterOp,
  type PageBlock,
  type TrackrNode,
} from "../api";
import { isCanvasPageNode } from "../canvasDiagram";
import { isSelfFilterToken, resolveFilterValue } from "../collectionEngine";
import { isBlockMarkerLine } from "../docEmbeds";
import { detectFilterRecurrence, rowHolds, systemClock, todayOf, type FilterClock } from "../filterEval";

export type MetricAggKind = "count" | "sum" | "avg" | "min" | "max" | "pct_done" | "filled";

export interface DashboardEvalContext {
  allBlocks?: readonly PageBlock[];
  hostNodeId?: number;
  currentUsername?: string;
  clock?: FilterClock;
}

export interface MetricTrendPoint {
  label: string;
  value: number;
}

export interface MetricTrendSummary {
  window: "7d" | "14d" | "30d" | "12w";
  points: MetricTrendPoint[];
  currentTotal: number;
  previousTotal: number;
  delta: number;
  deltaPct: number | null;
}

export interface MetricResult {
  value: number;
  formatted: string;
  count: number;
  totalCount: number;
  percent: number | null;
  targetValue: number | null;
  targetFormatted: string | null;
  trend: MetricTrendSummary | null;
  items: TrackrNode[];
}

const DONE_RE = /^(done|complete|completed|shipped|closed|resolved|true|yes|1)$/i;

function numericOf(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === "" || typeof raw === "boolean") return null;
  const cleaned = String(raw).trim().replace(/^[$€£¥]/, "").replace(/[,\s%]+/g, "");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function isNodeDone(n: TrackrNode, field: string): boolean {
  const f = field.trim();
  const candidates = f ? [f] : ["done", "completed", "status", "state", "stage"];
  for (const key of candidates) {
    const raw = n.props[key];
    if (raw === true) return true;
    if (raw !== undefined && raw !== "" && DONE_RE.test(String(raw).trim())) return true;
  }
  return false;
}

function isEligibleDashboardNode(n: TrackrNode): boolean {
  return !isTrashedNode(n) && !isTemplateNode(n) && !isBackingList(n);
}

/**
 * Resolves the candidate pages for any dashboard widget (`metric`, `query`, `tasks`).
 * Supports `scope` (`global`, `subtree`, `self`, `custom`), `source_collections`
 * (including sidebar-hidden collections), `source_containers` (+ `include_subtrees`),
 * as well as legacy `collection_tag` and `model` filters.
 */
export function resolveDashboardScopeNodes(
  nodes: readonly TrackrNode[],
  cfg: Record<string, string>,
  ctx?: DashboardEvalContext,
): TrackrNode[] {
  const scope = (cfg.scope || "").trim();
  const srcColIds = parseCsvIds(cfg.source_collections);
  const srcPageIds = parseCsvIds(cfg.source_containers);
  const allBlocks = ctx?.allBlocks ?? [];
  const hostNodeId = ctx?.hostNodeId ?? 0;

  let list: TrackrNode[];

  if (srcColIds.length > 0 || srcPageIds.length > 0 || scope === "custom") {
    const byId = new Map<number, TrackrNode>();
    if (srcColIds.length > 0 && allBlocks.length > 0) {
      const blocksById = new Map<number, PageBlock>();
      for (const b of allBlocks) blocksById.set(b.id, b);
      for (const bid of srcColIds) {
        const blk = blocksById.get(bid);
        if (!blk || blk.kind !== "collection") continue;
        const resolved = resolveCollectionNodes(
          blk,
          nodes as TrackrNode[],
          allBlocks as PageBlock[],
        );
        for (const n of resolved) {
          if (isEligibleDashboardNode(n)) byId.set(n.id, n);
        }
      }
    }
    if (srcPageIds.length > 0) {
      const includeSubs = cfg.include_subtrees === "true";
      for (const cid of srcPageIds) {
        const selfNode = nodes.find((n) => n.id === cid);
        if (selfNode && isEligibleDashboardNode(selfNode)) byId.set(selfNode.id, selfNode);
        const subset = includeSubs
          ? descendantsOfPage(nodes as TrackrNode[], cid)
          : nodes.filter((n) => n.parent_id === cid);
        for (const n of subset) {
          if (isEligibleDashboardNode(n)) byId.set(n.id, n);
        }
      }
    }
    list = Array.from(byId.values());
  } else if (scope === "self" && hostNodeId > 0) {
    const host = nodes.find((n) => n.id === hostNodeId);
    list = host && isEligibleDashboardNode(host) ? [host] : [];
  } else if (scope === "subtree" && hostNodeId > 0) {
    list = descendantsOfPage(nodes as TrackrNode[], hostNodeId).filter(isEligibleDashboardNode);
  } else {
    list = nodes.filter(isEligibleDashboardNode);
  }

  const tag = (cfg.collection_tag || "").trim();
  const model = (cfg.model || "").trim();
  if (tag || model) {
    list = list.filter((n) => {
      if (tag && String(n.props._collection ?? "") !== tag) return false;
      if (model && !n.models.includes(model)) return false;
      return true;
    });
  }
  return list;
}

function applyStructuredFilter(
  nodes: TrackrNode[],
  allNodes: readonly TrackrNode[],
  cfg: Record<string, string>,
  ctx?: DashboardEvalContext,
): TrackrNode[] {
  const field = (cfg.filter_field || "").trim();
  if (!field) return nodes;
  const clock = ctx?.clock ?? systemClock();
  const op = ((cfg.filter_op || "is").trim() || "is") as BaseFilterOp;
  const rawVal = cfg.filter_value ?? "";
  const hostNode = ctx?.hostNodeId ? allNodes.find((n) => n.id === ctx.hostNodeId) ?? null : null;
  const hostCtx = hostNode ? { id: hostNode.id, title: hostNode.title } : null;
  const currentUsername = ctx?.currentUsername ?? "";
  const hasUserToken = /\{\{\s*user\s*\}\}/i.test(rawVal);
  const hasSelfToken = /\{\{\s*(?:self|page)(?:\.id)?\s*\}\}/i.test(rawVal);
  const resolvedVal = resolveFilterValue(rawVal, currentUsername, hostCtx);
  if (
    ((hasUserToken && !currentUsername.trim()) || (hasSelfToken && !hostCtx)) &&
    !resolvedVal.trim() &&
    (op === "is" || op === "contains" || op === "is_any_of")
  ) {
    return [];
  }
  const nodesById = new Map<number, TrackrNode>();
  for (const n of allNodes) nodesById.set(n.id, n);

  return nodes.filter((n) => {
    const propVal = n.props[field];
    const raw =
      field === "title"
        ? n.title
        : field === "updated_at"
          ? n.updated_at
          : String(propVal ?? "");
    const has = field in n.props || field === "title" || field === "updated_at";
    const baseMatch = rowHolds(
      raw,
      { field, op, value: resolvedVal },
      clock,
      n.updated_at,
      has,
      detectFilterRecurrence(n.props),
    );
    if (hostCtx && hasSelfToken) {
      const relIds = parseRelationIds(propVal);
      const selfIdHit = relIds.includes(hostCtx.id);
      if (isSelfFilterToken(rawVal)) {
        if (op === "is" || op === "contains") return baseMatch || selfIdHit;
        if (op === "is_not") return baseMatch && !selfIdHit;
      } else if (op === "is_any_of" || op === "is_none_of") {
        const listHasSelf = rawVal.split(",").some((tok) => isSelfFilterToken(tok));
        if (listHasSelf) {
          if (op === "is_any_of") return baseMatch || selfIdHit;
          return baseMatch && !selfIdHit;
        }
      }
    }
    return baseMatch;
  });
}

function formatNumber(n: number, metric: MetricAggKind): string {
  if (!Number.isFinite(n)) return "0";
  if (metric === "count" || metric === "filled") return Math.round(n).toLocaleString();
  if (metric === "pct_done") return String(Math.round(n));
  const abs = Math.abs(n);
  return n.toLocaleString(undefined, {
    minimumFractionDigits: Number.isInteger(abs) ? 0 : 1,
    maximumFractionDigits: 2,
  });
}

function aggregateMetricValues(
  items: readonly TrackrNode[],
  metric: MetricAggKind,
  field: string,
): { value: number; percent: number | null } {
  let value = 0;
  let percent: number | null = null;

  if (metric === "count") {
    value = items.length;
  } else if (metric === "pct_done") {
    const done = items.filter((n) => isNodeDone(n, field)).length;
    value = items.length > 0 ? Math.round((done / items.length) * 100) : 0;
    percent = value;
  } else if (metric === "filled") {
    value = items.filter((n) => {
      if (!field) return true;
      const v = n.props[field];
      return v !== undefined && v !== null && String(v).trim() !== "" && v !== false;
    }).length;
  } else {
    const nums: number[] = [];
    for (const n of items) {
      const v = numericOf(field ? n.props[field] : undefined);
      if (v !== null) nums.push(v);
    }
    if (nums.length > 0) {
      if (metric === "sum") value = nums.reduce((a, b) => a + b, 0);
      else if (metric === "avg") value = nums.reduce((a, b) => a + b, 0) / nums.length;
      else if (metric === "min") value = Math.min(...nums);
      else if (metric === "max") value = Math.max(...nums);
    }
  }

  return { value, percent };
}

function isoToEpochDayLocal(iso: string): number | null {
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86_400_000);
}

function epochDayToIsoLocal(day: number): string {
  const d = new Date(day * 86_400_000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function nodeDateEpochDay(node: TrackrNode, dateField: string): number | null {
  const f = dateField.trim();
  if (!f) return null;
  if (f.toLowerCase() === "updated_at" || f.toLowerCase() === "updated") {
    return isoToEpochDayLocal(node.updated_at || "");
  }
  const raw = node.props[f];
  if (raw === undefined || raw === null || raw === "") return null;
  const span = parseDateRange(raw);
  if (span?.start) return isoToEpochDayLocal(span.start);
  return isoToEpochDayLocal(String(raw));
}

function computeMetricTrend(
  items: readonly TrackrNode[],
  metric: MetricAggKind,
  field: string,
  trendField: string,
  windowRaw: string,
  clock: FilterClock,
): MetricTrendSummary | null {
  const cleanDateField = trendField.trim();
  if (!cleanDateField) return null;
  const window: "7d" | "14d" | "30d" | "12w" =
    windowRaw === "14d" || windowRaw === "30d" || windowRaw === "12w" ? windowRaw : "7d";
  const bucketCount = window === "7d" ? 7 : window === "14d" ? 14 : window === "30d" ? 30 : 12;
  const bucketDays = window === "12w" ? 7 : 1;
  const totalSpanDays = bucketCount * bucketDays;
  const todayDay = todayOf(clock);
  const startDay = todayDay - totalSpanDays + 1;
  const prevStartDay = startDay - totalSpanDays;

  const buckets: TrackrNode[][] = Array.from({ length: bucketCount }, () => []);
  const currentPeriodNodes: TrackrNode[] = [];
  const previousPeriodNodes: TrackrNode[] = [];

  for (const n of items) {
    const day = nodeDateEpochDay(n, cleanDateField);
    if (day === null) continue;
    if (day >= startDay && day <= todayDay) {
      currentPeriodNodes.push(n);
      const idx = Math.min(bucketCount - 1, Math.floor((day - startDay) / bucketDays));
      buckets[idx].push(n);
    } else if (day >= prevStartDay && day < startDay) {
      previousPeriodNodes.push(n);
    }
  }

  const points: MetricTrendPoint[] = buckets.map((bNodes, idx) => {
    const bucketDay = startDay + idx * bucketDays;
    return {
      label: epochDayToIsoLocal(bucketDay),
      value: aggregateMetricValues(bNodes, metric, field).value,
    };
  });

  const currentTotal = aggregateMetricValues(currentPeriodNodes, metric, field).value;
  const previousTotal = aggregateMetricValues(previousPeriodNodes, metric, field).value;
  const delta = currentTotal - previousTotal;
  const deltaPct =
    previousTotal !== 0
      ? Math.round((delta / Math.abs(previousTotal)) * 100)
      : currentTotal !== 0
        ? 100
        : 0;

  return {
    window,
    points,
    currentTotal,
    previousTotal,
    delta,
    deltaPct,
  };
}

export function evaluateMetricWidget(
  allNodes: readonly TrackrNode[],
  cfg: Record<string, string>,
  clockOrCtx: FilterClock | DashboardEvalContext = systemClock(),
): MetricResult {
  const ctx: DashboardEvalContext =
    "now" in clockOrCtx ? { clock: clockOrCtx } : clockOrCtx;
  const clock = ctx.clock ?? systemClock();
  const scoped = resolveDashboardScopeNodes(allNodes, cfg, ctx);
  const items = applyStructuredFilter(scoped, allNodes, cfg, { ...ctx, clock });
  const metric = ((cfg.metric || "count").trim() || "count") as MetricAggKind;
  const field = (cfg.field || "").trim();
  const prefix = cfg.prefix ?? "";
  const suffix = cfg.suffix ?? (metric === "pct_done" ? "%" : "");

  const agg = aggregateMetricValues(items, metric, field);
  const value = agg.value;
  let percent = agg.percent;

  const targetNum = numericOf(cfg.target);
  const targetValue = targetNum !== null && targetNum > 0 ? targetNum : null;
  const targetFormatted =
    targetValue !== null ? `${prefix}${formatNumber(targetValue, metric)}${suffix}` : null;
  if (targetValue !== null) {
    percent = Math.max(0, Math.min(100, Math.round((value / targetValue) * 100)));
  }

  const trend = computeMetricTrend(
    items,
    metric,
    field,
    cfg.trend_field || "",
    cfg.trend_window || "7d",
    clock,
  );

  return {
    value,
    formatted: `${prefix}${formatNumber(value, metric)}${suffix}`,
    count: items.length,
    totalCount: scoped.length,
    percent,
    targetValue,
    targetFormatted,
    trend,
    items,
  };
}

export interface QueryResult {
  items: TrackrNode[];
  totalMatches: number;
}

function matchesSearchToken(node: TrackrNode, token: string): boolean {
  const t = token.trim().toLowerCase();
  if (!t) return true;
  if (t.startsWith("#") && t.length > 1) {
    const tag = t.slice(1);
    if ((node.body_md || "").toLowerCase().includes(`#${tag}`)) return true;
    for (const v of Object.values(node.props)) {
      if (String(v ?? "").toLowerCase().includes(tag)) return true;
    }
    return false;
  }
  const colon = t.indexOf(":");
  if (colon > 0 && colon < t.length - 1) {
    const k = t.slice(0, colon).trim();
    const want = t.slice(colon + 1).trim();
    if (k === "model" || k === "is") {
      return node.models.some((m) => m.toLowerCase() === want);
    }
    for (const [pk, pv] of Object.entries(node.props)) {
      if (pk.toLowerCase() === k && String(pv ?? "").toLowerCase().includes(want)) {
        return true;
      }
    }
    return false;
  }
  if (node.title.toLowerCase().includes(t)) return true;
  if ((node.body_md || "").toLowerCase().includes(t)) return true;
  for (const [pk, pv] of Object.entries(node.props)) {
    if (pk.startsWith("_")) continue;
    if (String(pv ?? "").toLowerCase().includes(t)) return true;
  }
  return false;
}

export function evaluateQueryWidget(
  allNodes: readonly TrackrNode[],
  cfg: Record<string, string>,
  extraQuery = "",
  clockOrCtx: FilterClock | DashboardEvalContext = systemClock(),
): QueryResult {
  const ctx: DashboardEvalContext =
    "now" in clockOrCtx ? { clock: clockOrCtx } : clockOrCtx;
  const clock = ctx.clock ?? systemClock();
  let items = applyStructuredFilter(resolveDashboardScopeNodes(allNodes, cfg, ctx), allNodes, cfg, { ...ctx, clock });
  const combinedQuery = `${cfg.query || ""} ${extraQuery}`.trim();
  if (combinedQuery) {
    const tokens = combinedQuery.split(/\s+/).filter(Boolean);
    items = items.filter((n) => tokens.every((tok) => matchesSearchToken(n, tok)));
  }

  const sort = (cfg.sort || "updated_desc").trim();
  items = [...items].sort((a, b) => {
    if (sort === "title_asc") return a.title.localeCompare(b.title);
    if (sort === "title_desc") return b.title.localeCompare(a.title);
    return (b.updated_at || "").localeCompare(a.updated_at || "");
  });

  const rawLimit = Number(cfg.limit || 8);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(100, Math.round(rawLimit)) : 8;

  return {
    items: items.slice(0, limit),
    totalMatches: items.length,
  };
}

// --- Task Rollup Widget (`kind: "tasks"`) ---

export type TaskPriority = "urgent" | "high" | "medium" | "low";

const PRIORITY_RANK: Record<TaskPriority, number> = {
  urgent: 4,
  high: 3,
  medium: 2,
  low: 1,
};

export interface ParsedTaskMeta {
  displayText: string;
  dueDate: string | null;
  priority: TaskPriority | null;
  tags: string[];
}

export interface RolledUpTask {
  node: TrackrNode;
  lineIdx: number;
  text: string;
  displayText: string;
  checked: boolean;
  heading: string | null;
  dueDate: string | null;
  priority: TaskPriority | null;
  tags: string[];
}

export interface TasksWidgetResult {
  /** Pages matching the widget's source scope + page filter. */
  sourcePages: TrackrNode[];
  /** All pages whose Markdown tasks are rolled up (sourcePages + optional host / quick-add target). */
  matchedPages: TrackrNode[];
  /** Visible tasks after applying showCompleted and search filtering. */
  tasks: RolledUpTask[];
  /** Count of unchecked tasks matching the search query. */
  openCount: number;
  /** Count of checked tasks matching the search query. */
  completedCount: number;
}

const TASK_LINE_RE = /^\s*[-*+]\s+\[([ xX])\]\s+(.+)$/;
const HEADING_CTX_RE = /^#{1,6}\s+(.+?)\s*#*\s*$/;
const CODE_FENCE_RE = /^\s*(`{3,}|~{3,})/;

function normalizePriorityToken(raw: string): TaskPriority | null {
  const low = raw.trim().toLowerCase();
  if (low === "urgent" || low === "p1" || low === "1" || low === "critical") return "urgent";
  if (low === "high" || low === "p2" || low === "2") return "high";
  if (low === "medium" || low === "med" || low === "p3" || low === "3") return "medium";
  if (low === "low" || low === "p4" || low === "4") return "low";
  return null;
}

/**
 * Parses inline metadata tokens from a Markdown checklist item:
 * - Due dates: `@YYYY-MM-DD`, `due:YYYY-MM-DD`, or `📅 YYYY-MM-DD`
 * - Priorities: `!urgent`, `!high`, `!medium`/`!med`, `!low` (or `!p1`..`!p4`)
 * - Tags: `#tag` (whitespace-delimited, must contain at least one letter)
 */
export function parseTaskInlineMeta(rawText: string): ParsedTaskMeta {
  let dueDate: string | null = null;
  let priority: TaskPriority | null = null;
  const tags: string[] = [];
  const tagSet = new Set<string>();

  // Preserve original text if stripping leaves nothing
  let cleaned = rawText;

  // 1. Due date tokens: @YYYY-MM-DD, due:YYYY-MM-DD, 📅 YYYY-MM-DD
  cleaned = cleaned.replace(
    /(^|\s)(?:@|due:|📅\s*)(\d{4}-\d{2}-\d{2})(?=$|\s|[,;.)])/gi,
    (match, lead: string, iso: string) => {
      if (!dueDate) dueDate = iso;
      return lead;
    },
  );

  // 2. Priority tokens: !urgent, !high, !medium, !med, !low, !p1..p4
  cleaned = cleaned.replace(
    /(^|\s)!(urgent|critical|high|medium|med|low|p[1-4])(?=$|\s|[,;.)])/gi,
    (match, lead: string, tok: string) => {
      const p = normalizePriorityToken(tok);
      if (p && !priority) priority = p;
      return p ? lead : match;
    },
  );

  // 3. Inline #tags (avoiding URLs, bare #, and pure numeric/hex tokens like #42 or #ff00aa)
  cleaned = cleaned.replace(
    /(^|\s)#([a-zA-Z0-9][a-zA-Z0-9_/-]*)(?=$|\s|[,;.)])/g,
    (match, lead: string, rawTag: string) => {
      if (!/[a-zA-Z]/.test(rawTag) || /^[0-9a-fA-F]{6}$/.test(rawTag)) return match;
      const low = rawTag.toLowerCase();
      if (!tagSet.has(low)) {
        tagSet.add(low);
        tags.push(low);
      }
      return lead;
    },
  );

  const displayText = cleaned.replace(/\s{2,}/g, " ").trim() || rawText.trim();
  return { displayText, dueDate, priority, tags };
}

function isoFromEpochDay(day: number): string {
  const dt = new Date(day * 86400000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Expands convenient shorthand tokens (`@today`, `@tomorrow`) in quick-add task input
 * into canonical `@YYYY-MM-DD` inline metadata before appending to Markdown.
 */
export function expandQuickAddTaskShortcuts(
  text: string,
  clock: FilterClock = systemClock(),
): string {
  if (!text.includes("@")) return text;
  const today = todayOf(clock);
  return text
    .replace(/(^|\s)@today(?=$|\s|[,;.)])/gi, (_m, lead: string) => `${lead}@${isoFromEpochDay(today)}`)
    .replace(
      /(^|\s)@tomorrow(?=$|\s|[,;.)])/gi,
      (_m, lead: string) => `${lead}@${isoFromEpochDay(today + 1)}`,
    );
}

/**
 * Extracts Markdown checklist items (`- [ ]` and `- [x]`) from a single page,
 * skipping code fences, embedded block markers, and canvas diagrams.
 */
export function extractPageTasks(node: TrackrNode, includeCompleted = true): RolledUpTask[] {
  if (!isEligibleDashboardNode(node) || isCanvasPageNode(node)) return [];
  const body = node.body_md;
  if (!body || (!body.includes("[ ]") && !(includeCompleted && (body.includes("[x]") || body.includes("[X]"))))) {
    return [];
  }
  const lines = body.split(/\r?\n/);
  let fence = "";
  let heading: string | null = null;
  const out: RolledUpTask[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (isBlockMarkerLine(line)) continue;
    const fm = line.match(CODE_FENCE_RE);
    if (fm) {
      if (!fence) fence = fm[1][0];
      else if (line.trim().startsWith(fence.repeat(3))) fence = "";
      continue;
    }
    if (fence) continue;
    const hm = line.match(HEADING_CTX_RE);
    if (hm) {
      heading = hm[1].trim();
      continue;
    }
    const tm = line.match(TASK_LINE_RE);
    if (!tm) continue;
    const checked = tm[1].toLowerCase() === "x";
    if (checked && !includeCompleted) continue;
    const text = tm[2].trim();
    if (!text) continue;
    const meta = parseTaskInlineMeta(text);
    out.push({
      node,
      lineIdx: i,
      text,
      displayText: meta.displayText,
      checked,
      heading,
      dueDate: meta.dueDate,
      priority: meta.priority,
      tags: meta.tags,
    });
  }
  return out;
}

/**
 * Cleanly appends a new `- [ ] <taskText>` Markdown checklist line to a page body
 * without disturbing existing block row markers or leaving awkward blank lines.
 */
export function appendMarkdownTask(bodyMd: string, taskText: string): string {
  const clean = taskText.trim().replace(/\r?\n+/g, " ");
  if (!clean) return bodyMd;
  const itemLine = `- [ ] ${clean}`;
  if (!bodyMd || !bodyMd.trim()) return itemLine;
  const hasTrailingNewline = bodyMd.endsWith("\n");
  const trimmedEnd = bodyMd.replace(/\s+$/, "");
  const lines = trimmedEnd.split(/\r?\n/);
  const lastLine = lines[lines.length - 1] ?? "";
  const sep = TASK_LINE_RE.test(lastLine) ? "\n" : "\n\n";
  return `${trimmedEnd}${sep}${itemLine}${hasTrailingNewline ? "\n" : ""}`;
}

function taskDueMatches(dueDate: string | null, filter: string, todayIsoStr: string, weekEndIsoStr: string): boolean {
  const f = filter.trim().toLowerCase();
  if (!f || f === "all") return true;
  if (f === "has_due") return dueDate !== null;
  if (f === "no_due") return dueDate === null;
  if (!dueDate) return false;
  if (f === "today") return dueDate === todayIsoStr;
  if (f === "overdue") return dueDate < todayIsoStr;
  if (f === "today_or_overdue" || f === "due") return dueDate <= todayIsoStr;
  if (f === "this_week" || f === "week") return dueDate >= todayIsoStr && dueDate <= weekEndIsoStr;
  if (/^\d{4}-\d{2}-\d{2}$/.test(f)) return dueDate === f;
  return true;
}

function taskPriorityMatches(priority: TaskPriority | null, filter: string): boolean {
  const f = filter.trim().toLowerCase();
  if (!f || f === "all") return true;
  if (f === "high_plus" || f === "high+") return priority === "urgent" || priority === "high";
  const norm = normalizePriorityToken(f);
  if (!norm) return true;
  return priority === norm;
}

function taskMatchesQueryTerm(
  t: RolledUpTask,
  term: string,
  todayIsoStr: string,
  weekEndIsoStr: string,
): boolean {
  if (term.startsWith("#") && term.length > 1) {
    const wantTag = term.slice(1);
    if (t.tags.some((tg) => tg === wantTag || tg.startsWith(`${wantTag}/`))) return true;
    return `${t.text} ${t.heading ?? ""}`.toLowerCase().includes(term);
  }
  if (term.startsWith("!") && term.length > 1) {
    const rawP = term.slice(1);
    if (rawP === "high+" || rawP === "high_plus" || normalizePriorityToken(rawP)) {
      return taskPriorityMatches(t.priority, rawP);
    }
  }
  if (term.startsWith("@") && term.length > 1) {
    const rawD = term.slice(1);
    if (
      rawD === "today" ||
      rawD === "overdue" ||
      rawD === "due" ||
      rawD === "week" ||
      rawD === "this_week" ||
      rawD === "has_due" ||
      rawD === "no_due" ||
      /^\d{4}-\d{2}-\d{2}$/.test(rawD)
    ) {
      return taskDueMatches(t.dueDate, rawD, todayIsoStr, weekEndIsoStr);
    }
  }
  const hay = `${t.text} ${t.node.title} ${t.heading ?? ""}`.toLowerCase();
  return hay.includes(term);
}

export function evaluateTasksWidget(
  allNodes: readonly TrackrNode[],
  cfg: Record<string, string>,
  opts?: DashboardEvalContext & { extraQuery?: string; showCompletedOverride?: boolean },
): TasksWidgetResult {
  const clock = opts?.clock ?? systemClock();
  const hostNodeId = opts?.hostNodeId ?? 0;
  const sourcePages = applyStructuredFilter(
    resolveDashboardScopeNodes(allNodes, cfg, opts),
    allNodes,
    cfg,
    { ...opts, clock },
  );

  const pageMap = new Map<number, TrackrNode>();
  // Include host page first when include_self is enabled so ad-hoc page tasks stay easy to spot.
  if (cfg.include_self === "true" && hostNodeId > 0) {
    const host = allNodes.find((n) => n.id === hostNodeId);
    if (host && isEligibleDashboardNode(host)) pageMap.set(host.id, host);
  }
  const quickAddId = Number(cfg.quick_add_node_id || 0);
  if (quickAddId > 0) {
    const qa = allNodes.find((n) => n.id === quickAddId);
    if (qa && isEligibleDashboardNode(qa)) pageMap.set(qa.id, qa);
  }
  for (const n of sourcePages) pageMap.set(n.id, n);
  const matchedPages = Array.from(pageMap.values());

  const showCompleted = opts?.showCompletedOverride ?? cfg.show_completed === "true";
  const combinedQuery = `${cfg.query || ""} ${opts?.extraQuery || ""}`.trim().toLowerCase();
  const terms = combinedQuery ? combinedQuery.split(/\s+/).filter(Boolean) : [];

  const today = todayOf(clock);
  const todayIsoStr = isoFromEpochDay(today);
  const weekEndIsoStr = isoFromEpochDay(today + 7);
  const cfgDue = (cfg.task_due || "").trim();
  const cfgPrio = (cfg.task_priority || "").trim();
  const cfgTags = (cfg.task_tag || "")
    .split(",")
    .map((s) => s.trim().replace(/^#/, "").toLowerCase())
    .filter(Boolean);

  let openCount = 0;
  let completedCount = 0;
  const tasks: RolledUpTask[] = [];

  for (const page of matchedPages) {
    const pageTasks = extractPageTasks(page, true);
    for (const t of pageTasks) {
      if (cfgDue && !taskDueMatches(t.dueDate, cfgDue, todayIsoStr, weekEndIsoStr)) continue;
      if (cfgPrio && !taskPriorityMatches(t.priority, cfgPrio)) continue;
      if (
        cfgTags.length > 0 &&
        !cfgTags.some((want) => t.tags.some((tg) => tg === want || tg.startsWith(`${want}/`)))
      ) {
        continue;
      }
      if (terms.length > 0 && !terms.every((term) => taskMatchesQueryTerm(t, term, todayIsoStr, weekEndIsoStr))) {
        continue;
      }
      if (t.checked) completedCount += 1;
      else openCount += 1;
      if (!t.checked || showCompleted) {
        tasks.push(t);
      }
    }
  }

  const taskSort = (cfg.task_sort || "").trim();
  if (taskSort === "due_asc") {
    tasks.sort((a, b) => {
      if (a.checked !== b.checked) return a.checked ? 1 : -1;
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate !== b.dueDate) return a.dueDate ? -1 : 1;
      const pa = a.priority ? PRIORITY_RANK[a.priority] : 0;
      const pb = b.priority ? PRIORITY_RANK[b.priority] : 0;
      return pb - pa;
    });
  } else if (taskSort === "priority_desc") {
    tasks.sort((a, b) => {
      if (a.checked !== b.checked) return a.checked ? 1 : -1;
      const pa = a.priority ? PRIORITY_RANK[a.priority] : 0;
      const pb = b.priority ? PRIORITY_RANK[b.priority] : 0;
      if (pa !== pb) return pb - pa;
      if (a.dueDate && b.dueDate && a.dueDate !== b.dueDate) return a.dueDate.localeCompare(b.dueDate);
      if (a.dueDate !== b.dueDate) return a.dueDate ? -1 : 1;
      return 0;
    });
  }

  return {
    sourcePages,
    matchedPages,
    tasks,
    openCount,
    completedCount,
  };
}
