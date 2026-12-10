import { createMemo } from "solid-js";
import {
  parseFlatDcf,
  resolveCollectionNodes,
  type ContainerBlock,
  type TrackrNode,
} from "../api";

/** The blocks not inside one of the given sections; a section draws its own blocks. */
export function topLevelOf(
  blocks: ContainerBlock[],
  cfgOf: (b: ContainerBlock) => Record<string, string> = (b) => parseFlatDcf(b.config_dcf),
): ContainerBlock[] {
  const sections = new Set(blocks.filter((b) => b.kind === "section").map((b) => b.id));
  return blocks.filter((b) => b.kind === "section" || !sections.has(Number(cfgOf(b).section_id || 0)));
}

// Derived, read-only state for a page's blocks: lookup maps, parsed block
// configs and section membership. The memos are created in their original
// order.
export function createCanvasModel(props: {
  blocks: ContainerBlock[];
  allBlocks: ContainerBlock[];
  allNodes: TrackrNode[];
}) {
  const nodesByIdMap = createMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of props.allNodes) m.set(n.id, n);
    return m;
  });

  const blocksByIdMap = createMemo(() => {
    const m = new Map<number, ContainerBlock>();
    for (const b of props.blocks) m.set(b.id, b);
    return m;
  });

  const parsedConfigMap = createMemo(() => {
    const m = new Map<number, Record<string, string>>();
    for (const b of props.allBlocks) m.set(b.id, parseFlatDcf(b.config_dcf));
    for (const b of props.blocks) {
      if (!m.has(b.id)) m.set(b.id, parseFlatDcf(b.config_dcf));
    }
    return m;
  });

  const resolvedCollectionNodesMap = createMemo(() => {
    const m = new Map<number, TrackrNode[]>();
    for (const b of props.blocks) {
      if (b.kind === "collection" || b.kind === "hoist" || b.kind === "containers") {
        m.set(b.id, resolveCollectionNodes(b, props.allNodes, props.allBlocks));
      }
    }
    return m;
  });

  function cfgOf(b: ContainerBlock): Record<string, string> {
    return parsedConfigMap().get(b.id) ?? parseFlatDcf(b.config_dcf);
  }

  const sectionIdSet = createMemo(
    () => new Set(props.blocks.filter((b) => b.kind === "section").map((b) => b.id)),
  );

  const blocksBySectionMap = createMemo(() => {
    const map = new Map<number, ContainerBlock[]>();
    const cfgMap = parsedConfigMap();
    for (const b of props.blocks) {
      if (b.kind === "section") continue;
      const sid = Number((cfgMap.get(b.id)?.section_id) || 0);
      if (sid > 0) {
        const list = map.get(sid);
        if (list) list.push(b);
        else map.set(sid, [b]);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => a.y - b.y || a.id - b.id);
    }
    return map;
  });

  const topLevelBlocks = createMemo(() => topLevelOf(props.blocks, cfgOf));

  function blocksInSection(sectionId: number): ContainerBlock[] {
    return blocksBySectionMap().get(sectionId) ?? [];
  }

  return {
    nodesByIdMap,
    blocksByIdMap,
    resolvedCollectionNodesMap,
    cfgOf,
    sectionIdSet,
    blocksInSection,
    topLevelBlocks,
  };
}

export type CanvasModel = ReturnType<typeof createCanvasModel>;
