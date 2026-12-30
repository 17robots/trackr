// Talking to the vault's server: the cached client, the save-status pill that
// follows its writes, and polling the event log for changes made elsewhere
// (on an offline copy, that includes what its sync took from home: a
// "sync.pulled" event), pages, blocks and the vault's settings alike. While the user types, or a page's text still has a
// save queued, the poll leaves that text alone; sync merges it at home.

import { createSignal, type Accessor, type Setter } from "solid-js";
import { TrackrClient, type PageBlock, type TrackrNode, type Workspace } from "../api";
import { reconcileBlocksById, reconcileNodesById } from "../reactive";
import { isTypingTarget } from "../shortcuts";
import type { SaveStatus } from "../TabBar";
import { applyOfflineOpsToNodes, hasOfflineOps, isNetworkLikeError } from "./offlineEdits";
import { isBodyOnlyNodeUpdate, setNodeBodyEntry } from "./nodeBodyStore";
import {
  patchVaultSnapshotDelta,
} from "./vaultSnapshotCache";

export const RECONNECT_BACKOFF_MS = [3_000, 5_000, 10_000, 15_000] as const;

/**
 * Applies bounded ±20% jitter to a reconnect backoff delay so clients recover
 * smoothly after a server blip without thundering-herding.
 */
export function jitteredBackoffMs(baseMs: number, rand: () => number = Math.random): number {
  const safeBase = Number.isFinite(baseMs) && baseMs > 0 ? baseMs : 0;
  if (safeBase === 0) return 0;
  const r = Math.max(0, Math.min(1, rand()));
  const factor = 0.8 + r * 0.4;
  return Math.round(safeBase * factor);
}

export function nextReconnectDelayMs(attempt: number, rand?: () => number): number {
  const idx = Math.max(0, Math.min(Math.floor(attempt), RECONNECT_BACKOFF_MS.length - 1));
  const base = RECONNECT_BACKOFF_MS[idx];
  return rand ? jitteredBackoffMs(base, rand) : base;
}

/** Merges delta block updates and deletions into the current blocks list without a full re-pull. */
export function mergeDeltaBlocks(
  prev: readonly PageBlock[],
  changedBlocks: readonly PageBlock[],
  deletedBlockIds: readonly number[],
): PageBlock[] {
  if (changedBlocks.length === 0 && deletedBlockIds.length === 0) return prev as PageBlock[];
  const delSet = new Set(deletedBlockIds);
  const changedById = new Map<number, PageBlock>();
  for (let i = 0; i < changedBlocks.length; i++) {
    changedById.set(changedBlocks[i].id, changedBlocks[i]);
  }
  const seen = new Set<number>();
  const next: PageBlock[] = [];
  for (let i = 0; i < prev.length; i++) {
    const existing = prev[i];
    if (delSet.has(existing.id)) continue;
    const upd = changedById.get(existing.id);
    if (upd) {
      seen.add(existing.id);
      next.push(upd);
    } else {
      next.push(existing);
    }
  }
  for (let i = 0; i < changedBlocks.length; i++) {
    const upd = changedBlocks[i];
    if (!seen.has(upd.id) && !delSet.has(upd.id)) {
      next.push(upd);
    }
  }
  return next;
}

export interface ServerSyncDeps {
  activeUrl: Accessor<string>;
  workspace: Accessor<Workspace | null>;
  connected: Accessor<boolean>;
  connecting: Accessor<boolean>;
  setRawNodes: Setter<TrackrNode[]>;
  nodesById?: Accessor<Map<number, TrackrNode>>;
  setAllBlocks: Setter<PageBlock[]>;
  /** True while a body save for `${wsId}:${nodeId}` is queued or retrying. */
  isBodyDirty: (key: string) => boolean;
  /** The open vault as the server has it now (its settings may have been pulled from elsewhere). */
  onWorkspacePulled: (ws: Workspace, askedAt: number) => void;
  /** Called after sustained network poll failures so the app can enter offline/reconnect mode. */
  onDisconnected?: () => void;
  /** Called whenever remote events advance the server event cursor (for SSE-driven run refresh). */
  onRemoteEvents?: (sseConnected: boolean) => void;
}

