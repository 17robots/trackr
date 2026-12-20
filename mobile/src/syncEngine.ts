import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { authHeaders, TrackrHttpError, trackrApi, vaultApiBase } from "./api";
import type { NewPageInput, PageBlock, PropValue, SavedServer, TrackrNode } from "./types";

const QUEUE_DIR_NAME = "trackr-sync-queue";
const QUEUE_FILE_NAME = "mutations_v1.json";

export type QueuedMutationType = "updateNode" | "createPage" | "trashNode" | "upsertBlock";

export interface QueuedMutation {
  id: string;
  ts: number;
  rev: number;
  status?: "pending" | "conflict";
  type: QueuedMutationType;
  serverId: string;
  vault: string;
  wsId: number;
  nodeId?: number;
  baseUpdatedAt?: string;
  payload: Record<string, unknown>;
}

export interface SyncConflict {
  nodeId: number;
  title: string;
  localBody: string;
  remoteBody: string;
  remoteUpdatedAt: string;
  mutationId?: string;
  conflictFields?: string[];
  localPatch?: Record<string, unknown>;
  remoteNode?: TrackrNode;
}

export interface EventRecord {
  seq: number;
  workspace_id: number;
  event_type: string;
  node_id: number | null;
  actor: string;
  payload_json: string;
  created_at: string;
}

export interface EventsDeltaResponse {
  seq: number;
  mode: "noop" | "delta" | "full";
  nodes?: TrackrNode[];
  deleted_ids?: number[];
}

export interface FlushQueueResult {
  synced: number;
  conflicts: number;
  remaining: number;
  failed: boolean;
}

function queueDir(): Directory {
  return new Directory(Paths.cache, QUEUE_DIR_NAME);
}

function legacyQueueDir(): Directory {
  return new Directory(Paths.document, QUEUE_DIR_NAME);
}

function queueFile(): File {
  const dir = queueDir();
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return new File(dir, QUEUE_FILE_NAME);
}

// In-memory cache + promise-chain mutex for serialized queue mutations (MOB-BUG-02 & MOB-PERF-04)
let queueMemoryCache: QueuedMutation[] | null = null;
let queueLockChain: Promise<unknown> = Promise.resolve();

function withQueueLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = queueLockChain.then(fn, fn);
  queueLockChain = next.catch(() => {});
  return next;
}

function writeQueueSync(items: QueuedMutation[]): void {
  queueMemoryCache = items;
  const json = JSON.stringify(items);
  const dir = queueDir();
  if (!dir.exists) {
    try {
      dir.create({ intermediates: true, idempotent: true });
    } catch {
      // ignore
    }
  }
  const target = new File(dir, QUEUE_FILE_NAME);
  const tmp = new File(
    dir,
    `${QUEUE_FILE_NAME}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`,
  );
  try {
    tmp.writeSync(json);
    tmp.moveSync(target, { overwrite: true });
    return;
  } catch {
    try {
      if (tmp.exists) tmp.delete();
    } catch {
      // ignore temp cleanup failure
    }
  }
  try {
    target.writeSync(json);
  } catch {
    try {
      void target.write(json);
    } catch {
      // Non-fatal: avoid crashing if storage is temporarily unavailable
    }
  }
}

function generateMutationId(): string {
  const rand = Math.random().toString(36).slice(2, 9);
  return `mut_${Date.now()}_${rand}`;
}

function normalizeVault(vault: string | undefined): string {
  return (vault || "").trim();
}

function parseRawQueue(raw: string): QueuedMutation[] {
  if (!raw) return [];
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter(
      (item): item is QueuedMutation =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as QueuedMutation).id === "string" &&
        typeof (item as QueuedMutation).type === "string" &&
        typeof (item as QueuedMutation).serverId === "string" &&
        typeof (item as QueuedMutation).wsId === "number",
    )
    .map((item) => ({
      ...item,
      rev: typeof item.rev === "number" && Number.isFinite(item.rev) ? item.rev : 1,
      status: item.status === "conflict" ? "conflict" : "pending",
    }));
}

