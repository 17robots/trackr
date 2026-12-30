// Saving page text: one save queue per page that keeps unsaved text and
// retries, uploads that finish after their page closed, and body edits with undo.

import type { Accessor, Setter } from "solid-js";
import { HttpError, isAuthError, type TrackrClient, type TrackrNode, type Workspace } from "../api";
import { swapUploadPlaceholder } from "../markdownLeaf";
import { VIEW_ONLY_MESSAGE } from "./access";
import { createBodySaveQueue, type BodySaveQueue } from "./bodySaveQueue";
import {
  clearOfflineBodyEdit,
  isNetworkLikeError,
  isPermanentClientRejectError,
  queueOfflineBodyEdit,
} from "./offlineEdits";
import type { BodyChangeHow, HistoryEntry } from "./modalState";
import type { NodesUpdate } from "./workspaceHelpers";
import { resolveNodeId, waitForRealNodeId } from "./optimisticNodes";
import { setNodeBodyEntry } from "./nodeBodyStore";
import { patchVaultSnapshotNodes } from "./vaultSnapshotCache";

export interface PageBodyDeps {
  setNodes: (next: NodesUpdate) => void;
  nodesById: Accessor<Map<number, TrackrNode>>;
  setGlobalError: Setter<string>;
  globalError: Accessor<string>;
  workspace: Accessor<Workspace | null>;
  client: () => TrackrClient;
  pushHistory: (entry: HistoryEntry) => void;
}

function normBaseUrl(url: string): string {
  return (url || "").replace(/\/+$/, "");
}

export function bodySaveKey(baseUrl: string, wsId: number, nodeId: number): string {
  return `${normBaseUrl(baseUrl)}|${wsId}|${nodeId}`;
}

function parseBodySaveKey(key: string): { baseUrl: string; wsId: number; nodeId: number } {
  const parts = key.split("|");
  if (parts.length >= 3) {
    const nodeId = Number(parts.pop());
    const wsId = Number(parts.pop());
    return { baseUrl: parts.join("|"), wsId, nodeId };
  }
  const [wsId, nodeId] = key.split(":").map(Number);
  return { baseUrl: "", wsId, nodeId };
}

function shouldPersistFailedSave(err: unknown): boolean {
  if (isNetworkLikeError(err)) return true;
  if (err instanceof Error && err.message === VIEW_ONLY_MESSAGE) return false;
  if (isPermanentClientRejectError(err)) return false;
  if (isAuthError(err)) return true;
  const status =
    err instanceof HttpError
      ? err.status
      : err && typeof err === "object" && "status" in err && typeof (err as { status?: unknown }).status === "number"
        ? (err as { status: number }).status
        : null;
  if (status !== null) {
    return status === 408 || status === 429 || status >= 500;
  }
  return true;
}

const activeBodySaveQueues = new Set<BodySaveQueue<TrackrNode>>();

export function isBodyDirtyFor(baseUrl: string, wsId: number, nodeId: number): boolean {
  const key = bodySaveKey(baseUrl, wsId, nodeId);
  for (const q of activeBodySaveQueues) {
    if (q.isDirty(key)) return true;
  }
  return false;
}

export function latestDirtyBodyFor(baseUrl: string, wsId: number, nodeId: number): string | undefined {
  const key = bodySaveKey(baseUrl, wsId, nodeId);
  for (const q of activeBodySaveQueues) {
    const body = q.latestBody(key);
    if (body !== undefined) return body;
  }
  return undefined;
}

export function hasDirtyBodiesFor(baseUrl: string, wsId: number): boolean {
  const prefix = `${normBaseUrl(baseUrl)}|${wsId}|`;
  for (const q of activeBodySaveQueues) {
    for (const entry of q.dirtyEntries()) {
      if (entry.key.startsWith(prefix)) return true;
    }
  }
  return false;
}

