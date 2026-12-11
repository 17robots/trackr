// Undo for moving pages. A move takes the tiles showing a page that moved off
// the pages they were on: they go to Trash as one step (core/trash.dyn), so
// they keep their ids, their looks and their places in their pages' text.
// The move's one undo entry puts each page back under its parent with its
// models and props, takes away the tiles the move made, and brings the old
// tiles back where they were; redo makes the move again.

import type { Accessor, Setter } from "solid-js";
import type { PageBlock, PropValue, TrackrClient, TrackrNode, TrashStep, Workspace } from "../api";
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
  client: () => TrackrClient;
  allBlocks: Accessor<PageBlock[]>;
  setAllBlocks: Setter<PageBlock[]>;
  nodesById: Accessor<Map<number, TrackrNode>>;
  setNodes: (next: NodesUpdate) => void;
  updateNodeClearProps: (
    wsId: number,
    nodeId: number,
    patch: { parent_id?: number | null; models?: string[]; props?: Record<string, PropValue | null> },
    clearedKeys: string[],
  ) => Promise<TrackrNode>;
  pushHistory: (entry: HistoryEntry) => void;
  /** Blocks to Trash as one step with no undo entry of its own (app/deletion.ts). */
  trashAlong: (blockIds: number[]) => Promise<TrashStep | null>;
  untrash: (step: TrashStep | null) => Promise<void>;
  /** Takes deleted blocks' rows out of their pages' text (pageBodies). */
  unplaceBlocks: (blocks: readonly PageBlock[]) => unknown;
}

export function createMoveUndo(deps: MoveUndoDeps) {
  const {
    workspace, client, allBlocks, setAllBlocks, nodesById, setNodes, updateNodeClearProps, pushHistory,
    trashAlong, untrash, unplaceBlocks,
  } = deps;

  /** The tiles showing these pages (on pages `keep` doesn't spare) go to Trash as one step. */
  async function takeTiles(nodeIds: Iterable<number>, keep: (b: PageBlock) => boolean = () => false): Promise<TrashStep[]> {
    const ids = new Set(nodeIds);
    const tiles = allBlocks().filter((b) => ids.has(pageTileTarget(b)) && !keep(b));
    const step = await trashAlong(tiles.map((b) => b.id));
    return step ? [step] : [];
  }

  async function revert(rec: MoveRecord) {
    const ws = workspace();
    if (!ws) return;
    if (rec.made.length > 0) {
      for (const b of rec.made) await client().deleteBlock(ws.id, b.container_id, b.id).catch(() => undefined);
      const made = new Set(rec.made.map((b) => b.id));
      setAllBlocks((prev) => prev.filter((b) => !made.has(b.id)));
      unplaceBlocks(rec.made);
    }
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
      pages: [...new Set(rec.steps.flatMap((s) => s.hosts))],
      undo: () => revert(cur),
      redo: async () => {
        const next = await again();
        if (next) cur = next;
      },
    });
  }

  return { takeTiles, revert, record, untrash };
}

export type MoveUndo = ReturnType<typeof createMoveUndo>;
