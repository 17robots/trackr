// Saving page text: one save queue per page that keeps unsaved text and
// retries, uploads that finish after their page closed, body edits with undo,
// and the rows of blocks deleted for good taken out of their pages' text.

import type { Accessor, Setter } from "solid-js";
import type { TrackrClient, TrackrNode, Workspace } from "../api";
import { removeBlockFromBody } from "../docEmbeds";
import { swapUploadPlaceholder } from "../markdownHelpers";
import { createBodySaveQueue } from "./bodySaveQueue";
import type { BodyChangeHow, HistoryEntry } from "./modalState";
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

  /**
   * Saves a page's text as one undo step. `how`: "typed" for text typed in its
   * editor (which undoes it itself), "placed" for a change to its rows made
   * outside the text (the editor's undo key takes it back while it is newer).
   */
  async function handleQuickBodyChange(node: TrackrNode, nextBody: string, how?: BodyChangeHow) {
    const ws = workspace();
    if (!ws || nextBody === node.body_md) return;
    const prevBody = node.body_md;
    const askedAt = Date.now();
    const updated = await saveBody(ws.id, node.id, nextBody);
    if (!updated) return;
    pushHistory({
      label: `Edit "${node.title}"`,
      at: askedAt,
      ...(how === "typed" ? { typed: node.id } : how === "placed" ? { pages: [node.id] } : {}),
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
   * Takes blocks deleted for good (a tile left stale by a move) out of their
   * pages' text, so no row names a block that is gone (a row left with no
   * block is its text again). Blocks that go to Trash leave their places on
   * the server instead (core/trash.dyn), which puts them back on undo.
   */
  function unplaceBlocks(blocks: readonly { id: number; container_id: number }[]) {
    const ws = workspace();
    if (!ws) return;
    const byPage = new Map<number, number[]>();
    for (const b of blocks) byPage.set(b.container_id, [...(byPage.get(b.container_id) ?? []), b.id]);
    for (const [nodeId, ids] of byPage) {
      const before = bodyOf(nodeId);
      if (before === undefined) continue;
      const after = ids.reduce((body, id) => removeBlockFromBody(body, id), before);
      if (after !== before) void saveBody(ws.id, nodeId, after);
    }
  }

  /**
   * Resolves once none of these pages has text queued, in flight or waiting to
   * retry (at most `maxMs`), so a change the server makes to their text starts
   * from what the user typed.
   */
  async function bodiesSettled(nodeIds: Iterable<number>, maxMs = 4000): Promise<void> {
    const ws = workspace();
    if (!ws) return;
    const waits = Array.from(new Set(nodeIds), (id) => bodySaves.settled(`${ws.id}:${id}`));
    if (waits.length === 0) return;
    await Promise.race([Promise.all(waits), new Promise((r) => setTimeout(r, maxMs))]);
  }

  /** Whether a page's text has a save queued, in flight or waiting to retry. */
  function isBodyDirty(nodeId: number): boolean {
    const ws = workspace();
    return !!ws && bodySaves.isDirty(`${ws.id}:${nodeId}`);
  }

  return {
    bodySaves, saveBody, finishUploadInNode, handleQuickBodyChange, unplaceBlocks, bodiesSettled, isBodyDirty, bodyOf,
  };
}
