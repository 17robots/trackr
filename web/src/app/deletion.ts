// Deleting and restoring: blocks (with a section's children and the items they
// own), pages, containers (cascading to their children), and the trash.

import type { Accessor, Setter } from "solid-js";
import {
  collectionTemplateBlockId,
  encodeFlatDcf,
  isCanvasBlock,
  isTrashedNode,
  parseFlatDcf,
  resolveCollectionNodes,
  type ContainerBlock,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { makeTabId, type WorkspaceTab } from "../workspacePrefs";
import type { HistoryEntry } from "./modalState";

export interface DeletionDeps {
  workspace: Accessor<Workspace | null>;
  rawNodes: Accessor<TrackrNode[]>;
  allBlocks: Accessor<ContainerBlock[]>;
  tabs: Accessor<WorkspaceTab[]>;
  setRawNodes: Setter<TrackrNode[]>;
  setAllBlocks: Setter<ContainerBlock[]>;
  setTabs: Setter<WorkspaceTab[]>;
  pruneNodeIdsFromHistory: (removedIds: Set<number>) => void;
  client: () => TrackrClient;
  pushHistory: (entry: HistoryEntry) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
  nodes: Accessor<TrackrNode[]>;
  trashedNodes: Accessor<TrackrNode[]>;
  askConfirm: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean; }) => Promise<boolean>;
  activeContainer: Accessor<TrackrNode | null>;
  refreshContainerBlocks: (wsId: number, containerId: number) => Promise<void>;
  activeTabId: Accessor<string>;
  setActiveTabId: Setter<string>;
}

