// Moving things around the workspace: items into collections or containers,
// containers under new parents, and collection blocks between hosts.

import type { Accessor, Setter } from "solid-js";
import {
  encodeFlatDcf,
  isCanvasBlock,
  parseFlatDcf,
  resolveDefaultProps,
  type ContainerBlock,
  type ModelForm,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { stripEmbedMarker } from "../docEmbeds";
import type { CaptureCollectionTarget } from "../QuickCaptureModal";
import type { WorkspaceTab } from "../workspacePrefs";
import { descendantIdSet, saveJsonIds } from "./workspaceHelpers";

export interface NodeMoveDeps {
  workspace: Accessor<Workspace | null>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  allBlocks: Accessor<ContainerBlock[]>;
  client: () => TrackrClient;
  setAllBlocks: Setter<ContainerBlock[]>;
  setNodes: (nextActive: TrackrNode[]) => void;
  nodes: Accessor<TrackrNode[]>;
  remapNodeIdEverywhere: (oldId: number, newId: number) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
  updateNodeClearProps: (wsId: number, nodeId: number, patch: { title?: string; parent_id?: number | null; body_md?: string; models?: string[] | undefined; props?: Record<string, PropValue | null> | undefined; }, clearedKeys: string[]) => Promise<TrackrNode>;
  rawNodes: Accessor<TrackrNode[]>;
  setRawNodes: Setter<TrackrNode[]>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  setExpanded: Setter<Record<number, boolean>>;
  expanded: Accessor<Record<number, boolean>>;
  ownedLocalItemsForBlock: (block: ContainerBlock) => TrackrNode[];
  setTabs: Setter<WorkspaceTab[]>;
  tabs: Accessor<WorkspaceTab[]>;
  handleMoveNode: (node: TrackrNode, targetContainerId: number) => Promise<void>;
  sortBySidebarOrder: (list: TrackrNode[]) => TrackrNode[];
  setSidebarOrderRaw: Setter<number[]>;
  persistWorkspaceSettings: (patch: { pinned?: number[] | undefined; defaultPageTemplate?: string; sidebarOrder?: number[] | undefined; vimMode?: boolean; }) => void;
}

export function createNodeMoveActions(deps: NodeMoveDeps) {
  const {
    workspace, formsByModel, allBlocks, client, setAllBlocks, setNodes, nodes,
    remapNodeIdEverywhere, showToast, setGlobalError, updateNodeClearProps, rawNodes, setRawNodes,
    nodesById, setExpanded, expanded, ownedLocalItemsForBlock, setTabs, tabs, handleMoveNode,
    sortBySidebarOrder, setSidebarOrderRaw, persistWorkspaceSettings,
  } = deps;

  async function handleAssignNodeToCollection(node: TrackrNode, col: CaptureCollectionTarget) {
    const ws = workspace();
    if (!ws) return;
    try {
      const targetContainerId = col.containerId;
      const desiredKind: "item" | "doc" =
        col.itemKind === "doc"
          ? "doc"
          : col.itemKind === "item"
            ? "item"
            : node.kind === "container"
              ? "item"
              : node.kind;

      const nextModels = [...node.models];
      if (col.models.length > 0 && !col.models.some((m) => nextModels.includes(m))) {
        nextModels.push(col.models[0]);
      }

      const defaults =
        col.models[0] && formsByModel()[col.models[0]]
          ? resolveDefaultProps(formsByModel()[col.models[0]])
          : {};
      const nextProps: Record<string, PropValue> = {
        ...defaults,
        ...node.props,
        _unfiled: "",
        _collection: col.tag ? col.tag : "",
      };

      // Remove any old standalone doc tile pointing to this node so pinnedDocNodeIds doesn't exclude it
      const oldDocTiles =
        col.itemKind !== "doc"
          ? allBlocks().filter(
              (b) =>
                b.kind === "doc" &&
                Number(parseFlatDcf(b.config_dcf).node_id || 0) === node.id,
            )
          : [];
      for (const dt of oldDocTiles) {
        await client().deleteBlock(ws.id, dt.container_id, dt.id);
      }
      if (oldDocTiles.length > 0) {
        const removed = new Set(oldDocTiles.map((b) => b.id));
        setAllBlocks(allBlocks().filter((b) => !removed.has(b.id)));
      }

      if (node.parent_id === targetContainerId) {
        const updated = await client().updateNode(ws.id, node.id, {
          models: nextModels,
          props: nextProps,
        });
        setNodes(nodes().map((n) => (n.id === updated.id ? updated : n)));
      } else {
        const moved = await client().createNode(ws.id, {
          title: node.title,
          kind: desiredKind,
          parent_id: targetContainerId,
          body_md: node.body_md,
          models: nextModels,
          props: nextProps,
        });
        await client().deleteNode(ws.id, node.id);
        setNodes([...nodes().filter((n) => n.id !== node.id), moved]);
        remapNodeIdEverywhere(node.id, moved.id);
      }
      showToast(`Assigned "${node.title}" → ⊞ ${col.title}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleMoveNodeToContainerStandalone(node: TrackrNode, targetContainer: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    try {
      const nextPropsForPatch: Record<string, PropValue | null> = {
        ...node.props,
        _collection: null,
        _unfiled: "true",
      };
      const nextPropsForCreate: Record<string, PropValue> = {
        ...node.props,
        _unfiled: "true",
      };
      delete nextPropsForCreate._collection;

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
        setAllBlocks(allBlocks().filter((b) => !removed.has(b.id)));
      }

      let finalNode: TrackrNode;
      if (node.parent_id === targetContainer.id) {
        finalNode = await updateNodeClearProps(
          ws.id,
          node.id,
          { props: nextPropsForPatch },
          ["_collection"],
        );
        setNodes(nodes().map((n) => (n.id === finalNode.id ? finalNode : n)));
      } else {
        const moved = await client().createNode(ws.id, {
          title: node.title,
          kind: node.kind === "container" ? "item" : node.kind,
          parent_id: targetContainer.id,
          body_md: node.body_md,
          models: node.models,
          props: nextPropsForCreate,
        });
        await client().deleteNode(ws.id, node.id);
        setNodes([...nodes().filter((n) => n.id !== node.id), moved]);
        remapNodeIdEverywhere(node.id, moved.id);
        finalNode = moved;
      }

      // If standalone doc in a grid container, place a clean doc tile on that canvas
      if (finalNode.kind === "doc" && targetContainer.view_mode !== "database") {
        const targetBlks = allBlocks().filter(
          (b) => b.container_id === targetContainer.id && isCanvasBlock(b),
        );
        const nextY = targetBlks.reduce((m, b) => Math.max(m, b.y + 1), 0);
        const docBlk = await client().upsertBlock(ws.id, targetContainer.id, {
          kind: "doc",
          config_dcf: encodeFlatDcf({ title: finalNode.title, node_id: String(finalNode.id) }),
          x: 0,
          y: nextY,
          w: 12,
          h: 2,
        });
        setAllBlocks([...allBlocks(), docBlk]);
      }

      showToast(`Moved "${finalNode.title}" → ▣ ${targetContainer.title}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleReparentContainer(container: TrackrNode, targetParentId: number | null) {
    const ws = workspace();
    if (!ws || container.parent_id === targetParentId) return;
    if (targetParentId !== null) {
      const forbidden = descendantIdSet(container.id, rawNodes());
      if (forbidden.has(targetParentId)) {
        showToast("Cannot move a container inside itself or one of its descendants");
        return;
      }
    }
    try {
      const updated = await client().updateNode(ws.id, container.id, {
        parent_id: targetParentId,
      });
      setRawNodes(rawNodes().map((n) => (n.id === updated.id ? updated : n)));

      // Move or clean up any linked container tile on the old parent's canvas
      const oldTiles = allBlocks().filter(
        (b) =>
          b.kind === "container" &&
          Number(parseFlatDcf(b.config_dcf).container_id || 0) === container.id,
      );
      const targetNode =
        targetParentId !== null ? (nodesById().get(targetParentId) ?? null) : null;
      const shouldPlaceTileOnTarget =
        targetNode !== null &&
        targetNode.kind === "container" &&
        targetNode.view_mode !== "database";

      if (oldTiles.length > 0) {
        const [firstTile, ...restTiles] = oldTiles;
        for (const extra of restTiles) {
          await client().deleteBlock(ws.id, extra.container_id, extra.id);
        }
        const removedIds = new Set(restTiles.map((b) => b.id));
        if (shouldPlaceTileOnTarget && targetParentId !== null) {
          const targetBlks = allBlocks().filter(
            (b) => b.container_id === targetParentId && isCanvasBlock(b),
          );
          const nextY = targetBlks.reduce((m, b) => Math.max(m, b.y + 1), 0);
          const tileCfg = parseFlatDcf(firstTile.config_dcf);
          delete tileCfg.section_id;
          const movedTile = await client().upsertBlock(ws.id, targetParentId, {
            id: firstTile.id,
            kind: "container",
            config_dcf: encodeFlatDcf(tileCfg),
            x: 0,
            y: nextY,
            w: 12,
            h: firstTile.h,
          });
          setAllBlocks(
            allBlocks()
              .filter((b) => !removedIds.has(b.id))
              .map((b) => (b.id === movedTile.id ? movedTile : b)),
          );
        } else {
          await client().deleteBlock(ws.id, firstTile.container_id, firstTile.id);
          removedIds.add(firstTile.id);
          setAllBlocks(allBlocks().filter((b) => !removedIds.has(b.id)));
        }
      } else if (shouldPlaceTileOnTarget && targetParentId !== null) {
        const targetBlks = allBlocks().filter(
          (b) => b.container_id === targetParentId && isCanvasBlock(b),
        );
        const nextY = targetBlks.reduce((m, b) => Math.max(m, b.y + 1), 0);
        const createdTile = await client().upsertBlock(ws.id, targetParentId, {
          kind: "container",
          config_dcf: encodeFlatDcf({
            title: container.title,
            container_id: String(container.id),
          }),
          x: 0,
          y: nextY,
          w: 12,
          h: 2,
        });
        setAllBlocks([...allBlocks(), createdTile]);
      }

      if (targetParentId !== null) {
        setExpanded({ ...expanded(), [targetParentId]: true });
      }
      showToast(
        targetNode
          ? `Moved "${container.title}" into ${targetNode.title}`
          : `Moved "${container.title}" to top level`,
      );
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleMoveCollectionBlock(block: ContainerBlock, targetParentId: number) {
    const ws = workspace();
    if (!ws || block.container_id === targetParentId) return;
    const targetNode = nodesById().get(targetParentId);
    if (!targetNode) return;

    const liveBlock = allBlocks().find((b) => b.id === block.id) ?? block;
    const cfg = parseFlatDcf(liveBlock.config_dcf);
    const title = cfg.title || cfg.model || "Collection";
    const ownedItems = ownedLocalItemsForBlock(liveBlock);

    // Prevent circular move into one of the collection's own items
    if (ownedItems.some((n) => n.id === targetParentId)) {
      showToast("Cannot move a collection inside one of its own items");
      return;
    }

    try {
      const nextCfg: Record<string, string> = { ...cfg };
      delete nextCfg.section_id;

      // Ensure collection_tag isolation if target already has other blocks or children
      let tagToApply = (nextCfg.collection_tag || "").trim();
      let addedNewTag = false;
      if (liveBlock.kind === "collection" && (nextCfg.scope || "local") === "local" && !tagToApply) {
        const targetHasOthers =
          allBlocks().some((b) => b.container_id === targetParentId && b.id !== liveBlock.id) ||
          nodes().some((n) => n.parent_id === targetParentId);
        if (targetHasOthers) {
          tagToApply = `col_${liveBlock.id}`;
          nextCfg.collection_tag = tagToApply;
          addedNewTag = true;
        }
      }

      const targetBlks = allBlocks().filter((b) => b.container_id === targetParentId);
      const nextY = targetBlks.reduce((m, b) => Math.max(m, b.y + 1), 0);

      const movedBlock = await client().upsertBlock(ws.id, targetParentId, {
        id: liveBlock.id,
        kind: liveBlock.kind,
        config_dcf: encodeFlatDcf(nextCfg),
        x: 0,
        y: nextY,
        w: 12,
        h: Math.max(liveBlock.h, 5),
      });

      // Reparent owned local items in parallel batches so large collections move quickly
      const updatedItemsById = new Map<number, TrackrNode>();
      const BATCH_SIZE = 16;
      for (let i = 0; i < ownedItems.length; i += BATCH_SIZE) {
        const chunk = ownedItems.slice(i, i + BATCH_SIZE);
        const results = await Promise.all(
          chunk.map((item) =>
            client().updateNode(ws.id, item.id, {
              parent_id: targetParentId,
              ...(addedNewTag ? { props: { _collection: tagToApply } } : {}),
            }),
          ),
        );
        for (const r of results) updatedItemsById.set(r.id, r);
      }

      setAllBlocks(allBlocks().map((b) => (b.id === movedBlock.id ? movedBlock : b)));

      // Strip inline embed marker from old host document's body_md if present
      const oldHost = nodesById().get(liveBlock.container_id);
      if (oldHost) {
        const cleanedOldBody = stripEmbedMarker(oldHost.body_md, liveBlock.id);
        if (cleanedOldBody !== oldHost.body_md) {
          const updatedOldHost = await client().updateNode(ws.id, oldHost.id, {
            body_md: cleanedOldBody,
          });
          updatedItemsById.set(updatedOldHost.id, updatedOldHost);
        }
      }

      if (updatedItemsById.size > 0) {
        setRawNodes(rawNodes().map((n) => updatedItemsById.get(n.id) ?? n));
      }

      // Keep any tab that had this collection expanded cleanly aligned
      setTabs(
        tabs().map((t) => {
          if (t.expandedBlockId !== movedBlock.id) return t;
          if (targetNode.kind === "container") {
            return { ...t, containerId: targetNode.id, openNodeId: null };
          }
          return { ...t, expandedBlockId: null, openNodeId: targetNode.id };
        }),
      );

      const itemCountSuffix =
        ownedItems.length > 0
          ? ` (${ownedItems.length} ${ownedItems.length === 1 ? "item" : "items"})`
          : "";
      showToast(`Moved "${title}"${itemCountSuffix} to ${targetNode.title}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  function handleSidebarContainerDrop(
    srcId: number,
    targetId: number,
    pos: "before" | "inside" | "after",
  ) {
    if (srcId === targetId) return;
    const srcNode = nodesById().get(srcId);
    const targetNode = nodesById().get(targetId);
    if (!srcNode || !targetNode) return;

    if (pos === "inside") {
      if (srcNode.kind === "container") {
        void handleReparentContainer(srcNode, targetId);
      } else {
        void handleMoveNode(srcNode, targetId);
      }
      return;
    }

    // Dropping before/after a container at a different nesting level also reparents to match it
    if (srcNode.kind === "container" && srcNode.parent_id !== targetNode.parent_id) {
      void handleReparentContainer(srcNode, targetNode.parent_id);
    }

    const allContainers = nodes().filter((n) => n.kind === "container");
    const curIds = sortBySidebarOrder(allContainers).map((c) => c.id);
    const filtered = curIds.filter((id) => id !== srcId);
    const tIdx = filtered.indexOf(targetId);
    if (tIdx < 0) return;
    if (pos === "before") {
      filtered.splice(tIdx, 0, srcId);
    } else {
      filtered.splice(tIdx + 1, 0, srcId);
    }
    setSidebarOrderRaw(filtered);
    saveJsonIds("trackr.sidebarOrder.v1", filtered);
    persistWorkspaceSettings({ sidebarOrder: filtered });
    if (srcNode.parent_id === targetNode.parent_id) {
      showToast("Reordered container");
    }
  }

  return { handleAssignNodeToCollection, handleMoveNodeToContainerStandalone, handleReparentContainer, handleMoveCollectionBlock, handleSidebarContainerDrop };
}
