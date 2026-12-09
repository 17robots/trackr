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
