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
import { descendantIdSet } from "./workspaceHelpers";
import { isCollectionPage, isRow, isStandaloneHub } from "../pageView";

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

  // The live (not yet trashed) subtree under rootId, root included.
  function liveSubtreeIds(rootId: number): Set<number> {
    const raw = rawNodes();
    const out = new Set<number>([rootId]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of raw) {
        if (n.parent_id !== null && out.has(n.parent_id) && !out.has(n.id) && !isTrashedNode(n)) {
          out.add(n.id);
          grew = true;
        }
      }
    }
    return out;
  }

  // Tiles elsewhere that point at the given nodes: doc tiles, and container
  // tiles on canvases outside the removed set.
  function tilesPointingAt(ids: Set<number>): ContainerBlock[] {
    return allBlocks().filter((b) => {
      if (ids.has(b.container_id)) return false;
      const cfg = parseFlatDcf(b.config_dcf);
      if (b.kind === "doc") return ids.has(Number(cfg.node_id || 0));
      if (b.kind === "container") return ids.has(Number(cfg.container_id || 0));
      return false;
    });
  }

  function markTrashed(ids: Set<number>, nowIso: string) {
    setRawNodes((prev) =>
      prev.map((n) =>
        ids.has(n.id) ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } } : n,
      ),
    );
    setTabs((prev) =>
      prev.map((t) =>
        t.openNodeId !== null && ids.has(t.openNodeId) ? { ...t, openNodeId: null } : t,
      ),
    );
    pruneNodeIdsFromHistory(ids);
  }

  // Moves the nodes to Trash and removes the tiles pointing at them.
  async function trashNodes(wsId: number, ids: Set<number>, tiles: ContainerBlock[], nowIso: string) {
    const tileIds = new Set(tiles.map((b) => b.id));
    markTrashed(ids, nowIso);
    if (tileIds.size > 0) setAllBlocks((prev) => prev.filter((b) => !tileIds.has(b.id)));
    await Promise.all(
      Array.from(ids).map((id) =>
        client().updateNode(wsId, id, { props: { _trashed: "true", _trashed_at: nowIso } }),
      ),
    );
    for (const blk of tiles) {
      await client().deleteBlock(wsId, blk.container_id, blk.id).catch(() => undefined);
    }
  }

  // Brings the nodes back from Trash and recreates the given tiles. Returns the
  // recreated tiles (they get new ids).
  async function untrashNodes(wsId: number, ids: Set<number>, tiles: ContainerBlock[]): Promise<ContainerBlock[]> {
    setRawNodes((prev) =>
      prev.map((n) => (ids.has(n.id) ? { ...n, props: { ...n.props, _trashed: "", _trashed_at: "" } } : n)),
    );
    const restored = await Promise.all(
      Array.from(ids).map((id) =>
        client().updateNode(wsId, id, { props: { _trashed: "", _trashed_at: "" } }),
      ),
    );
    const byId = new Map(restored.map((n) => [n.id, n]));
    setRawNodes((prev) => prev.map((n) => byId.get(n.id) ?? n));
    const recreated: ContainerBlock[] = [];
    for (const t of tiles) {
      const r = await client().upsertBlock(wsId, t.container_id, {
        kind: t.kind,
        config_dcf: t.config_dcf,
        x: t.x,
        y: t.y,
        w: t.w,
        h: t.h,
      });
      recreated.push(r);
    }
    if (recreated.length > 0) setAllBlocks((prev) => [...prev, ...recreated]);
    return recreated;
  }

  // Trash a subtree with one undo entry. Undo restores every trashed node and
  // tile; redo trashes them again without pushing a new history entry.
  async function trashSubtreeWithUndo(root: TrackrNode, label: string, toast: string) {
    const ws = workspace();
    if (!ws) return;
    const nowIso = new Date().toISOString();
    const ids = liveSubtreeIds(root.id);
    let tiles = tilesPointingAt(ids);
    const prevRaw = rawNodes();
    const prevBlocks = allBlocks();
    const prevTabs = tabs();
    try {
      await trashNodes(ws.id, ids, tiles, nowIso);
      pushHistory({
        label,
        undo: async () => {
          tiles = await untrashNodes(ws.id, ids, tiles);
        },
        redo: async () => {
          await trashNodes(ws.id, ids, tiles, nowIso);
        },
      });
      showToast(toast, true);
    } catch (e) {
      setRawNodes(prevRaw);
      setAllBlocks(prevBlocks);
      setTabs(prevTabs);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleDeletePageNode(node: TrackrNode) {
    if (isStandaloneHub(node)) {
      await deleteContainer(node);
      return;
    }
    const nested = liveSubtreeIds(node.id).size - 1;
    await trashSubtreeWithUndo(
      node,
      `Move "${node.title}" to Trash`,
      nested > 0
        ? `Moved "${node.title}" + ${nested} nested item${nested === 1 ? "" : "s"} to Trash`
        : `Moved "${node.title}" to Trash`,
    );
  }

  // Restores a node from Trash together with the sub-pages trashed along with
  // it (same _trashed_at), and gives restored docs a tile on their container.
  async function restoreTrashedNode(node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    const prevRaw = rawNodes();
    const stamp = String(node.props?._trashed_at ?? "");
    const ids = new Set<number>([node.id]);
    let grew = stamp !== "";
    while (grew) {
      grew = false;
      for (const n of prevRaw) {
        if (
          n.parent_id !== null &&
          ids.has(n.parent_id) &&
          !ids.has(n.id) &&
          isTrashedNode(n) &&
          String(n.props?._trashed_at ?? "") === stamp
        ) {
          ids.add(n.id);
          grew = true;
        }
      }
    }
    try {
      await untrashNodes(ws.id, ids, []);
      for (const id of ids) {
        const updated = rawNodes().find((n) => n.id === id);
        if (!updated || isRow(updated) || isStandaloneHub(updated) || updated.parent_id === null) continue;
        const parentCont = nodes().find(
          (n) => n.id === updated.parent_id && isStandaloneHub(n),
        );
        const alreadyHasTile = allBlocks().some(
          (b) => b.kind === "doc" && Number(parseFlatDcf(b.config_dcf).node_id || 0) === updated.id,
        );
        if (parentCont && !alreadyHasTile && !isCollectionPage(parentCont)) {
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
          setAllBlocks((prev) => [...prev, recreatedTile]);
        }
      }
      showToast(
        ids.size > 1
          ? `Restored "${node.title}" + ${ids.size - 1} nested item${ids.size - 1 === 1 ? "" : "s"}`
          : `Restored "${node.title}"`,
      );
    } catch (e) {
      setRawNodes(prevRaw);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  async function permanentlyDeleteNode(node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    const prevRaw = rawNodes();
    const prevBlocks = allBlocks();
    // The server cascades the delete to children and their blocks.
    const gone = descendantIdSet(node.id, prevRaw);
    setRawNodes((prev) => prev.filter((n) => !gone.has(n.id)));
    setAllBlocks((prev) => prev.filter((b) => !gone.has(b.container_id)));
    pruneNodeIdsFromHistory(gone);
    try {
      await client().deleteNode(ws.id, node.id);
      showToast(`Permanently deleted "${node.title}"`);
    } catch (e) {
      setRawNodes(prevRaw);
      setAllBlocks(prevBlocks);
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
    setRawNodes((prev) => prev.filter((n) => !ids.has(n.id)));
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

    // Collect every underlying item / collection owned by any deleted block.
    // A container tile only links to its container: removing it leaves the container alone.
    const trashIds = new Set<number>();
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
            linkedDocNode = nodes().find((n) => n.id === nid && !isStandaloneHub(n)) ?? null;
          }
        }
      }

      // 2. Collection block -> trash its templates, and the items it owns: only a
      // local collection owns items, and only those that live in its host.
      // Global, subtree and custom-source collections just show other pages' items.
      if (blk.kind === "collection") {
        const ownsItems =
          (cfg.scope || "local") === "local" && !(cfg.source_containers || "").trim();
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
            ownsItems &&
            n.parent_id === blk.container_id &&
            tag &&
            !otherUsesTag &&
            String(n.props?._collection ?? "").trim() === tag &&
            !isEmbeddedElsewhere(n.id)
          ) {
            trashIds.add(n.id);
          }
        }
        if (ownsItems && !tag && !otherColInHost) {
          for (const n of resolveCollectionNodes(blk, nodes(), prevBlocks)) {
            if (n.parent_id !== blk.container_id) continue;
            if (!isStandaloneHub(n) && !isEmbeddedElsewhere(n.id)) trashIds.add(n.id);
          }
        }
      }
    }

    // Cascade any nested descendants of trashed nodes as well
    let grew = true;
    while (grew) {
      grew = false;
      for (const n of rawNodes()) {
        if (n.parent_id !== null && trashIds.has(n.parent_id) && !trashIds.has(n.id) && !isTrashedNode(n)) {
          trashIds.add(n.id);
          grew = true;
        }
      }
    }

    const nodesToTrash = rawNodes().filter((n) => trashIds.has(n.id) && !isTrashedNode(n));

    if (
      deleted.kind === "section" &&
      (sectionChildBlocks.length > 0 || nodesToTrash.length > 0)
    ) {
      const ok = await askConfirm({
        title: "Delete Section",
        message: `Delete section "${parseFlatDcf(deleted.config_dcf).title || "Section"}" and everything inside it (${sectionChildBlocks.length} ${sectionChildBlocks.length === 1 ? "block" : "blocks"}${nodesToTrash.length > 0 ? `, ${nodesToTrash.length} ${nodesToTrash.length === 1 ? "item" : "items"}` : ""})?`,
        confirmLabel: "Delete section",
        danger: true,
      });
      if (!ok) return;
    }

    setAllBlocks((prev) => prev.filter((b) => !deleteBlockIds.has(b.id)));
    const nowIso = new Date().toISOString();
    if (trashIds.size > 0) {
      setRawNodes(
        (prev) => prev.map((n) =>
          trashIds.has(n.id)
            ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } }
            : n,
        ),
      );
      setTabs(
        (prev) => prev.map((t) =>
          (t.openNodeId !== null && trashIds.has(t.openNodeId)) ||
          (t.expandedBlockId !== null && deleteBlockIds.has(t.expandedBlockId))
            ? { ...t, openNodeId: null, expandedBlockId: null }
            : t,
        ),
      );
      pruneNodeIdsFromHistory(trashIds);
    }

    const undoableBlockDelete = sectionChildBlocks.length === 0;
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
    } else if (deleted.kind === "container") {
      const cfg = parseFlatDcf(deleted.config_dcf);
      const linked = nodes().find((n) => n.id === Number(cfg.container_id || 0));
      showToast(`Removed the tile for "${linked?.title ?? cfg.title ?? "container"}"`, true);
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
      if (undoableBlockDelete) {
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
              setRawNodes((prev) => prev.map((n) => byId.get(n.id) ?? n));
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
            setAllBlocks((prev) => [...prev.filter((x) => x.id !== recreated.id), recreated]);
          },
          redo: async () => {
            setAllBlocks((prev) => prev.filter((x) => x.id !== restoredId));
            await client().deleteBlock(ws.id, hostContainerId, restoredId);
            if (nodesToTrash.length > 0) {
              setRawNodes(
                (prev) => prev.map((n) =>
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

  // Moves a container and everything inside it to Trash (with undo). Tiles
  // linking to it elsewhere are removed and come back on undo.
  async function deleteContainer(target: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    const ids = liveSubtreeIds(target.id);
    const liveChildCount = ids.size - 1;
    const ownedCanvasBlocks = allBlocks().filter((b) => ids.has(b.container_id) && isCanvasBlock(b));
    if (liveChildCount > 0 || ownedCanvasBlocks.length > 0) {
      const ok = await askConfirm({
        title: "Delete Container",
        message: `Move container "${target.title}" and everything inside it (${liveChildCount} ${liveChildCount === 1 ? "item" : "items"}, ${ownedCanvasBlocks.length} ${ownedCanvasBlocks.length === 1 ? "block" : "blocks"}) to Trash?`,
        confirmLabel: "Move to Trash",
        danger: true,
      });
      if (!ok) return;
    }

    // Close tabs showing the trashed containers; keep at least one tab open.
    const prevActiveTab = activeTabId();
    const keptTabs = tabs()
      .filter((t) => !ids.has(t.containerId))
      .map((t) => (t.openNodeId !== null && ids.has(t.openNodeId) ? { ...t, openNodeId: null } : t));
    const next = nodes().find((n) => isStandaloneHub(n) && !ids.has(n.id)) ?? null;
    if (keptTabs.length > 0) {
      setTabs(keptTabs);
      if (!keptTabs.some((t) => t.id === prevActiveTab)) setActiveTabId(keptTabs[0].id);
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

    await trashSubtreeWithUndo(
      target,
      `Move "${target.title}" to Trash`,
      liveChildCount > 0
        ? `Moved "${target.title}" + ${liveChildCount} nested item${liveChildCount === 1 ? "" : "s"} to Trash`
        : `Moved "${target.title}" to Trash`,
    );
  }

  return { handleDeleteBlock, handleDeletePageNode, deleteContainer, restoreTrashedNode, permanentlyDeleteNode, confirmAndEmptyTrash, emptyTrash };
}
