// Dependency-free event constants for transcluded note editing/hydration, split from
// `transclusion.ts` so `App.tsx` does not pull `transclusion.ts` + `markdown-core` into boot.

import type { TrackrNode } from "../api";

export const SAVE_TRANSCLUDED_NODE_EVENT = "trackr:save-transcluded-node";
export const HYDRATE_TRANSCLUDED_NODE_EVENT = "trackr:hydrate-transcluded-node";

export interface SaveTranscludedNodeDetail {
  node: TrackrNode;
  nextBody: string;
}

export interface HydrateTranscludedNodeDetail {
  nodeId: number;
  workspaceId: number;
}
