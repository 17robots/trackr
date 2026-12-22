// Built-in templates: their collection configs, row templates and blocks.
// A template page is copied by the server (core create_page with a
// template, core insert_template); a built-in lives in the app, so its
// blocks are added here one by one through core add_block.

import {
  encodeFlatDcf,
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

export interface BuiltinBuildResult {
  pages: TrackrNode[];
  blocks: PageBlock[];
}

/**
 * Builds a built-in template's backing collections and blocks on page, in order,
 * through `add`. Answers the extra pages and blocks made (child pages, backing
 * collections + their blocks, and row templates).
 */
export async function buildBuiltinBlocks(
  client: TrackrClient,
  workspaceId: number,
  b: BuiltinTemplate,
  page: TrackrNode,
  add: BuiltinBlockAdder,
): Promise<BuiltinBuildResult> {
  const pages: TrackrNode[] = [];
  const blocks: PageBlock[] = [];
  if (b.view === "collection" && b.collection) {
    const table = await add("collection", builtinCollectionConfig(page.title, b.collection));
    pages.push(...(await makeRowTemplates(client, workspaceId, table, b.collection)));
    return { pages, blocks };
  }

  const refBlocks = new Map<string, PageBlock>();
  const refSpecs = new Map<string, BuiltinCollection>();

  // 1. Create any backing child collections (optionally sidebar-hidden) so blocks on the page can link to them.
  for (const bc of b.backingCollections ?? []) {
    const madeCol = await client.createPage(workspaceId, {
      title: bc.title,
      parent_id: page.id,
      view_mode: "collection",
      own_blocks: true,
      ...(bc.sidebarHidden ? { props: { _sidebar_hidden: "true" } } : {}),
    });
    pages.push(madeCol.node, ...madeCol.pages);
    blocks.push(...madeCol.blocks);
    const added = await client.addBlock(workspaceId, madeCol.node.id, {
      kind: "collection",
      config_dcf: encodeFlatDcf(builtinCollectionConfig(bc.title, bc.collection)),
    });
    blocks.push(added.block);
    refBlocks.set(bc.ref, added.block);
    refSpecs.set(bc.ref, bc.collection);
    pages.push(...(await makeRowTemplates(client, workspaceId, added.block, bc.collection)));
  }

  // 2. Add each block on the host page in order, wiring any sourceRef/targetRef IDs.
  for (const spec of b.blocks ?? []) {
    if (spec.kind === "button") {
      await add("button", { label: spec.label, action: spec.action });
    } else if (spec.kind === "page") {
      const child = await client.createNode(workspaceId, {
        title: spec.title,
        parent_id: page.id,
        body_md: spec.body_md,
      });
      pages.push(child);
      await add(PAGE_TILE, { title: spec.title, node_id: String(child.id) });
    } else if (spec.kind === "collection") {
      const refTarget = spec.sourceRef ? refBlocks.get(spec.sourceRef) : undefined;
      if (refTarget) {
        const refCol = spec.sourceRef ? refSpecs.get(spec.sourceRef) : undefined;
        const views =
          spec.views && spec.views.length > 0
            ? spec.views
            : [{ id: "default", name: "Table", type: "table" as const, filters: [], sortField: "title", sortDir: "asc" as const }];
        const blk = await add("collection", {
          title: spec.title,
          scope: "custom",
          source_collections: String(refTarget.id),
          view: views[0].type,
          active_view: views[0].id,
          open_in: spec.openIn ?? "side",
          views_json: JSON.stringify(views),
          ...(refCol && refCol.fields.length > 0 ? { fields_json: JSON.stringify(refCol.fields) } : {}),
        });
        if (spec.ref) refBlocks.set(spec.ref, blk);
      } else if (spec.collection) {
        const blk = await add("collection", builtinCollectionConfig(spec.title, spec.collection, { openIn: spec.openIn }));
        if (spec.ref) {
          refBlocks.set(spec.ref, blk);
          refSpecs.set(spec.ref, spec.collection);
        }
        pages.push(...(await makeRowTemplates(client, workspaceId, blk, spec.collection)));
      }
    } else if (spec.kind === "tasks") {
      const refTarget = spec.sourceRef ? refBlocks.get(spec.sourceRef) : undefined;
      await add("tasks", {
        title: spec.title,
        ...(spec.config ?? {}),
        ...(refTarget ? { scope: "custom", source_collections: String(refTarget.id) } : {}),
      });
    } else if (spec.kind === "form") {
      const refTarget = spec.targetRef ? refBlocks.get(spec.targetRef) : undefined;
      await add("form", {
        title: spec.title,
        ...(spec.config ?? {}),
        ...(refTarget ? { target_kind: "collection", collection_block_id: String(refTarget.id) } : {}),
      });
    } else if (spec.kind === "metric" || spec.kind === "query") {
      const refTarget = spec.sourceRef ? refBlocks.get(spec.sourceRef) : undefined;
      await add(spec.kind, {
        title: spec.title,
        ...(spec.config ?? {}),
        ...(refTarget ? { scope: "custom", source_collections: String(refTarget.id) } : {}),
      });
    }
  }
  return { pages, blocks };
}