export function createServerSync(deps: ServerSyncDeps) {
  const { activeUrl, workspace, connected, connecting, setRawNodes, nodesById, setAllBlocks, isBodyDirty, onWorkspacePulled, onDisconnected, onRemoteEvents } = deps;

  // Quiet save-status pill state (driven by TrackrClient.onMutation + connected state)
  const [saveStatusRaw, setSaveStatusRaw] = createSignal<SaveStatus>("idle");
  const [lastSaveError, setLastSaveError] = createSignal("");
  const effectiveSaveStatus = (): SaveStatus => {
    if (!connected()) return connecting() ? "idle" : "offline";
    return saveStatusRaw();
  };
  function clearSaveError() {
    setLastSaveError("");
    if (saveStatusRaw() === "error") setSaveStatusRaw("idle");
  }

  let cachedClient = new TrackrClient(activeUrl());
  let lastSyncedEventSeq = 0;
  let eventCursorReady = false;
  let lastLocalMutationAt = 0;
  let runCatchUpDelta: (() => Promise<"ok" | "fallback">) | null = null;
  let channel: BroadcastChannel | null =
    typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("trackr-live-sync") : null;
  function ensureChannel(): BroadcastChannel | null {
    if (!channel && typeof BroadcastChannel !== "undefined") {
      channel = new BroadcastChannel("trackr-live-sync");
    }
    return channel;
  }
  function markLocalMutation() {
    lastLocalMutationAt = Date.now();
    try {
      channel?.postMessage({
        url: activeUrl().replace(/\/+$/, ""),
        wsId: workspace()?.id ?? 0,
      });
    } catch {
      // ignore closed channel
    }
  }
  async function drainEventCursor(c: TrackrClient, wsId: number, startSeq: number): Promise<number> {
    let seq = startSeq;
    for (let page = 0; page < 200; page += 1) {
      const evRes = await c.listEvents(wsId, seq, 500);
      const evs = evRes.events ?? [];
      if (evs.length === 0) break;
      const last = evs[evs.length - 1].seq;
      if (last <= seq) break;
      seq = last;
      if (evs.length < 500) break;
    }
    return seq;
  }
  function client() {
    const u = activeUrl().replace(/\/+$/, "");
    if (cachedClient.baseUrl !== u) {
      const prev = cachedClient as TrackrClient & {
        dispose?: () => void;
        revokeObjectUrls?: () => void;
      };
      try {
        if (typeof prev.dispose === "function") prev.dispose();
        else if (typeof prev.revokeObjectUrls === "function") prev.revokeObjectUrls();
      } catch {
        // ignore dispose errors
      }
      cachedClient = new TrackrClient(u);
    }
    return cachedClient;
  }

  /** Drives the save-status pill from the client's writes; returns the cleanup. */
  function trackMutations(): () => void {
    let inFlightMutations = 0;
    let savedFadeTimer: number | undefined;
    TrackrClient.onMutation = (state, errorMessage) => {
      if (state === "start") {
        lastLocalMutationAt = Date.now();
        inFlightMutations++;
        if (savedFadeTimer !== undefined) {
          window.clearTimeout(savedFadeTimer);
          savedFadeTimer = undefined;
        }
        setSaveStatusRaw("saving");
      } else if (state === "ok") {
        lastLocalMutationAt = Date.now();
        inFlightMutations = Math.max(0, inFlightMutations - 1);
        setLastSaveError("");
        if (inFlightMutations === 0) {
          setSaveStatusRaw("saved");
          savedFadeTimer = window.setTimeout(() => {
            setSaveStatusRaw("idle");
            savedFadeTimer = undefined;
          }, 2200);
        }
      } else if (state === "error") {
        inFlightMutations = Math.max(0, inFlightMutations - 1);
        setLastSaveError(errorMessage?.trim() || "Could not save changes to server");
        setSaveStatusRaw("error");
      } else if (state === "refused") {
        // A view-only vault refused it: the toast says so; nothing failed to save.
        inFlightMutations = Math.max(0, inFlightMutations - 1);
        setLastSaveError("");
        if (inFlightMutations === 0) setSaveStatusRaw("idle");
      }
    };
    return () => {
      TrackrClient.onMutation = null;
      if (savedFadeTimer !== undefined) window.clearTimeout(savedFadeTimer);
    };
  }

  /** Polls the event log with adaptive backoff so active edits sync fast while idle tabs save battery. */
  function startPolling(): () => void {
    let syncBusy = false;
    const unsupportedDeltaOrigins = new Set<string>();
    const unsupportedHeadOrigins = new Set<string>();
    let lastActivityAt = Date.now();
    let consecutiveNoops = 0;
    let consecutiveNetworkErrors = 0;
    let syncTimer: number | undefined;
    let sseRetryTimer: number | undefined;
    let focusOutPending = false;
    let sseSource: EventSource | null = null;
    let sseOriginKey = "";
    let sseConnected = false;
    let pendingPushedSeq = 0;
    const liveChannel = ensureChannel();

    const clearDeferredFocusOut = () => {
      if (!focusOutPending) return;
      focusOutPending = false;
      document.removeEventListener("focusout", onDeferredFocusOut, true);
    };

    const onDeferredFocusOut = () => {
      clearDeferredFocusOut();
      if (pendingPushedSeq > lastSyncedEventSeq) {
        scheduleSseDeferredRetry(120);
      }
    };

    const armDeferredFocusOut = () => {
      if (focusOutPending) return;
      focusOutPending = true;
      document.addEventListener("focusout", onDeferredFocusOut, true);
    };

    const noteActivity = () => {
      lastActivityAt = Date.now();
      if (consecutiveNoops > 2) consecutiveNoops = 2;
    };

    const closeSse = () => {
      clearDeferredFocusOut();
      if (sseRetryTimer !== undefined) {
        window.clearTimeout(sseRetryTimer);
        sseRetryTimer = undefined;
      }
      if (sseSource) {
        try {
          sseSource.close();
        } catch {
          // ignore close errors
        }
        sseSource = null;
      }
      sseOriginKey = "";
      sseConnected = false;
    };

    const nextPollDelay = () => {
      if (sseConnected) return 30_000;
      const idleMs = Date.now() - lastActivityAt;
      if (idleMs > 60_000) return 15_000;
      if (consecutiveNoops < 2) return 2_000;
      if (consecutiveNoops < 5) return 5_000;
      return 15_000;
    };

    const scheduleSseDeferredRetry = (delayMs = 800) => {
      if (sseRetryTimer !== undefined) return;
      sseRetryTimer = window.setTimeout(() => {
        sseRetryTimer = undefined;
        void pollExternalEvents();
      }, delayMs);
    };

    const ensureSseConnected = () => {
      if (typeof EventSource === "undefined") return;
      const ws = workspace();
      if (!ws || !connected() || connecting()) {
        closeSse();
        return;
      }
      const originUrl = activeUrl().replace(/\/+$/, "");
      if (originUrl.startsWith("relay://") || originUrl.startsWith("local://")) {
        closeSse();
        return;
      }
      const key = `${originUrl}|${ws.id}`;
      if (sseSource && sseOriginKey === key) return;
      closeSse();
      sseOriginKey = key;
      try {
        const streamUrl = `${originUrl}/api/v1/workspaces/${ws.id}/events/stream`;
        const es = new EventSource(streamUrl);
        sseSource = es;
        es.onopen = () => {
          if (sseSource !== es) return;
          sseConnected = true;
          consecutiveNetworkErrors = 0;
        };
        const onHeadEvent = (ev: MessageEvent) => {
          if (sseSource !== es) return;
          sseConnected = true;
          try {
            const parsed = JSON.parse(String(ev.data || "{}")) as { seq?: number };
            const pushed = typeof parsed.seq === "number" ? parsed.seq : 0;
            if (pushed > lastSyncedEventSeq) {
              pendingPushedSeq = Math.max(pendingPushedSeq, pushed);
              consecutiveNoops = 0;
              void pollExternalEvents();
            }
          } catch {
            // ignore malformed SSE payload
          }
        };
        es.addEventListener("ready", onHeadEvent as EventListener);
        es.addEventListener("head", onHeadEvent as EventListener);
        es.addEventListener("notify", () => {
          if (sseSource !== es) return;
          window.dispatchEvent(new CustomEvent("trackr:notify"));
        });
        es.addEventListener("run", () => {
          if (sseSource !== es) return;
          window.dispatchEvent(new CustomEvent("trackr:automation-run"));
        });
        es.onerror = () => {
          if (sseSource !== es) return;
          sseConnected = false;
        };
      } catch {
        sseConnected = false;
      }
    };

    const scheduleNext = () => {
      ensureSseConnected();
      if (syncTimer !== undefined) window.clearTimeout(syncTimer);
      syncTimer = window.setTimeout(() => {
        void pollExternalEvents().finally(() => {
          if (syncTimer !== undefined) scheduleNext();
        });
      }, nextPollDelay());
    };

    const applyDeltaNodes = (
      originUrl: string,
      wsId: number,
      changedNodes: TrackrNode[],
      deletedIds: number[],
    ) => {
      // O(1) body-only SSE delta fast path: when every changed node already exists and only
      // body_md / body_omitted / updated_at changed, update nodeBodyStore directly with zero
      // rawNodes or nodesById cloning.
      if (
        deletedIds.length === 0 &&
        changedNodes.length > 0 &&
        nodesById &&
        !hasOfflineOps(originUrl, wsId)
      ) {
        const curById = nodesById();
        let allBodyOnly = true;
        for (let i = 0; i < changedNodes.length; i++) {
          const upd = changedNodes[i];
          const existing = curById.get(upd.id);
          if (!existing || !isBodyOnlyNodeUpdate(existing, upd)) {
            allBodyOnly = false;
            break;
          }
        }
        if (allBodyOnly) {
          for (let i = 0; i < changedNodes.length; i++) {
            const upd = changedNodes[i];
            const existing = curById.get(upd.id)!;
            const dirty = isBodyDirty(`${originUrl}|${wsId}|${existing.id}`);
            const nextBody = dirty ? existing.body_md : upd.body_md;
            const nextOmitted = dirty ? false : Boolean(upd.body_omitted);
            setNodeBodyEntry(existing.id, nextBody, nextOmitted, upd.updated_at, {
              targetNode: existing,
              bumpVersion: true,
            });
          }
          return;
        }
      }

      const delSet = new Set(deletedIds);
      const changedById = new Map(changedNodes.map((n) => [n.id, n]));
      setRawNodes((prev) => {
        const seen = new Set<number>();
        const next: TrackrNode[] = [];
        for (const existing of prev) {
          if (delSet.has(existing.id)) continue;
          const upd = changedById.get(existing.id);
          if (upd) {
            seen.add(existing.id);
            next.push(
              isBodyDirty(`${originUrl}|${wsId}|${existing.id}`)
                ? { ...upd, body_md: existing.body_md }
                : upd,
            );
          } else {
            next.push(existing);
          }
        }
        for (const upd of changedNodes) {
          if (!seen.has(upd.id) && !delSet.has(upd.id)) {
            next.push(upd);
          }
        }
        return reconcileNodesById(prev, applyOfflineOpsToNodes(originUrl, wsId, next));
      });
    };

    const applyDeltaBlocks = (
      changedBlocks: PageBlock[],
      deletedBlockIds: number[],
    ) => {
      if (changedBlocks.length === 0 && deletedBlockIds.length === 0) return;
      setAllBlocks((prev) => reconcileBlocksById(prev, mergeDeltaBlocks(prev, changedBlocks, deletedBlockIds)));
    };

    const pullFullWorkspace = async (originUrl: string, wsId: number, c: TrackrClient) => {
      const askedAt = Date.now();
      const [nRes, bRes, meta] = await Promise.all([
        c.listNodes(wsId, { includeBodies: "auto" }),
        c.listAllBlocks(wsId),
        c.meta(),
      ]);
      if (activeUrl().replace(/\/+$/, "") !== originUrl || workspace()?.id !== wsId) return;
      setRawNodes((prev) => {
        // Keep bodies that still have a queued or retrying save, and preserve already-hydrated
        // bodies whose updated_at did not change when the server omits bodies on large vaults.
        const prevById = new Map(prev.map((n) => [n.id, n]));
        const fresh = nRes.nodes.map((n) => {
          const old = prevById.get(n.id);
          if (old && isBodyDirty(`${originUrl}|${wsId}|${n.id}`)) {
            return { ...n, body_md: old.body_md, body_omitted: false };
          }
          if (n.body_omitted && old && !old.body_omitted && old.updated_at === n.updated_at) {
            return { ...n, body_md: old.body_md, body_omitted: false };
          }
          return n;
        });
        return reconcileNodesById(prev, applyOfflineOpsToNodes(originUrl, wsId, fresh));
      });
      setAllBlocks((prev) => reconcileBlocksById(prev, bRes.blocks));
      const fresh = (meta.workspaces ?? []).find((w) => w.id === wsId);
      if (fresh) onWorkspacePulled(fresh, askedAt);
    };

    const pollExternalEvents = async () => {
      if (syncBusy || !eventCursorReady || document.visibilityState !== "visible") return;
      const ws = workspace();
      if (!ws || !connected() || connecting()) return;
      const typingNow = isTypingTarget(document.activeElement);
      if (Date.now() - lastLocalMutationAt < 700 || typingNow) {
        if (pendingPushedSeq > lastSyncedEventSeq) {
          if (typingNow) {
            // Wait for blur instead of spinning an 800ms timer loop while actively typing.
            armDeferredFocusOut();
          } else {
            scheduleSseDeferredRetry(800);
          }
        }
        return;
      }
      clearDeferredFocusOut();
      const originUrl = activeUrl().replace(/\/+$/, "");
      const wsId = ws.id;
      const c = client();
      const stillCurrent = () => activeUrl().replace(/\/+$/, "") === originUrl && workspace()?.id === wsId;
      syncBusy = true;
      try {
        if (!unsupportedDeltaOrigins.has(originUrl)) {
          try {
            const delta = await c.eventsDelta(wsId, lastSyncedEventSeq);
            if (!stillCurrent()) return;
            consecutiveNetworkErrors = 0;
            if (typeof delta?.seq === "number" && delta.seq > lastSyncedEventSeq) {
              lastSyncedEventSeq = delta.seq;
              consecutiveNoops = 0;
              if (delta.mode === "delta") {
                const deltaNodes = delta.nodes ?? [];
                const deltaDeleted = delta.deleted_ids ?? [];
                if (deltaNodes.length > 0 || deltaDeleted.length > 0) {
                  applyDeltaNodes(originUrl, wsId, deltaNodes, deltaDeleted);
                }
                const deltaBlocks = delta.updated_blocks ?? [];
                const deltaDeletedBlocks = delta.deleted_block_ids ?? [];
                if (deltaBlocks.length > 0 || deltaDeletedBlocks.length > 0) {
                  applyDeltaBlocks(deltaBlocks, deltaDeletedBlocks);
                }
                void patchVaultSnapshotDelta(originUrl, undefined, wsId, {
                  changedNodes: deltaNodes,
                  deletedNodeIds: deltaDeleted,
                  changedBlocks: deltaBlocks,
                  deletedBlockIds: deltaDeletedBlocks,
                  seq: delta.seq,
                });
              } else if (delta.mode === "full") {
                await pullFullWorkspace(originUrl, wsId, c);
              }
              onRemoteEvents?.(sseConnected);
            } else {
              consecutiveNoops = Math.min(consecutiveNoops + 1, 100);
            }
            return;
          } catch (err) {
            if (!stillCurrent()) return;
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes("404")) {
              unsupportedDeltaOrigins.add(originUrl);
            } else {
              throw err;
            }
          }
        }
        let latestSeq = lastSyncedEventSeq;
        if (!unsupportedHeadOrigins.has(originUrl)) {
          try {
            const head = await c.eventsHead(wsId);
            if (!stillCurrent()) return;
            latestSeq = typeof head?.seq === "number" ? head.seq : lastSyncedEventSeq;
          } catch (err) {
            if (!stillCurrent()) return;
            const msg = err instanceof Error ? err.message : String(err);
            if (msg.includes("404")) {
              unsupportedHeadOrigins.add(originUrl);
              latestSeq = await drainEventCursor(c, wsId, lastSyncedEventSeq);
              if (!stillCurrent()) return;
            } else {
              throw err;
            }
          }
        } else {
          latestSeq = await drainEventCursor(c, wsId, lastSyncedEventSeq);
          if (!stillCurrent()) return;
        }
        consecutiveNetworkErrors = 0;
        if (latestSeq > lastSyncedEventSeq) {
          lastSyncedEventSeq = latestSeq;
          consecutiveNoops = 0;
          await pullFullWorkspace(originUrl, wsId, c);
          onRemoteEvents?.(sseConnected);
        } else {
          consecutiveNoops = Math.min(consecutiveNoops + 1, 100);
        }
      } catch (err) {
        if (!stillCurrent()) return;
        if (isNetworkLikeError(err)) {
          consecutiveNetworkErrors += 1;
          if (consecutiveNetworkErrors >= 3) {
            consecutiveNetworkErrors = 0;
            onDisconnected?.();
          }
        }
      } finally {
        syncBusy = false;
        if (pendingPushedSeq > lastSyncedEventSeq && sseRetryTimer === undefined) {
          sseRetryTimer = window.setTimeout(() => {
            sseRetryTimer = undefined;
            if (pendingPushedSeq > lastSyncedEventSeq) {
              pendingPushedSeq = 0;
              void pollExternalEvents();
            }
          }, 65);
        } else if (lastSyncedEventSeq >= pendingPushedSeq) {
          pendingPushedSeq = 0;
        }
      }
    };
    scheduleNext();
    const onVisChange = () => {
      if (document.visibilityState === "visible") {
        consecutiveNoops = 0;
        noteActivity();
        void pollExternalEvents();
      }
    };
    const onFocus = () => {
      consecutiveNoops = 0;
      noteActivity();
      void pollExternalEvents();
    };
    const onOnline = () => {
      consecutiveNoops = 0;
      noteActivity();
      void pollExternalEvents();
    };
    const onBroadcast = (ev: MessageEvent) => {
      const msg = ev.data as { type?: string; vaultUid?: string; url?: string; wsId?: number } | null;
      if (!msg) return;
      const curUrl = activeUrl().replace(/\/+$/, "");
      const curWsId = workspace()?.id ?? 0;
      const matchesRelayBroadcast =
        msg.type === "relay-state-updated" &&
        (msg.url?.replace(/\/+$/, "") === curUrl ||
          (msg.vaultUid &&
            (curUrl === `relay://${msg.vaultUid}` ||
              curUrl === `local://${msg.vaultUid.replace(/^local:/, "")}`)));
      const matchesWsBroadcast = msg.url?.replace(/\/+$/, "") === curUrl && msg.wsId === curWsId;
      if (matchesRelayBroadcast || matchesWsBroadcast) {
        const c = client() as TrackrClient & { invalidateStateCache?: () => void };
        c.invalidateStateCache?.();
        consecutiveNoops = 0;
        void pollExternalEvents();
      }
    };
    runCatchUpDelta = async (): Promise<"ok" | "fallback"> => {
      const ws = workspace();
      if (!ws || !eventCursorReady) return "fallback";
      const originUrl = activeUrl().replace(/\/+$/, "");
      if (unsupportedDeltaOrigins.has(originUrl)) return "fallback";
      const wsId = ws.id;
      const c = client();
      try {
        const delta = await c.eventsDelta(wsId, lastSyncedEventSeq);
        if (activeUrl().replace(/\/+$/, "") !== originUrl || workspace()?.id !== wsId) return "ok";
        if (delta.mode === "full") return "fallback";
        if (typeof delta.seq === "number" && delta.seq > lastSyncedEventSeq) {
          lastSyncedEventSeq = delta.seq;
          if (delta.mode === "delta") {
            const deltaNodes = delta.nodes ?? [];
            const deltaDeleted = delta.deleted_ids ?? [];
            if (deltaNodes.length > 0 || deltaDeleted.length > 0) {
              applyDeltaNodes(originUrl, wsId, deltaNodes, deltaDeleted);
            }
            const deltaBlocks = delta.updated_blocks ?? [];
            const deltaDeletedBlocks = delta.deleted_block_ids ?? [];
            if (deltaBlocks.length > 0 || deltaDeletedBlocks.length > 0) {
              applyDeltaBlocks(deltaBlocks, deltaDeletedBlocks);
            }
            void patchVaultSnapshotDelta(originUrl, undefined, wsId, {
              changedNodes: deltaNodes,
              deletedNodeIds: deltaDeleted,
              changedBlocks: deltaBlocks,
              deletedBlockIds: deltaDeletedBlocks,
              seq: delta.seq,
            });
          }
        }
        return "ok";
      } catch {
        return "fallback";
      }
    };

    document.addEventListener("visibilitychange", onVisChange);
    window.addEventListener("focus", onFocus);
    window.addEventListener("pageshow", onFocus);
    window.addEventListener("online", onOnline);
    window.addEventListener("pointerdown", noteActivity, { passive: true });
    window.addEventListener("keydown", noteActivity, { passive: true });
    liveChannel?.addEventListener("message", onBroadcast);
    return () => {
      runCatchUpDelta = null;
      closeSse();
      if (syncTimer !== undefined) {
        window.clearTimeout(syncTimer);
        syncTimer = undefined;
      }
      document.removeEventListener("visibilitychange", onVisChange);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pageshow", onFocus);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("pointerdown", noteActivity);
      window.removeEventListener("keydown", noteActivity);
      liveChannel?.removeEventListener("message", onBroadcast);
      if (liveChannel) {
        try {
          liveChannel.close();
        } catch {
          // ignore close errors
        }
        if (channel === liveChannel) channel = null;
      }
    };
  }

  return {
    effectiveSaveStatus, lastSaveError, clearSaveError, client, markLocalMutation, drainEventCursor, trackMutations, startPolling,
    catchUpViaDelta: () => (runCatchUpDelta ? runCatchUpDelta() : Promise.resolve("fallback" as const)),
    getCachedClient: () => cachedClient,
    setCachedClient: (c: TrackrClient) => {
      cachedClient = c;
    },
    setEventCursorReady: (ready: boolean) => {
      eventCursorReady = ready;
    },
    setLastSyncedEventSeq: (seq: number) => {
      lastSyncedEventSeq = seq;
    },
  };
}
