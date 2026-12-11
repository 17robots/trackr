import type { Accessor } from "solid-js";
import {
  parseCsvStrings,
  parseFlatDcf,
  type PageBlock,
  type TrackrNode,
  type Workspace,
} from "../api";
import { isCollectionPage } from "../pageView";
import type { MoveRecord, MoveUndo } from "./moveUndo";

// Drag-and-drop moves of pages and items between collections, sections and
// host pages. Extracted from App.tsx; App passes its state in.
export function createNodeDropActions(deps: NodeDropDeps) {
  const {
    workspace,
    nodesById,
    allBlocks,
    markLocalMutation,
    showToast,
    moveUndo,
  } = deps;

  /**
   * Drops pages on a collection block: each joins the collection (and its
   * page); the tiles showing them go to Trash. One undo puts it all back.
   */
  async function handleDropNodesToCollectionBlock(
    nodeIds: number[],
    targetBlock: PageBlock,
  ) {
    const move = () => dropOnCollection(nodeIds, targetBlock.id);
    const rec = await move();
    if (rec) moveUndo.record(nodeIds.length === 1 ? "Move page into collection" : `Move ${nodeIds.length} pages into collection`, rec, move);
  }

  /**
   * The one move (core move_pages): each page gets the collection's tag (an
   * untagged one clears it), its first model with its defaults when it has
   * none of its models, and the collection's page as parent (a global
   * collection only tags it); the tiles showing them go to Trash as one step.
   */
  async function dropOnCollection(nodeIds: number[], targetBlockId: number): Promise<MoveRecord | null> {
    const ws = workspace();
    const targetBlock = allBlocks().find((b) => b.id === targetBlockId);
    if (!ws || !targetBlock || nodeIds.length === 0) return null;
    const cfg = parseFlatDcf(targetBlock.config_dcf);
    const colTitle = cfg.title || parseCsvStrings(cfg.models || cfg.model)[0] || "Collection";
    const going = nodeIds.filter((id) => nodesById().has(id) && id !== targetBlock.container_id);
    if (going.length === 0) return null;
    markLocalMutation();
    const rec = await moveUndo.movePages(going, { collection_block: targetBlock.id });
    if (!rec) return null;
    const lastTitle = nodesById().get(going[going.length - 1])?.title ?? "";
    showToast(
      going.length === 1 ? `Moved "${lastTitle}" → ⊞ ${colTitle}` : `Moved ${going.length} pages → ⊞ ${colTitle}`,
      true,
    );
    return rec;
  }

  async function handleDropNodesOnPage(
    nodeIds: number[],
    targetPageId: number,
    opts?: { sectionId?: number },
  ) {
    const ws = workspace();
    const targetPage = nodesById().get(targetPageId);
    if (!ws || !targetPage || nodeIds.length === 0) return;

    // If dropping into a full-page database container, assign into its primary collection!
    if (isCollectionPage(targetPage)) {
      const dbBlk = allBlocks().find(
        (b) =>
          b.container_id === targetPage.id &&
          (b.kind === "collection" || b.kind === "hoist"),
      );
      if (dbBlk) {
        await handleDropNodesToCollectionBlock(nodeIds, dbBlk);
        return;
      }
    }
    // A page takes the rows into its text; a section holds them as tiles.
    if (!opts?.sectionId) {
      await handleDropNodesToHostPage(nodeIds, targetPage);
      return;
    }

    const sectionId = opts.sectionId;
    const move = () => dropInSection(nodeIds, targetPage.id, sectionId);
    const rec = await move();
    if (rec) moveUndo.record(nodeIds.length === 1 ? "Move page into section" : `Move ${nodeIds.length} pages into section`, rec, move);
  }

  /** Drops pages in a section: each moves under its page with a tile in the section; the tiles showing them before go to Trash. */
  async function dropInSection(nodeIds: number[], targetPageId: number, sectionId: number): Promise<MoveRecord | null> {
    const ws = workspace();
    const targetPage = nodesById().get(targetPageId);
    if (!ws || !targetPage) return null;
    const going = nodeIds.filter((id) => nodesById().has(id) && id !== targetPage.id);
    if (going.length === 0) return null;
    markLocalMutation();
    const rec = await moveUndo.movePages(going, { page: targetPage.id, section: sectionId });
    if (!rec) return null;
    const lastTitle = nodesById().get(going[going.length - 1])?.title ?? "";
    showToast(
      going.length === 1
        ? `Moved "${lastTitle}" out → ▣ ${targetPage.title}`
        : `Moved ${going.length} pages out → ▣ ${targetPage.title}`,
      true,
    );
    return rec;
  }

  /**
   * Drops pages into a page's text: each leaves its collection and moves
   * under the page with a tile on it (the editor puts the tiles at the drop);
   * the tiles showing them before go to Trash. One undo puts it all back.
   * Answers the tiles made.
   */
  async function handleDropNodesToHostPage(nodeIds: number[], hostNode: TrackrNode): Promise<number[]> {
    const move = () => dropOnHostPage(nodeIds, hostNode.id);
    const rec = await move();
    if (!rec) return [];
    moveUndo.record(nodeIds.length === 1 ? "Move page onto page" : `Move ${nodeIds.length} pages onto page`, rec, move);
    return rec.made.map((b) => b.id);
  }

  async function dropOnHostPage(nodeIds: number[], hostId: number): Promise<MoveRecord | null> {
    const ws = workspace();
    const hostNode = nodesById().get(hostId);
    if (!ws || !hostNode) return null;
    const going = nodeIds.filter((id) => nodesById().has(id) && id !== hostNode.id);
    if (going.length === 0) return null;
    markLocalMutation();
    const rec = await moveUndo.movePages(going, { page: hostNode.id, tile: true });
    if (!rec) return null;
    const lastTitle = nodesById().get(going[going.length - 1])?.title ?? "";
    showToast(
      going.length === 1
        ? `Moved "${lastTitle}" out of collection onto "${hostNode.title}"`
        : `Moved ${going.length} pages out of collection onto "${hostNode.title}"`,
      true,
    );
    return rec;
  }

  return {
    handleDropNodesToCollectionBlock,
    handleDropNodesOnPage,
    handleDropNodesToHostPage,
  };
}

interface NodeDropDeps {
  workspace: Accessor<Workspace | null>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  allBlocks: Accessor<PageBlock[]>;
  markLocalMutation: () => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  /** The one server move, and a move's undo (app/moveUndo.ts). */
  moveUndo: MoveUndo;
}