async function readQueueUnlocked(): Promise<QueuedMutation[]> {
  if (queueMemoryCache !== null) {
    return queueMemoryCache.map((m) => ({
      ...m,
      payload: { ...m.payload },
    }));
  }
  try {
    const file = queueFile();
    if (file.exists) {
      const raw = await file.text();
      const items = parseRawQueue(raw);
      queueMemoryCache = items;
      return items.map((m) => ({ ...m, payload: { ...m.payload } }));
    }
    // Migrate legacy Paths.document queue once and remove legacy directory
    const legacyDir = legacyQueueDir();
    const legacyFile = new File(legacyDir, QUEUE_FILE_NAME);
    if (legacyFile.exists) {
      const raw = await legacyFile.text();
      const items = parseRawQueue(raw);
      writeQueueSync(items);
      try {
        legacyFile.delete();
        legacyDir.delete();
      } catch {
        // ignore cleanup error
      }
      return items.map((m) => ({ ...m, payload: { ...m.payload } }));
    }
    queueMemoryCache = [];
    return [];
  } catch {
    queueMemoryCache = [];
    return [];
  }
}

export async function loadMutationQueue(): Promise<QueuedMutation[]> {
  return withQueueLock(async () => readQueueUnlocked());
}

export async function enqueueMutation(
  input: Omit<QueuedMutation, "id" | "ts" | "rev"> & { id?: string; ts?: number },
): Promise<QueuedMutation> {
  return withQueueLock(async () => {
    const queue = await readQueueUnlocked();
    const normalizedVault = normalizeVault(input.vault);
    const now = input.ts ?? Date.now();

    // Coalesce consecutive updateNode mutations for the same page while preserving baseUpdatedAt
    // and incrementing monotonic rev so in-flight flushes never drop newer edits.
    if (input.type === "updateNode" && input.nodeId !== undefined) {
      const existingIdx = queue.findIndex(
        (m) =>
          m.type === "updateNode" &&
          m.serverId === input.serverId &&
          normalizeVault(m.vault) === normalizedVault &&
          m.wsId === input.wsId &&
          m.nodeId === input.nodeId,
      );
      if (existingIdx >= 0) {
        const existing = queue[existingIdx];
        const existingProps =
          existing.payload.props && typeof existing.payload.props === "object"
            ? (existing.payload.props as Record<string, unknown>)
            : undefined;
        const incomingProps =
          input.payload.props && typeof input.payload.props === "object"
            ? (input.payload.props as Record<string, unknown>)
            : undefined;
        const mergedPayload: Record<string, unknown> = {
          ...existing.payload,
          ...input.payload,
        };
        if (existingProps || incomingProps) {
          mergedPayload.props = { ...(existingProps ?? {}), ...(incomingProps ?? {}) };
        }
        const updated: QueuedMutation = {
          ...existing,
          ts: now,
          rev: (existing.rev ?? 1) + 1,
          status: "pending",
          baseUpdatedAt: existing.baseUpdatedAt || input.baseUpdatedAt,
          payload: mergedPayload,
        };
        queue[existingIdx] = updated;
        writeQueueSync(queue);
        return updated;
      }
    }

    // Coalesce consecutive upsertBlock mutations for the same block so rapid auto-save view edits
    // collapse into one latest block payload while incrementing monotonic rev.
    if (input.type === "upsertBlock" && typeof input.payload.id === "number" && input.payload.id > 0) {
      const targetBlockId = input.payload.id;
      const existingIdx = queue.findIndex(
        (m) =>
          m.type === "upsertBlock" &&
          m.serverId === input.serverId &&
          normalizeVault(m.vault) === normalizedVault &&
          m.wsId === input.wsId &&
          m.payload.id === targetBlockId,
      );
      if (existingIdx >= 0) {
        const existing = queue[existingIdx];
        const updated: QueuedMutation = {
          ...existing,
          ts: now,
          rev: (existing.rev ?? 1) + 1,
          status: "pending",
          payload: { ...existing.payload, ...input.payload },
        };
        queue[existingIdx] = updated;
        writeQueueSync(queue);
        return updated;
      }
    }

    const record: QueuedMutation = {
      id: input.id ?? generateMutationId(),
      ts: now,
      rev: 1,
      status: "pending",
      type: input.type,
      serverId: input.serverId,
      vault: normalizedVault,
      wsId: input.wsId,
      nodeId: input.nodeId,
      baseUpdatedAt: input.baseUpdatedAt,
      payload: input.payload,
    };
    queue.push(record);
    writeQueueSync(queue);
    return record;
  });
}

