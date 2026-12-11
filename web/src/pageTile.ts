// A page tile: a block that shows one page on its host, kind "page" with the
// page's id in node_id.

import { parseFlatDcf, type PageBlock } from "./api";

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
 * How a page tile draws, from its one key `display`: "card" the page in a card
 * (a collection page: its table), "seamless" blended into the text, anything
 * else a link row. Older encodings are rewritten once by core (unify.dyn).
 */
export function pageTileDisplay(cfg: Record<string, string>): "link" | "card" | "seamless" {
  if (cfg.display === "seamless") return "seamless";
  if (cfg.display === "card") return "card";
  return "link";
}

/** What a tile's display is set to: "" a link row, "card" a card, "seamless" blended in. */
export type TileDisplaySetting = "" | "card" | "seamless";

/** The tile's config with its display set: the one way a tile's display is written. */
export function withTileDisplay(b: PageBlock, display: TileDisplaySetting): Record<string, string> {
  const cfg = parseFlatDcf(b.config_dcf);
  cfg.display = display;
  return cfg;
}

const NODE_ID_VALUE = /^\s*node_id\s*=\s*"?(\d+)/m;

/** The id of the page a block shows when it is a page tile, else 0. */
export function pageTileTarget(b: { kind: string; config_dcf: string } | null | undefined): number {
  if (!b || !isPageTile(b)) return 0;
  const m = NODE_ID_VALUE.exec(b.config_dcf ?? "");
  return m ? Number(m[1]) : 0;
}
