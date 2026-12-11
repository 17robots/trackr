// Built-in templates: their collection configs, row templates and blocks.
// A template page is copied by the server (core create_page with a
// template, core insert_template); a built-in lives in the app, so its
// blocks are added here one by one through core add_block.

import {
  TEMPLATE_MARKER_PROPS,
  templatePageInput,
  type BuiltinCollection,
  type BuiltinTemplate,
  type PageBlock,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
} from "../api";
import { PAGE_TILE } from "../pageTile";

/** The props a copy of a template or page takes: everything but the template's own markers. */
export function copiedProps(props: Record<string, PropValue>): Record<string, PropValue> {
  const out: Record<string, PropValue> = { ...props };
  for (const k of TEMPLATE_MARKER_PROPS) delete out[k];
  return out;
}

/** A built-in collection's block config: local rows, its views, properties and how rows open. */
export function builtinCollectionConfig(
  title: string,
  spec: BuiltinCollection,
  opts: { openIn?: string } = {},
): Record<string, string> {
  const views = spec.views && spec.views.length > 0
    ? spec.views
    : [{ id: "default", name: "Table", type: "table" as const, filters: [], sortField: "title", sortDir: "asc" as const }];
  return {
    title,
    scope: "local",
    view: views[0].type,
    active_view: views[0].id,
    open_in: opts.openIn ?? spec.openIn ?? "center",
    views_json: JSON.stringify(views),
    ...(spec.fields.length > 0 ? { fields_json: JSON.stringify(spec.fields) } : {}),
  };
}

/** Makes a built-in collection's row templates as template pages scoped to its block. */
export async function makeRowTemplates(
  client: TrackrClient,
  workspaceId: number,
  block: PageBlock,
  spec: BuiltinCollection,
): Promise<TrackrNode[]> {
  const out: TrackrNode[] = [];
  for (const rt of spec.rowTemplates ?? []) {
    out.push(
      await client.createNode(
        workspaceId,
        templatePageInput({ title: rt.name, collection: block, body_md: rt.body_md, props: { ...rt.props, icon: rt.icon } }),
      ),
    );
  }
  return out;
}

/** Adds one block to the page a built-in fills (core add_block, in order). */
export type BuiltinBlockAdder = (kind: string, cfg: Record<string, string>) => Promise<PageBlock>;

/**
 * Builds a built-in template's blocks on page, in order, through `add`: a
 * collection template's rows table, or each block of its list. Answers the
 * pages made (child pages and row templates).
 */
export async function buildBuiltinBlocks(
  client: TrackrClient,
  workspaceId: number,
  b: BuiltinTemplate,
  page: TrackrNode,
  add: BuiltinBlockAdder,
): Promise<TrackrNode[]> {
  const made: TrackrNode[] = [];
  if (b.view === "collection" && b.collection) {
    const table = await add("collection", builtinCollectionConfig(page.title, b.collection));
    made.push(...(await makeRowTemplates(client, workspaceId, table, b.collection)));
    return made;
  }
  for (const spec of b.blocks ?? []) {
    if (spec.kind === "button") {
      await add("button", { label: spec.label, action: spec.action });
    } else if (spec.kind === "page") {
      const child = await client.createNode(workspaceId, {
        title: spec.title,
        parent_id: page.id,
        body_md: spec.body_md,
      });
      made.push(child);
      await add(PAGE_TILE, { title: spec.title, node_id: String(child.id) });
    } else {
      const blk = await add("collection", builtinCollectionConfig(spec.title, spec.collection, { openIn: spec.openIn }));
      made.push(...(await makeRowTemplates(client, workspaceId, blk, spec.collection)));
    }
  }
  return made;
}
