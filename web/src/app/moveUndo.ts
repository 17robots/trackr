// Undo for moving pages. A move takes the tiles showing a page that moved off
// the pages they were on: they go to Trash as one step (core/trash.dyn), so
// they keep their ids, their looks and their places in their pages' text.
// The move's one undo entry puts each page back under its parent with its
// models and props, takes the tiles the move made to Trash, and brings the
// old tiles back where they were; redo makes the move again.

import type { Accessor } from "solid-js";
import type { MovedPages, MoveTo, PageBlock, PropValue, TrackrNode, TrashStep, Workspace } from "../api";
import { pageTileTarget } from "../pageTile";
import type { HistoryEntry } from "./modalState";
import type { NodesUpdate } from "./workspaceHelpers";

/** A page as it was before a move. */
export interface PageBefore {
  id: number;
  parent_id: number | null;
  models: string[];
  props: Record<string, PropValue>;
}

/** What one move did, for its undo. */
export interface MoveRecord {
  pages: PageBefore[];
  /** The tiles it took (Trash steps). */
  steps: TrashStep[];
  /** The tiles it made. */
  made: PageBlock[];
}

export function pageBefore(n: TrackrNode): PageBefore {
  return { id: n.id, parent_id: n.parent_id, models: [...n.models], props: { ...n.props } };
}

/** The props patch that makes `now` read `was` again: each prop that changed, and null for each one added since. */
export function propsBack(was: Record<string, PropValue>, now: Record<string, PropValue> | undefined): Record<string, PropValue | null> {
  const out: Record<string, PropValue | null> = {};
  const cur = now ?? {};
  for (const [k, v] of Object.entries(was)) if (JSON.stringify(cur[k]) !== JSON.stringify(v)) out[k] = v;
  for (const k of Object.keys(cur)) if (!(k in was)) out[k] = null;
  return out;
}

export interface MoveUndoDeps {
  workspace: Accessor<Workspace | null>;
  allBlocks: Accessor<PageBlock[]>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  setNodes: (next: NodesUpdate) => void;
  updateNodeClearProps: (
    wsId: number,
    nodeId: number,
    patch: { parent_id?: number | null; models?: string[]; props?: Record<string, PropValue | null> },
    clearedKeys: string[],
  ) => Promise<TrackrNode>;
  pushHistory: (entry: HistoryEntry) => void;
  /** Pages and blocks to Trash as one step with no undo entry of its own (app/deletion.ts). */
  trashAlong: (items: { nodeIds?: number[]; blockIds?: number[] }) => Promise<TrashStep | null>;
  untrash: (step: TrashStep | null) => Promise<void>;
  /** Pages moved on the server (core move_pages), the app updated (app/deletion.ts). */
  moveAlong: (ids: number[], to: MoveTo) => Promise<MovedPages | null>;
}

export function createMoveUndo(deps: MoveUndoDeps) {
  const {
    workspace, allBlocks, nodesById, setNodes, updateNodeClearProps, pushHistory,
    trashAlong, untrash, moveAlong,
  } = deps;

  /**
   * Moves pages with the one server move (core move_pages): into a collection
   * block, or out to a page (null: the top level) with an optional tile in a
   * section or on it. Answers the move's record for its undo, or null.
   */
  async function movePages(ids: number[], to: MoveTo): Promise<MoveRecord | null> {
    const moved = await moveAlong(ids, to);
    if (!moved) return null;
    return { pages: moved.pages, steps: moved.steps.filter((s) => s.stamp), made: moved.made };
  }

  /** The tiles showing these pages (on pages `keep` doesn't spare) go to Trash as one step. */
  async function takeTiles(nodeIds: Iterable<number>, keep: (b: PageBlock) => boolean = () => false): Promise<TrashStep[]> {
    const ids = new Set(nodeIds);
    const tiles = allBlocks().filter((b) => ids.has(pageTileTarget(b)) && !keep(b));
    const step = await trashAlong({ blockIds: tiles.map((b) => b.id) });
    return step ? [step] : [];
  }

  async function revert(rec: MoveRecord) {
    const ws = workspace();
    if (!ws) return;
    // The tiles it made go to Trash (their places leave their pages' text there).
    if (rec.made.length > 0) await trashAlong({ blockIds: rec.made.map((b) => b.id) });
    for (const p of rec.pages) {
      const now = nodesById().get(p.id);
      const props = propsBack(p.props, now?.props);
      const cleared = Object.keys(props).filter((k) => props[k] === null);
      const sameModels = now !== undefined && JSON.stringify(now.models) === JSON.stringify(p.models);
      const back = await updateNodeClearProps(
        ws.id,
        p.id,
        {
          ...(now?.parent_id !== p.parent_id ? { parent_id: p.parent_id } : {}),
          ...(sameModels ? {} : { models: p.models }),
          ...(Object.keys(props).length > 0 ? { props } : {}),
        },
        cleared,
      );
      setNodes((prev) => prev.map((n) => (n.id === back.id ? back : n)));
    }
    for (const s of [...rec.steps].reverse()) await untrash(s);
  }

  /** Pushes a move's undo entry; `again` makes the move again (redo) and answers what it did. */
  function record(label: string, rec: MoveRecord, again: () => Promise<MoveRecord | null>) {
    let cur = rec;
    pushHistory({
      label,
      undo: () => revert(cur),
      redo: async () => {
        const next = await again();
        if (next) cur = next;
      },
    });
  }

  return { takeTiles, movePages, revert, record, untrash };
}

export type MoveUndo = ReturnType<typeof createMoveUndo>;
