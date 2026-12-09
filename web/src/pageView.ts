// A page's view: how a node shows when opened.
//   text        a Markdown page
//   layout      a grid of blocks
//   canvas      a free-form canvas
//   collection  a full-page collection
// The server keeps it in view_mode. Empty means the default for where the
// page lives: its collection's row view, else layout for containers and text
// for everything else.

import type { PropValue, TrackrNode } from "./api";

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

/** A container whose whole page is one collection. */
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

/**
 * A hub: a page that shows a layout or a collection. It is what used to be a
 * container: it lists in the sidebar tree, hosts blocks, and pages can move
 * into it. A collection row can be a hub too.
 */
export function isHub(n: RoleSource): boolean {
  if (!n) return false;
  const v = explicitView(n);
  if (v) return v === "layout" || v === "collection";
  return n.kind === "container";
}

/** A hub that is not a row of some collection (it never lists as a row). */
export function isStandaloneHub(n: RoleSource): boolean {
  return isHub(n) && !isRow(n);
}

/** The view a page shows with when nothing else decides it. */
export function pageViewOf(n: RoleSource): PageView {
  return explicitView(n) ?? (n?.kind === "container" ? "layout" : "text");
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
 * Whether a page fits a collection's old item_kind when the collection has no
 * tag and picks rows from its host's children: "container" takes hubs, the
 * rest take every other page.
 */
export function matchesItemKind(n: RoleSource, itemKind: string | undefined): boolean {
  return itemKind === "container" ? isHub(n) : !isStandaloneHub(n);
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
