// Deleting and restoring: blocks (with a section's children and the items they
// own), pages (cascading to their child pages), and the trash.

import type { Accessor, Setter } from "solid-js";
import {
  descendantIdSet,
  encodeFlatDcf,
  templateCollectionId,
  isCanvasBlock,
  isTrashedNode,
  parseFlatDcf,
  resolveCollectionNodes,
  type PageBlock,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { moveTabsOffPages, type WorkspaceTab } from "../workspacePrefs";
import type { HistoryEntry } from "./modalState";
import { listsInUntaggedCollection } from "../pageView";
import { isPageTile, pageTileTarget } from "../pageTile";
import { canEdit, VIEW_ONLY_MESSAGE } from "./access";
import type { Placement } from "./pageBodies";

export interface DeletionDeps {
  workspace: Accessor<Workspace | null>;
  rawNodes: Accessor<TrackrNode[]>;
  allBlocks: Accessor<PageBlock[]>;
  tabs: Accessor<WorkspaceTab[]>;
  setRawNodes: Setter<TrackrNode[]>;
  setAllBlocks: Setter<PageBlock[]>;
  setTabs: Setter<WorkspaceTab[]>;
  pruneNodeIdsFromHistory: (removedIds: Set<number>) => void;
  client: () => TrackrClient;
  pushHistory: (entry: HistoryEntry) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
  nodes: Accessor<TrackrNode[]>;
  trashedNodes: Accessor<TrackrNode[]>;
  askConfirm: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean; }) => Promise<boolean>;
  currentPage: Accessor<TrackrNode | null>;
  refreshPageBlocks: (wsId: number, containerId: number) => Promise<void>;
  /** Takes deleted blocks' rows out of their pages' text (pageBodies). */
  unplaceBlocks: (blocks: readonly PageBlock[]) => Placement[];
  /** Puts them back once the blocks are made again (pageBodies). */
  replaceBlocks: (placements: readonly Placement[], ids: ReadonlyMap<number, number>) => void;
}