export async function removeMutation(id: string, expectedRev?: number, newBaseUpdatedAt?: string): Promise<QueuedMutation[]> {
  return withQueueLock(async () => {
    const queue = await readQueueUnlocked();
    const idx = queue.findIndex((m) => m.id === id);
    if (idx < 0) return queue;
    const current = queue[idx];
    if (expectedRev !== undefined && current.rev !== expectedRev) {
      // A newer edit coalesced into this entry while the previous flush was in flight!
      // Keep the mutation queued and advance its baseUpdatedAt so it flushes cleanly next tick.
      if (newBaseUpdatedAt) {
        queue[idx] = { ...current, baseUpdatedAt: newBaseUpdatedAt };
        writeQueueSync(queue);
      }
      return queue;
    }
    const next = queue.filter((m) => m.id !== id);
    writeQueueSync(next);
    return next;
  });
}

export async function markMutationConflict(id: string, expectedRev?: number): Promise<void> {
  await withQueueLock(async () => {
    const queue = await readQueueUnlocked();
    const idx = queue.findIndex((m) => m.id === id);
    if (idx < 0) return;
    if (expectedRev !== undefined && queue[idx].rev !== expectedRev) return;
    queue[idx] = { ...queue[idx], status: "conflict" };
    writeQueueSync(queue);
  });
}

export async function requeueConflictMutations(filter: {
  serverId: string;
  vault: string;
  wsId: number;
}): Promise<number> {
  return withQueueLock(async () => {
    const queue = await readQueueUnlocked();
    const targetVault = normalizeVault(filter.vault);
    let changed = 0;
    for (let i = 0; i < queue.length; i++) {
      const m = queue[i];
      if (
        m.status === "conflict" &&
        m.serverId === filter.serverId &&
        normalizeVault(m.vault) === targetVault &&
        m.wsId === filter.wsId
      ) {
        queue[i] = { ...m, status: "pending" };
        changed += 1;
      }
    }
    if (changed > 0) writeQueueSync(queue);
    return changed;
  });
}

export async function clearMutationQueue(filter?: {
  serverId?: string;
  vault?: string;
  wsId?: number;
}): Promise<number> {
  return withQueueLock(async () => {
    const queue = await readQueueUnlocked();
    if (!filter) {
      writeQueueSync([]);
      try {
        const legacy = legacyQueueDir();
        if (legacy.exists) legacy.delete();
      } catch {
        // ignore
      }
      return queue.length;
    }
    const targetVault = filter.vault !== undefined ? normalizeVault(filter.vault) : undefined;
    const remaining = queue.filter((m) => {
      if (filter.serverId !== undefined && m.serverId !== filter.serverId) return true;
      if (targetVault !== undefined && normalizeVault(m.vault) !== targetVault) return true;
      if (filter.wsId !== undefined && m.wsId !== filter.wsId) return true;
      return false;
    });
    writeQueueSync(remaining);
    return queue.length - remaining.length;
  });
}

export function isNetworkOrTransientError(err: unknown): boolean {
  if (err instanceof TrackrHttpError) {
    return err.status === 408 || err.status === 429 || err.status >= 500;
  }
  return true;
}

function detectNodePatchConflicts(
  remoteNode: TrackrNode,
  patch: {
    title?: string;
    body_md?: string;
    view_mode?: string;
    parent_id?: number | null;
    models?: string[];
    props?: Record<string, PropValue | null>;
  },
): string[] {
  const fields: string[] = [];
  if (typeof patch.body_md === "string" && patch.body_md !== (remoteNode.body_md ?? "")) {
    fields.push("body_md");
  }
  if (typeof patch.title === "string" && patch.title !== (remoteNode.title ?? "")) {
    fields.push("title");
  }
  if (typeof patch.view_mode === "string" && patch.view_mode !== (remoteNode.view_mode ?? "")) {
    fields.push("view_mode");
  }
  if (patch.parent_id !== undefined && patch.parent_id !== remoteNode.parent_id) {
    fields.push("parent_id");
  }
  if (Array.isArray(patch.models)) {
    const a = [...patch.models].sort().join("\0");
    const b = [...(remoteNode.models ?? [])].sort().join("\0");
    if (a !== b) fields.push("models");
  }
  if (patch.props && typeof patch.props === "object") {
    const rProps = remoteNode.props ?? {};
    for (const [k, v] of Object.entries(patch.props)) {
      const rv = rProps[k];
      const localNorm = v === null || v === undefined ? "" : String(v);
      const remoteNorm = rv === undefined || rv === null ? "" : String(rv);
      if (localNorm !== remoteNorm) {
        fields.push(`prop:${k}`);
      }
    }
  }
  return fields;
}

