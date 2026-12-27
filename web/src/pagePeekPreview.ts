// What a peek shows of a page's body: a short, read-only summary per view.
// A collection page lists its first rows and a canvas page a few of its
// cards. Text pages render their Markdown instead (PagePeek), with a chip per
// block from peekBlockItem.

import {
  parseCsvStrings,
  mergeCollectionForm,
  parseCollectionFields,
  parseFlatDcf,
  parseSavedViews,
  resolveCollectionNodes,
  isTemplateNode,
  isTrashedNode,
  type PageBlock,
  type ModelForm,
  type TrackrNode,
} from "./api";
import {
  computeCanvasBounds,
  parseCanvasDocument,
  canvasFileDisplayTitle,
  resolveCanvasColor,
  type CanvasDocument,
} from "./canvasDiagram";
import { collectColumns, fieldValueOf, matchesFilters } from "./collectionEngine";
import { sortByManualOrder, sortByRules } from "./collection/collectionHelpers";
import { pageTileTargetId } from "./pageTile";
import { pageIcon, pageViewOf, VIEW_LABELS } from "./pageView";

/** How one block reads in a peek. */
export interface PeekBlockItem {
  blockId: number;
  icon: string;
  title: string;
  /** Row count, a page's view, and the like. */
  meta: string;
}

const COLLECTION_KINDS = new Set(["collection"]);

function countLabel(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** How a block reads in a list: icon, title and a short note. */
export function peekBlockItem(
  block: PageBlock,
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
): PeekBlockItem {
  const cfg = parseFlatDcf(block.config_dcf);
  const nodeById = (id: number) => (id > 0 ? (allNodes.find((n) => n.id === id) ?? null) : null);
  const base = { blockId: block.id };
  if (COLLECTION_KINDS.has(block.kind)) {
    const rows = resolveCollectionNodes(block, allNodes, allBlocks).length;
    return { ...base, icon: "⊞", title: cfg.title || "Collection", meta: countLabel(rows, "row", "rows") };
  }
  if (block.kind === "button") {
    return { ...base, icon: "▷", title: cfg.label || "Action", meta: "Button" };
  }
  // A page tile, in any spelling, and whatever else names a page.
  const target = nodeById(pageTileTargetId(cfg));
  return {
    ...base,
    icon: target ? pageIcon(target) : "¶",
    title: target?.title || cfg.title || "Page",
    meta: target ? VIEW_LABELS[pageViewOf(target)] : "",
  };
}

/** The collection block a collection page shows in full: its first one. */
export function peekPrimaryCollection(blocks: PageBlock[]): PageBlock | null {
  return blocks.find((b) => COLLECTION_KINDS.has(b.kind)) ?? null;
}

/** A collection page's first rows, with a few of the fields its view shows. */
export interface PeekCollectionRows {
  rows: { node: TrackrNode; values: string[] }[];
  fields: string[];
  total: number;
}

/**
 * The rows a collection page shows first, in its active view's filter and
 * order, with up to `maxFields` of the columns that have values. A page
 * without a collection block lists its child pages, as its full page does.
 */
export function peekCollectionRows(
  page: TrackrNode,
  blocks: PageBlock[],
  allNodes: TrackrNode[],
  allBlocks: PageBlock[],
  formsByModel: Record<string, ModelForm>,
  limit = 8,
  maxFields = 3,
): PeekCollectionRows {
  const block = peekPrimaryCollection(blocks);
  let rows: TrackrNode[];
  let form: ModelForm | undefined;
  let extra: string[] = [];
  let hidden = new Set<string>();
  if (block) {
    const cfg = parseFlatDcf(block.config_dcf);
    const models = parseCsvStrings(cfg.models || cfg.model);
    form = mergeCollectionForm(
      models[0] ? formsByModel[models[0]] : undefined,
      parseCollectionFields(cfg),
      cfg.title || "Collection",
    );
    extra = parseCsvStrings(cfg.extra_fields);
    const views = parseSavedViews(cfg, "table");
    const view = views.find((v) => v.id === cfg.active_view) ?? views[0];
    hidden = new Set(view.hiddenCols ?? []);
    const getValue = (n: TrackrNode, field: string) => fieldValueOf(n, field, allNodes, form, formsByModel);
    rows = resolveCollectionNodes(block, allNodes, allBlocks).filter(
      (n) => view.filters.length === 0 || matchesFilters(n, view.filters, allNodes, form, formsByModel),
    );
    if (view.sortField === "manual" && !view.sorts?.length && view.manualOrder?.length) {
      rows = sortByManualOrder(rows, view.manualOrder);
    } else {
      const rules = view.sorts?.length ? view.sorts : [{ field: view.sortField || "title", dir: view.sortDir || "asc" }];
      rows = sortByRules(rows, rules, getValue);
    }
  } else {
    rows = allNodes
      .filter((n) => n.parent_id === page.id && !isTemplateNode(n) && !isTrashedNode(n))
      .sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
  }
  const shown = rows.slice(0, limit);
  const fields = collectColumns(shown, form, extra)
    .filter((c) => c !== "title" && !hidden.has(c))
    .filter((c) => shown.some((n) => fieldValueOf(n, c, allNodes, form, formsByModel).trim() !== ""))
    .slice(0, maxFields);
  return {
    rows: shown.map((node) => ({
      node,
      values: fields.map((f) => fieldValueOf(node, f, allNodes, form, formsByModel)),
    })),
    fields,
    total: rows.length,
  };
}

/** A canvas page in a line: how many cards and links, a few card titles, and miniature spatial preview geometry. */
export interface PeekCanvasSummary {
  cards: number;
  groups: number;
  links: number;
  titles: string[];
  doc: CanvasDocument;
  viewBox: string | null;
}

export function peekCanvasSummary(body: string, limit = 6): PeekCanvasSummary {
  const doc = parseCanvasDocument(body);
  const titles: string[] = [];
  for (const n of doc.nodes) {
    if (titles.length >= limit) break;
    let t = "";
    if (n.type === "text") t = (n.text ?? "").split(/\r?\n/).find((l) => l.trim())?.replace(/^#+\s*/, "") ?? "";
    else if (n.type === "file") t = canvasFileDisplayTitle(n.file ?? "");
    else if (n.type === "link") t = n.url ?? "";
    else t = n.label ?? "";
    t = t.trim();
    if (t) titles.push(t);
  }
  const bounds = computeCanvasBounds(doc.nodes);
  const pad = bounds ? Math.max(40, Math.min(bounds.width, bounds.height) * 0.08) : 0;
  const viewBox = bounds
    ? `${Math.round(bounds.minX - pad)} ${Math.round(bounds.minY - pad)} ${Math.round(bounds.width + pad * 2)} ${Math.round(bounds.height + pad * 2)}`
    : null;
  return {
    cards: doc.nodes.filter((n) => n.type !== "group").length,
    groups: doc.nodes.filter((n) => n.type === "group").length,
    links: doc.edges.length,
    titles,
    doc,
    viewBox,
  };
}

export { resolveCanvasColor };
