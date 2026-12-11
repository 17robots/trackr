import { createSignal, type Accessor, type Setter } from "solid-js";
import {
  descendantIdSet,
  isTrashedNode,
  type MoveTo,
  type PageBlock,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type TrashStep,
  type Workspace,
} from "../api";
import { writeClipboardText } from "../clipboardText";
import type { HistoryEntry } from "./modalState";
import type { MoveRecord, MoveUndo } from "./moveUndo";

import type { NodesUpdate } from "./workspaceHelpers";
import { type PageView } from "../pageView";

// Copy / cut / paste, duplicate and move of pages and items (bulk delete is
// in deletion.ts).
// Extracted from App.tsx; App passes its state in.
export function createNodeClipboardActions(deps: NodeClipboardDeps) {
  const {
    workspace,
    client,
    rawNodes,
    setRawNodes,
    nodes,
    setNodes,
    currentPage,
    takeOptimisticId,
    pushHistory,
    trashAlong,
    untrash,
    markLocalMutation,
    showToast,
    setGlobalError,
    moveUndo,
    setAllBlocks,
  } = deps;

  const [itemClipboard, setItemClipboard] = createSignal<{
    mode: "copy" | "cut";
    items: TrackrNode[];
  } | null>(null);

  function handleCopyNodes(list: TrackrNode[], mode: "copy" | "cut" = "copy") {
    if (list.length === 0) return;
    const liveById = new Map(nodes().map((n) => [n.id, n]));
    const liveList = list.map((n) => liveById.get(n.id) ?? n);
    setItemClipboard({ mode, items: liveList });
    try {
      // Titles also go to the system clipboard when the browser allows it.
      void writeClipboardText(liveList.map((n) => n.title).join("\n"));
    } catch {
      // Clipboard write may require focus/permissions; in-app clipboard still works
    }
    const verb = mode === "cut" ? "Cut" : "Copied";
    showToast(
      liveList.length === 1
        ? `${verb} "${liveList[0].title}"`
        : `${verb} ${liveList.length} pages`,
    );
  }

  async function handlePasteNodes(opts: {
    parentId?: number;
    /** The view pasted pages take; they keep their own without one. */
    view?: PageView;
    model?: string;
    collectionTag?: string;
    /** The collection block pasted into. */
    collectionBlock?: number;
    defaultProps?: Record<string, PropValue>;
    overrideProps?: Record<string, PropValue>;
  }): Promise<TrackrNode[]> {
    const ws = workspace();
    const clip = itemClipboard();
    if (!ws || !clip || clip.items.length === 0) return [];
    const targetParentId = opts.parentId ?? currentPage()?.id ?? null;
    if (clip.mode === "cut") return moveCutNodes(ws, clip.items, targetParentId, opts);
    const nowIso = new Date().toISOString();
    const payloads = clip.items.map((src) => {
      const nextProps: Record<string, PropValue> = {
        ...(opts.defaultProps ?? {}),
        ...src.props,
      };
      delete nextProps._template_collection;
      delete nextProps._page_template;
      delete nextProps._collection;
      if (opts.overrideProps) {
        for (const [k, v] of Object.entries(opts.overrideProps)) {
          nextProps[k] = v;
        }
      }
      if (opts.collectionTag) {
        nextProps._collection = opts.collectionTag;
      }
      const nextModels = opts.model ? [opts.model] : [...src.models];
      return {
        tempId: takeOptimisticId(),
        input: {
          title: src.title,
          kind: "page" as const,
          parent_id: targetParentId,
          body_md: src.body_md,
          view_mode: opts.view ?? src.view_mode,
          models: nextModels,
          props: nextProps,
        },
      };
    });

    const tempIds = new Set(payloads.map((p) => p.tempId));
    const optimisticNodes: TrackrNode[] = payloads.map((p) => ({
      id: p.tempId,
      workspace_id: ws.id,
      parent_id: p.input.parent_id,
      kind: p.input.kind,
      title: p.input.title,
      body_md: p.input.body_md,
      view_mode: p.input.view_mode,
      updated_at: nowIso,
      models: p.input.models,
      props: p.input.props,
    }));
    // Optimistic frame-0 paste!
    setNodes((prev) => [...prev, ...optimisticNodes]);
    markLocalMutation();

    try {
      const createdList: TrackrNode[] = [];
      const madeBlocks: PageBlock[] = [];
      for (const p of payloads) {
        const made = await client().createPage(ws.id, p.input);
        createdList.push(made.node);
        madeBlocks.push(...made.blocks);
      }
      if (madeBlocks.length > 0) setAllBlocks((prev) => [...prev, ...madeBlocks]);

      setNodes((prev) => [...prev.filter((n) => !tempIds.has(n.id)), ...createdList]);
      const pastedIds = createdList.map((n) => n.id);
      // Undo takes the pasted pages to Trash; redo brings them back with their ids.
      let step: TrashStep | null = null;
      pushHistory({
        label:
          createdList.length === 1
            ? `Paste "${createdList[0].title}"`
            : `Paste ${createdList.length} pages`,
        undo: async () => {
          step = await trashAlong({ nodeIds: pastedIds });
        },
        redo: async () => {
          await untrash(step);
          step = null;
        },
      });
      showToast(
        createdList.length === 1
          ? `Pasted "${createdList[0].title}"`
          : `Pasted ${createdList.length} pages`,
      );
      return createdList;
    } catch (e) {
      setNodes((prev) => prev.filter((n) => !tempIds.has(n.id)));
      setGlobalError(e instanceof Error ? e.message : String(e));
      return [];
    }
  }

  // Paste after Cut moves the pages themselves with the one server move (core
  // move_pages): into the collection pasted into, or under the page. Copy +
  // delete would cascade away their sub-pages and embedded blocks and break
  // links to them. The tiles showing them go to Trash; one undo puts it all
  // back.
  async function moveCutNodes(
    ws: Workspace,
    items: TrackrNode[],
    targetParentId: number | null,
    opts: CutMoveOpts,
  ): Promise<TrackrNode[]> {
    const raw = rawNodes();
    const liveById = new Map(raw.map((n) => [n.id, n]));
    const ids: number[] = [];
    let skipped = 0;
    for (const item of items) {
      const before = liveById.get(item.id);
      if (!before || isTrashedNode(before)) continue;
      if (targetParentId !== null && descendantIdSet(before.id, raw).has(targetParentId)) {
        skipped += 1;
        continue;
      }
      ids.push(before.id);
    }
    if (skipped > 0) showToast("Cannot move a page inside itself or one of its sub-pages");
    if (ids.length === 0) return [];
    const to: MoveTo = opts.collectionBlock ? { collection_block: opts.collectionBlock } : { page: targetParentId ?? 0 };
    const move = async (): Promise<MoveRecord | null> => {
      const rec = await moveUndo.movePages(ids, to);
      // The props the paste asks for (a calendar day, a board column) go on after the move; its undo puts the old ones back.
      if (rec && opts.overrideProps && Object.keys(opts.overrideProps).length > 0) {
        for (const id of ids) {
          const n = await client().updateNode(ws.id, id, { props: opts.overrideProps });
          setRawNodes((prev) => prev.map((x) => (x.id === n.id ? n : x)));
        }
      }
      return rec;
    };
    const rec = await move();
    if (!rec) return [];
    markLocalMutation();
    setItemClipboard(null);
    const byId = new Map(rawNodes().map((n) => [n.id, n]));
    const moved = ids.map((id) => byId.get(id)).filter((n): n is TrackrNode => n !== undefined);
    const label = moved.length === 1 ? `Move "${moved[0].title}"` : `Move ${moved.length} pages`;
    moveUndo.record(label, rec, move);
    showToast(moved.length === 1 ? `Moved "${moved[0].title}"` : `Moved ${moved.length} pages`, true);
    return moved;
  }

  async function handleDuplicateNode(node: TrackrNode) {
    const ws = workspace();
    if (!ws) return;
    try {
      const made = await client().createPage(ws.id, {
        title: `${node.title} (copy)`,
        parent_id: node.parent_id,
        body_md: node.body_md,
        view_mode: node.view_mode,
        models: node.models,
        props: { ...node.props },
      });
      const created = made.node;
      setNodes((prev) => [...prev, created]);
      if (made.blocks.length > 0) setAllBlocks((prev) => [...prev, ...made.blocks]);
      showToast(`Duplicated "${node.title}"`);
    } catch (e) {
      setGlobalError(e instanceof Error ? e.message : String(e));
    }
  }

  /** Moves a page under another page with the one server move (core move_pages): it leaves any collection. */
  async function handleMoveNode(node: TrackrNode, targetPageId: number) {
    if (!workspace() || node.parent_id === targetPageId) return;
    const move = () => moveUndo.movePages([node.id], { page: targetPageId });
    const rec = await move();
    if (!rec) return;
    moveUndo.record(`Move "${node.title}"`, rec, move);
    const targetPage = nodes().find((n) => n.id === targetPageId);
    showToast(`Moved "${node.title}" to ${targetPage?.title ?? "page"}`, true);
  }

  return {
    itemClipboard,
    handleCopyNodes,
    handlePasteNodes,
    handleDuplicateNode,
    handleMoveNode,
  };
}

interface NodeClipboardDeps {
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  rawNodes: Accessor<TrackrNode[]>;
  setRawNodes: Setter<TrackrNode[]>;
  nodes: Accessor<TrackrNode[]>;
  setNodes: (next: NodesUpdate) => void;
  allBlocks: Accessor<PageBlock[]>;
  setAllBlocks: Setter<PageBlock[]>;
  currentPage: Accessor<TrackrNode | null>;
  takeOptimisticId: () => number;
  pushHistory: (entry: HistoryEntry) => void;
  /** Pages to Trash as one step with no undo entry of its own, and back (app/deletion.ts). */
  trashAlong: (items: { nodeIds?: number[]; blockIds?: number[] }) => Promise<TrashStep | null>;
  untrash: (step: TrashStep | null) => Promise<void>;
  markLocalMutation: () => void;
  showToast: (msg: string, canUndo?: boolean) => void;
  setGlobalError: (msg: string) => void;
  /** Takes moved pages' tiles to Trash and records a move's undo (app/moveUndo.ts). */
  moveUndo: MoveUndo;
}

interface CutMoveOpts {
  /** The collection block pasted into: the move tags the pages and gives them its model (core move_pages). */
  collectionBlock?: number;
  overrideProps?: Record<string, PropValue>;
}
