// Moving things around the workspace: pages into collections or under other
// pages, and collection blocks between hosts.

import type { Accessor, Setter } from "solid-js";
import {
  descendantIdSet,
  encodeFlatDcf,
  parseFlatDcf,
  resolveDefaultProps,
  type PageBlock,
  type ModelForm,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type Workspace,
} from "../api";
import { removeBlockFromBody } from "../docEmbeds";
import { flushText } from "./deletion";
import type { HistoryEntry } from "./modalState";
import { pageBefore, type MoveRecord, type MoveUndo, type PageBefore } from "./moveUndo";
import type { CaptureCollectionTarget } from "../QuickCaptureModal";
import type { WorkspaceTab } from "../workspacePrefs";
import { type NodesUpdate } from "./workspaceHelpers";
import type { WorkspaceSettingsPatch } from "./workspaceSettings";
import { isRow } from "../pageView";

export interface NodeMoveDeps {
  workspace: Accessor<Workspace | null>;
  formsByModel: Accessor<Record<string, ModelForm>>;
  allBlocks: Accessor<PageBlock[]>;
  client: () => TrackrClient;
  setAllBlocks: Setter<PageBlock[]>;
  setNodes: (next: NodesUpdate) => void;
  nodes: Accessor<TrackrNode[]>;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: Setter<string>;
  updateNodeClearProps: (wsId: number, nodeId: number, patch: { title?: string; parent_id?: number | null; body_md?: string; models?: string[] | undefined; props?: Record<string, PropValue | null> | undefined; }, clearedKeys: string[]) => Promise<TrackrNode>;
  rawNodes: Accessor<TrackrNode[]>;
  setRawNodes: Setter<TrackrNode[]>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  setExpanded: Setter<Record<number, boolean>>;
  ownedLocalItemsForBlock: (block: PageBlock) => TrackrNode[];
  setTabs: Setter<WorkspaceTab[]>;
  sortBySidebarOrder: (list: TrackrNode[]) => TrackrNode[];
  persistWorkspaceSettings: (patch: WorkspaceSettingsPatch) => void;
  /** Takes a moved page's tiles to Trash and records the move's undo (app/moveUndo.ts). */
  moveUndo: MoveUndo;
  pushHistory: (entry: HistoryEntry) => void;
  /** A page's newest text (pageBodies). */
  bodyOf: (nodeId: number) => string | undefined;
  saveBody: (wsId: number, nodeId: number, body: string) => Promise<unknown>;
  /** Waits until these pages' text has no save pending (pageBodies). */
  bodiesSettled: (nodeIds: Iterable<number>) => Promise<void>;
}

/** A collection block's move to another page, for its undo. */
interface BlockMove {
  /** The block as it was. */
  block: PageBlock;
  to: number;
  /** The pages it owns, as they were. */
  items: PageBefore[];
  addedTag: boolean;
  /** The old page's text before and after its place left it (undefined: it had none). */
  hostBefore?: string;
  hostAfter?: string;
}

