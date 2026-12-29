// A page's view: how a node shows when opened.
//   text        a Markdown page, its blocks in rows between the paragraphs
//   canvas      a free-form canvas
//   collection  a full-page collection
// The server keeps it in view_mode. Empty means the default for where the
// page lives: its collection's row view, else text.

import { isBackingList, isTemplateDescendantId, isTemplateNode, isTemplatesFolderNode, isTrashedNode, type PropValue, type TrackrNode } from "./api";
import { splitCanvasBody } from "./canvasBody";

export type PageView = "text" | "canvas" | "collection";

type ViewSource = { view_mode?: string; props?: Record<string, PropValue> } | null | undefined;

export function asView(v: unknown): PageView | null {
  const s = String(v ?? "").trim();
  if (s === "text" || s === "canvas" || s === "collection") return s;
  return null;
}

/** The view a node chose itself, or null when it takes the default. */
export function explicitView(n: ViewSource): PageView | null {
  return n ? asView(n.view_mode) : null;
}

/** A page whose whole body is one collection. */
export function isCollectionPage(n: RoleSource): boolean {
  return Boolean(n) && pageViewOf(n) === "collection";
}

/** Returns true if a Trackr node is a Canvas diagram page. */
export function isCanvasPageNode(node: ViewSource): boolean {
  return explicitView(node) === "canvas";
}

type RoleSource = { kind?: string; view_mode?: string; props?: Record<string, PropValue> } | null | undefined;

/** A row of a collection: the page carries the collection's tag. */
export function isRow(n: RoleSource): boolean {
  const tag = n?.props?._collection;
  return typeof tag === "string" && tag.trim().length > 0;
}

/** The view a page shows with when nothing else decides it. */
export function pageViewOf(n: RoleSource): PageView {
  return explicitView(n) ?? "text";
}

/**
 * Whether a collection without a tag lists this child of its host. Rows
 * always do; a child that is itself a collection shows its own rows, so it is
 * left out unless the collection makes its new rows collections (rowView, its
 * default row view), which then list as its rows.
 */
export function listsInUntaggedCollection(n: RoleSource, rowView?: PageView | null): boolean {
  if (isBackingList(n)) return false;
  if (rowView === "collection" && explicitView(n) === "collection") return true;
  return isRow(n) || !isCollectionPage(n);
}

const VIEW_ICONS: Record<PageView, string> = {
  text: "¶",
  canvas: "❖",
  collection: "⊞",
};

/** A page's icon: its own, else one for its view. */
export function pageIcon(n: RoleSource, view?: PageView): string {
  const own = n?.props?.icon;
  if (typeof own === "string" && own.trim()) return own.trim();
  return VIEW_ICONS[view ?? pageViewOf(n)];
}

/** The icon for a view on its own (menus, the View column). */
export function viewIcon(view: PageView): string {
  return VIEW_ICONS[view];
}

/** The view a collection's new rows take (item_surface), or null for the default. */
export function collectionRowView(cfg: { item_surface?: string }): PageView | null {
  return asView(cfg.item_surface);
}

/**
 * How many pages a collection page holds (its direct children, without
 * templates or trashed pages). Only these count: grandchildren belong to the
 * row pages themselves.
 */
export function pageRowCount(n: { id: number }, all: readonly TrackrNode[]): number {
  const allowTemplates = isTemplatesFolderNode(n.id) || isTemplateDescendantId(n.id);
  let count = 0;
  for (const x of all) {
    if (x.parent_id !== n.id) continue;
    if (isTrashedNode(x) || (!allowTemplates && isTemplateNode(x)) || isBackingList(x)) continue;
    if (!isRow(x) && isCollectionPage(x)) continue;
    count += 1;
  }
  return count;
}

/** The label a view shows in a collection's view column, with its row count. */
export function viewCellText(n: TrackrNode, all: readonly TrackrNode[]): string {
  const v = pageViewOf(n);
  if (v !== "collection") return VIEW_LABELS[v];
  const count = pageRowCount(n, all);
  return `${VIEW_LABELS[v]} · ${count}`;
}

export const VIEW_LABELS: Record<PageView, string> = {
  text: "Page",
  canvas: "Canvas",
  collection: "Collection",
};

/** A view's name in the view picker. */
export const VIEW_NAMES: Record<PageView, string> = {
  text: "Text",
  canvas: "Canvas",
  collection: "Collection",
};

/** The views a page can switch between, in picker order. */
export const PAGE_VIEWS: readonly PageView[] = ["text", "canvas", "collection"];

/** Whether a canvas body holds any cards. */
function canvasHasCards(body: string): boolean {
  const diagram = splitCanvasBody(body).diagram;
  if (!diagram.trim()) return false;
  try {
    const parsed = JSON.parse(diagram) as { nodes?: unknown };
    return Array.isArray(parsed?.nodes) && parsed.nodes.length > 0;
  } catch {
    // Text a canvas can't read would be dropped by the canvas, so keep it.
    return true;
  }
}

/**
 * Why a page can't switch from one view to another, or null when it can. A
 * canvas keeps its body as canvas data, so only an empty page becomes a
 * canvas and only an empty canvas becomes anything else.
 */
export function viewSwitchBlocked(current: PageView, target: PageView, body: string): string | null {
  if (current === target) return null;
  if (target === "canvas" && body.trim()) return "Only an empty page can become a canvas";
  if (current === "canvas" && canvasHasCards(body)) return "A canvas with cards keeps its view";
  return null;
}
