// Saving page text: one save queue per page that keeps unsaved text and
// retries, uploads that finish after their page closed, and body edits with undo.

import type { Accessor, Setter } from "solid-js";
import type { TrackrClient, TrackrNode, Workspace } from "../api";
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

  return {
    bodySaves, saveBody, finishUploadInNode, handleQuickBodyChange,
  };
}
