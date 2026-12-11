// Adding a block to a page: core add_block makes the block and puts it in the
// page's text in one step, so no block is ever left without a place. The
// page on screen says where: after its selected row, else at the text
// cursor, else at the end.

import type { Accessor } from "solid-js";
import { encodeFlatDcf, type BlockPlace, type PageBlock, type TrackrClient, type TrackrNode, type Workspace } from "../api";
import { flushText } from "./deletion";
import type { NodesUpdate } from "./workspaceHelpers";

/** Window event: a page's text view fills in where a new block goes on it. */
export const BLOCK_PLACE_REQUEST = "trackr:block-place";

export interface BlockPlaceRequest {
  hostId: number;
  place: BlockPlace | null;
}

/** Where a new block goes on page `hostId`, as its open text view says (default: the end). */
export function blockPlaceFor(hostId: number): BlockPlace {
  const detail: BlockPlaceRequest = { hostId, place: null };
  window.dispatchEvent(new CustomEvent(BLOCK_PLACE_REQUEST, { detail }));
  return detail.place ?? {};
}

export interface BlockAddDeps {
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  setAllBlocks: (next: (prev: PageBlock[]) => PageBlock[]) => void;
  setNodes: (next: NodesUpdate) => void;
  bodiesSettled: (nodeIds: Iterable<number>) => Promise<void>;
  markLocalMutation: () => void;
}

export function createBlockAdder(deps: BlockAddDeps) {
  const { workspace, client, setAllBlocks, setNodes, bodiesSettled, markLocalMutation } = deps;

  /**
   * Makes a block on page `host` and places it (`place`, else where the page
   * on screen says). Typed text is saved first, so the place is read on the
   * text as it is. Throws when the server refuses.
   */
  async function addBlock(
    host: TrackrNode | number,
    kind: string,
    config: Record<string, string> | string,
    place?: BlockPlace,
  ): Promise<PageBlock> {
    const ws = workspace();
    if (!ws) throw new Error("No vault is open");
    const hostId = typeof host === "number" ? host : host.id;
    const at = place ?? blockPlaceFor(hostId);
    flushText();
    await bodiesSettled([hostId]);
    markLocalMutation();
    const config_dcf = typeof config === "string" ? config : encodeFlatDcf(config);
    const { block, page } = await client().addBlock(ws.id, hostId, { kind, config_dcf }, at);
    setAllBlocks((prev) => (prev.some((b) => b.id === block.id) ? prev : [...prev, block]));
    setNodes((prev) =>
      prev.map((n) => (n.id === page.id ? { ...n, body_md: page.body_md, updated_at: page.updated_at } : n)),
    );
    return block;
  }

  return { addBlock };
}

export type AddBlock = ReturnType<typeof createBlockAdder>["addBlock"];
