// Filling a new page from a template: copying a template page's blocks (with
// the pages its tiles show and the row templates of its collections, each
// with their own blocks), or building a built-in template's blocks. Every
// path that makes a page from a template goes through fillFromTemplate, and
// inserting a template into a page through insertTemplateContent, which
// copies the same way.

import {
  encodeFlatDcf,
  isCanvasBlock,
  parseFlatDcf,
  TEMPLATE_MARKER_PROPS,
  templateCollectionId,
  templatePageInput,
  type BuiltinCollection,
  type BuiltinTemplate,
  type PageBlock,
  type PageTemplate,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
} from "../api";
import { isPageTile, PAGE_TILE, pageTileTargetId } from "../pageTile";
import { formatEmbedMarker, normalizeBlockMarkers, parseBody, writeBody } from "../docEmbeds";
import { topLevelOf } from "../canvas/canvasModel";

function makeUniqueCollectionTag(prefix = "col"): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

/**
 * Prepare a block's config for cloning onto a new host node:
 * - Local/custom collections with a `collection_tag` get a fresh isolated tag so instances never collide.
 * - Global linked collections keep their shared tag.
 */
export function prepareClonedBlockConfig(
  kind: PageBlock["kind"],
  configDcf: string,
  makeTag: () => string = makeUniqueCollectionTag,
): Record<string, string> {
  const cfg = parseFlatDcf(configDcf);
  if (kind === "collection") {
    const scope = (cfg.scope || "local").trim();
    const existingTag = (cfg.collection_tag || "").trim();
    if (existingTag && scope !== "global") {
      cfg.collection_tag = makeTag();
    }
  }
  return cfg;
}

/**
 * Second-pass ID remapping on a cloned block's config:
 * - `section_id` remaps via `blockIdMap`
 * - `source_collections` CSV remaps any ID in `blockIdMap` (so union/overview tables point to the new sibling tables)
 * - `source_containers` CSV remaps `sourceNodeId` -> `targetNodeId`
 */
export function remapClonedBlockRefs(
  configDcf: string,
  opts: {
    blockIdMap: Map<number, number>;
    sourceNodeId?: number;
    targetNodeId: number;
  },
): { nextDcf: string; changed: boolean } {
  const cfg = parseFlatDcf(configDcf);
  let changed = false;

  if (cfg.section_id) {
    const oldSec = Number(cfg.section_id);
    const mapped = opts.blockIdMap.get(oldSec);
    if (mapped !== undefined && String(mapped) !== cfg.section_id) {
      cfg.section_id = String(mapped);
      changed = true;
    }
  }

  if (cfg.source_collections) {
    const ids = cfg.source_collections
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const nextIds = ids.map((raw) => {
      const n = Number(raw);
      const mapped = Number.isFinite(n) ? opts.blockIdMap.get(n) : undefined;
      if (mapped !== undefined) {
        changed = true;
        return String(mapped);
      }
      return raw;
    });
    if (changed) cfg.source_collections = nextIds.join(",");
  }

  if (cfg.source_containers && opts.sourceNodeId !== undefined) {
    const ids = cfg.source_containers
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    let contChanged = false;
    const nextIds = ids.map((raw) => {
      if (Number(raw) === opts.sourceNodeId) {
        contChanged = true;
        return String(opts.targetNodeId);
      }
      return raw;
    });
    if (contChanged) {
      cfg.source_containers = nextIds.join(",");
      changed = true;
    }
  }

  return {
    nextDcf: changed ? encodeFlatDcf(cfg) : configDcf,
    changed,
  };
}

/**
 * Rewrites the block ids in a body's rows using `blockIdMap`; their text cells stay as they are.
 */
export function remapEmbedMarkersInBody(
  bodyMd: string,
  blockIdMap: Map<number, number>,
): string {
  if (!bodyMd || blockIdMap.size === 0) return bodyMd;
  const parts = parseBody(bodyMd).map((p) =>
    p.kind === "line"
      ? p
      : {
          ...p,
          row: p.row.map((c) => ({
            ...c,
            items: c.items.map((x) => (typeof x === "number" ? (blockIdMap.get(x) ?? x) : x)),
          })),
        },
  );
  return writeBody(parts);
}

/** A page filled from a template, and everything made for it. */
export interface FilledPage {
  page: TrackrNode;
  createdBlocks: PageBlock[];
  createdNodes: TrackrNode[];
}

interface CloneCtx {
  client: TrackrClient;
  workspaceId: number;
  allBlocks: PageBlock[];
  allNodes: Map<number, TrackrNode>;
  blockIdMap: Map<number, number>;
  createdBlocks: PageBlock[];
  createdNodes: TrackrNode[];
}

// Pages inside pages are copied this deep at most.
const MAX_DEPTH = 8;

/** The props a copy of a template or page takes: everything but the template's own markers. */
export function copiedProps(props: Record<string, PropValue>): Record<string, PropValue> {
  const out: Record<string, PropValue> = { ...props };
  for (const k of TEMPLATE_MARKER_PROPS) delete out[k];
  return out;
}