export function createDeletionActions(deps: DeletionDeps) {
  const {
    workspace, rawNodes, allBlocks, tabs, setRawNodes, setAllBlocks, setTabs,
    pruneNodeIdsFromHistory, client, pushHistory, showToast, setGlobalError, nodes, trashedNodes,
    askConfirm, refreshPageBlocks, unplaceBlocks, replaceBlocks,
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

  function parentOf(id: number): number | null | undefined {
    return rawNodes().find((n) => n.id === id)?.parent_id;
  }

  // Page tiles on pages outside the removed set that point at the given nodes.
  function tilesPointingAt(ids: Set<number>): PageBlock[] {
    return allBlocks().filter((b) => !ids.has(b.container_id) && ids.has(pageTileTarget(b)));
  }

  function markTrashed(ids: Set<number>, nowIso: string) {
    setRawNodes((prev) =>
      prev.map((n) =>
        ids.has(n.id) ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } } : n,
      ),
    );
    setTabs((prev) => moveTabsOffPages(prev, ids, parentOf));
    pruneNodeIdsFromHistory(ids);
  }

  // Moves the nodes to Trash and removes the tiles pointing at them, and their
  // rows in their pages' text. Returns those pages' text before and after.
  async function trashNodes(wsId: number, ids: Set<number>, tiles: PageBlock[], nowIso: string): Promise<Placement[]> {
    const tileIds = new Set(tiles.map((b) => b.id));
    markTrashed(ids, nowIso);
    if (tileIds.size > 0) setAllBlocks((prev) => prev.filter((b) => !tileIds.has(b.id)));
    const placed = unplaceBlocks(tiles);
    await Promise.all(
      Array.from(ids).map((id) =>
        client().updateNode(wsId, id, { props: { _trashed: "true", _trashed_at: nowIso } }),
      ),
    );
    for (const blk of tiles) {
      await client().deleteBlock(wsId, blk.container_id, blk.id).catch(() => undefined);
    }
    return placed;
  }

  // Brings the nodes back from Trash and recreates the given tiles, back in
  // their rows of `placed` (what trashNodes returned). Returns the recreated
  // tiles (they get new ids).
  async function untrashNodes(wsId: number, ids: Set<number>, tiles: PageBlock[], placed: Placement[] = []): Promise<PageBlock[]> {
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
    const recreated: PageBlock[] = [];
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
    replaceBlocks(placed, new Map(tiles.map((t, i) => [t.id, recreated[i].id])));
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
      let placed = await trashNodes(ws.id, ids, tiles, nowIso);
      pushHistory({
        label,
        undo: async () => {
          tiles = await untrashNodes(ws.id, ids, tiles, placed);
        },
        redo: async () => {
          placed = await trashNodes(ws.id, ids, tiles, nowIso);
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

  // The one delete for every page. A page with child pages or blocks asks
  // first; either way it goes to Trash with undo, and tabs showing it move to
  // the nearest page that survives.
  async function handleDeletePageNode(node: TrackrNode) {
    const ids = liveSubtreeIds(node.id);
    const nested = ids.size - 1;
    const blockCount = allBlocks().filter((b) => ids.has(b.container_id) && isCanvasBlock(b)).length;
    if (nested > 0 || blockCount > 0) {
      const parts: string[] = [];
      if (nested > 0) parts.push(`${nested} ${nested === 1 ? "child page" : "child pages"}`);
      if (blockCount > 0) parts.push(`${blockCount} ${blockCount === 1 ? "block" : "blocks"}`);
      const ok = await askConfirm({
        title: "Delete page",
        message: `Move "${node.title}" and everything inside it (${parts.join(", ")}) to Trash?`,
        confirmLabel: "Move to Trash",
        danger: true,
      });
      if (!ok) return;
    }
    await trashSubtreeWithUndo(
      node,
      `Move "${node.title}" to Trash`,
      nested > 0
        ? `Moved "${node.title}" + ${nested} nested page${nested === 1 ? "" : "s"} to Trash`
        : `Moved "${node.title}" to Trash`,
    );
  }

  // Restores a node from Trash together with the sub-pages trashed along with
  // it (same _trashed_at).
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
      showToast(
        ids.size > 1
          ? `Restored "${node.title}" + ${ids.size - 1} nested page${ids.size - 1 === 1 ? "" : "s"}`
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
      message: `Permanently delete ${list.length} page${list.length === 1 ? "" : "s"} in Trash? This cannot be undone.`,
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
      showToast(`Emptied Trash (${list.length} page${list.length === 1 ? "" : "s"})`);
    } catch (e) {
      setRawNodes(prevRaw);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * Deletes a block from its page: the block menu's "Remove from page" and the
   * Delete key on a selected block. Its row in the page's text goes with it. A
   * collection takes its templates and the pages it owns to Trash, and a section
   * the blocks inside it (and theirs); then it asks first. A page tile, button,
   * embed or a collection that owns nothing just goes. One undo step brings it
   * all back: the blocks (with new ids) in their places in the text, the pages,
   * and their templates pointed at the new collection. `done` hears whether the
   * block went (false: view only, declined, or no such block), right after the
   * page shows it gone.
   */
  async function handleDeleteBlock(blockId: number, done?: (removed: boolean) => void) {
    const ws = workspace();
    const prevBlocks = allBlocks();
    const deleted = prevBlocks.find((b) => b.id === blockId);
    if (!ws || !deleted) {
      done?.(false);
      return;
    }
    if (!canEdit()) {
      showToast(VIEW_ONLY_MESSAGE);
      done?.(false);
      return;
    }
    const hostPageId = deleted.container_id;

    // A section takes the blocks inside it.
    const sectionChildBlocks =
      deleted.kind === "section"
        ? prevBlocks.filter(
            (b) =>
              b.container_id === hostPageId &&
              Number(parseFlatDcf(b.config_dcf).section_id || 0) === blockId,
          )
        : [];
    const blocksToDelete: PageBlock[] = [deleted, ...sectionChildBlocks];
    const deleteBlockIds = new Set(blocksToDelete.map((b) => b.id));

    // Collect every underlying item / collection owned by any deleted block.
    // A page tile only shows its page: removing it leaves the page alone.
    const trashIds = new Set<number>();

    for (const blk of blocksToDelete) {
      const cfg = parseFlatDcf(blk.config_dcf);

      // Collection block -> trash its templates, and the items it owns: only a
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
              pageTileTarget(x) === nid,
          );
        for (const n of rawNodes()) {
          if (isTrashedNode(n)) continue;
          if (templateCollectionId(n) === blk.id) {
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
            if (listsInUntaggedCollection(n) && !isEmbeddedElsewhere(n.id)) trashIds.add(n.id);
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
    // Each template that goes, by the block it belongs to, so undo can point it at the new block.
    const templateOwner = new Map<number, number>();
    for (const n of nodesToTrash) {
      const owner = templateCollectionId(n);
      if (owner !== null && deleteBlockIds.has(owner)) templateOwner.set(n.id, owner);
    }

    const cfg = parseFlatDcf(deleted.config_dcf);
    const name = cfg.title || cfg.label || "";
    // Asks first when pages or other blocks would go with it, as a page delete does.
    if (sectionChildBlocks.length > 0 || nodesToTrash.length > 0) {
      const parts: string[] = [];
      const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
      if (sectionChildBlocks.length > 0) parts.push(count(sectionChildBlocks.length, "block", "blocks"));
      if (nodesToTrash.length > 0) parts.push(count(nodesToTrash.length, "page", "pages"));
      const what = deleted.kind === "section" ? `section "${name || "Section"}"` : `${deleted.kind} "${name || deleted.kind}"`;
      const ok = await askConfirm({
        title: deleted.kind === "section" ? "Delete section" : `Remove ${deleted.kind}`,
        message: `Remove ${what} and everything inside it (${parts.join(", ")})?${nodesToTrash.length > 0 ? " Its pages go to Trash." : ""}`,
        confirmLabel: nodesToTrash.length > 0 ? "Move to Trash" : "Delete section",
        danger: true,
      });
      if (!ok || !allBlocks().some((b) => b.id === blockId)) {
        done?.(false);
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const trashLocally = () => {
      if (trashIds.size === 0) return;
      setRawNodes(
        (prev) => prev.map((n) =>
          trashIds.has(n.id)
            ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } }
            : n,
        ),
      );
      setTabs((prev) => moveTabsOffPages(prev, trashIds, parentOf));
      pruneNodeIdsFromHistory(trashIds);
    };
    const trashOnServer = () =>
      Promise.all(
        nodesToTrash.map((n) =>
          client().updateNode(ws.id, n.id, {
            props: { _trashed: "true", _trashed_at: nowIso },
          }),
        ),
      );

    setAllBlocks((prev) => prev.filter((b) => !deleteBlockIds.has(b.id)));
    setTabs((prev) =>
      prev.map((t) => (t.expandedBlockId !== null && deleteBlockIds.has(t.expandedBlockId) ? { ...t, expandedBlockId: null } : t)),
    );
    let placed = unplaceBlocks(blocksToDelete);
    trashLocally();
    done?.(true);

    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
    if (deleted.kind === "section" && sectionChildBlocks.length > 0) {
      showToast(`Deleted section & ${plural(sectionChildBlocks.length, "nested block")}`, true);
    } else if (nodesToTrash.length > 0) {
      showToast(`Removed ${deleted.kind} & moved ${plural(nodesToTrash.length, "page")} to Trash`, true);
    } else if (isPageTile(deleted)) {
      const linked = nodes().find((n) => n.id === pageTileTarget(deleted));
      showToast(`Removed the tile for "${linked?.title ?? cfg.title ?? "page"}"`, true);
    } else {
      showToast(`Removed ${name ? `"${name}"` : `the ${deleted.kind}`}`, true);
    }

    try {
      await Promise.all(
        blocksToDelete.map((b) => client().deleteBlock(ws.id, b.container_id, b.id)),
      );
      if (nodesToTrash.length > 0) await trashOnServer();
      // Each deleted block's id now: undo makes them again with new ids.
      const current = new Map(blocksToDelete.map((b) => [b.id, b.id]));
      pushHistory({
        label: isPageTile(deleted) ? "Remove page tile" : `Delete ${deleted.kind} block`,
        undo: async () => {
          const made = new Map<number, number>();
          const recreated: PageBlock[] = [];
          // The section first, so the blocks inside it can point at its new id.
          for (const b of blocksToDelete) {
            let config = b.config_dcf;
            if (b.id !== deleted.id && deleted.kind === "section") {
              const c = parseFlatDcf(b.config_dcf);
              c.section_id = String(made.get(deleted.id));
              config = encodeFlatDcf(c);
            }
            const r = await client().upsertBlock(ws.id, b.container_id, {
              kind: b.kind,
              config_dcf: config,
              x: b.x,
              y: b.y,
              w: b.w,
              h: b.h,
            });
            made.set(b.id, r.id);
            recreated.push(r);
          }
          const madeIds = new Set(recreated.map((r) => r.id));
          setAllBlocks((prev) => [...prev.filter((x) => !madeIds.has(x.id)), ...recreated]);
          if (nodesToTrash.length > 0) {
            const restoredNodes = await Promise.all(
              nodesToTrash.map((n) => {
                const owner = templateOwner.get(n.id);
                return client().updateNode(ws.id, n.id, {
                  props: {
                    _trashed: "",
                    _trashed_at: "",
                    ...(owner !== undefined ? { _template_collection: String(made.get(owner)) } : {}),
                  },
                });
              }),
            );
            const byId = new Map(restoredNodes.map((n) => [n.id, n]));
            setRawNodes((prev) => prev.map((n) => byId.get(n.id) ?? n));
          }
          replaceBlocks(placed, new Map(blocksToDelete.map((b) => [current.get(b.id)!, made.get(b.id)!])));
          for (const [orig, id] of made) current.set(orig, id);
        },
        redo: async () => {
          const now = blocksToDelete.map((b) => ({ ...b, id: current.get(b.id)! }));
          const gone = new Set(now.map((b) => b.id));
          setAllBlocks((prev) => prev.filter((x) => !gone.has(x.id)));
          placed = unplaceBlocks(now);
          trashLocally();
          await Promise.all(now.map((b) => client().deleteBlock(ws.id, b.container_id, b.id)));
          if (nodesToTrash.length > 0) await trashOnServer();
        },
      });
    } catch {
      await refreshPageBlocks(ws.id, hostPageId);
    }
  }

  return { handleDeleteBlock, handleDeletePageNode, restoreTrashedNode, permanentlyDeleteNode, confirmAndEmptyTrash, emptyTrash };
}
