import { isTrashedNode, type BaseFilterOp, type TrackrNode } from "../api";
import { rowHolds, systemClock, type FilterClock } from "../filterEval";

export type MetricAggKind = "count" | "sum" | "avg" | "min" | "max" | "pct_done" | "filled";

export interface MetricResult {
  value: number;
  formatted: string;
  count: number;
  totalCount: number;
  percent: number | null;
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

function scopeNodes(nodes: readonly TrackrNode[], cfg: Record<string, string>): TrackrNode[] {
  const tag = (cfg.collection_tag || "").trim();
  const model = (cfg.model || "").trim();
  return nodes.filter((n) => {
    if (isTrashedNode(n)) return false;
    if (tag && String(n.props._collection ?? "") !== tag) return false;
    if (model && !n.models.includes(model)) return false;
    return true;
  });
}

function applyStructuredFilter(
  nodes: TrackrNode[],
  cfg: Record<string, string>,
  clock: FilterClock = systemClock(),
): TrackrNode[] {
  const field = (cfg.filter_field || "").trim();
  if (!field) return nodes;
  const op = ((cfg.filter_op || "is").trim() || "is") as BaseFilterOp;
  const val = cfg.filter_value ?? "";
  return nodes.filter((n) => {
    const raw =
      field === "title"
        ? n.title
        : field === "updated_at"
          ? n.updated_at
          : String(n.props[field] ?? "");
    return rowHolds(raw, { field, op, value: val }, clock);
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

export function evaluateMetricWidget(
  allNodes: readonly TrackrNode[],
  cfg: Record<string, string>,
  clock: FilterClock = systemClock(),
): MetricResult {
  const scoped = scopeNodes(allNodes, cfg);
  const items = applyStructuredFilter(scoped, cfg, clock);
  const metric = ((cfg.metric || "count").trim() || "count") as MetricAggKind;
  const field = (cfg.field || "").trim();
  const prefix = cfg.prefix ?? "";
  const suffix = cfg.suffix ?? (metric === "pct_done" ? "%" : "");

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

  return {
    value,
    formatted: `${prefix}${formatNumber(value, metric)}${suffix}`,
    count: items.length,
    totalCount: scoped.length,
    percent,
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
  clock: FilterClock = systemClock(),
): QueryResult {
  let items = applyStructuredFilter(scopeNodes(allNodes, cfg), cfg, clock);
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