export function createDeletionActions(deps: DeletionDeps) {
  const {
    workspace, rawNodes, allBlocks, tabs, setRawNodes, setAllBlocks, setTabs,
    pruneNodeIdsFromHistory, client, pushHistory, showToast, setGlobalError, nodes, trashedNodes,
    askConfirm, activeContainer, refreshContainerBlocks, activeTabId, setActiveTabId,
  } = deps;

  async function handleDeletePageNode(node: TrackrNode) {
    if (node.kind === "container") {
      await deleteContainer(node);
      return;
    }
    const ws = workspace();
    if (!ws) return;
    const nowIso = new Date().toISOString();
    const prevRaw = rawNodes();
    const prevBlocks = allBlocks();
    const prevTabs = tabs();

    // Cascade to any nested descendants under this node
    const cascadeIds = new Set<number>([node.id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of prevRaw) {
        if (n.parent_id !== null && cascadeIds.has(n.parent_id) && !cascadeIds.has(n.id)) {
          cascadeIds.add(n.id);
          grew = true;
        }
      }
    }

    const linkedDocBlocks = prevBlocks.filter(
      (b) => b.kind === "doc" && cascadeIds.has(Number(parseFlatDcf(b.config_dcf).node_id || 0)),
    );
    const linkedIds = new Set(linkedDocBlocks.map((b) => b.id));

    setRawNodes(
      prevRaw.map((n) =>
        cascadeIds.has(n.id)
          ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } }
          : n,
      ),
    );
    if (linkedIds.size > 0) {
      setAllBlocks(prevBlocks.filter((b) => !linkedIds.has(b.id)));
    }
    setTabs(
      prevTabs.map((t) =>
        t.openNodeId !== null && cascadeIds.has(t.openNodeId) ? { ...t, openNodeId: null } : t,
      ),
    );
    pruneNodeIdsFromHistory(cascadeIds);
    const trashToastLabel =
      cascadeIds.size > 1
        ? `Moved "${node.title}" + ${cascadeIds.size - 1} nested item${cascadeIds.size - 1 === 1 ? "" : "s"} to Trash`
        : `Moved "${node.title}" to Trash`;
    try {
      await Promise.all(
        Array.from(cascadeIds).map((id) =>
          client().updateNode(ws.id, id, {
            props: { _trashed: "true", _trashed_at: nowIso },
          }),
        ),
      );
      for (const blk of linkedDocBlocks) {
        await client().deleteBlock(ws.id, blk.container_id, blk.id);
      }
      pushHistory({
        label: `Move "${node.title}" to Trash`,
        undo: async () => {
          await restoreTrashedNode({
            ...node,
            props: { ...node.props, _trashed: "true", _trashed_at: nowIso },
          });
        },
        redo: async () => {
          await handleDeletePageNode(node);
        },
      });
      showToast(trashToastLabel, true);
    } catch (e) {
      setRawNodes(prevRaw);
      setAllBlocks(prevBlocks);
      setTabs(prevTabs);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function restoreTrashedNode(node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    const prevRaw = rawNodes();
    setRawNodes(
      prevRaw.map((n) =>
        n.id === node.id
          ? { ...n, props: { ...n.props, _trashed: "", _trashed_at: "" } }
          : n,
      ),
    );
    try {
      const updated = await client().updateNode(ws.id, node.id, {
        props: { _trashed: "", _trashed_at: "" },
      });
      setRawNodes(rawNodes().map((n) => (n.id === updated.id ? updated : n)));
      // If restoring a doc whose parent container still exists and has no tile pointing to it, recreate its canvas tile!
      if (updated.kind === "doc" && updated.parent_id !== null) {
        const parentCont = nodes().find(
          (n) => n.id === updated.parent_id && n.kind === "container",
        );
        const alreadyHasTile = allBlocks().some(
          (b) => b.kind === "doc" && Number(parseFlatDcf(b.config_dcf).node_id || 0) === updated.id,
        );
        if (parentCont && !alreadyHasTile && parentCont.view_mode !== "database") {
          const nextY = allBlocks()
            .filter((b) => b.container_id === parentCont.id)
            .reduce((acc, b) => Math.max(acc, b.y + 1), 0);
          const recreatedTile = await client().upsertBlock(ws.id, parentCont.id, {
            kind: "doc",
            x: 0,
            y: nextY,
            w: 12,
            h: 4,
            config_dcf: encodeFlatDcf({ title: updated.title, node_id: String(updated.id) }),
          });
          setAllBlocks([...allBlocks(), recreatedTile]);
        }
      }
      showToast(`Restored "${node.title}"`);
    } catch (e) {
      setRawNodes(prevRaw);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function permanentlyDeleteNode(node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    const prevRaw = rawNodes();
    setRawNodes(prevRaw.filter((n) => n.id !== node.id));
    pruneNodeIdsFromHistory(new Set([node.id]));
    try {
      await client().deleteNode(ws.id, node.id);
      showToast(`Permanently deleted "${node.title}"`);
    } catch (e) {
      setRawNodes(prevRaw);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function confirmAndEmptyTrash() {
    const list = trashedNodes();
    if (list.length === 0) {
      showToast("Trash is already empty");
      return;
    }
    const ok = await askConfirm({
      title: "Empty Trash?",
      message: `Permanently delete ${list.length} item${list.length === 1 ? "" : "s"} in Trash? This cannot be undone.`,
      confirmLabel: "Empty Trash",
      danger: true,
    });
    if (!ok) return;
    await emptyTrash();
  }

  async function emptyTrash() {
    const ws = workspace();
    const list = trashedNodes();
    if (!ws || list.length === 0) return;
    const ids = new Set(list.map((n) => n.id));
    const prevRaw = rawNodes();
    setRawNodes(prevRaw.filter((n) => !ids.has(n.id)));
    pruneNodeIdsFromHistory(ids);
    try {
      await client().batchDeleteNodes(
        ws.id,
        list.map((n) => n.id),
      );
      showToast(`Emptied Trash (${list.length} item${list.length === 1 ? "" : "s"})`);
    } catch (e) {
      setRawNodes(prevRaw);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleDeleteBlock(blockId: number) {
    const ws = workspace();
    const prevBlocks = allBlocks();
    const deleted = prevBlocks.find((b) => b.id === blockId);
    const hostContainerId = deleted?.container_id ?? activeContainer()?.id ?? null;
    if (!ws || hostContainerId === null || !deleted) return;

    // Collect this block + ALL nested child blocks if deleting a collapsible Section!
    const sectionChildBlocks =
      deleted.kind === "section"
        ? prevBlocks.filter(
            (b) =>
              b.container_id === hostContainerId &&
              Number(parseFlatDcf(b.config_dcf).section_id || 0) === blockId,
          )
        : [];
    const blocksToDelete: ContainerBlock[] = [deleted, ...sectionChildBlocks];
    const deleteBlockIds = new Set(blocksToDelete.map((b) => b.id));

    // Collect every underlying item / collection / nested child container owned by any deleted block
    const trashIds = new Set<number>();
    const containersToCascade: TrackrNode[] = [];
    let linkedDocNode: TrackrNode | null = null;

    for (const blk of blocksToDelete) {
      const cfg = parseFlatDcf(blk.config_dcf);

      // 1. Page / Doc tile -> trash its underlying node if not referenced by another surviving block
      if (blk.kind === "doc") {
        const nid = Number(cfg.node_id || 0);
        const otherRef =
          nid > 0 &&
          prevBlocks.some(
            (x) =>
              !deleteBlockIds.has(x.id) &&
              x.kind === "doc" &&
              Number(parseFlatDcf(x.config_dcf).node_id || 0) === nid,
          );
        if (nid > 0 && !otherRef) {
          trashIds.add(nid);
          if (blk.id === blockId) {
            linkedDocNode = nodes().find((n) => n.id === nid && n.kind !== "container") ?? null;
          }
        }
      }

      // 2. Collection block -> trash all templates & items belonging exclusively to this collection
      if (blk.kind === "collection") {
        const tag = (cfg.collection_tag || "").trim();
        const otherUsesTag =
          Boolean(tag) &&
          prevBlocks.some(
            (x) =>
              !deleteBlockIds.has(x.id) &&
              x.kind === "collection" &&
              (parseFlatDcf(x.config_dcf).collection_tag || "").trim() === tag,
          );
        const otherColInHost = prevBlocks.some(
          (x) =>
            !deleteBlockIds.has(x.id) &&
            x.container_id === blk.container_id &&
            x.kind === "collection",
        );
        const isEmbeddedElsewhere = (nid: number) =>
          prevBlocks.some(
            (x) =>
              !deleteBlockIds.has(x.id) &&
              (x.kind === "node" || x.kind === "doc") &&
              Number(parseFlatDcf(x.config_dcf).node_id || 0) === nid,
          );
        for (const n of rawNodes()) {
          if (isTrashedNode(n)) continue;
          if (collectionTemplateBlockId(n) === blk.id) {
            trashIds.add(n.id);
          } else if (
            tag &&
            !otherUsesTag &&
            String(n.props?._collection ?? "").trim() === tag &&
            !isEmbeddedElsewhere(n.id)
          ) {
            trashIds.add(n.id);
          }
        }
        if (!tag && !otherColInHost) {
          for (const n of resolveCollectionNodes(blk, nodes(), prevBlocks)) {
            if (n.kind !== "container" && !isEmbeddedElsewhere(n.id)) trashIds.add(n.id);
          }
        }
      }

      // 3. Linked child Container tile -> if it's a direct child container with no other block references, cascade-delete it too!
      if (blk.kind === "container") {
        const cid = Number(cfg.container_id || 0);
        const otherRef =
          cid > 0 &&
          prevBlocks.some(
            (x) =>
              !deleteBlockIds.has(x.id) &&
              x.kind === "container" &&
              Number(parseFlatDcf(x.config_dcf).container_id || 0) === cid,
          );
        const childCont =
          cid > 0 && !otherRef
            ? nodes().find(
                (n) => n.id === cid && n.kind === "container" && n.parent_id === hostContainerId,
              )
            : undefined;
        if (childCont) containersToCascade.push(childCont);
      }
    }

    // Cascade any nested descendants of trashed nodes as well
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of rawNodes()) {
        if (n.parent_id !== null && trashIds.has(n.parent_id) && !trashIds.has(n.id)) {
          trashIds.add(n.id);
          grew = true;
        }
      }
    }

    const nodesToTrash = rawNodes().filter((n) => trashIds.has(n.id) && !isTrashedNode(n));

    if (
      deleted.kind === "section" &&
      (sectionChildBlocks.length > 0 || nodesToTrash.length > 0 || containersToCascade.length > 0)
    ) {
      const ok = await askConfirm({
        title: "Delete Section",
        message: `Delete section "${parseFlatDcf(deleted.config_dcf).title || "Section"}" and everything inside it (${sectionChildBlocks.length} ${sectionChildBlocks.length === 1 ? "block" : "blocks"}${nodesToTrash.length > 0 ? `, ${nodesToTrash.length} ${nodesToTrash.length === 1 ? "item" : "items"}` : ""})?`,
        confirmLabel: "Delete section",
        danger: true,
      });
      if (!ok) return;
    }

    setAllBlocks(prevBlocks.filter((b) => !deleteBlockIds.has(b.id)));
    const nowIso = new Date().toISOString();
    if (trashIds.size > 0) {
      setRawNodes(
        rawNodes().map((n) =>
          trashIds.has(n.id)
            ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } }
            : n,
        ),
      );
      setTabs(
        tabs().map((t) =>
          (t.openNodeId !== null && trashIds.has(t.openNodeId)) ||
          (t.expandedBlockId !== null && deleteBlockIds.has(t.expandedBlockId))
            ? { ...t, openNodeId: null, expandedBlockId: null }
            : t,
        ),
      );
      pruneNodeIdsFromHistory(trashIds);
    }

    const undoableBlockDelete =
      Boolean(deleted) && sectionChildBlocks.length === 0 && containersToCascade.length === 0;
    if (deleted.kind === "section" && sectionChildBlocks.length > 0) {
      showToast(
        `Deleted section & ${sectionChildBlocks.length} nested block${sectionChildBlocks.length === 1 ? "" : "s"}`,
      );
    } else if (linkedDocNode) {
      showToast(`Moved "${linkedDocNode.title}" to Trash`, undoableBlockDelete);
    } else if (nodesToTrash.length > 0) {
      showToast(
        `Removed ${deleted.kind} & moved ${nodesToTrash.length} item${nodesToTrash.length === 1 ? "" : "s"} to Trash`,
        undoableBlockDelete,
      );
    }

    try {
      await Promise.all(
        blocksToDelete.map((b) => client().deleteBlock(ws.id, b.container_id, b.id)),
      );
      if (nodesToTrash.length > 0) {
        await Promise.all(
          nodesToTrash.map((n) =>
            client().updateNode(ws.id, n.id, {
              props: { _trashed: "true", _trashed_at: nowIso },
            }),
          ),
        );
      }
      for (const childCont of containersToCascade) {
        await deleteContainer(childCont, true);
      }
      if (deleted && sectionChildBlocks.length === 0 && containersToCascade.length === 0) {
        let restoredId = deleted.id;
        pushHistory({
          label: linkedDocNode
            ? `Move "${linkedDocNode.title}" to Trash`
            : `Delete ${deleted.kind} block`,
          undo: async () => {
            if (nodesToTrash.length > 0) {
              const restoredNodes = await Promise.all(
                nodesToTrash.map((n) =>
                  client().updateNode(ws.id, n.id, {
                    props: { _trashed: "", _trashed_at: "" },
                  }),
                ),
              );
              const byId = new Map(restoredNodes.map((n) => [n.id, n]));
              setRawNodes(rawNodes().map((n) => byId.get(n.id) ?? n));
            }
            const recreated = await client().upsertBlock(ws.id, hostContainerId, {
              kind: deleted.kind,
              config_dcf: deleted.config_dcf,
              x: deleted.x,
              y: deleted.y,
              w: deleted.w,
              h: deleted.h,
            });
            restoredId = recreated.id;
            setAllBlocks([...allBlocks().filter((x) => x.id !== recreated.id), recreated]);
          },
          redo: async () => {
            setAllBlocks(allBlocks().filter((x) => x.id !== restoredId));
            await client().deleteBlock(ws.id, hostContainerId, restoredId);
            if (nodesToTrash.length > 0) {
              setRawNodes(
                rawNodes().map((n) =>
                  trashIds.has(n.id)
                    ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } }
                    : n,
                ),
              );
              await Promise.all(
                nodesToTrash.map((n) =>
                  client().updateNode(ws.id, n.id, {
                    props: { _trashed: "true", _trashed_at: nowIso },
                  }),
                ),
              );
              pruneNodeIdsFromHistory(trashIds);
            }
          },
        });
      }
    } catch {
      await refreshContainerBlocks(ws.id, hostContainerId);
    }
  }

  async function deleteContainer(target: TrackrNode, skipConfirm = false) {
    const ws = workspace();
    if (!ws) return;
    // Collect target + ALL nested descendants (across rawNodes so even hidden/trashed/orphaned children are cleaned up!)
    const prevRaw = rawNodes();
    const prevBlocks = allBlocks();
    const toRemove = new Set<number>([target.id]);
    const depthById = new Map<number, number>([[target.id, 0]]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of prevRaw) {
        if (n.parent_id !== null && toRemove.has(n.parent_id) && !toRemove.has(n.id)) {
          toRemove.add(n.id);
          depthById.set(n.id, (depthById.get(n.parent_id) ?? 0) + 1);
          grew = true;
        }
      }
    }
    // Also collect any collection template nodes or doc-tile nodes belonging to blocks inside any removed container
    const ownedAllBlocks = prevBlocks.filter((b) => toRemove.has(b.container_id));
    const ownedBlockIds = new Set(ownedAllBlocks.map((b) => b.id));
    for (const n of prevRaw) {
      const tplBid = collectionTemplateBlockId(n);
      if (tplBid !== null && ownedBlockIds.has(tplBid) && !toRemove.has(n.id)) {
        toRemove.add(n.id);
        depthById.set(n.id, 99);
      }
    }

    const ownedCanvasBlocks = ownedAllBlocks.filter((b) => isCanvasBlock(b));
    const liveChildCount = nodes().filter((n) => n.id !== target.id && toRemove.has(n.id)).length;
    if (!skipConfirm && (liveChildCount > 0 || ownedCanvasBlocks.length > 0)) {
      const ok = await askConfirm({
        title: "Delete Container",
        message: `Delete container "${target.title}" and everything inside it (${liveChildCount} ${liveChildCount === 1 ? "item" : "items"}, ${ownedCanvasBlocks.length} ${ownedCanvasBlocks.length === 1 ? "block" : "blocks"})?`,
        confirmLabel: "Delete container",
        danger: true,
      });
      if (!ok) return;
    }

    const prevTabs = tabs();
    const prevActiveTab = activeTabId();

    const linkedContainerBlocks = prevBlocks.filter(
      (b) =>
        !toRemove.has(b.container_id) &&
        b.kind === "container" &&
        toRemove.has(Number(parseFlatDcf(b.config_dcf).container_id || 0)),
    );
    const linkedDocBlocksOutside = prevBlocks.filter(
      (b) =>
        !toRemove.has(b.container_id) &&
        b.kind === "doc" &&
        toRemove.has(Number(parseFlatDcf(b.config_dcf).node_id || 0)),
    );
    const extraBlocksToDelete = [...linkedContainerBlocks, ...linkedDocBlocksOutside];
    const extraBlockIds = new Set(extraBlocksToDelete.map((b) => b.id));

    const remainingRaw = prevRaw.filter((n) => !toRemove.has(n.id));
    setRawNodes(remainingRaw);
    pruneNodeIdsFromHistory(toRemove);
    setAllBlocks(
      prevBlocks.filter((b) => !toRemove.has(b.container_id) && !extraBlockIds.has(b.id)),
    );
    const next = remainingRaw.find((n) => n.kind === "container" && !isTrashedNode(n)) ?? null;
    const keptTabs = prevTabs
      .filter((t) => !toRemove.has(t.containerId))
      .map((t) =>
        t.openNodeId !== null && toRemove.has(t.openNodeId) ? { ...t, openNodeId: null } : t,
      );
    if (keptTabs.length > 0) {
      setTabs(keptTabs);
      if (!keptTabs.some((t) => t.id === prevActiveTab)) {
        setActiveTabId(keptTabs[0].id);
      }
    } else if (next) {
      const tid = makeTabId();
      setTabs([
        {
          id: tid,
          containerId: next.id,
          containerTab: "layout",
          expandedBlockId: null,
          openNodeId: null,
          browseBaseModel: "",
        },
      ]);
      setActiveTabId(tid);
    } else {
      setTabs([]);
      setActiveTabId("");
    }
    if (!skipConfirm) {
      showToast(
        liveChildCount > 0
          ? `Deleted "${target.title}" + ${liveChildCount} nested item${liveChildCount === 1 ? "" : "s"}`
          : `Deleted "${target.title}"`,
      );
    }

    try {
      // Delete all blocks inside removed containers & external links first
      await Promise.all(
        [...ownedAllBlocks, ...extraBlocksToDelete].map((blk) =>
          client()
            .deleteBlock(ws.id, blk.container_id, blk.id)
            .catch(() => undefined),
        ),
      );
      // Delete all descendant nodes deepest-first, then the container itself
      const orderedIds = Array.from(toRemove).sort(
        (a, b) => (depthById.get(b) ?? 0) - (depthById.get(a) ?? 0),
      );
      for (const nid of orderedIds) {
        await client()
          .deleteNode(ws.id, nid)
          .catch(() => undefined);
      }
    } catch (e) {
      setRawNodes(prevRaw);
      setAllBlocks(prevBlocks);
      setTabs(prevTabs);
      setActiveTabId(prevActiveTab);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  return { handleDeleteBlock, handleDeletePageNode, deleteContainer, restoreTrashedNode, permanentlyDeleteNode, confirmAndEmptyTrash, emptyTrash };
}