/** A copy of page under parentId with its blocks, and the pages and row templates they hold. */
async function copyPage(
  ctx: CloneCtx,
  page: TrackrNode,
  parentId: number,
  props: Record<string, PropValue> | undefined,
  depth: number,
): Promise<TrackrNode> {
  const created = await ctx.client.createNode(ctx.workspaceId, {
    title: page.title || "Page",
    parent_id: parentId,
    body_md: page.body_md,
    view_mode: page.view_mode,
    models: page.models,
    props,
    own_blocks: true,
  });
  const saved = await cloneBlocksOnto(ctx, page.id, created, depth + 1);
  ctx.createdNodes.push(saved);
  return saved;
}

/**
 * Copies every block of sourceId onto target, and points target's body
 * markers at the copies; returns target as saved.
 */
async function cloneBlocksOnto(ctx: CloneCtx, sourceId: number, target: TrackrNode, depth: number): Promise<TrackrNode> {
  await copyBlocks(ctx, sourceId, target.id, depth);
  const body = remapEmbedMarkersInBody(target.body_md, ctx.blockIdMap);
  if (body === target.body_md) return target;
  return ctx.client.updateNode(ctx.workspaceId, target.id, { body_md: body });
}

/**
 * Copies every block of sourceId onto page targetId, recording each copy in
 * ctx.blockIdMap; returns the copies.
 * - A tile of a page that lives on the source gets a copy of that page, with
 *   its own blocks; a tile of a page elsewhere keeps linking to it.
 * - Local sub-collections get a fresh tag, so the copy lists its own rows.
 * - section_id, source_collections and source_containers follow the copies.
 * - A copied collection's row templates are copied too, scoped to the copy.
 */
