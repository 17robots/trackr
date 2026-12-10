// What a peek shows of a page's body: a short, read-only summary per view.
// A layout page lists its blocks, a collection page its first rows and a
// canvas page a few of its cards. Text pages render their Markdown instead
// (PagePeek), so they need nothing here.

import {
  mergeCollectionForm,
  parseCollectionFields,
  parseFlatDcf,
  parseSavedViews,
  resolveCollectionNodes,
  isTemplateNode,
  isTrashedNode,
  type ContainerBlock,
  type ModelForm,
  type TrackrNode,
} from "./api";
import { parseCanvasDocument, canvasFileDisplayTitle } from "./canvasDiagram";
import { collectColumns, fieldValueOf, matchesFilters } from "./collectionEngine";
import { sortByManualOrder, sortByRules } from "./collection/collectionHelpers";
import { parseCsvList } from "./gridLayout";
import { pageIcon, pageViewOf, VIEW_LABELS } from "./pageView";

/** One line of a layout page's block list. */
export interface PeekBlockItem {
  blockId: number;
  icon: string;
  title: string;
  /** Row count, a page's view, and the like. */
  meta: string;
  /** 1 for a block inside a section. */
  depth: 0 | 1;
}

const COLLECTION_KINDS = new Set(["collection", "hoist", "containers"]);

function countLabel(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** How a block reads in a list: icon, title and a short note. */
export function peekBlockItem(
  block: ContainerBlock,
  allNodes: TrackrNode[],
  allBlocks: ContainerBlock[],
  depth: 0 | 1 = 0,
): PeekBlockItem {
  const cfg = parseFlatDcf(block.config_dcf);
  const nodeById = (raw: string | undefined) => {
    const id = Number(raw || 0);
    return id > 0 ? (allNodes.find((n) => n.id === id) ?? null) : null;
  };
  const base = { blockId: block.id, depth };
  if (block.kind === "section") {
    return { ...base, icon: "▾", title: cfg.title || "Section", meta: "" };
  }
  if (COLLECTION_KINDS.has(block.kind)) {
    const rows = resolveCollectionNodes(block, allNodes, allBlocks).length;
    const fallback = block.kind === "containers" ? "Pages" : "Collection";
    return { ...base, icon: "⊞", title: cfg.title || fallback, meta: countLabel(rows, "row", "rows") };
  }
  if (block.kind === "container") {
    const target = nodeById(cfg.container_id);
    return {
      ...base,
      icon: pageIcon(target),
      title: target?.title || cfg.title || "Page",
      meta: target ? VIEW_LABELS[pageViewOf(target)] : "",
    };
  }
  if (block.kind === "button") {
    return { ...base, icon: "▷", title: cfg.label || "Action", meta: "Button" };
  }
  const target = nodeById(cfg.node_id);
  return {
    ...base,
    icon: target ? pageIcon(target) : "¶",
    title: target?.title || cfg.title || "Notes",
    meta: target ? VIEW_LABELS[pageViewOf(target)] : "",
  };
}

/**
 * A layout page's blocks in reading order (top to bottom, left to right),
 * each section followed by the blocks inside it.
 */
export function peekLayoutItems(
  blocks: ContainerBlock[],
  allNodes: TrackrNode[],
  allBlocks: ContainerBlock[],
): PeekBlockItem[] {
  const sectionOf = (b: ContainerBlock) => Number(parseFlatDcf(b.config_dcf).section_id || 0);
  const sectionIds = new Set(blocks.filter((b) => b.kind === "section").map((b) => b.id));
  const byPosition = (a: ContainerBlock, b: ContainerBlock) => a.y - b.y || a.x - b.x || a.id - b.id;
  const top = blocks
    .filter((b) => b.kind === "section" || !sectionIds.has(sectionOf(b)))
    .sort(byPosition);
  const out: PeekBlockItem[] = [];
  for (const b of top) {
    out.push(peekBlockItem(b, allNodes, allBlocks, 0));
    if (b.kind !== "section") continue;
    const inside = blocks.filter((x) => x.kind !== "section" && sectionOf(x) === b.id).sort(byPosition);
    for (const c of inside) out.push(peekBlockItem(c, allNodes, allBlocks, 1));
  }
  return out;
}

/** The collection block a collection page shows in full: its first one. */
export function peekPrimaryCollection(blocks: ContainerBlock[]): ContainerBlock | null {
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
  blocks: ContainerBlock[],
  allNodes: TrackrNode[],
  allBlocks: ContainerBlock[],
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
    const models = parseCsvList(cfg.models || cfg.model);
    form = mergeCollectionForm(
      models[0] ? formsByModel[models[0]] : undefined,
      parseCollectionFields(cfg),
      cfg.title || "Collection",
    );
    extra = parseCsvList(cfg.extra_fields);
    const views = parseSavedViews(cfg, "table");
    const view = views.find((v) => v.id === cfg.active_view) ?? views[0];
    hidden = new Set(view.hiddenCols ?? []);
    const valueOf = (n: TrackrNode, field: string) => fieldValueOf(n, field, allNodes, form, formsByModel);
    rows = resolveCollectionNodes(block, allNodes, allBlocks).filter(
      (n) => view.filters.length === 0 || matchesFilters(n, view.filters, allNodes, form, formsByModel),
    );
    if (view.sortField === "manual" && !view.sorts?.length && view.manualOrder?.length) {
      rows = sortByManualOrder(rows, view.manualOrder);
    } else {
      const rules = view.sorts?.length ? view.sorts : [{ field: view.sortField || "title", dir: view.sortDir || "asc" }];
      rows = sortByRules(rows, rules, valueOf);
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

/** A canvas page in a line: how many cards and links, and a few card titles. */
export interface PeekCanvasSummary {
  cards: number;
  links: number;
  titles: string[];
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
  return { cards: doc.nodes.filter((n) => n.type !== "group").length, links: doc.edges.length, titles };
}
