// Saving page text: one save queue per page that keeps unsaved text and
// retries, uploads that finish after their page closed, body edits with undo,
// and the rows of deleted blocks taken out of their pages' text (and put back).

import type { Accessor, Setter } from "solid-js";
import type { TrackrClient, TrackrNode, Workspace } from "../api";
import { removeBlockFromBody, swapBlockId } from "../docEmbeds";
import { swapUploadPlaceholder } from "../markdownHelpers";
import { createBodySaveQueue } from "./bodySaveQueue";
import type { HistoryEntry } from "./modalState";
import type { NodesUpdate } from "./workspaceHelpers";

export interface PageBodyDeps {
  setNodes: (next: NodesUpdate) => void;
  nodesById: Accessor<Map<number, TrackrNode>>;
  setGlobalError: Setter<string>;
  globalError: Accessor<string>;
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  pushHistory: (entry: HistoryEntry) => void;
}

export function createPageBodyActions(deps: PageBodyDeps) {
  const {
    setNodes, nodesById, setGlobalError, globalError, workspace, client, pushHistory,
  } = deps;

  // Page body saves go through one queue per node: a failed save keeps the typed text and
  // retries, and a late reply to an older save can't overwrite newer text.
  const bodySaves = createBodySaveQueue<TrackrNode>({
    // Only the body was saved: take its fields, so a reply can't undo a rename in flight.
    onSaved: (_key, updated) => {
      setNodes((prev) =>
        prev.map((n) =>
          n.id === updated.id ? { ...n, body_md: updated.body_md, updated_at: updated.updated_at } : n,
        ),
      );
    },
    onError: (key, err, attempt) => {
      if (attempt > 1) return;
      const id = Number(key.split(":")[1]);
      const title = nodesById().get(id)?.title ?? "page";
      const msg = err instanceof Error ? err.message : String(err);
      setGlobalError(`Couldn't save "${title}" (${msg}). Your text is kept; retrying…`);
    },
    onRecovered: () => {
      if (globalError().startsWith("Couldn't save \"")) setGlobalError("");
    },
    shouldRetry: (key) => {
      const [wsId, id] = key.split(":").map(Number);
      return workspace()?.id === wsId && nodesById().has(id);
    },
  });

  function saveBody(wsId: number, nodeId: number, body: string) {
    setNodes((prev) => prev.map((n) => (n.id === nodeId ? { ...n, body_md: body } : n)));
    return bodySaves.save(`${wsId}:${nodeId}`, body, (b) =>
      client().updateNode(wsId, nodeId, { body_md: b }),
    );
  }

  // An upload that ends after its page closed or changed: swap the placeholder in that
  // page's newest text (unsaved text first, else the server copy) and save it.
  async function finishUploadInNode(nodeId: number, placeholder: string, replacement: string) {
    const ws = workspace();
    if (!ws) return;
    let current = bodySaves.latestBody(`${ws.id}:${nodeId}`);
    if (current === undefined) {
      try {
        current = (await client().getNode(ws.id, nodeId)).body_md;
      } catch {
        current = nodesById().get(nodeId)?.body_md;
      }
      // Text typed while the page was being fetched wins over the server copy.
      current = bodySaves.latestBody(`${ws.id}:${nodeId}`) ?? current;
    }
    if (current === undefined || workspace()?.id !== ws.id) return;
    const next = swapUploadPlaceholder(current, placeholder, replacement);
    if (next !== current) await saveBody(ws.id, nodeId, next);
  }

  async function handleQuickBodyChange(node: TrackrNode, nextBody: string) {
    const ws = workspace();
    if (!ws || nextBody === node.body_md) return;
    const prevBody = node.body_md;
    const updated = await saveBody(ws.id, node.id, nextBody);
    if (!updated) return;
    pushHistory({
      label: `Edit "${node.title}"`,
      undo: async () => {
        await saveBody(ws.id, node.id, prevBody);
      },
      redo: async () => {
        await saveBody(ws.id, node.id, nextBody);
      },
    });
  }

  /** A page's newest text: unsaved text first, else the copy loaded. */
  function bodyOf(nodeId: number): string | undefined {
    const ws = workspace();
    return (ws ? bodySaves.latestBody(`${ws.id}:${nodeId}`) : undefined) ?? nodesById().get(nodeId)?.body_md;
  }

  /**
   * Takes deleted blocks out of their pages' text, so no row names a block that
   * is gone (a row left with no block is its text again). Saved without an undo
   * step of its own: the delete's undo puts them back with replaceBlocks.
   */
  function unplaceBlocks(blocks: readonly { id: number; container_id: number }[]): Placement[] {
    const ws = workspace();
    if (!ws) return [];
    const byPage = new Map<number, number[]>();
    for (const b of blocks) byPage.set(b.container_id, [...(byPage.get(b.container_id) ?? []), b.id]);
    const out: Placement[] = [];
    for (const [nodeId, ids] of byPage) {
      const before = bodyOf(nodeId);
      if (before === undefined) continue;
      const after = ids.reduce((body, id) => removeBlockFromBody(body, id), before);
      if (after === before) continue;
      void saveBody(ws.id, nodeId, after);
      out.push({ nodeId, before, after });
    }
    return out;
  }

  /**
   * Undoes unplaceBlocks once the blocks are back, `ids` mapping each id the text
   * had to the block's new id: a page whose text is still as the delete left it
   * gets its old text back, new ids in the old ones' places. A page changed since
   * keeps its text, and the blocks show at its end.
   */
  function replaceBlocks(placements: readonly Placement[], ids: ReadonlyMap<number, number>) {
    const ws = workspace();
    if (!ws) return;
    for (const p of placements) {
      if (bodyOf(p.nodeId) !== p.after) continue;
      let next = p.before;
      for (const [from, to] of ids) next = swapBlockId(next, from, to);
      void saveBody(ws.id, p.nodeId, next);
    }
  }

  return {
    bodySaves, saveBody, finishUploadInNode, handleQuickBodyChange, unplaceBlocks, replaceBlocks,
  };
}

/** A page's text before and after deleted blocks were taken out of it. */
export interface Placement {
  nodeId: number;
  before: string;
  after: string;
}
