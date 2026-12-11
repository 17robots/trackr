import { createSignal, type Accessor, type Setter } from "solid-js";
import {
  descendantIdSet,
  isTrashedNode,
  type PageBlock,
  type PropValue,
  type TrackrClient,
  type TrackrNode,
  type TrashStep,
  type Workspace,
} from "../api";
import { writeClipboardText } from "../clipboardText";
import type { HistoryEntry } from "./modalState";
import { pageBefore, type MoveRecord, type MoveUndo } from "./moveUndo";

type NodePatch = {
  parent_id?: number | null;
  models?: string[];
  props?: Record<string, PropValue | null>;
};
import type { NodesUpdate } from "./workspaceHelpers";
import { type PageView } from "../pageView";
import { pageTileTarget } from "../pageTile";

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

  // Paste after Cut moves the nodes themselves. Copy + delete would cascade
  // away their sub-pages and embedded blocks and break links to them. The
  // tiles left on the old parents go to Trash; one undo puts it all back.
  async function moveCutNodes(
    ws: Workspace,
    items: TrackrNode[],
    targetParentId: number | null,
    opts: CutMoveOpts,
  ): Promise<TrackrNode[]> {
    const out = await cutMove(ws, items, targetParentId, opts);
    if (out.rec) {
      const again = async () => (await cutMove(ws, items, targetParentId, opts)).rec;
      moveUndo.record(out.moved.length === 1 ? `Move "${out.moved[0].title}"` : `Move ${out.moved.length} pages`, out.rec, again);
    }
    return out.moved;
  }

  async function cutMove(
    ws: Workspace,
    items: TrackrNode[],
    targetParentId: number | null,
    opts: CutMoveOpts,
  ): Promise<{ moved: TrackrNode[]; rec: MoveRecord | null }> {
    const raw = rawNodes();
    const liveById = new Map(raw.map((n) => [n.id, n]));
    const moves: { before: TrackrNode; parentChanged: boolean; patch: NodePatch }[] = [];
    let skipped = 0;
    for (const item of items) {
      const before = liveById.get(item.id);
      if (!before || isTrashedNode(before)) continue;
      if (targetParentId !== null && descendantIdSet(before.id, raw).has(targetParentId)) {
        skipped += 1;
        continue;
      }
      const props: Record<string, PropValue | null> = {};
      for (const [k, v] of Object.entries(opts.defaultProps ?? {})) {
        if (String(before.props[k] ?? "").trim() === "") props[k] = v;
      }
      Object.assign(props, opts.overrideProps ?? {});
      props._collection = opts.collectionTag ? opts.collectionTag : null;
      const parentChanged = before.parent_id !== targetParentId;
      const patch: NodePatch = { props };
      if (parentChanged) patch.parent_id = targetParentId;
      if (opts.model && !before.models.includes(opts.model)) {
        patch.models = [...before.models, opts.model];
      }
      moves.push({ before, parentChanged, patch });
    }
    if (skipped > 0) showToast("Cannot move a page inside itself or one of its sub-pages");
    if (moves.length === 0) return { moved: [], rec: null };

    const applyPatch = (n: TrackrNode, patch: NodePatch): TrackrNode => {
      const props: Record<string, PropValue> = { ...n.props };
      for (const [k, v] of Object.entries(patch.props ?? {})) {
        if (v === null) delete props[k];
        else props[k] = v;
      }
      return {
        ...n,
        parent_id: patch.parent_id !== undefined ? patch.parent_id : n.parent_id,
        models: patch.models ?? n.models,
        props,
      };
    };
    const patchById = new Map(moves.map((m) => [m.before.id, m.patch]));
    setRawNodes((prev) => prev.map((n) => (patchById.has(n.id) ? applyPatch(n, patchById.get(n.id)!) : n)));
    markLocalMutation();

    // Page tiles left on the old parent's canvas would point at a page that
    // moved away: they go to Trash, as one step.
    const isStale = (b: PageBlock) => {
      const m = moves.find((x) => x.before.id === pageTileTarget(b));
      return Boolean(m && m.parentChanged && b.container_id === m.before.parent_id);
    };
    const steps = await moveUndo.takeTiles(moves.map((m) => m.before.id), (b) => !isStale(b));

    try {
      const moved = await Promise.all(moves.map((m) => client().updateNode(ws.id, m.before.id, m.patch)));
      const movedById = new Map(moved.map((n) => [n.id, n]));
      setRawNodes((prev) => prev.map((n) => movedById.get(n.id) ?? n));
      setItemClipboard(null);
      showToast(moved.length === 1 ? `Moved "${moved[0].title}"` : `Moved ${moved.length} pages`, true);
      return { moved, rec: { pages: moves.map((m) => pageBefore(m.before)), steps, made: [] } };
    } catch (e) {
      const beforeById = new Map(moves.map((m) => [m.before.id, m.before]));
      setRawNodes((prev) => prev.map((n) => beforeById.get(n.id) ?? n));
      for (const st of steps) await moveUndo.untrash(st);
      setGlobalError(e instanceof Error ? e.message : String(e));
      return { moved: [], rec: null };
    }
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
  model?: string;
  collectionTag?: string;
  defaultProps?: Record<string, PropValue>;
  overrideProps?: Record<string, PropValue>;
}