export async function flushMutationQueue(
  server: SavedServer,
  wsId: number,
  onNodeSynced?: (node: TrackrNode) => void,
  onConflict?: (conflict: SyncConflict, mutation: QueuedMutation) => void,
  onBlockSynced?: (block: PageBlock) => void,
  onMutationDropped?: (mutation: QueuedMutation, error: TrackrHttpError) => void,
): Promise<FlushQueueResult> {
  const all = await loadMutationQueue();
  const targetVault = normalizeVault(server.activeVault);
  const matching = all
    .filter(
      (m) =>
        m.serverId === server.id &&
        normalizeVault(m.vault) === targetVault &&
        m.wsId === wsId &&
        m.status !== "conflict",
    )
    .sort((a, b) => a.ts - b.ts);

  if (matching.length === 0) {
    const remainingCount = all.filter(
      (m) =>
        m.serverId === server.id &&
        normalizeVault(m.vault) === targetVault &&
        m.wsId === wsId,
    ).length;
    return { synced: 0, conflicts: 0, remaining: remainingCount, failed: false };
  }

  let synced = 0;
  let conflicts = 0;
  let failed = false;

  for (const mut of matching) {
    const snapshotRev = mut.rev;
    try {
      if (mut.type === "updateNode") {
        const nodeId = mut.nodeId ?? Number(mut.payload.nodeId || 0);
        if (!nodeId || !Number.isFinite(nodeId)) {
          await removeMutation(mut.id, snapshotRev);
          continue;
        }

        const patch = mut.payload as {
          title?: string;
          body_md?: string;
          view_mode?: string;
          parent_id?: number | null;
          models?: string[];
          props?: Record<string, PropValue | null>;
        };

        // Conflict detection: compare remote updated_at against baseUpdatedAt before overwriting
        if (mut.baseUpdatedAt) {
          let remoteNode: TrackrNode | null = null;
          try {
            remoteNode = await trackrApi.getNode(server, wsId, nodeId);
          } catch (err) {
            if (err instanceof TrackrHttpError && err.status === 404) {
              await removeMutation(mut.id, snapshotRev);
              onMutationDropped?.(mut, err);
              continue;
            }
            throw err;
          }

          if (
            remoteNode &&
            remoteNode.updated_at &&
            remoteNode.updated_at !== mut.baseUpdatedAt
          ) {
            const conflictFields = detectNodePatchConflicts(remoteNode, patch);
            if (conflictFields.length > 0) {
              conflicts += 1;
              const hasBodyPatch = typeof patch.body_md === "string";
              const remoteBody = remoteNode.body_md ?? "";
              const localBody = hasBodyPatch ? patch.body_md! : remoteBody;
              const conflict: SyncConflict = {
                nodeId: remoteNode.id,
                title: patch.title || remoteNode.title || "Untitled",
                localBody,
                remoteBody,
                remoteUpdatedAt: remoteNode.updated_at,
                mutationId: mut.id,
                conflictFields,
                localPatch: mut.payload,
                remoteNode,
              };
              // Mark as conflict (do NOT delete until the user resolves it!)
              await markMutationConflict(mut.id, snapshotRev);
              onConflict?.(conflict, mut);
              continue;
            }
          }
        }

        const updated = await trackrApi.updateNode(server, wsId, nodeId, patch);
        await removeMutation(mut.id, snapshotRev, updated.updated_at);
        synced += 1;
        onNodeSynced?.(updated);
      } else if (mut.type === "createPage") {
        const input = mut.payload as unknown as NewPageInput;
        const made = await trackrApi.createPage(server, wsId, input);
        await removeMutation(mut.id, snapshotRev);
        synced += 1;
        onNodeSynced?.(made.node);
        for (const extra of made.pages ?? []) {
          onNodeSynced?.(extra);
        }
        for (const blk of made.blocks ?? []) {
          onBlockSynced?.(blk);
        }
      } else if (mut.type === "trashNode") {
        const nodeId = mut.nodeId ?? Number(mut.payload.nodeId || 0);
        if (nodeId > 0) {
          const step = await trackrApi.trashNode(server, wsId, nodeId);
          for (const n of step.nodes ?? []) {
            onNodeSynced?.(n);
          }
        }
        await removeMutation(mut.id, snapshotRev);
        synced += 1;
      } else if (mut.type === "upsertBlock") {
        const blockInput = mut.payload as unknown as {
          id?: number;
          container_id: number;
          kind: string;
          config_dcf: string;
        };
        const res: PageBlock & { page?: TrackrNode } = await trackrApi.upsertBlock(
          server,
          wsId,
          blockInput,
        );
        await removeMutation(mut.id, snapshotRev);
        synced += 1;
        onBlockSynced?.(res);
        if (res.page) {
          onNodeSynced?.(res.page);
        }
      } else {
        await removeMutation(mut.id, snapshotRev);
      }
    } catch (err) {
      if (err instanceof TrackrHttpError && !isNetworkOrTransientError(err)) {
        if (err.status === 401 || err.status === 403) {
          failed = true;
          break;
        }
        await removeMutation(mut.id, snapshotRev);
        onMutationDropped?.(mut, err);
        continue;
      }
      failed = true;
      break;
    }
  }

  const after = await loadMutationQueue();
  const remaining = after.filter(
    (m) =>
      m.serverId === server.id &&
      normalizeVault(m.vault) === targetVault &&
      m.wsId === wsId,
  ).length;

  return { synced, conflicts, remaining, failed };
}

