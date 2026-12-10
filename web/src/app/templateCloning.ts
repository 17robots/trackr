import {
  encodeFlatDcf,
  isCanvasBlock,
  parseFlatDcf,
  type ContainerBlock,
  type TemplateBlockSpec,
  type TrackrClient,
  type TrackrNode,
} from "../api";
import { isPageTile, PAGE_TILE, pageTileTargetId } from "../pageTile";
import { formatBlockRow, parseBlockLine } from "../docEmbeds";

function makeUniqueCollectionTag(prefix = "col"): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

/**
 * Prepare a block's config for cloning onto a new host node:
 * - Local/custom collections with a `collection_tag` get a fresh isolated tag so instances never collide.
 * - Global linked collections keep their shared tag.
 * - `doc_node_id` pointing at `sourceNodeId` remaps to `targetNodeId`.
 */
export function prepareClonedBlockConfig(
  kind: ContainerBlock["kind"],
  configDcf: string,
  opts: {
    sourceNodeId?: number;
    targetNodeId: number;
    makeTag?: () => string;
  },
): Record<string, string> {
  const cfg = parseFlatDcf(configDcf);
  if (kind === "collection") {
    const scope = (cfg.scope || "local").trim();
    const existingTag = (cfg.collection_tag || "").trim();
    if (existingTag && scope !== "global") {
      cfg.collection_tag = (opts.makeTag ?? makeUniqueCollectionTag)();
    }
  }
  if (
    opts.sourceNodeId !== undefined &&
    cfg.doc_node_id &&
    Number(cfg.doc_node_id) === opts.sourceNodeId
  ) {
    cfg.doc_node_id = String(opts.targetNodeId);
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
 * Rewrites the block ids in a body's block marker lines using `blockIdMap`.
 */
export function remapEmbedMarkersInBody(
  bodyMd: string,
  blockIdMap: Map<number, number>,
): string {
  if (!bodyMd || blockIdMap.size === 0) return bodyMd;
  return bodyMd
    .split("\n")
    .map((line) => {
      const row = parseBlockLine(line);
      if (!row) return line;
      return formatBlockRow(row.map((c) => ({ ...c, ids: c.ids.map((id) => blockIdMap.get(id) ?? id) })));
    })
    .join("\n");
}

interface CloneBlocksResult {
  createdBlocks: ContainerBlock[];
  createdNodes: TrackrNode[];
  blockIdMap: Map<number, number>;
}

/**
 * Clone all canvas/layout blocks owned by `sourceNodeId` onto `targetNodeId`:
 * - Creates a fresh copy of each page tile's page that lives on the source
 * - Assigns fresh isolated `collection_tag`s to local sub-collections
 * - Remaps `section_id`, `source_collections`, and `source_containers`
 * - Also clones node-backed collection item templates (`_collection_template`) attached to cloned sub-collections
 */
export async function cloneNodeLayoutBlocks(opts: {
  client: TrackrClient;
  workspaceId: number;
  sourceNodeId: number;
  targetNodeId: number;
  allBlocks: ContainerBlock[];
  allNodes: TrackrNode[];
}): Promise<CloneBlocksResult> {
  const sourceBlocks = opts.allBlocks
    .filter((b) => b.container_id === opts.sourceNodeId && isCanvasBlock(b))
    .sort((a, b) => (a.kind === "section" ? -1 : b.kind === "section" ? 1 : a.y - b.y || a.x - b.x));

  if (sourceBlocks.length === 0) {
    return { createdBlocks: [], createdNodes: [], blockIdMap: new Map() };
  }

  const byId = new Map(opts.allNodes.map((n) => [n.id, n]));
  const blockIdMap = new Map<number, number>();
  const createdNodes: TrackrNode[] = [];
  const createdBlocks: ContainerBlock[] = [];

  for (const src of sourceBlocks) {
    const cfg = prepareClonedBlockConfig(src.kind, src.config_dcf, {
      sourceNodeId: opts.sourceNodeId,
      targetNodeId: opts.targetNodeId,
    });

    // A tile of a page that lives on the source gets a copy of that page; a
    // tile of a page elsewhere keeps linking to it.
    const tile = isPageTile(src);
    if (tile) {
      const oldPage = byId.get(pageTileTargetId(cfg));
      delete cfg.container_id;
      if (!oldPage || oldPage.parent_id === opts.sourceNodeId) {
        const newPage = await opts.client.createNode(opts.workspaceId, {
          title: oldPage?.title || cfg.title || "Page",
          kind: "page",
          parent_id: opts.targetNodeId,
          body_md: oldPage?.body_md ?? cfg.body ?? "",
          view_mode: oldPage?.view_mode ?? "",
          props:
            oldPage && typeof oldPage.props.icon === "string" && oldPage.props.icon.trim()
              ? { icon: oldPage.props.icon.trim() }
              : undefined,
        });
        createdNodes.push(newPage);
        cfg.node_id = String(newPage.id);
      } else {
        cfg.node_id = String(oldPage.id);
      }
    }

    const created = await opts.client.upsertBlock(opts.workspaceId, opts.targetNodeId, {
      kind: tile ? PAGE_TILE : src.kind,
      config_dcf: encodeFlatDcf(cfg),
      x: src.x,
      y: src.y,
      w: src.w,
      h: src.h,
    });
    blockIdMap.set(src.id, created.id);
    createdBlocks.push(created);
  }

  // Pass 2: remap cross-block references (`section_id`, `source_collections`, `source_containers`)
  for (let i = 0; i < createdBlocks.length; i += 1) {
    const blk = createdBlocks[i];
    const { nextDcf, changed } = remapClonedBlockRefs(blk.config_dcf, {
      blockIdMap,
      sourceNodeId: opts.sourceNodeId,
      targetNodeId: opts.targetNodeId,
    });
    if (changed) {
      const updated = await opts.client.upsertBlock(opts.workspaceId, opts.targetNodeId, {
        id: blk.id,
        kind: blk.kind,
        config_dcf: nextDcf,
        x: blk.x,
        y: blk.y,
        w: blk.w,
        h: blk.h,
      });
      createdBlocks[i] = updated;
    }
  }

  // Also clone node-backed collection item templates attached to any cloned collection block
  for (const src of sourceBlocks) {
    if (src.kind !== "collection") continue;
    const newColId = blockIdMap.get(src.id);
    if (!newColId) continue;
    const attachedTpls = opts.allNodes.filter(
      (n) => Number(n.props?._collection_template || 0) === src.id,
    );
    for (const tplNode of attachedTpls) {
      const nextProps = { ...tplNode.props, _collection_template: String(newColId) };
      const clonedTpl = await opts.client.createNode(opts.workspaceId, {
        title: tplNode.title,
        kind: tplNode.kind,
        parent_id: opts.targetNodeId,
        view_mode: tplNode.view_mode,
        models: tplNode.models,
        props: nextProps,
        body_md: tplNode.body_md,
      });
      createdNodes.push(clonedTpl);
    }
  }

  return { createdBlocks, createdNodes, blockIdMap };
}

/**
 * Instantiate saved ContainerTemplate specs onto `targetNodeId` with fresh isolated
 * collection tags and remapped `section_id` / `source_collections` references.
 */
export async function instantiateTemplateSpecsToPage(opts: {
  client: TrackrClient;
  workspaceId: number;
  targetNodeId: number;
  specs: (TemplateBlockSpec & { source_id?: number })[];
}): Promise<CloneBlocksResult> {
  const blockIdMap = new Map<number, number>();
  const createdNodes: TrackrNode[] = [];
  const createdBlocks: ContainerBlock[] = [];

  for (const spec of opts.specs) {
    const cfg = prepareClonedBlockConfig(spec.kind, spec.config_dcf, {
      targetNodeId: opts.targetNodeId,
    });

    // A tile saved as a copy (no page id) makes a new page each use; one saved
    // with a page id keeps linking to it. Older templates saved "container"
    // tiles of layout pages.
    const tile = isPageTile(spec);
    if (tile && pageTileTargetId(cfg) === 0) {
      const page = await opts.client.createNode(opts.workspaceId, {
        title: spec.doc_title || cfg.title || "Page",
        kind: "page",
        parent_id: opts.targetNodeId,
        body_md: spec.doc_body ?? "",
        view_mode: spec.doc_view ?? (spec.kind === "container" ? "layout" : ""),
      });
      createdNodes.push(page);
      cfg.node_id = String(page.id);
    } else if (tile) {
      cfg.node_id = String(pageTileTargetId(cfg));
    }
    if (tile) delete cfg.container_id;

    const created = await opts.client.upsertBlock(opts.workspaceId, opts.targetNodeId, {
      kind: tile ? PAGE_TILE : spec.kind,
      config_dcf: encodeFlatDcf(cfg),
      x: spec.x,
      y: spec.y,
      w: spec.w,
      h: spec.h,
    });
    if (spec.source_id) blockIdMap.set(spec.source_id, created.id);
    createdBlocks.push(created);
  }

  if (blockIdMap.size > 0) {
    for (let i = 0; i < createdBlocks.length; i += 1) {
      const blk = createdBlocks[i];
      const { nextDcf, changed } = remapClonedBlockRefs(blk.config_dcf, {
        blockIdMap,
        targetNodeId: opts.targetNodeId,
      });
      if (changed) {
        const updated = await opts.client.upsertBlock(opts.workspaceId, opts.targetNodeId, {
          id: blk.id,
          kind: blk.kind,
          config_dcf: nextDcf,
          x: blk.x,
          y: blk.y,
          w: blk.w,
          h: blk.h,
        });
        createdBlocks[i] = updated;
      }
    }
  }

  return { createdBlocks, createdNodes, blockIdMap };
}