export function createNodeMoveActions(deps: NodeMoveDeps) {
  const {
    workspace, formsByModel, allBlocks, client, setAllBlocks, setNodes, nodes,
    showToast, setGlobalError, updateNodeClearProps, rawNodes, setRawNodes,
    nodesById, setExpanded, ownedLocalItemsForBlock, setTabs,
    sortBySidebarOrder, persistWorkspaceSettings, moveUndo, pushHistory, bodyOf, saveBody, bodiesSettled,
  } = deps;

  /** Makes a move and records its one undo step (redo makes it again). */
  async function withUndo(label: string, move: () => Promise<MoveRecord | null>) {
    const rec = await move();
    if (rec) moveUndo.record(label, rec, move);
  }

  async function handleAssignNodeToCollection(node: TrackrNode, col: CaptureCollectionTarget) {
    await withUndo(`Move "${node.title}" into ${col.title}`, () => assignMove(node.id, col));
  }

  async function assignMove(nodeId: number, col: CaptureCollectionTarget): Promise<MoveRecord | null> {
    const ws = workspace();
    const node = nodesById().get(nodeId);
    if (!ws || !node) return null;
    const targetPageId = col.containerId;
    if (descendantIdSet(node.id, rawNodes()).has(targetPageId)) {
      showToast("Cannot move a page inside itself or one of its sub-pages");
      return null;
    }
    try {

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
        _collection: col.tag ? col.tag : "",
      };

      // The tiles showing it go to Trash (pinnedDocNodeIds would hide it from the collection).
      const before = pageBefore(node);
      const steps = await moveUndo.takeTiles([node.id]);

      // Move the node itself (never copy + delete): its sub-pages, embedded
      // blocks, attachments and relations stay attached to the same id.
      const updated = await client().updateNode(ws.id, node.id, {
        ...(node.parent_id !== targetPageId ? { parent_id: targetPageId } : {}),
        models: nextModels,
        props: nextProps,
      });
      setNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      showToast(`Assigned "${node.title}" → ⊞ ${col.title}`, true);
      return { pages: [before], steps, made: [] };
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  /** Moves a collection row out of its collection and under another page. */
  async function moveRowUnder(node: TrackrNode, target: TrackrNode | null) {
    await withUndo(`Move "${node.title}"`, () => rowMove(node.id, target?.id ?? null));
  }

  async function rowMove(nodeId: number, targetId: number | null): Promise<MoveRecord | null> {
    const ws = workspace();
    const node = nodesById().get(nodeId);
    if (!ws || !node) return null;
    const target = targetId !== null ? (nodesById().get(targetId) ?? null) : null;
    if (targetId !== null && descendantIdSet(node.id, rawNodes()).has(targetId)) {
      showToast("Cannot move a page inside itself or one of its sub-pages");
      return null;
    }
    try {
      const nextPropsForPatch: Record<string, PropValue | null> = {
        ...node.props,
        _collection: null,
      };

      const before = pageBefore(node);
      const steps = await moveUndo.takeTiles([node.id]);

      // Reparent in place, like drag-and-drop: copy + delete would cascade
      // away the page's sub-pages and embedded blocks.
      const finalNode = await updateNodeClearProps(
        ws.id,
        node.id,
        {
          ...(node.parent_id !== targetId ? { parent_id: targetId } : {}),
          props: nextPropsForPatch,
        },
        ["_collection"],
      );
      setNodes((prev) => prev.map((n) => (n.id === finalNode.id ? finalNode : n)));

      if (target) setExpanded((prev) => ({ ...prev, [target.id]: true }));
      showToast(
        target
          ? `Moved "${finalNode.title}" into ${target.title}`
          : `Moved "${finalNode.title}" to top level`,
        true,
      );
      return { pages: [before], steps, made: [] };
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  /** Moves a page under another page. */
  async function reparentPage(page: TrackrNode, targetParentId: number | null) {
    if (page.parent_id === targetParentId) return;
    await withUndo(`Move "${page.title}"`, () => reparentMove(page.id, targetParentId));
  }

  async function reparentMove(pageId: number, targetParentId: number | null): Promise<MoveRecord | null> {
    const ws = workspace();
    const page = rawNodes().find((n) => n.id === pageId);
    if (!ws || !page || page.parent_id === targetParentId) return null;
    if (targetParentId !== null) {
      const forbidden = descendantIdSet(page.id, rawNodes());
      if (forbidden.has(targetParentId)) {
        showToast("Cannot move a page inside itself or one of its descendants");
        return null;
      }
    }
    try {
      const before = pageBefore(page);
      const updated = await client().updateNode(ws.id, page.id, {
        parent_id: targetParentId,
      });
      setRawNodes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));

      // The page's tiles stay with its old parent no longer: they go to Trash.
      const steps = await moveUndo.takeTiles([page.id]);
      const targetNode =
        targetParentId !== null ? (nodesById().get(targetParentId) ?? null) : null;

      if (targetParentId !== null) {
        setExpanded((prev) => ({ ...prev, [targetParentId]: true }));
      }
      showToast(
        targetNode
          ? `Moved "${page.title}" into ${targetNode.title}`
          : `Moved "${page.title}" to top level`,
        true,
      );
      return { pages: [before], steps, made: [] };
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  /** Moves any page under another page, or to the top level for null. */
  async function movePageUnder(node: TrackrNode, target: TrackrNode | null) {
    if (target && target.id === node.id) return;
    // A row also leaves its collection; any other page just changes parent.
    if (isRow(node)) {
      await moveRowUnder(node, target);
      return;
    }
    await reparentPage(node, target?.id ?? null);
  }

  /**
   * Moves a collection block (and the pages it owns) to another page: its
   * place leaves the old page's text. One undo puts the block back with its
   * config and box, its pages back, and its place back in the old page's text
   * where it stood (the server's place-back, core/places.dyn).
   */
  async function handleMoveCollectionBlock(block: PageBlock, targetParentId: number) {
    let rec = await moveBlockTo(block.id, targetParentId);
    if (!rec) return;
    const cfg = parseFlatDcf(rec.block.config_dcf);
    pushHistory({
      label: `Move "${cfg.title || cfg.model || "Collection"}"`,
      pages: [rec.block.container_id],
      undo: async () => {
        if (rec) await moveBlockBack(rec);
      },
      redo: async () => {
        const next = await moveBlockTo(block.id, targetParentId);
        if (next) rec = next;
      },
    });
  }

  async function moveBlockTo(blockId: number, targetParentId: number): Promise<BlockMove | null> {
    const ws = workspace();
    const liveBlock = allBlocks().find((b) => b.id === blockId);
    if (!ws || !liveBlock || liveBlock.container_id === targetParentId) return null;
    const targetNode = nodesById().get(targetParentId);
    if (!targetNode) return null;

    const cfg = parseFlatDcf(liveBlock.config_dcf);
    const title = cfg.title || cfg.model || "Collection";
    const ownedItems = ownedLocalItemsForBlock(liveBlock);

    // Prevent circular move into one of the collection's own items
    if (ownedItems.some((n) => n.id === targetParentId)) {
      showToast("Cannot move a collection inside one of its own pages");
      return null;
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

      // The old page's text as typed, with nothing waiting to save.
      flushText();
      await bodiesSettled([liveBlock.container_id]);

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

      setAllBlocks((prev) => prev.map((b) => (b.id === movedBlock.id ? movedBlock : b)));

      // Its place leaves the old page's text.
      const rec: BlockMove = { block: liveBlock, to: targetParentId, items: ownedItems.map(pageBefore), addedTag: addedNewTag };
      const hostBefore = bodyOf(liveBlock.container_id);
      if (hostBefore !== undefined) {
        const cleaned = removeBlockFromBody(hostBefore, liveBlock.id);
        if (cleaned !== hostBefore) {
          const updatedOldHost = await client().updateNode(ws.id, liveBlock.container_id, {
            body_md: cleaned,
          });
          updatedItemsById.set(updatedOldHost.id, updatedOldHost);
          rec.hostBefore = hostBefore;
          rec.hostAfter = cleaned;
        }
      }

      if (updatedItemsById.size > 0) {
        setRawNodes((prev) => prev.map((n) => updatedItemsById.get(n.id) ?? n));
      }

      // Keep any tab that had this collection expanded cleanly aligned
      setTabs(
        (prev) => prev.map((t) => {
          if (t.expandedBlockId !== movedBlock.id) return t;
          return { ...t, containerId: targetNode.id };
        }),
      );

      const itemCountSuffix =
        ownedItems.length > 0
          ? ` (${ownedItems.length} ${ownedItems.length === 1 ? "item" : "items"})`
          : "";
      showToast(`Moved "${title}"${itemCountSuffix} to ${targetNode.title}`, true);
      return rec;
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  /** Takes a collection block's move back: the block, its pages and its place in the old page's text. */
  async function moveBlockBack(m: BlockMove) {
    const ws = workspace();
    if (!ws) return;
    const from = m.block.container_id;
    flushText();
    await bodiesSettled([from, m.to]);
    const back = await client().upsertBlock(ws.id, from, {
      id: m.block.id,
      kind: m.block.kind,
      config_dcf: m.block.config_dcf,
      x: m.block.x,
      y: m.block.y,
      w: m.block.w,
      h: m.block.h,
    });
    setAllBlocks((prev) => prev.map((b) => (b.id === back.id ? back : b)));
    const updated = new Map<number, TrackrNode>();
    for (const p of m.items) {
      const n = await updateNodeClearProps(
        ws.id,
        p.id,
        {
          parent_id: p.parent_id,
          ...(m.addedTag ? { props: { _collection: p.props._collection ?? null } } : {}),
        },
        m.addedTag && p.props._collection === undefined ? ["_collection"] : [],
      );
      updated.set(n.id, n);
    }
    // The page it went to names it no longer.
    const there = bodyOf(m.to);
    if (there !== undefined) {
      const cleaned = removeBlockFromBody(there, m.block.id);
      if (cleaned !== there) await saveBody(ws.id, m.to, cleaned);
    }
    if (m.hostBefore !== undefined && m.hostAfter !== undefined) {
      const host = await client().placeBack(ws.id, from, { before: m.hostBefore, after: m.hostAfter, blockId: m.block.id });
      updated.set(host.id, host);
    }
    if (updated.size > 0) setRawNodes((prev) => prev.map((n) => updated.get(n.id) ?? n));
    setTabs((prev) => prev.map((t) => (t.expandedBlockId === m.block.id ? { ...t, containerId: from } : t)));
  }

  function handleSidebarPageDrop(
    srcId: number,
    targetId: number,
    pos: "before" | "inside" | "after",
  ) {
    if (srcId === targetId) return;
    const srcNode = nodesById().get(srcId);
    const targetNode = nodesById().get(targetId);
    if (!srcNode || !targetNode) return;

    if (pos === "inside") {
      void movePageUnder(srcNode, targetNode);
      return;
    }

    // Dropping before/after a page at a different nesting level also moves it there.
    if (srcNode.parent_id !== targetNode.parent_id) {
      const parent = targetNode.parent_id !== null ? (nodesById().get(targetNode.parent_id) ?? null) : null;
      void movePageUnder(srcNode, parent);
    }

    const treePages = nodes().filter((n) => !isRow(n));
    const curIds = sortBySidebarOrder(treePages).map((c) => c.id);
    const filtered = curIds.filter((id) => id !== srcId);
    const tIdx = filtered.indexOf(targetId);
    if (tIdx < 0) return;
    if (pos === "before") {
      filtered.splice(tIdx, 0, srcId);
    } else {
      filtered.splice(tIdx + 1, 0, srcId);
    }
    persistWorkspaceSettings({ sidebarOrder: filtered });
    if (srcNode.parent_id === targetNode.parent_id) {
      showToast("Reordered page");
    }
  }

  return { handleAssignNodeToCollection, movePageUnder, handleMoveCollectionBlock, handleSidebarPageDrop };
}
