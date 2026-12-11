import { createMemo } from "solid-js";
import {
  parseFlatDcf,
  resolveCollectionNodes,
  type PageBlock,
  type TrackrNode,
} from "../api";

// Derived, read-only state for a page's blocks: lookup maps and parsed
// block configs.
export function createCanvasModel(props: {
  blocks: PageBlock[];
  allBlocks: PageBlock[];
  allNodes: TrackrNode[];
}) {
  const nodesByIdMap = createMemo(() => {
    const m = new Map<number, TrackrNode>();
    for (const n of props.allNodes) m.set(n.id, n);
    return m;
  });

  const blocksByIdMap = createMemo(() => {
    const m = new Map<number, PageBlock>();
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
      if (b.kind === "collection") {
        m.set(b.id, resolveCollectionNodes(b, props.allNodes, props.allBlocks));
      }
    }
    return m;
  });

  function cfgOf(b: PageBlock): Record<string, string> {
    return parsedConfigMap().get(b.id) ?? parseFlatDcf(b.config_dcf);
  }

  return {
    nodesByIdMap,
    blocksByIdMap,
    resolvedCollectionNodesMap,
    cfgOf,
  };
}

export type CanvasModel = ReturnType<typeof createCanvasModel>;
