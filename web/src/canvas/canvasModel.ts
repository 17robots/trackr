import { createMemo } from "solid-js";
import {
  parseFlatDcf,
  resolveCollectionNodes,
  type ContainerBlock,
  type TrackrNode,
} from "../api";
import { groupIntoLayout } from "../gridLayout";

/** The blocks not inside one of the given sections; a section draws its own blocks. */
export function topLevelOf(
  blocks: ContainerBlock[],
  cfgOf: (b: ContainerBlock) => Record<string, string> = (b) => parseFlatDcf(b.config_dcf),
): ContainerBlock[] {
  const sections = new Set(blocks.filter((b) => b.kind === "section").map((b) => b.id));
  return blocks.filter((b) => b.kind === "section" || !sections.has(Number(cfgOf(b).section_id || 0)));
}

// Derived, read-only state for a page's blocks: lookup maps, parsed block
// configs, section membership and the layout grid a layout page renders and
// navigates. The memos are created in their original order.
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

  const layoutRows = createMemo(() => groupIntoLayout(topLevelBlocks()));
  const rowLeadIds = createMemo(() =>
    layoutRows().map((row) => {
      let minId = Infinity;
      for (const col of row) {
        for (const b of col) {
          if (b.id < minId) minId = b.id;
        }
      }
      return minId;
    }),
  );

  const visibleGridRows = createMemo((): ContainerBlock[][][] =>
    layoutRows().map((row) =>
      row.map((col) => {
        const expandedCol: ContainerBlock[] = [];
        for (const b of col) {
          expandedCol.push(b);
          if (b.kind === "section" && cfgOf(b).collapsed !== "true") {
            for (const ch of blocksInSection(b.id)) {
              expandedCol.push(ch);
            }
          }
        }
        return expandedCol;
      }),
    ),
  );

  const orderedVisibleBlocks = createMemo((): ContainerBlock[] => {
    const out: ContainerBlock[] = [];
    for (const row of visibleGridRows()) {
      for (const col of row) {
        for (const b of col) out.push(b);
      }
    }
    return out;
  });

  return {
    nodesByIdMap,
    blocksByIdMap,
    resolvedCollectionNodesMap,
    cfgOf,
    sectionIdSet,
    blocksInSection,
    topLevelBlocks,
    layoutRows,
    rowLeadIds,
    visibleGridRows,
    orderedVisibleBlocks,
  };
}

export type CanvasModel = ReturnType<typeof createCanvasModel>;
