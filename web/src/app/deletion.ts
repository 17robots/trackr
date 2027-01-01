// Deleting and restoring: pages (with the pages under them), blocks (with a
// section's blocks and the pages a collection owns), and the trash.
//
// Every delete of a page or a block of any kind (a tile, a collection, an
// automation, a report, ...) goes to Trash, and only Trash deletes for good
// (Delete forever on an item there, Empty Trash). Each delete is one step in
// Trash, taken on the server (core/trash.dyn) so
// the app, the MCP server and any API caller share it: the pages go to Trash
// with the pages under them, the tiles showing them go too, and each block's
// place leaves its page's text. Blocks keep their ids in Trash, so undo (or a
// restore from Trash) brings everything back as it was, places included, and
// whatever names a block (buttons, reports, automations, templates,
// source_collections) still finds it.

import { createSignal, type Accessor, type Setter } from "solid-js";
import {
  descendantIdSet,
  templateCollectionId,
  isCanvasBlock,
  isTrashedNode,
  parseFlatDcf,
  resolveCollectionNodes,
  type PageBlock,
  type TrackrClient,
  type TrackrNode,
  type TrashedBlock,
  type MovedPages,
  type MoveTo,
  type TrashStep,
  type Workspace,
} from "../api";
import { moveTabsOffPages, type WorkspaceTab } from "../workspacePrefs";
import type { HistoryEntry } from "./modalState";
import { listsInUntaggedCollection } from "../pageView";
import { isPageTile, pageTileTarget } from "../pageTile";
import { canEdit, VIEW_ONLY_MESSAGE } from "./access";
import { isNetworkLikeError, queueOfflineDelete } from "./offlineEdits";
import { resolveNodeId, waitForRealNodeId } from "./optimisticNodes";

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
  /** Takes an entry back off the undo stack (its delete failed). */
  dropHistory: (entry: HistoryEntry) => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
  nodes: Accessor<TrackrNode[]>;
  trashedNodes: Accessor<TrackrNode[]>;
  askConfirm: (opts: { title: string; message: string; confirmLabel?: string; danger?: boolean; }) => Promise<boolean>;
  currentPage: Accessor<TrackrNode | null>;
  /** Waits until these pages' text has no save pending (pageBodies). */
  bodiesSettled: (nodeIds: Iterable<number>) => Promise<void>;
  /** Whether a page's text still has a save pending (pageBodies). */
  isBodyDirty: (nodeId: number) => boolean;
}

/**
 * Blocks back from Trash put among the blocks where the server lists them (by
 * page, then id), so the list reads as it did before.
 */
export function putBlocksBack(current: readonly PageBlock[], back: readonly PageBlock[]): PageBlock[] {
  const ids = new Set(back.map((b) => b.id));
  const out = current.filter((b) => !ids.has(b.id));
  const after = (a: PageBlock, b: PageBlock) => a.id - b.id;
  for (const b of back) {
    let at = -1;
    let lastSame = -1;
    for (let i = 0; i < out.length; i++) {
      if (out[i].container_id !== b.container_id) continue;
      lastSame = i;
      if (at < 0 && after(out[i], b) > 0) at = i;
    }
    if (at < 0) at = lastSame >= 0 ? lastSame + 1 : out.length;
    out.splice(at, 0, b);
  }
  return out;
}

/** Saves text not yet saved in every editor and page now (before the server changes pages' text). */
export function flushText() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("trackr:flush-text"));
}

/** How Trash names a block it lists: its title, label or name, else its kind. */
export function trashedBlockName(b: { kind: string; config_dcf: string }): string {
  const cfg = parseFlatDcf(b.config_dcf);
  const name = cfg.title || cfg.label || cfg.name || "";
  return name ? `${b.kind} "${name}"` : `the ${b.kind}`;
}

/** What one delete asks the server to move to Trash. */
interface TrashRequest {
  nodeIds: number[];
  blockIds: number[];
}