async function fetchJsonWithTimeout<T>(
  url: string,
  token: string | undefined,
  timeoutMs = 12000,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: "GET",
      headers: authHeaders(token),
      signal: controller.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      let msg = text || `HTTP ${res.status}`;
      try {
        const parsed = JSON.parse(text) as { error?: string; login?: string; view_only?: boolean };
        throw new TrackrHttpError(
          parsed.error || msg,
          res.status,
          parsed.login,
          Boolean(parsed.view_only),
        );
      } catch (e) {
        if (e instanceof TrackrHttpError) throw e;
        throw new TrackrHttpError(msg, res.status);
      }
    }
    if (res.status === 204 || !text.trim()) return {} as T;
    return JSON.parse(text) as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchEventsDelta(
  server: SavedServer,
  wsId: number,
  sinceSeq: number,
): Promise<EventsDeltaResponse> {
  const seq = Math.max(0, Math.floor(sinceSeq));
  const url = `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/events/delta?since=${seq}`;
  return fetchJsonWithTimeout<EventsDeltaResponse>(url, server.token, 10000);
}

export async function fetchRecentEvents(
  server: SavedServer,
  wsId: number,
  limit = 80,
): Promise<EventRecord[]> {
  const clamped = Math.max(1, Math.min(200, Math.floor(limit)));
  const url = `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/events?order=desc&limit=${clamped}`;
  const res = await fetchJsonWithTimeout<{ events?: EventRecord[] }>(url, server.token, 12000);
  return Array.isArray(res.events) ? res.events : [];
}

export interface UseLiveDeltaSyncOptions {
  server: SavedServer | null;
  wsId: number | null;
  initialSeq?: number;
  enabled?: boolean;
  isEditing?: boolean;
  onDeltaNodes: (nodes: TrackrNode[], deletedIds: number[]) => void;
  onFullRefresh: () => void | Promise<void>;
  onNodeSynced?: (node: TrackrNode) => void;
  onBlockSynced?: (block: PageBlock) => void;
  onConflict?: (conflict: SyncConflict, mutation: QueuedMutation) => void;
  onMutationDropped?: (mutation: QueuedMutation, error: TrackrHttpError) => void;
  onOnlineChange?: (online: boolean) => void;
}

export interface UseLiveDeltaSyncState {
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  lastSeq: number;
  lastSyncedAt: number | null;
  syncNow: () => Promise<void>;
  refreshPendingCount: () => Promise<number>;
  setCursorSeq: (seq: number) => void;
}

