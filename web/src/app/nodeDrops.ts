import type { Accessor, Setter } from "solid-js";
import {
  encodeFlatDcf,
  isCanvasBlock,
  parseCsvStrings,
  parseFlatDcf,
  resolveDefaultProps,
  type ContainerBlock,
  type ModelForm,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import type { NodesUpdate } from "./workspaceHelpers";
import { isCollectionPage } from "../pageView";

// Drag-and-drop moves of pages and items between collections, containers,
// host pages and Unfiled. Extracted from App.tsx; App passes its state in.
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
  } = deps;

  async function handleDropNodesToCollectionBlock(
    nodeIds: number[],
    targetBlock: ContainerBlock,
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
          _unfiled: null,
          _collection: targetTag ? targetTag : null,
        };

        // Remove any old standalone canvas doc tile pointing to this node
        const oldDocTiles = allBlocks().filter(
          (b) =>
            b.kind === "doc" &&
            Number(parseFlatDcf(b.config_dcf).node_id || 0) === node.id,
        );
        for (const dt of oldDocTiles) {
          await client().deleteBlock(ws.id, dt.container_id, dt.id);
        }
        if (oldDocTiles.length > 0) {
          const removed = new Set(oldDocTiles.map((b) => b.id));
          setAllBlocks((prev) => prev.filter((b) => !removed.has(b.id)));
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
        const clearedKeys = targetTag ? ["_unfiled"] : ["_unfiled", "_collection"];
        const updated = await updateNodeClearProps(ws.id, node.id, patch, clearedKeys);
        setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        movedCount += 1;
        lastTitle = updated.title;
      }
      if (movedCount > 0) {
        showToast(
          movedCount === 1
            ? `Moved "${lastTitle}" → ⊞ ${colTitle}`
            : `Moved ${movedCount} items → ⊞ ${colTitle}`,
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleDropNodesToContainer(
    nodeIds: number[],
    targetContainerId: number,
    opts?: { sectionId?: number },
  ) {
    const ws = workspace();
    const targetContainer = nodesById().get(targetContainerId);
    if (!ws || !targetContainer || nodeIds.length === 0) return;

    // If dropping into a full-page database container, assign into its primary collection!
    if (isCollectionPage(targetContainer)) {
      const dbBlk = allBlocks().find(
        (b) =>
          b.container_id === targetContainer.id &&
          (b.kind === "collection" || b.kind === "hoist"),
      );
      if (dbBlk) {
        await handleDropNodesToCollectionBlock(nodeIds, dbBlk);
        return;
      }
    }

    let movedCount = 0;
    let lastTitle = "";
    try {
      markLocalMutation();
      for (const id of nodeIds) {
        const node = nodesById().get(id);
        if (!node || node.id === targetContainer.id) continue;

        const nextProps: Record<string, PropValue | null> = {
          ...node.props,
          _collection: null,
          _unfiled: null,
        };

        // Remove any old doc tiles on other containers
        const oldDocTiles = allBlocks().filter(
          (b) =>
            b.kind === "doc" &&
            Number(parseFlatDcf(b.config_dcf).node_id || 0) === node.id,
        );
        for (const dt of oldDocTiles) {
          await client().deleteBlock(ws.id, dt.container_id, dt.id);
        }
        if (oldDocTiles.length > 0) {
          const removed = new Set(oldDocTiles.map((b) => b.id));
          setAllBlocks((prev) => prev.filter((b) => !removed.has(b.id)));
        }

        const updated = await updateNodeClearProps(
          ws.id,
          node.id,
          {
            parent_id: targetContainer.id,
            props: nextProps,
          },
          ["_collection", "_unfiled"],
        );
        setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));

        // Place a clean standalone tile on the Space canvas (or inside dropped Section)
        const targetBlks = allBlocks().filter(
          (b) => b.container_id === targetContainer.id && isCanvasBlock(b),
        );
        const nextY = targetBlks.reduce((m, b) => Math.max(m, b.y + 1), 0);
        const tileCfg: Record<string, string> = {
          title: updated.title,
          node_id: String(updated.id),
        };
        if (opts?.sectionId) tileCfg.section_id = String(opts.sectionId);
        const docBlk = await client().upsertBlock(ws.id, targetContainer.id, {
          kind: "doc",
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
            ? `Moved "${lastTitle}" out → ▣ ${targetContainer.title}`
            : `Moved ${movedCount} items out → ▣ ${targetContainer.title}`,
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
          _unfiled: null,
        };

        const updated = await updateNodeClearProps(
          ws.id,
          node.id,
          {
            parent_id: hostNode.id,
            props: nextProps,
          },
          ["_collection", "_unfiled"],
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
            : `Moved ${movedCount} items out of collection onto "${hostNode.title}"`,
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
    return createdBlockIds;
  }

  async function handleDropNodesToUnfiled(nodeIds: number[]) {
    const ws = workspace();
    if (!ws || nodeIds.length === 0) return;
    let movedCount = 0;
    let lastTitle = "";
    try {
      markLocalMutation();
      for (const id of nodeIds) {
        const node = nodesById().get(id);
        if (!node) continue;

        const nextProps: Record<string, PropValue | null> = {
          ...node.props,
          _collection: null,
          _unfiled: "true",
        };

        const oldDocTiles = allBlocks().filter(
          (b) =>
            b.kind === "doc" &&
            Number(parseFlatDcf(b.config_dcf).node_id || 0) === node.id,
        );
        for (const dt of oldDocTiles) {
          await client().deleteBlock(ws.id, dt.container_id, dt.id);
        }
        if (oldDocTiles.length > 0) {
          const removed = new Set(oldDocTiles.map((b) => b.id));
          setAllBlocks((prev) => prev.filter((b) => !removed.has(b.id)));
        }

        const updated = await updateNodeClearProps(
          ws.id,
          node.id,
          { props: nextProps },
          ["_collection"],
        );
        setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
        movedCount += 1;
        lastTitle = updated.title;
      }
      if (movedCount > 0) {
        showToast(
          movedCount === 1
            ? `Moved "${lastTitle}" out to Unfiled`
            : `Moved ${movedCount} items out to Unfiled`,
        );
      }
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }


  return {
    handleDropNodesToCollectionBlock,
    handleDropNodesToContainer,
    handleDropNodesToHostPage,
    handleDropNodesToUnfiled,
  };
}

interface NodeDropDeps {
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  nodesById: Accessor<Map<number, TrackrNode>>;
  setNodes: (next: NodesUpdate) => void;
  allBlocks: Accessor<ContainerBlock[]>;
  setAllBlocks: Setter<ContainerBlock[]>;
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
  handleAddDocNode: (hostNode: TrackrNode, targetNode: TrackrNode) => Promise<ContainerBlock | null>;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: (msg: string) => void;
}
