import type { Accessor, Setter } from "solid-js";
import {
  encodeFlatDcf,
  isCanvasBlock,
  parseCsvStrings,
  parseFlatDcf,
  resolveDefaultProps,
  type PageBlock,
  type ModelForm,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import type { NodesUpdate } from "./workspaceHelpers";
import { isCollectionPage } from "../pageView";
import { PAGE_TILE } from "../pageTile";
import { pageBefore, type MoveRecord, type MoveUndo } from "./moveUndo";

// Drag-and-drop moves of pages and items between collections, sections and
// host pages. Extracted from App.tsx; App passes its state in.
export function createNodeDropActions(deps: NodeDropDeps) {
  const {
    workspace,
    client,
    nodesById,
    setNodes,
    allBlocks,
    setAllBlocks,
    formsByModel,
    markLocalMutation,
    updateNodeClearProps,
    handleAddDocNode,
    showToast,
    setGlobalError,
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

  async function dropOnCollection(nodeIds: number[], targetBlockId: number): Promise<MoveRecord | null> {
    const ws = workspace();
    const targetBlock = allBlocks().find((b) => b.id === targetBlockId);
    if (!ws || !targetBlock || nodeIds.length === 0) return null;
    const cfg = parseFlatDcf(targetBlock.config_dcf);
    const targetTag = (cfg.collection_tag || "").trim();
    const targetModels = parseCsvStrings(cfg.models || cfg.model);
    const primaryModel = targetModels[0] || "";
    const isGlobal = cfg.scope === "global";
    const colTitle = cfg.title || primaryModel || "Collection";
    const defaults =
      primaryModel && formsByModel()[primaryModel]
        ? resolveDefaultProps(formsByModel()[primaryModel])
        : {};

    let movedCount = 0;
    let lastTitle = "";
    const rec: MoveRecord = { pages: [], steps: [], made: [] };
    try {
      markLocalMutation();
      const going = nodeIds.filter((id) => nodesById().has(id) && id !== targetBlock.container_id);
      // The tiles showing them go to Trash, as one step.
      rec.steps = await moveUndo.takeTiles(going);
      for (const id of going) {
        const node = nodesById().get(id);
        if (!node) continue;

        const nextModels = [...node.models];
        if (primaryModel && !targetModels.some((m) => nextModels.includes(m))) {
          nextModels.push(primaryModel);
        }
        const nextProps: Record<string, PropValue | null> = {
          ...defaults,
          ...node.props,
          _collection: targetTag ? targetTag : null,
        };

        const patch: {
          parent_id?: number;
          models: string[];
          props: Record<string, PropValue | null>;
        } = {
          models: nextModels,
          props: nextProps,
        };
        if (!isGlobal && node.parent_id !== targetBlock.container_id) {
          patch.parent_id = targetBlock.container_id;
        }
        const clearedKeys = targetTag ? [] : ["_collection"];
        rec.pages.push(pageBefore(node));
        const updated = await updateNodeClearProps(ws.id, node.id, patch, clearedKeys);
        setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        movedCount += 1;
        lastTitle = updated.title;
      }
      if (movedCount > 0) {
        showToast(
          movedCount === 1
            ? `Moved "${lastTitle}" → ⊞ ${colTitle}`
            : `Moved ${movedCount} pages → ⊞ ${colTitle}`,
          true,
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
    return rec.pages.length > 0 || rec.steps.length > 0 ? rec : null;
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
    let movedCount = 0;
    let lastTitle = "";
    const rec: MoveRecord = { pages: [], steps: [], made: [] };
    try {
      markLocalMutation();
      const going = nodeIds.filter((id) => nodesById().has(id) && id !== targetPage.id);
      rec.steps = await moveUndo.takeTiles(going);
      for (const id of going) {
        const node = nodesById().get(id);
        if (!node) continue;

        const nextProps: Record<string, PropValue | null> = {
          ...node.props,
          _collection: null,
        };

        rec.pages.push(pageBefore(node));
        const updated = await updateNodeClearProps(
          ws.id,
          node.id,
          {
            parent_id: targetPage.id,
            props: nextProps,
          },
          ["_collection"],
        );
        setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));

        // A tile for it inside the section it was dropped on.
        const targetBlks = allBlocks().filter(
          (b) => b.container_id === targetPage.id && isCanvasBlock(b),
        );
        const nextY = targetBlks.reduce((m, b) => Math.max(m, b.y + 1), 0);
        const tileCfg: Record<string, string> = {
          title: updated.title,
          node_id: String(updated.id),
        };
        tileCfg.section_id = String(sectionId);
        const docBlk = await client().upsertBlock(ws.id, targetPage.id, {
          kind: PAGE_TILE,
          config_dcf: encodeFlatDcf(tileCfg),
          x: 0,
          y: nextY,
          w: 12,
          h: 2,
        });
        setAllBlocks((prev) => [...prev, docBlk]);
        rec.made.push(docBlk);

        movedCount += 1;
        lastTitle = updated.title;
      }
      if (movedCount > 0) {
        showToast(
          movedCount === 1
            ? `Moved "${lastTitle}" out → ▣ ${targetPage.title}`
            : `Moved ${movedCount} pages out → ▣ ${targetPage.title}`,
          true,
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
    return rec.pages.length > 0 || rec.steps.length > 0 ? rec : null;
  }

  async function handleDropNodesToHostPage(
    nodeIds: number[],
    hostNode: TrackrNode,
  ): Promise<number[]> {
    const ws = workspace();
    if (!ws || nodeIds.length === 0) return [];
    const createdBlockIds: number[] = [];
    let movedCount = 0;
    let lastTitle = "";
    try {
      markLocalMutation();
      for (const id of nodeIds) {
        const node = nodesById().get(id);
        if (!node || node.id === hostNode.id) continue;

        const nextProps: Record<string, PropValue | null> = {
          ...node.props,
          _collection: null,
        };

        const updated = await updateNodeClearProps(
          ws.id,
          node.id,
          {
            parent_id: hostNode.id,
            props: nextProps,
          },
          ["_collection"],
        );
        setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));

        // Embed it right onto the host page as a standalone node block!
        const blk = await handleAddDocNode(hostNode, updated);
        if (blk) createdBlockIds.push(blk.id);
        movedCount += 1;
        lastTitle = updated.title;
      }
      if (movedCount > 0) {
        showToast(
          movedCount === 1
            ? `Moved "${lastTitle}" out of collection onto "${hostNode.title}"`
            : `Moved ${movedCount} pages out of collection onto "${hostNode.title}"`,
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
    return createdBlockIds;
  }

  return {
    handleDropNodesToCollectionBlock,
    handleDropNodesOnPage,
    handleDropNodesToHostPage,
  };
}

interface NodeDropDeps {
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  nodesById: Accessor<Map<number, TrackrNode>>;
  setNodes: (next: NodesUpdate) => void;
  allBlocks: Accessor<PageBlock[]>;
  setAllBlocks: Setter<PageBlock[]>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  markLocalMutation: () => void;
  updateNodeClearProps: (
    wsId: number,
    nodeId: number,
    patch: {
      title?: string;
      parent_id?: number | null;
      body_md?: string;
      models?: string[];
      props?: Record<string, PropValue | null>;
    },
    clearedKeys: string[],
  ) => Promise<TrackrNode>;
  handleAddDocNode: (hostNode: TrackrNode, targetNode: TrackrNode) => Promise<PageBlock | null>;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: (msg: string) => void;
  /** Takes moved pages' tiles to Trash and records a move's undo (app/moveUndo.ts). */
  moveUndo: MoveUndo;
}
