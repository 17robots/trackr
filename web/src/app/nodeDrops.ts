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
import { PAGE_TILE, pageTileTarget } from "../pageTile";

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
    unplaceBlocks,
  } = deps;

  async function handleDropNodesToCollectionBlock(
    nodeIds: number[],
    targetBlock: PageBlock,
  ) {
    const ws = workspace();
    if (!ws || nodeIds.length === 0) return;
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
    try {
      markLocalMutation();
      for (const id of nodeIds) {
        const node = nodesById().get(id);
        if (!node || node.id === targetBlock.container_id) continue;

        const nextModels = [...node.models];
        if (primaryModel && !targetModels.some((m) => nextModels.includes(m))) {
          nextModels.push(primaryModel);
        }
        const nextProps: Record<string, PropValue | null> = {
          ...defaults,
          ...node.props,
          _collection: targetTag ? targetTag : null,
        };

        // Remove any old standalone canvas doc tile pointing to this node
        const oldDocTiles = allBlocks().filter(
          (b) =>
            pageTileTarget(b) === node.id,
        );
        for (const dt of oldDocTiles) {
          await client().deleteBlock(ws.id, dt.container_id, dt.id);
        }
        if (oldDocTiles.length > 0) {
          const removed = new Set(oldDocTiles.map((b) => b.id));
          setAllBlocks((prev) => prev.filter((b) => !removed.has(b.id)));
          unplaceBlocks(oldDocTiles);
        }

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
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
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

    let movedCount = 0;
    let lastTitle = "";
    try {
      markLocalMutation();
      for (const id of nodeIds) {
        const node = nodesById().get(id);
        if (!node || node.id === targetPage.id) continue;

        const nextProps: Record<string, PropValue | null> = {
          ...node.props,
          _collection: null,
        };

        // Remove any old doc tiles on other containers
        const oldDocTiles = allBlocks().filter(
          (b) =>
            pageTileTarget(b) === node.id,
        );
        for (const dt of oldDocTiles) {
          await client().deleteBlock(ws.id, dt.container_id, dt.id);
        }
        if (oldDocTiles.length > 0) {
          const removed = new Set(oldDocTiles.map((b) => b.id));
          setAllBlocks((prev) => prev.filter((b) => !removed.has(b.id)));
          unplaceBlocks(oldDocTiles);
        }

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
        tileCfg.section_id = String(opts.sectionId);
        const docBlk = await client().upsertBlock(ws.id, targetPage.id, {
          kind: PAGE_TILE,
          config_dcf: encodeFlatDcf(tileCfg),
          x: 0,
          y: nextY,
          w: 12,
          h: 2,
        });
        setAllBlocks((prev) => [...prev, docBlk]);

        movedCount += 1;
        lastTitle = updated.title;
      }
      if (movedCount > 0) {
        showToast(
          movedCount === 1
            ? `Moved "${lastTitle}" out → ▣ ${targetPage.title}`
            : `Moved ${movedCount} pages out → ▣ ${targetPage.title}`,
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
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
  /** Takes deleted blocks' rows out of their pages' text (pageBodies). */
  unplaceBlocks: (blocks: readonly PageBlock[]) => unknown;
}