export function createDeletionActions(deps: DeletionDeps) {
  const {
    workspace, rawNodes, allBlocks, tabs, setRawNodes, setAllBlocks, setTabs,
    pruneNodeIdsFromHistory, client, pushHistory, dropHistory, showToast, setGlobalError, nodes,
    trashedNodes, askConfirm, bodiesSettled, isBodyDirty,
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

  /** Pages as the server has them now; a page whose text still has a save pending keeps its text. */
  function takeServerNodes(fresh: readonly TrackrNode[]) {
    if (fresh.length === 0) return;
    const byId = new Map(fresh.map((n) => [n.id, n]));
    setRawNodes((prev) =>
      prev.map((n) => {
        const f = byId.get(n.id);
        if (!f) return n;
        return isBodyDirty(n.id) ? { ...f, body_md: n.body_md } : f;
      }),
    );
  }

  /**
   * Shows a delete at once, before the server has it: the pages (with their
   * live subpages) are in Trash and tabs on them move to a page that stays;
   * the blocks and the tiles showing a page that goes leave their pages (the editor stops drawing a row item
   * whose block is gone). Returns the blocks hidden and how to put it back.
   */
  function hideLocally(req: TrashRequest): { blocks: PageBlock[]; rollback: () => void } {
    const prevRaw = rawNodes();
    const prevBlocks = allBlocks();
    const prevTabs = tabs();
    const ids = new Set<number>();
    for (const id of req.nodeIds) for (const x of liveSubtreeIds(id)) ids.add(x);
    const asked = prevBlocks.filter((b) => req.blockIds.includes(b.id));
    const hidden = [...asked, ...tilesPointingAt(ids)];
    const hiddenIds = new Set(hidden.map((b) => b.id));
    const nowIso = new Date().toISOString();
    if (ids.size > 0) {
      setRawNodes((prev) =>
        prev.map((n) => (ids.has(n.id) ? { ...n, props: { ...n.props, _trashed: "true", _trashed_at: nowIso } } : n)),
      );
      setTabs((prev) => moveTabsOffPages(prev, ids, parentOf));
      pruneNodeIdsFromHistory(ids);
    }
    if (hiddenIds.size > 0) {
      setAllBlocks((prev) => prev.filter((b) => !hiddenIds.has(b.id)));
      setTabs((prev) =>
        prev.map((t) => (t.expandedBlockId !== null && hiddenIds.has(t.expandedBlockId) ? { ...t, expandedBlockId: null } : t)),
      );
    }
    return {
      blocks: hidden,
      rollback: () => {
        setRawNodes(prevRaw);
        setAllBlocks(prevBlocks);
        setTabs(prevTabs);
      },
    };
  }

  async function resolveServerIds(ids: number[]): Promise<number[]> {
    const out: number[] = [];
    for (const id of ids) {
      const realId = id > 0 ? id : await waitForRealNodeId(id);
      if (realId !== null && realId > 0) out.push(realId);
    }
    return out;
  }

  /** Takes the step on the server once the text of the pages it touches is saved; null when it failed (rolled back). */
  async function sendStep(wsId: number, req: TrashRequest, hidden: PageBlock[], rollback: () => void): Promise<TrashStep | null> {
    try {
      flushText();
      await bodiesSettled(hidden.map((b) => b.container_id));
      const needsResolve = Boolean(req.nodeIds?.some((id) => id <= 0));
      let resolvedReq = req;
      if (needsResolve && req.nodeIds) {
        const resolvedNodeIds = await resolveServerIds(req.nodeIds);
        if (resolvedNodeIds.length === 0 && !req.blockIds?.length) {
          rollback();
          return null;
        }
        resolvedReq = { ...req, nodeIds: resolvedNodeIds };
      }
      const step = await client().trashItems(wsId, resolvedReq);
      // The server's stamp, the pages under them and the hosts' text as it left them.
      takeServerNodes(step.nodes);
      const gone = new Set(step.blocks);
      if (gone.size > 0) setAllBlocks((prev) => prev.filter((b) => !gone.has(b.id)));
      void refreshTrashedBlocks();
      return step;
    } catch (e) {
      if (isNetworkLikeError(e) && req.nodeIds && req.nodeIds.length > 0 && !req.blockIds?.length) {
        const offlineIds = req.nodeIds.map((id) => resolveNodeId(id)).filter((id) => id > 0);
        if (offlineIds.length > 0) {
          for (const id of offlineIds) queueOfflineDelete(client().baseUrl, wsId, id);
          showToast("Moved to trash offline — will sync when reconnected");
          return null;
        }
      }
      rollback();
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  /** Brings a step back: the pages, the blocks (same ids) and their places in their pages' text. */
  async function restoreStep(wsId: number, step: TrashStep) {
    if (!step.stamp) return;
    flushText();
    await bodiesSettled(step.hosts);
    const back = await client().restoreTrash(wsId, { stamp: step.stamp });
    if (back.blocks.length > 0) setAllBlocks((prev) => putBlocksBack(prev, back.blocks));
    takeServerNodes(back.nodes);
    void refreshTrashedBlocks();
  }

  /**
   * One delete, as one undo step: shown at once, sent to the server, and an
   * undo entry pushed right away. Its undo waits for the server's answer to
   * the delete before taking it back, so an undo pressed early never takes
   * back an older change instead; a delete the server refused is put back and
   * its entry dropped. Resolves once the server has answered.
   */
  async function trashWithUndo(req: TrashRequest, label: string, toast: string, shown?: () => void): Promise<boolean> {
    const ws = workspace();
    if (!ws) return false;
    let { blocks, rollback } = hideLocally(req);
    shown?.();
    let step = sendStep(ws.id, req, blocks, rollback);
    const entry: HistoryEntry = {
      label,
      undo: async () => {
        const s = await step;
        if (s) await restoreStep(ws.id, s);
      },
      redo: async () => {
        ({ blocks, rollback } = hideLocally(req));
        step = sendStep(ws.id, req, blocks, rollback);
        await step;
      },
    };
    pushHistory(entry);
    showToast(toast, true);
    const done = await step;
    if (!done) dropHistory(entry);
    return done !== null;
  }

  /**
   * Blocks left stale by another change (the tiles of a page that moved) go to
   * Trash as one step, with no undo entry of their own: the change's entry
   * brings them back with untrash. Null when nothing went (or it failed).
   */
  async function trashAlong(items: { nodeIds?: number[]; blockIds?: number[] }): Promise<TrashStep | null> {
    const ws = workspace();
    const req: TrashRequest = { nodeIds: items.nodeIds ?? [], blockIds: items.blockIds ?? [] };
    if (!ws || req.nodeIds.length + req.blockIds.length === 0) return null;
    const { blocks, rollback } = hideLocally(req);
    const step = await sendStep(ws.id, req, blocks, rollback);
    return step?.stamp ? step : null;
  }

  /**
   * Moves pages on the server (core move_pages): into a collection or out to
   * a page, with the tiles that showed them taken to Trash as one step. Their
   * hosts' text is saved first, and the app takes the pages, tiles and text as
   * the server left them. Answers what an undo needs, or null (it showed why).
   */
  async function moveAlong(ids: number[], to: MoveTo): Promise<MovedPages | null> {
    const ws = workspace();
    if (!ws || ids.length === 0) return null;
    const idSet = new Set(ids);
    const prevRaw = rawNodes();
    const prevBlocks = allBlocks();
    const hosts = prevBlocks.filter((b) => idSet.has(pageTileTarget(b))).map((b) => b.container_id);
    // Apply optimistic parent/collection & tile updates immediately so drag/drop & moves feel instant.
    const toPage = "page" in to;
    const targetColBlk = !toPage ? prevBlocks.find((b) => b.id === to.collection_block) : undefined;
    const optimisticParentId = toPage ? to.page : (targetColBlk?.container_id ?? null);
    const optimisticColTag = !toPage && targetColBlk
      ? (parseFlatDcf(targetColBlk.config_dcf).collection_tag || "").trim()
      : "";
    if (toPage || targetColBlk) {
      setRawNodes((prev) =>
        prev.map((n) => {
          if (!idSet.has(n.id)) return n;
          const nextProps = { ...n.props };
          if (toPage) {
            delete nextProps._collection;
          } else if (optimisticColTag) {
            nextProps._collection = optimisticColTag;
          } else {
            delete nextProps._collection;
          }
          return { ...n, parent_id: optimisticParentId, props: nextProps };
        }),
      );
      if (hosts.length > 0) {
        setAllBlocks((prev) => prev.filter((b) => !idSet.has(pageTileTarget(b))));
      }
    }
    try {
      flushText();
      await bodiesSettled([...hosts, ...(toPage && to.page ? [to.page] : [])]);
      const resolvedIds = ids.some((id) => id <= 0) ? await resolveServerIds(ids) : ids;
      if (resolvedIds.length === 0) return null;
      const resolvedTo: MoveTo =
        toPage && to.page !== null && to.page < 0
          ? { page: (await waitForRealNodeId(to.page)) ?? resolveNodeId(to.page) }
          : to;
      const moved = await client().movePages(ws.id, resolvedIds, resolvedTo);
      const gone = new Set(moved.steps.flatMap((s) => s.blocks));
      setAllBlocks((prev) => [...prev.filter((b) => !gone.has(b.id)), ...moved.made]);
      takeServerNodes(moved.nodes);
      if (gone.size > 0) void refreshTrashedBlocks();
      return moved;
    } catch (e) {
      setRawNodes(prevRaw);
      setAllBlocks(prevBlocks);
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function untrash(step: TrashStep | null) {
    const ws = workspace();
    if (ws && step) await restoreStep(ws.id, step);
  }

  // The one delete for every page. A page with child pages asks first with the
  // count; leaf pages and block-only pages move straight to Trash with one-click
  // Undo, and tabs showing them move to the nearest page that survives.
  async function handleDeletePageNode(node: TrackrNode) {
    const ids = liveSubtreeIds(node.id);
    const nested = ids.size - 1;
    const blockCount = allBlocks().filter((b) => ids.has(b.container_id) && isCanvasBlock(b)).length;
    if (nested > 0) {
      const parts: string[] = [`${nested} ${nested === 1 ? "child page" : "child pages"}`];
      if (blockCount > 0) parts.push(`${blockCount} ${blockCount === 1 ? "block" : "blocks"}`);
      const ok = await askConfirm({
        title: "Delete page",
        message: `Move "${node.title}" and everything inside it (${parts.join(", ")}) to Trash?`,
        confirmLabel: "Move to Trash",
        danger: true,
      });
      if (!ok) return;
    }
    await trashWithUndo(
      { nodeIds: [node.id], blockIds: [] },
      `Move "${node.title}" to Trash`,
      nested > 0
        ? `Moved "${node.title}" + ${nested} nested page${nested === 1 ? "" : "s"} to Trash`
        : `Moved "${node.title}" to Trash`,
    );
  }

  /** Selected rows' Delete: the pages (each with the pages under it) go to Trash as one undo step. */
  async function handleBulkDeleteNodes(targets: TrackrNode[]) {
    if (targets.length === 0) return;
    const n = targets.length;
    await trashWithUndo(
      { nodeIds: targets.map((t) => t.id), blockIds: [] },
      `Delete ${n} page${n === 1 ? "" : "s"}`,
      `Moved ${n} page${n === 1 ? "" : "s"} to Trash`,
    );
  }

  // Restores a node from Trash together with the sub-pages trashed along with
  // it (same _trashed_at) and the tiles that showed them, in their places.
  async function restoreTrashedNode(node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    const wasTrashed = new Set(rawNodes().filter(isTrashedNode).map((n) => n.id));
    try {
      flushText();
      const back = await client().restoreTrash(ws.id, { nodeId: node.id });
      if (back.blocks.length > 0) setAllBlocks((prev) => putBlocksBack(prev, back.blocks));
      takeServerNodes(back.nodes);
      const nested = back.nodes.filter((n) => n.id !== node.id && wasTrashed.has(n.id)).length;
      showToast(
        nested > 0
          ? `Restored "${node.title}" + ${nested} nested page${nested === 1 ? "" : "s"}`
          : `Restored "${node.title}"`,
      );
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  /**
   * Delete forever on pages in Trash (the one delete for good, with Empty
   * Trash): each goes with everything under it and the tiles showing it. A
   * page not in Trash yet (an unlinked template Trash lists) goes to Trash
   * first.
   */
  async function permanentlyDeleteNodes(list: TrackrNode[]) {
    const ws = workspace();
    if (!ws || list.length === 0) return;
    if (!canEdit()) {
      showToast(VIEW_ONLY_MESSAGE);
      return;
    }
    const ok = await askConfirm({
      title: list.length === 1 ? "Delete page permanently?" : `Delete ${list.length} pages permanently?`,
      message:
        list.length === 1
          ? `Permanently delete "${list[0].title}" and any nested pages? This cannot be undone.`
          : `Permanently delete ${list.length} pages and any nested pages? This cannot be undone.`,
      confirmLabel: "Delete permanently",
      danger: true,
    });
    if (!ok) return;
    const prevRaw = rawNodes();
    const prevBlocks = allBlocks();
    const gone = new Set<number>();
    for (const n of list) for (const id of descendantIdSet(n.id, prevRaw)) gone.add(id);
    setRawNodes((prev) => prev.filter((n) => !gone.has(n.id)));
    setAllBlocks((prev) => prev.filter((b) => !gone.has(b.container_id) && !gone.has(pageTileTarget(b))));
    pruneNodeIdsFromHistory(gone);
    try {
      const live = list.filter((n) => !isTrashedNode(n)).map((n) => n.id);
      if (live.length > 0) await client().trashItems(ws.id, { nodeIds: live });
      await client().purgeTrash(ws.id, { nodeIds: list.map((n) => n.id) });
      showToast(list.length === 1 ? `Permanently deleted "${list[0].title}"` : `Permanently deleted ${list.length} pages`);
    } catch (e) {
      setRawNodes(prevRaw);
      setAllBlocks(prevBlocks);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
    void refreshTrashedBlocks();
  }

  async function permanentlyDeleteNode(node: TrackrNode) {
    await permanentlyDeleteNodes([node]);
  }

  // The blocks Trash lists on their own (each with its host page), read when
  // Trash opens and after each change to it.
  const [trashedBlocks, setTrashedBlocks] = createSignal<TrashedBlock[]>([]);
  async function refreshTrashedBlocks() {
    const ws = workspace();
    if (!ws) return;
    try {
      const res = await client().listTrash(ws.id);
      if (workspace()?.id === ws.id) setTrashedBlocks(res.blocks);
    } catch {
      // An older server lists no blocks.
    }
  }

  /** Restore on a block in Trash: it (and a section's blocks) back in its place, with the same id. */
  async function restoreTrashedBlock(tb: TrashedBlock) {
    const ws = workspace();
    if (!ws) return;
    try {
      flushText();
      await bodiesSettled([tb.container_id]);
      const back = await client().restoreTrash(ws.id, { blockId: tb.id });
      if (back.blocks.length > 0) setAllBlocks((prev) => putBlocksBack(prev, back.blocks));
      takeServerNodes(back.nodes);
      showToast(`Restored ${trashedBlockName(tb)}${tb.host_trashed ? ` (its page "${tb.host_title}" is in Trash)` : ""}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
    await refreshTrashedBlocks();
  }

  /** Delete forever on a block in Trash. */
  async function purgeTrashedBlock(tb: TrashedBlock) {
    const ws = workspace();
    if (!ws) return;
    if (!canEdit()) {
      showToast(VIEW_ONLY_MESSAGE);
      return;
    }
    const ok = await askConfirm({
      title: "Delete block permanently?",
      message: `Permanently delete ${trashedBlockName(tb)}? This cannot be undone.`,
      confirmLabel: "Delete permanently",
      danger: true,
    });
    if (!ok) return;
    setTrashedBlocks((prev) => prev.filter((b) => b.id !== tb.id));
    try {
      await client().purgeTrash(ws.id, { blockIds: [tb.id] });
      showToast(`Permanently deleted ${trashedBlockName(tb)}`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
    await refreshTrashedBlocks();
  }

  async function confirmAndEmptyTrash() {
    if (!canEdit()) {
      showToast(VIEW_ONLY_MESSAGE);
      return;
    }
    const list = trashedNodes();
    const blocks = trashedBlocks().length;
    if (list.length === 0 && blocks === 0) {
      showToast("Trash is already empty");
      return;
    }
    const what = [
      ...(list.length > 0 ? [`${list.length} page${list.length === 1 ? "" : "s"}`] : []),
      ...(blocks > 0 ? [`${blocks} block${blocks === 1 ? "" : "s"}`] : []),
    ].join(" and ");
    const ok = await askConfirm({
      title: "Empty Trash?",
      message: `Permanently delete ${what} in Trash? This cannot be undone.`,
      confirmLabel: "Empty Trash",
      danger: true,
    });
    if (!ok) return;
    await emptyTrash();
  }

  // Every page and block in Trash goes for good.
  async function emptyTrash() {
    const ws = workspace();
    const list = trashedNodes();
    if (!ws || (list.length === 0 && trashedBlocks().length === 0)) return;
    const ids = new Set(list.map((n) => n.id));
    const prevRaw = rawNodes();
    setRawNodes((prev) => prev.filter((n) => !ids.has(n.id)));
    setTrashedBlocks([]);
    pruneNodeIdsFromHistory(ids);
    try {
      await client().emptyTrash(ws.id);
      showToast(`Emptied Trash (${list.length} page${list.length === 1 ? "" : "s"})`);
    } catch (e) {
      setRawNodes(prevRaw);
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
    await refreshTrashedBlocks();
  }

  /**
   * Deletes a block from its page: the block menu's "Remove from page" and the
   * Delete key on a selected block. Its row in the page's text goes with it. A
   * collection takes its templates and the pages it owns to Trash, and a section
   * the blocks inside it (and theirs); then it asks first. A page tile, button,
   * embed or a collection that owns nothing just goes. One undo step brings it
   * all back as it was: the blocks (same ids) in their places in the text, and
   * the pages. `done` hears whether the block went (false: view only, declined,
   * or no such block), right after the page shows it gone.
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

    const blocksToDelete: PageBlock[] = [deleted];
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

    // The pages that go with them, each with the live pages under it.
    const goingIds = new Set<number>();
    for (const id of trashIds) for (const x of liveSubtreeIds(id)) goingIds.add(x);
    const pagesGoing = goingIds.size;

    const cfg = parseFlatDcf(deleted.config_dcf);
    const name = cfg.title || cfg.label || "";
    // Asks first when pages would go with it, as a page delete does.
    if (pagesGoing > 0) {
      const count = `${pagesGoing} ${pagesGoing === 1 ? "page" : "pages"}`;
      const ok = await askConfirm({
        title: `Remove ${deleted.kind}`,
        message: `Remove ${deleted.kind} "${name || deleted.kind}" and everything inside it (${count})? Its pages go to Trash.`,
        confirmLabel: "Move to Trash",
        danger: true,
      });
      if (!ok || !allBlocks().some((b) => b.id === blockId)) {
        done?.(false);
        return;
      }
    }

    const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
    let toast: string;
    if (pagesGoing > 0) {
      toast = `Removed ${deleted.kind} & moved ${plural(pagesGoing, "page")} to Trash`;
    } else if (isPageTile(deleted)) {
      const linked = nodes().find((n) => n.id === pageTileTarget(deleted));
      toast = `Removed the tile for "${linked?.title ?? cfg.title ?? "page"}"`;
    } else {
      toast = `Removed ${name ? `"${name}"` : `the ${deleted.kind}`}`;
    }
    await trashWithUndo(
      { nodeIds: Array.from(trashIds), blockIds: [blockId] },
      isPageTile(deleted) ? "Remove page tile" : `Delete ${deleted.kind} block`,
      toast,
      () => done?.(true),
    );
  }

  /**
   * Blocks that just go (an automation, a report): to Trash as one undo step,
   * as the Delete key takes a block.
   */
  async function deleteBlocks(blockIds: number[], label: string, toast: string): Promise<boolean> {
    if (!canEdit()) {
      showToast(VIEW_ONLY_MESSAGE);
      return false;
    }
    return trashWithUndo({ nodeIds: [], blockIds }, label, toast);
  }

  /** Pages that just go (a template): to Trash as one undo step. */
  async function deletePages(nodeIds: number[], label: string, toast: string): Promise<boolean> {
    return trashWithUndo({ nodeIds, blockIds: [] }, label, toast);
  }

  return {
    handleDeleteBlock, handleDeletePageNode, handleBulkDeleteNodes, restoreTrashedNode, permanentlyDeleteNode,
    permanentlyDeleteNodes, confirmAndEmptyTrash, emptyTrash, trashAlong, moveAlong, untrash, deleteBlocks, deletePages,
    trashedBlocks, refreshTrashedBlocks, restoreTrashedBlock, purgeTrashedBlock,
  };
}
