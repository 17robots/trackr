// A page tile: a block that shows one page on its host, kind "page" with the
// page's id in node_id.

import { parseFlatDcf, type ContainerBlock } from "./api";

export const PAGE_TILE = "page";

export function isPageTile(b: { kind: string } | null | undefined): boolean {
  return b?.kind === PAGE_TILE;
}

/** The id of the page a tile's parsed config points at, or 0. */
export function pageTileTargetId(cfg: Record<string, string>): number {
  const id = Number(cfg.node_id || 0);
  return Number.isFinite(id) && id > 0 ? id : 0;
}

/**
 * How a page tile draws: a link row, or the page itself in a card or blended into
 * the text. Text pages wrote "card" and "compact" for the first two; a tile with
 * no display set shows inline when it was made inline.
 */
export function pageTileDisplay(cfg: Record<string, string>): "link" | "card" | "seamless" {
  const display = cfg.display;
  if (display === "seamless") return "seamless";
  if (display === "card" || display === "inline") return "card";
  if (display !== undefined) return "link";
  return cfg.inline === "true" ? "card" : "link";
}

/** What a tile's display is set to: "" a link row, "inline" a card, "seamless" blended in. */
export type TileDisplaySetting = "" | "inline" | "seamless";

/** The tile's config with its display set; display alone decides it from then on. */
export function withTileDisplay(b: ContainerBlock, display: TileDisplaySetting): Record<string, string> {
  const cfg = parseFlatDcf(b.config_dcf);
  cfg.display = display;
  delete cfg.inline;
  return cfg;
}

const NODE_ID_VALUE = /^\s*node_id\s*=\s*"?(\d+)/m;

/** The id of the page a block shows when it is a page tile, else 0. */
export function pageTileTarget(b: { kind: string; config_dcf: string } | null | undefined): number {
  if (!b || !isPageTile(b)) return 0;
  const m = NODE_ID_VALUE.exec(b.config_dcf ?? "");
  return m ? Number(m[1]) : 0;
}