const ACTIVE_POLL_MS = 1500;
const WARM_POLL_MS = 3000;
const IDLE_POLL_MS = 5000;
const ERROR_BACKOFF_MAX_MS = 12000;

export function useLiveDeltaSync(options: UseLiveDeltaSyncOptions): UseLiveDeltaSyncState {
  const {
    server,
    wsId,
    initialSeq = 0,
    enabled = true,
    isEditing = false,
  } = options;

  const [isOnline, setIsOnline] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [lastSeq, setLastSeq] = useState(initialSeq);
  const [lastSyncedAt, setLastSyncedAt] = useState<number | null>(null);

  const seqRef = useRef(initialSeq);
  const scopeEpochRef = useRef(0);
  const onlineRef = useRef(true);
  const appStateRef = useRef<AppStateStatus>(
    (AppState.currentState as AppStateStatus | null | undefined) ?? "active",
  );
  const noopStreakRef = useRef(0);
  const errorStreakRef = useRef(0);
  const inFlightRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const wasEditingRef = useRef(isEditing);

  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  const setCursorSeq = useCallback((seq: number) => {
    if (Number.isFinite(seq) && seq >= 0) {
      seqRef.current = seq;
      setLastSeq(seq);
    }
  }, []);

  // Always reset scopeEpoch and seqRef (even when initialSeq === 0) on server/vault/ws change (MOB-BUG-04)
  useEffect(() => {
    scopeEpochRef.current += 1;
    const safeSeq = Number.isFinite(initialSeq) && initialSeq >= 0 ? initialSeq : 0;
    seqRef.current = safeSeq;
    setLastSeq(safeSeq);
    noopStreakRef.current = 0;
    errorStreakRef.current = 0;
  }, [server?.id, server?.activeVault, wsId]);

  // Also adopt updated initialSeq within the same scope when bootstrap completes
  useEffect(() => {
    if (Number.isFinite(initialSeq) && initialSeq >= 0) {
      seqRef.current = initialSeq;
      setLastSeq(initialSeq);
      noopStreakRef.current = 0;
    }
  }, [initialSeq]);

  const refreshPendingCount = useCallback(async (): Promise<number> => {
    if (!server || !wsId) {
      if (mountedRef.current) setPendingCount(0);
      return 0;
    }
    const queue = await loadMutationQueue();
    const targetVault = normalizeVault(server.activeVault);
    const count = queue.filter(
      (m) =>
        m.serverId === server.id &&
        normalizeVault(m.vault) === targetVault &&
        m.wsId === wsId,
    ).length;
    if (mountedRef.current) setPendingCount(count);
    return count;
  }, [server?.id, server?.activeVault, wsId]);

  const updateOnline = useCallback((nextOnline: boolean) => {
    if (onlineRef.current !== nextOnline) {
      onlineRef.current = nextOnline;
      if (mountedRef.current) setIsOnline(nextOnline);
      callbacksRef.current.onOnlineChange?.(nextOnline);
    }
  }, []);

  const runTick = useCallback(async (): Promise<boolean> => {
    if (!server || !wsId || !mountedRef.current) return false;
    if (inFlightRef.current) return onlineRef.current;

    const tickEpoch = scopeEpochRef.current;
    inFlightRef.current = true;
    if (mountedRef.current) setIsSyncing(true);
    const wasOffline = !onlineRef.current;

    try {
      const delta = await fetchEventsDelta(server, wsId, seqRef.current);
      if (!mountedRef.current || tickEpoch !== scopeEpochRef.current) return true;

      errorStreakRef.current = 0;
      updateOnline(true);
      setLastSyncedAt(Date.now());

      if (typeof delta.seq === "number" && delta.seq > seqRef.current) {
        seqRef.current = delta.seq;
        setLastSeq(delta.seq);
      }

      if (delta.mode === "delta") {
        noopStreakRef.current = 0;
        const nodes = Array.isArray(delta.nodes) ? delta.nodes : [];
        const deletedIds = Array.isArray(delta.deleted_ids) ? delta.deleted_ids : [];
        if (nodes.length > 0 || deletedIds.length > 0) {
          callbacksRef.current.onDeltaNodes(nodes, deletedIds);
        }
      } else if (delta.mode === "full") {
        noopStreakRef.current = 0;
        await callbacksRef.current.onFullRefresh();
        if (!mountedRef.current || tickEpoch !== scopeEpochRef.current) return true;
      } else {
        noopStreakRef.current += 1;
      }

      // Flush offline mutation queue on reconnect or whenever pending items exist
      const pending = await refreshPendingCount();
      if (!mountedRef.current || tickEpoch !== scopeEpochRef.current) return true;
      if (pending > 0 || wasOffline) {
        const res = await flushMutationQueue(
          server,
          wsId,
          (node) => {
            if (tickEpoch === scopeEpochRef.current) {
              callbacksRef.current.onNodeSynced?.(node);
            }
          },
          (conflict, mut) => {
            if (tickEpoch === scopeEpochRef.current) {
              callbacksRef.current.onConflict?.(conflict, mut);
            }
          },
          (block) => {
            if (tickEpoch === scopeEpochRef.current) {
              callbacksRef.current.onBlockSynced?.(block);
            }
          },
          (mut, err) => {
            if (tickEpoch === scopeEpochRef.current) {
              callbacksRef.current.onMutationDropped?.(mut, err);
            }
          },
        );
        if (mountedRef.current && tickEpoch === scopeEpochRef.current) {
          setPendingCount(res.remaining);
        }
        if (res.synced > 0) {
          noopStreakRef.current = 0;
        }
      }

      return true;
    } catch (err) {
      if (!mountedRef.current || tickEpoch !== scopeEpochRef.current) return false;
      errorStreakRef.current += 1;
      if (isNetworkOrTransientError(err)) {
        updateOnline(false);
      }
      return false;
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setIsSyncing(false);
    }
  }, [server, wsId, refreshPendingCount, updateOnline]);

  const syncNow = useCallback(async () => {
    noopStreakRef.current = 0;
    await runTick();
  }, [runTick]);

  // Lifecycle cleanup
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  // Main adaptive polling loop + AppState listener
  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    void refreshPendingCount();

    const exitedEditMode = wasEditingRef.current && !isEditing;
    wasEditingRef.current = isEditing;

    if (!enabled || !server || !wsId || isEditing) {
      clearTimer();
      return;
    }

    let cancelled = false;

    const nextDelayMs = (): number => {
      if (errorStreakRef.current > 0) {
        return Math.min(
          ERROR_BACKOFF_MAX_MS,
          IDLE_POLL_MS * Math.min(3, errorStreakRef.current),
        );
      }
      if (noopStreakRef.current >= 6) return IDLE_POLL_MS;
      if (noopStreakRef.current >= 3) return WARM_POLL_MS;
      return ACTIVE_POLL_MS;
    };

    const scheduleNext = (delayOverride?: number) => {
      clearTimer();
      if (cancelled || appStateRef.current !== "active") return;
      const delay = delayOverride ?? nextDelayMs();
      timerRef.current = setTimeout(() => {
        if (cancelled || appStateRef.current !== "active") return;
        void runTick().finally(() => {
          if (!cancelled) scheduleNext();
        });
      }, delay);
    };

    if (appStateRef.current === "active") {
      if (exitedEditMode) {
        noopStreakRef.current = 0;
        void runTick().finally(() => {
          if (!cancelled) scheduleNext();
        });
      } else {
        scheduleNext(ACTIVE_POLL_MS);
      }
    }

    const sub = AppState.addEventListener("change", (nextState) => {
      const prev = appStateRef.current;
      appStateRef.current = nextState;
      if (nextState !== "active") {
        clearTimer();
      } else if (prev !== "active" && !cancelled) {
        noopStreakRef.current = 0;
        clearTimer();
        void runTick().finally(() => {
          if (!cancelled) scheduleNext();
        });
      }
    });

    return () => {
      cancelled = true;
      clearTimer();
      sub.remove();
    };
  }, [enabled, server, wsId, isEditing, runTick, refreshPendingCount]);

  return {
    isOnline,
    isSyncing,
    pendingCount,
    lastSeq,
    lastSyncedAt,
    syncNow,
    refreshPendingCount,
    setCursorSeq,
  };
}
