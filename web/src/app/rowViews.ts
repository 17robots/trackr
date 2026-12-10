// What a new page needs to open in its view from the start. A collection's
// default row view (item_surface) of text or layout is read as a row opens, but a
// canvas needs its diagram and a collection its table of rows, so a new row of a
// collection with those defaults is made with its view, its data and its table.

import { encodeFlatDcf, type ContainerBlock, type TrackrClient, type TrackrNode } from "../api";
import { emptyCanvasJson } from "../canvasDiagram";
import type { PageView } from "../pageView";
import { collectionRowViewForNode } from "./nodeInheritance";

/** A new collection page's own table: local rows (its child pages), one Table view. */
export function fullPageCollectionConfig(title: string): Record<string, string> {
  const views = [{ id: "default", name: "Table", type: "table", filters: [], sortField: "title", sortDir: "asc" }];
  return {
    title,
    scope: "local",
    view: "table",
    active_view: "default",
    open_in: "center",
    views_json: JSON.stringify(views),
  };
}

/**
 * The view a new row must be made with because its collection gives its rows a
 * canvas or a collection view, else null (the row reads text or layout as it opens).
 */
export function newRowView(
  row: Pick<TrackrNode, "parent_id" | "kind" | "models" | "props">,
  allBlocks: ContainerBlock[],
  collectionBlockId?: number | null,
): PageView | null {
  // An id no block can name, so the row is not taken for a tiled page.
  const draft: TrackrNode = { id: -1, workspace_id: 0, title: "", body_md: "", view_mode: "", updated_at: "", ...row };
  const v = collectionRowViewForNode(draft, allBlocks, collectionBlockId ?? undefined);
  return v === "canvas" || v === "collection" ? v : null;
}

/** A new page's body for its view: a canvas starts with an empty diagram. */
export function bodyForView(view: PageView | null | undefined, body: string): string {
  return view === "canvas" && !body.trim() ? emptyCanvasJson() : body;
}

/** Gives a new collection page its table of rows. */
export function addRowsTable(client: TrackrClient, workspaceId: number, page: TrackrNode): Promise<ContainerBlock> {
  return client.upsertBlock(workspaceId, page.id, {
    kind: "collection",
    config_dcf: encodeFlatDcf(fullPageCollectionConfig(page.title)),
    x: 0,
    y: 0,
    w: 12,
    h: 8,
  });
}
