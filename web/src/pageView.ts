// A page's view: how a node shows when opened.
//   text        a Markdown page
//   layout      a grid of blocks
//   canvas      a free-form canvas
//   collection  a full-page collection
// The server keeps it in view_mode. Empty means the default for where the
// page lives: its collection's row view, else layout for the older
// "container" kind and text for everything else.

import type { PropValue, TrackrNode } from "./api";
import { splitCanvasBody } from "./canvasBody";

export type PageView = "text" | "layout" | "canvas" | "collection";

type ViewSource = { view_mode?: string; props?: Record<string, PropValue> } | null | undefined;

function asView(v: unknown): PageView | null {
  const s = String(v ?? "").trim();
  if (s === "text" || s === "layout" || s === "canvas" || s === "collection") return s;
  if (s === "database") return "collection";
  return null;
}

/**
 * The view a node chose itself, or null when it takes the default. Also reads
 * the older spellings that templates saved before views existed (_surface,
 * page_view, source_format).
 */
export function explicitView(n: ViewSource): PageView | null {
  if (!n) return null;
  const own = asView(n.view_mode);
  if (own) return own;
  const p = n.props;
  if (!p) return null;
  if (p.page_view === "canvas" || p.source_format === "obsidian_canvas") return "canvas";
  const surface = String(p._surface ?? "").trim();
  if (surface === "grid") return "layout";
  if (surface === "doc") return "text";
  return null;
}

/** The view pages made from a template take: its node's view, else its saved props. */
export function templateView(
  props: Record<string, PropValue> | undefined,
  view?: string,
): PageView | null {
  return explicitView({ view_mode: view, props });
}

/** A page whose whole body is one collection. */
export function isCollectionPage(n: Pick<TrackrNode, "view_mode"> | null | undefined): boolean {
  return asView(n?.view_mode) === "collection";
}

/** The legacy item_surface of a collection's rows ("grid"/"doc") as a view. */
export function surfaceToView(s: unknown): PageView | null {
  if (s === "grid") return "layout";
  if (s === "doc") return "text";
  return asView(s);
}

type RoleSource = { kind?: string; view_mode?: string; props?: Record<string, PropValue> } | null | undefined;

/** A row of a collection: the page carries the collection's tag. */
export function isRow(n: RoleSource): boolean {
  const tag = n?.props?._collection;
  return typeof tag === "string" && tag.trim().length > 0;
}

/** The view a page shows with when nothing else decides it. */
export function pageViewOf(n: RoleSource): PageView {
  return explicitView(n) ?? (n?.kind === "container" ? "layout" : "text");
}

/** Whether a page's body is a grid of blocks or a list of rows rather than text. */
export function isLayoutOrCollection(n: RoleSource): boolean {
  if (!n) return false;
  const v = pageViewOf(n);
  return v === "layout" || v === "collection";
}

/**
 * Whether a collection without a tag lists this child of its host. Rows
 * always do; a child that is itself a layout or a collection shows its own
 * blocks or rows, so it is left out unless the collection asks for those
 * (the older item_kind "container"), or makes its new rows collections
 * (rowView, its default row view), which then list as its rows.
 */
export function listsInUntaggedCollection(n: RoleSource, itemKind?: string, rowView?: PageView | null): boolean {
  if (itemKind === "container") return isLayoutOrCollection(n);
  if (rowView === "collection" && explicitView(n) === "collection") return true;
  return isRow(n) || !isLayoutOrCollection(n);
}

const VIEW_ICONS: Record<PageView, string> = {
  text: "¶",
  layout: "▣",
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

/**
 * The view a collection's new rows take: item_surface holds a view (older
 * blocks saved "grid" or "doc" there), else the older item_kind "container"
 * meant layout rows. Null leaves the row on the default.
 */
export function collectionRowView(cfg: { item_surface?: string; item_kind?: string }): PageView | null {
  const v = surfaceToView(cfg.item_surface);
  if (v) return v;
  return cfg.item_kind === "container" ? "layout" : null;
}

/**
 * How many pages a collection page holds (its direct children, without
 * templates or trashed pages). Only these count: grandchildren belong to the
 * row pages themselves.
 */
export function pageRowCount(n: { id: number }, all: readonly TrackrNode[]): number {
  let count = 0;
  for (const x of all) {
    if (x.parent_id !== n.id) continue;
    const p = x.props;
    if (p._trashed || p._collection_template || p._page_template) continue;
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
  layout: "Layout",
  canvas: "Canvas",
  collection: "Collection",
};

/** A view's name in the view picker. */
export const VIEW_NAMES: Record<PageView, string> = {
  text: "Text",
  layout: "Layout",
  canvas: "Canvas",
  collection: "Collection",
};

/** The views a page can switch between, in picker order. */
export const PAGE_VIEWS: readonly PageView[] = ["text", "layout", "canvas", "collection"];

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