async function copyBlocks(ctx: CloneCtx, sourceId: number, targetId: number, depth: number): Promise<PageBlock[]> {
  const sourceBlocks = ctx.allBlocks
    .filter((b) => b.container_id === sourceId && isCanvasBlock(b))
    .sort((a, b) => (a.kind === "section" ? -1 : b.kind === "section" ? 1 : a.y - b.y || a.x - b.x));
  if (sourceBlocks.length === 0 || depth > MAX_DEPTH) return [];
  const target = { id: targetId };

  const made: PageBlock[] = [];
  for (const src of sourceBlocks) {
    const cfg = prepareClonedBlockConfig(src.kind, src.config_dcf);
    const tile = isPageTile(src);
    if (tile) {
      const oldPage = ctx.allNodes.get(pageTileTargetId(cfg));
      if (oldPage && oldPage.parent_id !== sourceId) {
        cfg.node_id = String(oldPage.id);
      } else {
        const fallback: TrackrNode = oldPage ?? {
          id: 0,
          workspace_id: ctx.workspaceId,
          parent_id: sourceId,
          kind: "page",
          title: cfg.title || "Page",
          body_md: "",
          view_mode: "",
          updated_at: "",
          models: [],
          props: {},
        };
        const icon = typeof fallback.props.icon === "string" && fallback.props.icon.trim() ? fallback.props.icon.trim() : "";
        const copy = await copyPage(ctx, fallback, target.id, icon ? { icon } : undefined, depth);
        cfg.node_id = String(copy.id);
      }
    }
    const created = await ctx.client.upsertBlock(ctx.workspaceId, target.id, {
      kind: tile ? PAGE_TILE : src.kind,
      config_dcf: encodeFlatDcf(cfg),
      x: src.x,
      y: src.y,
      w: src.w,
      h: src.h,
    });
    ctx.blockIdMap.set(src.id, created.id);
    made.push(created);
  }

  for (let i = 0; i < made.length; i += 1) {
    const blk = made[i];
    const { nextDcf, changed } = remapClonedBlockRefs(blk.config_dcf, {
      blockIdMap: ctx.blockIdMap,
      sourceNodeId: sourceId,
      targetNodeId: target.id,
    });
    if (changed) {
      made[i] = await ctx.client.upsertBlock(ctx.workspaceId, target.id, {
        id: blk.id,
        kind: blk.kind,
        config_dcf: nextDcf,
        x: blk.x,
        y: blk.y,
        w: blk.w,
        h: blk.h,
      });
    }
  }
  ctx.createdBlocks.push(...made);

  for (const src of sourceBlocks) {
    if (src.kind !== "collection") continue;
    const newColId = ctx.blockIdMap.get(src.id);
    if (!newColId) continue;
    for (const tplNode of ctx.allNodes.values()) {
      if (templateCollectionId(tplNode) !== src.id) continue;
      await copyPage(ctx, tplNode, target.id, { ...tplNode.props, _template_collection: String(newColId) }, depth);
    }
  }
  return made;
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

/** Builds a built-in template's blocks on page: one full-width row each after its text, or its rows table. */
async function applyBuiltin(ctx: CloneCtx, b: BuiltinTemplate, page: TrackrNode): Promise<TrackrNode> {
  const markers = await buildBuiltinBlocks(ctx, b, page);
  if (markers.length === 0) return page;
  const body = [page.body_md.trimEnd(), ...markers].filter(Boolean).join("\n\n");
  return ctx.client.updateNode(ctx.workspaceId, page.id, { body_md: body });
}

/**
 * Builds a built-in template's blocks on page and returns a marker for each,
 * in order; a collection template's rows table is the page's own and has none.
 */
async function buildBuiltinBlocks(ctx: CloneCtx, b: BuiltinTemplate, page: TrackrNode): Promise<string[]> {
  const addBlock = async (kind: string, cfg: Record<string, string>): Promise<PageBlock> => {
    const blk = await ctx.client.upsertBlock(ctx.workspaceId, page.id, {
      kind,
      config_dcf: encodeFlatDcf(cfg),
      x: 0,
      y: ctx.createdBlocks.length,
      w: 12,
      h: kind === "collection" ? 6 : kind === "button" ? 1 : 4,
    });
    ctx.createdBlocks.push(blk);
    return blk;
  };
  if (b.view === "collection" && b.collection) {
    const table = await addBlock("collection", builtinCollectionConfig(page.title, b.collection));
    ctx.createdNodes.push(...(await makeRowTemplates(ctx.client, ctx.workspaceId, table, b.collection)));
    return [];
  }
  const markers: string[] = [];
  for (const spec of b.blocks ?? []) {
    let blk: PageBlock;
    if (spec.kind === "button") {
      blk = await addBlock("button", { label: spec.label, action: spec.action });
    } else if (spec.kind === "page") {
      const child = await ctx.client.createNode(ctx.workspaceId, {
        title: spec.title,
        parent_id: page.id,
        body_md: spec.body_md,
      });
      ctx.createdNodes.push(child);
      blk = await addBlock(PAGE_TILE, { title: spec.title, node_id: String(child.id) });
    } else {
      blk = await addBlock("collection", builtinCollectionConfig(spec.title, spec.collection, { openIn: spec.openIn }));
      ctx.createdNodes.push(...(await makeRowTemplates(ctx.client, ctx.workspaceId, blk, spec.collection)));
    }
    markers.push(formatEmbedMarker(blk.id));
  }
  return markers;
}

interface TemplateFill {
  client: TrackrClient;
  workspaceId: number;
  page: TrackrNode;
  template: Pick<PageTemplate, "nodeId" | "builtin">;
  allBlocks: PageBlock[];
  allNodes: TrackrNode[];
}

function cloneCtx(opts: TemplateFill): CloneCtx {
  return {
    client: opts.client,
    workspaceId: opts.workspaceId,
    allBlocks: opts.allBlocks,
    allNodes: new Map(opts.allNodes.map((n) => [n.id, n])),
    blockIdMap: new Map(),
    createdBlocks: [],
    createdNodes: [],
  };
}

/**
 * Gives page, just made from template (or a page being saved as one), the
 * template's blocks: a template page's are copied, a built-in's are built.
 * page should already have the template's title, view, body and props.
 */
export async function fillFromTemplate(opts: TemplateFill): Promise<FilledPage> {
  const ctx = cloneCtx(opts);
  let page = opts.page;
  if (opts.template.nodeId) page = await cloneBlocksOnto(ctx, opts.template.nodeId, page, 0);
  else if (opts.template.builtin) page = await applyBuiltin(ctx, opts.template.builtin, page);
  return { page, createdBlocks: ctx.createdBlocks, createdNodes: ctx.createdNodes };
}

/** A template's text and blocks, made for inserting into a page. */
export interface InsertedTemplate {
  text: string;
  createdBlocks: PageBlock[];
  createdNodes: TrackrNode[];
}

/**
 * The template's blocks made on page, the way fillFromTemplate makes them, and
 * the template's text to insert there: its markers point at the copies, and a
 * copy its text never placed gets a row at the end (as the template page shows
 * it). The caller puts the text into page's body.
 */
export async function insertTemplateContent(opts: TemplateFill): Promise<InsertedTemplate> {
  const ctx = cloneCtx(opts);
  let text = "";
  if (opts.template.nodeId) {
    const source = ctx.allNodes.get(opts.template.nodeId);
    await copyBlocks(ctx, opts.template.nodeId, opts.page.id, 0);
    text = remapEmbedMarkersInBody(source?.body_md ?? "", ctx.blockIdMap);
  } else if (opts.template.builtin) {
    const markers = await buildBuiltinBlocks(ctx, opts.template.builtin, opts.page);
    text = [opts.template.builtin.body_md.trimEnd(), ...markers].filter(Boolean).join("\n\n");
  }
  const placed = topLevelOf(ctx.createdBlocks.filter((b) => b.container_id === opts.page.id));
  text = normalizeBlockMarkers(text, placed).replace(/\n+$/, "");
  return { text, createdBlocks: ctx.createdBlocks, createdNodes: ctx.createdNodes };
}
