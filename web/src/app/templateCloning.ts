import {
  encodeFlatDcf,
  isCanvasBlock,
  parseFlatDcf,
  type ContainerBlock,
  type TemplateBlockSpec,
  type TrackrClient,
  type TrackrNode,
} from "../api";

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
 * Rewrite `:::trackr-embed <oldId>:::` markers inside Markdown body using `blockIdMap`.
 */
export function remapEmbedMarkersInBody(
  bodyMd: string,
  blockIdMap: Map<number, number>,
): string {
  if (!bodyMd || blockIdMap.size === 0) return bodyMd;
  return bodyMd.replace(/:::trackr-embed\s+(\d+):::/g, (full, rawId: string) => {
    const mapped = blockIdMap.get(Number(rawId));
    return mapped !== undefined ? `:::trackr-embed ${mapped}:::` : full;
  });
}

interface CloneBlocksResult {
  createdBlocks: ContainerBlock[];
  createdNodes: TrackrNode[];
  blockIdMap: Map<number, number>;
}

/**
 * Clone all canvas/layout blocks owned by `sourceNodeId` onto `targetNodeId`:
 * - Creates fresh child docs/sub-containers for `doc` and `container` blocks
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

    if (src.kind === "doc") {
      const oldDocId = Number(cfg.node_id || 0);
      const oldDoc = oldDocId > 0 ? byId.get(oldDocId) : undefined;
      const newDoc = await opts.client.createNode(opts.workspaceId, {
        title: oldDoc?.title || cfg.title || "Notes",
        kind: "doc",
        parent_id: opts.targetNodeId,
        body_md: oldDoc?.body_md ?? "",
        view_mode: oldDoc?.view_mode ?? "",
        props:
          oldDoc && typeof oldDoc.props.icon === "string" && oldDoc.props.icon.trim()
            ? { icon: oldDoc.props.icon.trim() }
            : undefined,
      });
      createdNodes.push(newDoc);
      cfg.node_id = String(newDoc.id);
    } else if (src.kind === "container") {
      const oldContId = Number(cfg.container_id || 0);
      const oldCont = oldContId > 0 ? byId.get(oldContId) : undefined;
      const newSub = await opts.client.createNode(opts.workspaceId, {
        title: oldCont?.title || cfg.title || "Container",
        kind: "container",
        parent_id: opts.targetNodeId,
        view_mode: oldCont?.view_mode,
        props:
          oldCont && typeof oldCont.props.icon === "string" && oldCont.props.icon.trim()
            ? { icon: oldCont.props.icon.trim() }
            : undefined,
      });
      createdNodes.push(newSub);
      cfg.container_id = String(newSub.id);
    }

    const created = await opts.client.upsertBlock(opts.workspaceId, opts.targetNodeId, {
      kind: src.kind,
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
export async function instantiateTemplateSpecsToContainer(opts: {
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

    if (spec.kind === "doc") {
      const docNode = await opts.client.createNode(opts.workspaceId, {
        title: spec.doc_title || cfg.title || "Notes",
        kind: "doc",
        parent_id: opts.targetNodeId,
        body_md: spec.doc_body ?? "",
      });
      createdNodes.push(docNode);
      cfg.node_id = String(docNode.id);
    } else if (spec.kind === "container") {
      const sub = await opts.client.createNode(opts.workspaceId, {
        title: cfg.title || "Container",
        kind: "container",
        parent_id: opts.targetNodeId,
      });
      createdNodes.push(sub);
      cfg.container_id = String(sub.id);
    }

    const created = await opts.client.upsertBlock(opts.workspaceId, opts.targetNodeId, {
      kind: spec.kind,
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