export function createPageBodyActions(deps: PageBodyDeps) {
  const {
    setNodes, nodesById, setGlobalError, globalError, workspace, client, pushHistory,
  } = deps;

  const isSameVaultWorkspace = (baseUrl: string, wsId: number) =>
    normBaseUrl(client().baseUrl) === baseUrl && workspace()?.id === wsId;

  // Capture the server-known body before optimistic `setNodes` overwrites it,
  // so offline 3-way merge always diffs against the true base rather than `ours`.
  const baseBodyByKey = new Map<string, string>();

  // Page body saves go through one queue per (vault, workspace, node): a failed save keeps
  // the typed text and retries against the captured TrackrClient, and a late reply can never
  // overwrite a different vault/workspace or newer text.
  const bodySaves = createBodySaveQueue<TrackrNode>({
    // Only the body was saved: take its fields in O(1) via nodeBodyStore so a reply never
    // clones rawNodes/nodesById or undoes a rename in flight.
    onSaved: (key, updated) => {
      const { baseUrl, wsId, nodeId } = parseBodySaveKey(key);
      baseBodyByKey.delete(key);
      clearOfflineBodyEdit(baseUrl, wsId, nodeId);
      if (!isSameVaultWorkspace(baseUrl, wsId)) return;
      const existing = nodesById().get(updated.id);
      if (existing) {
        setNodeBodyEntry(updated.id, updated.body_md, false, updated.updated_at, existing);
        void patchVaultSnapshotNodes(baseUrl, undefined, wsId, [existing], []);
      } else {
        setNodes((prev) =>
          prev.map((n) =>
            n.id === updated.id ? { ...n, body_md: updated.body_md, updated_at: updated.updated_at } : n,
          ),
        );
        void patchVaultSnapshotNodes(baseUrl, undefined, wsId, [updated], []);
      }
    },
    onError: (key, err, attempt) => {
      const { baseUrl, wsId, nodeId } = parseBodySaveKey(key);
      const sameTarget = isSameVaultWorkspace(baseUrl, wsId);
      if (shouldPersistFailedSave(err)) {
        const latest = bodySaves.latestBody(key);
        if (latest !== undefined) {
          const baseNode = sameTarget ? nodesById().get(nodeId) : undefined;
          queueOfflineBodyEdit(
            baseUrl,
            wsId,
            nodeId,
            latest,
            baseNode?.updated_at,
            baseBodyByKey.get(key) ?? baseNode?.body_md,
          );
        }
      }
      if (attempt > 1 || !sameTarget) return;
      const title = nodesById().get(nodeId)?.title ?? "page";
      const msg = err instanceof Error ? err.message : String(err);
      setGlobalError(`Couldn't save "${title}" (${msg}). Your text is kept; retrying…`);
    },
    onRecovered: () => {
      if (globalError().startsWith("Couldn't save \"")) setGlobalError("");
    },
    shouldRetry: (key) => {
      const { baseUrl, wsId, nodeId } = parseBodySaveKey(key);
      return isSameVaultWorkspace(baseUrl, wsId) && nodesById().has(nodeId);
    },
    onDrop: (key, body, err) => {
      if (!shouldPersistFailedSave(err)) return;
      const { baseUrl, wsId, nodeId } = parseBodySaveKey(key);
      const sameTarget = isSameVaultWorkspace(baseUrl, wsId);
      const baseNode = sameTarget ? nodesById().get(nodeId) : undefined;
      queueOfflineBodyEdit(
        baseUrl,
        wsId,
        nodeId,
        body,
        baseNode?.updated_at,
        baseBodyByKey.get(key) ?? baseNode?.body_md,
      );
    },
  });
  activeBodySaveQueues.add(bodySaves);

  function saveBody(wsId: number, nodeId: number, body: string) {
    const c = client();
    const baseUrl = normBaseUrl(c.baseUrl);
    const resolvedId = resolveNodeId(nodeId);
    const key = bodySaveKey(baseUrl, wsId, resolvedId);
    if (isSameVaultWorkspace(baseUrl, wsId)) {
      const target = nodesById().get(nodeId) ?? nodesById().get(resolvedId);
      if (!baseBodyByKey.has(key)) {
        const orig = target?.body_md;
        if (orig !== undefined) baseBodyByKey.set(key, orig);
      }
      if (target) {
        setNodeBodyEntry(target.id, body, false, undefined, target);
        if (resolvedId !== target.id) {
          const alt = nodesById().get(resolvedId);
          if (alt) setNodeBodyEntry(alt.id, body, false, undefined, alt);
        }
      } else {
        setNodes((prev) =>
          prev.map((n) => (n.id === nodeId || n.id === resolvedId ? { ...n, body_md: body } : n)),
        );
      }
    }
    return bodySaves.save(key, body, async (b) => {
      const targetId = resolvedId > 0 ? resolvedId : await waitForRealNodeId(nodeId);
      if (targetId === null) {
        // Optimistic create didn't resolve to a server ID (e.g., offline-only draft); keep local copy.
        const local = nodesById().get(nodeId) ?? nodesById().get(resolvedId);
        if (local) return { ...local, body_md: b };
        throw new Error("Page has not been saved to the server yet");
      }
      return c.updateNode(wsId, targetId, { body_md: b });
    });
  }

  // An upload that ends after its page closed or changed: swap the placeholder in that
  // page's newest text (unsaved text first, else the server copy) and save it.
  async function finishUploadInNode(nodeId: number, placeholder: string, replacement: string) {
    const ws = workspace();
    if (!ws) return;
    const c = client();
    const baseUrl = normBaseUrl(c.baseUrl);
    const key = bodySaveKey(baseUrl, ws.id, nodeId);
    let current = bodySaves.latestBody(key);
    if (current === undefined) {
      try {
        current = (await c.getNode(ws.id, nodeId)).body_md;
      } catch {
        current = isSameVaultWorkspace(baseUrl, ws.id) ? nodesById().get(nodeId)?.body_md : undefined;
      }
      // Text typed while the page was being fetched wins over the server copy.
      current = bodySaves.latestBody(key) ?? current;
    }
    if (current === undefined || !isSameVaultWorkspace(baseUrl, ws.id)) return;
    const next = swapUploadPlaceholder(current, placeholder, replacement);
    if (next !== current) await saveBody(ws.id, nodeId, next);
  }

  /**
   * Saves a page's text. Text "typed" in an editor or a diagram is saved
   * only: those push their own undo steps (undoHost.ts). Any other change
   * (its rows moved outside the text, say) is one undo step of its own.
   */
  async function handleQuickBodyChange(node: TrackrNode, nextBody: string, how?: BodyChangeHow) {
    const ws = workspace();
    const prevBody = node.body_md;
    if (!ws || nextBody === prevBody) return;
    const askedAt = Date.now();
    const updated = await saveBody(ws.id, node.id, nextBody);
    if (!updated || how === "typed") return;
    pushHistory({
      label: `Edit "${node.title}"`,
      at: askedAt,
      undo: () => restoreText(node.id, nextBody, prevBody),
      redo: () => restoreText(node.id, prevBody, nextBody),
    });
  }

  /**
   * Takes page `nodeId`'s text from `from` to `to` (an undo or redo): at once
   * when its text is still `from`; else the change is made on the text as it
   * is now by a three-way merge on the server, and when the text changed
   * there since, nothing changes (stale text is never put back).
   */
  async function restoreText(nodeId: number, from: string, to: string) {
    const ws = workspace();
    if (!ws) return;
    const resolvedId = resolveNodeId(nodeId);
    const c = client();
    const baseUrl = normBaseUrl(c.baseUrl);
    const now = bodyOf(resolvedId);
    if (now === to) return;
    if (now === from) {
      await saveBody(ws.id, resolvedId, to);
      return;
    }
    const realId = resolvedId > 0 ? resolvedId : await waitForRealNodeId(nodeId);
    if (realId === null) return;
    await bodiesSettled([realId]);
    if (!isSameVaultWorkspace(baseUrl, ws.id)) return;
    try {
      const merged = await c.textBack(ws.id, realId, from, to);
      if (!isSameVaultWorkspace(baseUrl, ws.id)) return;
      const existing = nodesById().get(merged.id);
      if (existing) {
        setNodeBodyEntry(merged.id, merged.body_md, false, merged.updated_at, existing);
      } else {
        setNodes((prev) => prev.map((n) => (n.id === merged.id ? { ...n, body_md: merged.body_md, updated_at: merged.updated_at } : n)));
      }
    } catch {
      const title = nodesById().get(realId)?.title ?? "the page";
      throw new Error(`Couldn't undo in "${title}": its text has changed since`);
    }
  }

  /** A page's newest text: unsaved text first, else the copy loaded. */
  function bodyOf(nodeId: number): string | undefined {
    const ws = workspace();
    const baseUrl = normBaseUrl(client().baseUrl);
    const resolvedId = resolveNodeId(nodeId);
    return (
      (ws ? bodySaves.latestBody(bodySaveKey(baseUrl, ws.id, resolvedId)) : undefined) ??
      nodesById().get(resolvedId)?.body_md ??
      nodesById().get(nodeId)?.body_md
    );
  }

  /**
   * Resolves once none of these pages has text queued, in flight or waiting to
   * retry (at most `maxMs`), so a change the server makes to their text starts
   * from what the user typed.
   */
  async function bodiesSettled(nodeIds: Iterable<number>, maxMs = 4000): Promise<void> {
    const ws = workspace();
    if (!ws) return;
    const baseUrl = normBaseUrl(client().baseUrl);
    const waits = Array.from(new Set(nodeIds), (id) => bodySaves.settled(bodySaveKey(baseUrl, ws.id, id)));
    if (waits.length === 0) return;
    await Promise.race([Promise.all(waits), new Promise((r) => setTimeout(r, maxMs))]);
  }

  /** Whether a page's text has a save queued, in flight or waiting to retry. */
  function isBodyDirty(nodeId: number): boolean {
    const ws = workspace();
    if (!ws) return false;
    return bodySaves.isDirty(bodySaveKey(client().baseUrl, ws.id, nodeId));
  }

  /**
   * Synchronously persists all dirty drafts (and an optional un-debounced active draft)
   * into `offlineEdits` — safe to call from `beforeunload`/`pagehide` where async fetch is aborted.
   */
  function persistDirtyDraftsToOffline(extra?: { wsId?: number; nodeId: number; body: string }): number {
    let persisted = 0;
    const seen = new Set<string>();
    for (const { key, body } of bodySaves.dirtyEntries()) {
      const { baseUrl, wsId, nodeId } = parseBodySaveKey(key);
      if (!baseUrl || !Number.isFinite(wsId) || !Number.isFinite(nodeId)) continue;
      const sameTarget = isSameVaultWorkspace(baseUrl, wsId);
      const baseNode = sameTarget ? nodesById().get(nodeId) : undefined;
      queueOfflineBodyEdit(
        baseUrl,
        wsId,
        nodeId,
        body,
        baseNode?.updated_at,
        baseBodyByKey.get(key) ?? baseNode?.body_md,
      );
      seen.add(key);
      persisted += 1;
    }
    if (extra) {
      const wsId = extra.wsId ?? workspace()?.id;
      const baseUrl = normBaseUrl(client().baseUrl);
      if (wsId && baseUrl) {
        const key = bodySaveKey(baseUrl, wsId, extra.nodeId);
        const sameTarget = isSameVaultWorkspace(baseUrl, wsId);
        const baseNode = sameTarget ? nodesById().get(extra.nodeId) : undefined;
        queueOfflineBodyEdit(
          baseUrl,
          wsId,
          extra.nodeId,
          extra.body,
          baseNode?.updated_at,
          baseBodyByKey.get(key) ?? baseNode?.body_md,
        );
        if (!seen.has(key)) persisted += 1;
      }
    }
    return persisted;
  }

  return {
    bodySaves,
    saveBody,
    finishUploadInNode,
    handleQuickBodyChange,
    bodiesSettled,
    isBodyDirty,
    bodyOf,
    restoreText,
    persistDirtyDraftsToOffline,
    retryFailedSaves: () => bodySaves.retryAllNow(),
  };
}
