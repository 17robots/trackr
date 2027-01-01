import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, type AppStateStatus } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { authHeaders, TrackrHttpError, trackrApi, vaultApiBase } from "./api";
import { getOfflineAttachmentLocalUri, removeOfflineAttachmentFile } from "./cache";
import { isLocalServer, pickReachableServerUrl } from "./hosts";
import { mergePatchedProps, mergeText3 } from "./merge3";
import { resolveEffectiveNodeBody } from "./nodeBodyStore";
import {
  isTrashedNode,
  TEMPLATE_MARKER_PROPS,
  type NewPageInput,
  type PageBlock,
  type PageView,
  type PropValue,
  type SavedServer,
  type TrackrNode,
} from "./types";

const QUEUE_DIR_NAME = "trackr-sync-queue";
const QUEUE_FILE_NAME = "mutations_v1.json";
const OFFLINE_ATT_QUEUE_FILE = "attachments_v1.json";

export class QueuePersistenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QueuePersistenceError";
  }
}

export type QueuedMutationType = "updateNode" | "createPage" | "trashNode" | "upsertBlock";

export interface NodePatchPayload {
  nodeId?: number;
  title?: string;
  body_md?: string;
  view_mode?: string;
  parent_id?: number | null;
  models?: string[];
  props?: Record<string, PropValue | null>;
}

export interface UpsertBlockPayload {
  id?: number;
  container_id: number;
  kind: string;
  config_dcf: string;
}

export interface TrashNodePayload {
  nodeId?: number;
  _cancelledTempCreate?: boolean;
}

interface QueuedMutationBase {
  id: string;
  ts: number;
  rev: number;
  status?: "pending" | "conflict";
  serverId: string;
  vault: string;
  wsId: number;
  nodeId?: number;
  baseUpdatedAt?: string;
  baseBody?: string;
  baseProps?: Record<string, PropValue>;
}

export type UpdateNodeMutation = QueuedMutationBase & {
  type: "updateNode";
  payload: NodePatchPayload;
};

export type CreatePageMutation = QueuedMutationBase & {
  type: "createPage";
  payload: NewPageInput;
};

export type TrashNodeMutation = QueuedMutationBase & {
  type: "trashNode";
  payload: TrashNodePayload;
};

export type UpsertBlockMutation = QueuedMutationBase & {
  type: "upsertBlock";
  payload: UpsertBlockPayload;
};

export type QueuedMutation =
  | UpdateNodeMutation
  | CreatePageMutation
  | TrashNodeMutation
  | UpsertBlockMutation;

export type EnqueueMutationInput = (
  | Omit<UpdateNodeMutation, "id" | "ts" | "rev">
  | Omit<CreatePageMutation, "id" | "ts" | "rev">
  | Omit<TrashNodeMutation, "id" | "ts" | "rev">
  | Omit<UpsertBlockMutation, "id" | "ts" | "rev">
) & {
  id?: string;
  ts?: number;
  /** Set true when explicitly saving a user-chosen conflict resolution with updated baseUpdatedAt. */
  resolveConflict?: boolean;
};

export interface SyncConflict {
  nodeId: number;
  title: string;
  localBody: string;
  remoteBody: string;
  remoteUpdatedAt: string;
  mutationId?: string;
  conflictFields?: string[];
  localPatch?: NodePatchPayload;
  remoteNode?: TrackrNode;
}

export interface ConflictFieldDiff {
  key: string;
  label: string;
  localValue: string;
  remoteValue: string;
}

function formatConflictFieldValue(val: unknown, isLocalPatch: boolean): string {
  if (val === null) return isLocalPatch ? "(removed)" : "(unset)";
  if (val === undefined) return "(unset)";
  if (typeof val === "boolean") return val ? "true" : "false";
  if (Array.isArray(val)) return val.length > 0 ? val.map(String).join(", ") : "(none)";
  if (typeof val === "object") {
    try {
      return JSON.stringify(val);
    } catch {
      return String(val);
    }
  }
  const s = String(val);
  return s.length > 0 ? s : "(empty)";
}

export function buildConflictFieldDiffs(conflict: SyncConflict): ConflictFieldDiff[] {
  const patch: NodePatchPayload = conflict.localPatch ?? {};
  const remote = conflict.remoteNode;
  const fields = conflict.conflictFields ?? [];
  const diffs: ConflictFieldDiff[] = [];
  const seen = new Set<string>();

  const pushDiff = (key: string, label: string, localVal: unknown, remoteVal: unknown) => {
    if (seen.has(key)) return;
    seen.add(key);
    diffs.push({
      key,
      label,
      localValue: formatConflictFieldValue(localVal, true),
      remoteValue: formatConflictFieldValue(remoteVal, false),
    });
  };

  for (const field of fields) {
    if (field === "body_md") continue;
    if (field === "title") {
      pushDiff("title", "Title", patch.title, remote?.title);
    } else if (field === "models") {
      pushDiff("models", "Models", patch.models ?? [], remote?.models ?? []);
    } else if (field === "view_mode") {
      pushDiff("view_mode", "View", patch.view_mode, remote?.view_mode);
    } else if (field === "parent_id") {
      pushDiff(
        "parent_id",
        "Parent",
        patch.parent_id == null ? "Root" : `#${patch.parent_id}`,
        remote?.parent_id == null ? "Root" : `#${remote.parent_id}`,
      );
    } else if (field.startsWith("prop:")) {
      const propKey = field.slice("prop:".length);
      const localProp = patch.props ? patch.props[propKey] : undefined;
      const remoteProp = remote?.props ? remote.props[propKey] : undefined;
      pushDiff(field, `Property: ${propKey}`, localProp, remoteProp);
    }
  }

  if (fields.length === 0 && remote) {
    if (typeof patch.title === "string" && patch.title !== (remote.title ?? "")) {
      pushDiff("title", "Title", patch.title, remote.title);
    }
    if (Array.isArray(patch.models)) {
      const a = [...patch.models].sort().join("\0");
      const b = [...(remote.models ?? [])].sort().join("\0");
      if (a !== b) pushDiff("models", "Models", patch.models, remote.models ?? []);
    }
    if (patch.props && typeof patch.props === "object") {
      const rProps = remote.props ?? {};
      for (const [k, v] of Object.entries(patch.props)) {
        const rv = rProps[k];
        const ln = v === null || v === undefined ? "" : String(v);
        const rn = rv === null || rv === undefined ? "" : String(rv);
        if (ln !== rn) pushDiff(`prop:${k}`, `Property: ${k}`, v, rv);
      }
    }
  }

  return diffs;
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
  meta_sig?: string;
  nodes?: TrackrNode[];
  deleted_ids?: number[];
  updated_blocks?: PageBlock[];
  deleted_block_ids?: number[];
}

export interface DeltaSyncExtra {
  updatedBlocks: PageBlock[];
  deletedBlockIds: number[];
  seq?: number;
  metaSig?: string;
}

/**
 * Reconciles incremental `updated_blocks` and `deleted_block_ids` from `events/delta`
 * into an existing blocks array, returning the original array reference when unchanged.
 */
export function reconcileDeltaBlocks(
  existing: readonly PageBlock[],
  updatedBlocks: readonly PageBlock[],
  deletedBlockIds: readonly number[],
): PageBlock[] {
  if (updatedBlocks.length === 0 && deletedBlockIds.length === 0) {
    return existing as PageBlock[];
  }
  const delSet = new Set(deletedBlockIds);
  const updatedById = new Map<number, PageBlock>();
  for (const b of updatedBlocks) {
    if (b && typeof b.id === "number" && !delSet.has(b.id)) {
      updatedById.set(b.id, b);
    }
  }
  const seen = new Set<number>();
  const next: PageBlock[] = [];
  for (const old of existing) {
    if (delSet.has(old.id)) continue;
    const upd = updatedById.get(old.id);
    if (upd) {
      seen.add(old.id);
      next.push(upd);
    } else {
      next.push(old);
    }
  }
  for (const b of updatedById.values()) {
    if (!seen.has(b.id)) next.push(b);
  }
  return next;
}

/**
 * Evaluates whether a cold-start Delta-on-Boot response can be applied directly on top of
 * a cached snapshot without downloading a full `/bootstrap`.
 */
export function canApplyBootDelta(
  cachedSeq: number,
  cachedMetaSig: string | undefined,
  delta: EventsDeltaResponse | null | undefined,
): boolean {
  if (!delta || !Number.isFinite(cachedSeq) || cachedSeq <= 0) return false;
  if (delta.mode !== "delta" && delta.mode !== "noop") return false;
  const cleanCached = (cachedMetaSig || "").trim();
  const cleanDelta = (delta.meta_sig || "").trim();
  if (cleanCached) {
    return Boolean(cleanDelta && cleanDelta === cleanCached);
  }
  // Older servers without meta_sig: only match when delta also omits meta_sig
  return !cleanDelta;
}

/**
 * Evaluates a live `events/delta` tick response to decide whether to trigger a full refresh
 * (e.g. `mode === "full"` or `meta_sig` changed) or apply incremental node/block changes.
 */
export function evaluateLiveDelta(
  delta: EventsDeltaResponse,
  cachedMetaSig: string | undefined,
):
  | { action: "full" }
  | {
      action: "delta";
      nodes: TrackrNode[];
      deletedIds: number[];
      updatedBlocks: PageBlock[];
      deletedBlockIds: number[];
    }
  | { action: "noop" } {
  const cleanCached = (cachedMetaSig || "").trim();
  const cleanDelta = (delta.meta_sig || "").trim();
  if (delta.mode === "full" || (cleanCached && cleanDelta && cleanDelta !== cleanCached)) {
    return { action: "full" };
  }
  if (delta.mode === "delta") {
    return {
      action: "delta",
      nodes: Array.isArray(delta.nodes) ? delta.nodes : [],
      deletedIds: Array.isArray(delta.deleted_ids) ? delta.deleted_ids : [],
      updatedBlocks: Array.isArray(delta.updated_blocks) ? delta.updated_blocks : [],
      deletedBlockIds: Array.isArray(delta.deleted_block_ids) ? delta.deleted_block_ids : [],
    };
  }
  return { action: "noop" };
}

/**
 * Builds an optimistic local node for offline page creation, pre-populating `body_md`,
 * `models`, `props`, and `view_mode` from the referenced local template node when specified.
 */
export function buildOfflineOptimisticPageNode(
  wsId: number,
  tempId: number,
  input: NewPageInput,
  allNodes: readonly TrackrNode[],
  nowIso = new Date().toISOString(),
): TrackrNode {
  const tplNode =
    typeof input.template === "number" && input.template > 0
      ? allNodes.find((n) => n.id === input.template && !isTrashedNode(n))
      : undefined;

  const props: Record<string, PropValue> = {};
  if (tplNode) {
    const markerSet = new Set<string>(TEMPLATE_MARKER_PROPS);
    for (const [k, v] of Object.entries(tplNode.props ?? {})) {
      if (markerSet.has(k)) continue;
      if (v !== null && v !== undefined) props[k] = v;
    }
  }
  if (input.props && typeof input.props === "object") {
    for (const [k, v] of Object.entries(input.props)) {
      if (v === null || v === undefined) delete props[k];
      else props[k] = v;
    }
  }

  const models: string[] = [];
  if (tplNode?.models) {
    for (const m of tplNode.models) {
      if (!models.includes(m)) models.push(m);
    }
  }
  if (Array.isArray(input.models)) {
    for (const m of input.models) {
      if (!models.includes(m)) models.push(m);
    }
  }

  const tplBody = tplNode ? resolveEffectiveNodeBody(tplNode) : "";
  const bodyMd =
    typeof input.body_md === "string" && input.body_md.length > 0 ? input.body_md : tplBody;
  const viewMode = (input.view_mode || tplNode?.view_mode || "text") as PageView;

  return {
    id: tempId,
    workspace_id: wsId,
    parent_id: input.parent_id ?? null,
    kind: "page",
    title: (input.title || "").trim() || (tplNode?.title || "").trim() || "Untitled",
    body_md: bodyMd,
    body_omitted: false,
    view_mode: viewMode,
    models,
    props,
    updated_at: nowIso,
  };
}

export interface FlushQueueResult {
  synced: number;
  conflicts: number;
  remaining: number;
  failed: boolean;
  authExpired?: boolean;
}

function queueDir(): Directory {
  return new Directory(Paths.document, QUEUE_DIR_NAME);
}

function legacyCacheQueueDir(): Directory {
  return new Directory(Paths.cache, QUEUE_DIR_NAME);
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
let attQueueMemoryCache: QueuedOfflineAttachment[] | null = null;
let attQueueLockChain: Promise<unknown> = Promise.resolve();
let lastTempNodeIdAbs = 0;
let lastQueueWriteError: string | null = null;
const queueWriteErrorListeners = new Set<(err: string | null) => void>();

function setQueueWriteError(err: string | null): void {
  if (lastQueueWriteError === err) return;
  lastQueueWriteError = err;
  for (const listener of queueWriteErrorListeners) {
    try {
      listener(err);
    } catch {
      // ignore listener errors
    }
  }
}

export function getQueuePersistenceError(): string | null {
  return lastQueueWriteError;
}

export function subscribeQueuePersistenceError(
  listener: (err: string | null) => void,
): () => void {
  queueWriteErrorListeners.add(listener);
  return () => {
    queueWriteErrorListeners.delete(listener);
  };
}

/**
 * Allocates a collision-free negative temporary node ID for offline-created pages.
 */
export function allocateTempNodeId(): number {
  const nextAbs = Math.max(Date.now(), lastTempNodeIdAbs + 1);
  lastTempNodeIdAbs = nextAbs;
  return -nextAbs;
}

export function isTempNodeId(nodeId: number | null | undefined): boolean {
  return typeof nodeId === "number" && Number.isFinite(nodeId) && nodeId < 0;
}

/**
 * Resets in-memory queue cache and error state (primarily for unit tests).
 */
export function resetQueueCacheForTests(): void {
  queueMemoryCache = null;
  attQueueMemoryCache = null;
  lastQueueWriteError = null;
  lastTempNodeIdAbs = 0;
}

function cloneMutation(m: QueuedMutation): QueuedMutation {
  if (m.type === "updateNode") return { ...m, payload: { ...m.payload } };
  if (m.type === "createPage") return { ...m, payload: { ...m.payload } };
  if (m.type === "trashNode") return { ...m, payload: { ...m.payload } };
  return { ...m, payload: { ...m.payload } };
}

/**
 * Synchronous snapshot of the currently loaded queue cache (for race-free delta filtering).
 */
export function getCachedMutationQueueSync(): QueuedMutation[] {
  return queueMemoryCache ? queueMemoryCache.map(cloneMutation) : [];
}

function withQueueLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = queueLockChain.then(fn, fn);
  queueLockChain = next.catch(() => {});
  return next;
}

async function persistQueue(items: QueuedMutation[]): Promise<boolean> {
  const json = JSON.stringify(items);
  const dir = queueDir();
  if (!dir.exists) {
    try {
      dir.create({ intermediates: true, idempotent: true });
    } catch {
      // will surface below when write fails
    }
  }
  const target = new File(dir, QUEUE_FILE_NAME);
  const tmp = new File(
    dir,
    `${QUEUE_FILE_NAME}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`,
  );
  let lastErr: unknown = null;

  if (
    typeof (tmp as { write?: unknown }).write === "function" &&
    typeof (tmp as { move?: unknown }).move === "function"
  ) {
    try {
      await Promise.resolve(tmp.write(json));
      await Promise.resolve(tmp.move(target, { overwrite: true }));
      queueMemoryCache = items;
      setQueueWriteError(null);
      return true;
    } catch (err) {
      lastErr = err;
      try {
        if (tmp.exists) tmp.delete();
      } catch {
        // ignore temp cleanup failure
      }
    }
  }

  if (typeof (target as { write?: unknown }).write === "function") {
    try {
      await Promise.resolve(target.write(json));
      queueMemoryCache = items;
      setQueueWriteError(null);
      return true;
    } catch (err) {
      lastErr = err;
    }
  } else {
    try {
      tmp.writeSync(json);
      tmp.moveSync(target, { overwrite: true });
      queueMemoryCache = items;
      setQueueWriteError(null);
      return true;
    } catch (err) {
      lastErr = err;
      try {
        if (tmp.exists) tmp.delete();
      } catch {
        // ignore temp cleanup failure
      }
    }

    try {
      target.writeSync(json);
      queueMemoryCache = items;
      setQueueWriteError(null);
      return true;
    } catch (err) {
      lastErr = err;
    }
  }

  const errMsg =
    lastErr instanceof Error && lastErr.message
      ? lastErr.message
      : String(lastErr ?? "Disk storage unavailable");
  console.warn("[Trackr syncEngine] Failed to persist offline mutation queue:", errMsg);
  setQueueWriteError(errMsg);
  return false;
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
    return queueMemoryCache.map(cloneMutation);
  }
  try {
    const file = queueFile();
    let items: QueuedMutation[] = [];
    let hasDocFile = false;
    if (file.exists) {
      const raw = await file.text();
      items = parseRawQueue(raw);
      hasDocFile = true;
    }
    // Migrate any existing queue file from Paths.cache into Paths.document so OS cache eviction
    // never drops unsynced offline edits.
    const legacyDir = legacyCacheQueueDir();
    const legacyFile = new File(legacyDir, QUEUE_FILE_NAME);
    if (legacyFile.exists) {
      try {
        const legacyRaw = await legacyFile.text();
        const legacyItems = parseRawQueue(legacyRaw);
        if (legacyItems.length > 0) {
          const existingIds = new Set(items.map((m) => m.id));
          for (const item of legacyItems) {
            if (!existingIds.has(item.id)) {
              items.push(item);
              existingIds.add(item.id);
            }
          }
          items.sort((a, b) => a.ts - b.ts);
          await persistQueue(items);
        } else if (!hasDocFile) {
          await persistQueue([]);
        }
      } catch {
        // ignore unreadable legacy file
      }
      try {
        legacyFile.delete();
        legacyDir.delete();
      } catch {
        // ignore cleanup error
      }
    }
    queueMemoryCache = items;
    return items.map(cloneMutation);
  } catch {
    queueMemoryCache = [];
    return [];
  }
}

export async function loadMutationQueue(): Promise<QueuedMutation[]> {
  return withQueueLock(async () => readQueueUnlocked());
}

export async function enqueueMutation(
  input: EnqueueMutationInput,
): Promise<QueuedMutation> {
  return withQueueLock(async () => {
    const queue = await readQueueUnlocked();
    const normalizedVault = normalizeVault(input.vault);
    const now = input.ts ?? Date.now();

    const sameScope = (m: QueuedMutation) =>
      m.serverId === input.serverId &&
      normalizeVault(m.vault) === normalizedVault &&
      m.wsId === input.wsId;

    // Trashing a node cancels any queued updateNode mutations for that same node,
    // and if the node is an unsynced offline-created temp page, simply cancels the create + updates.
    if (input.type === "trashNode") {
      const targetNodeId =
        input.nodeId ??
        (typeof input.payload.nodeId === "number" ? input.payload.nodeId : undefined);
      if (targetNodeId !== undefined) {
        const hadTempCreate = queue.some(
          (m) => sameScope(m) && m.type === "createPage" && m.nodeId === targetNodeId,
        );
        const filtered = queue.filter((m) => {
          if (!sameScope(m)) return true;
          if (m.type === "updateNode" && m.nodeId === targetNodeId) return false;
          if (m.type === "upsertBlock" && m.payload.container_id === targetNodeId) return false;
          if (hadTempCreate && m.type === "createPage" && m.nodeId === targetNodeId) return false;
          if (hadTempCreate && m.type === "trashNode" && m.nodeId === targetNodeId) return false;
          return true;
        });

        if (hadTempCreate) {
          const ok = await persistQueue(filtered);
          if (!ok) {
            throw new QueuePersistenceError(
              `Could not update offline queue on device storage: ${lastQueueWriteError || "storage unavailable"}`,
            );
          }
          return {
            id: input.id ?? generateMutationId(),
            ts: now,
            rev: 1,
            status: "pending",
            type: "trashNode",
            serverId: input.serverId,
            vault: normalizedVault,
            wsId: input.wsId,
            nodeId: targetNodeId,
            payload: { ...input.payload, _cancelledTempCreate: true },
          };
        }

        const existingTrashIdx = filtered.findIndex(
          (m) => sameScope(m) && m.type === "trashNode" && m.nodeId === targetNodeId,
        );
        if (existingTrashIdx >= 0) {
          const existing = filtered[existingTrashIdx];
          const updated: QueuedMutation = {
            ...existing,
            ts: now,
            rev: (existing.rev ?? 1) + 1,
            status: "pending",
          };
          filtered[existingTrashIdx] = updated;
          const ok = await persistQueue(filtered);
          if (!ok) {
            throw new QueuePersistenceError(
              `Could not save offline trash to device storage: ${lastQueueWriteError || "storage unavailable"}`,
            );
          }
          return updated;
        }

        const record: QueuedMutation = {
          id: input.id ?? generateMutationId(),
          ts: now,
          rev: 1,
          status: "pending",
          type: "trashNode",
          serverId: input.serverId,
          vault: normalizedVault,
          wsId: input.wsId,
          nodeId: targetNodeId,
          baseUpdatedAt: input.baseUpdatedAt,
          payload: input.payload,
        };
        filtered.push(record);
        const ok = await persistQueue(filtered);
        if (!ok) {
          throw new QueuePersistenceError(
            `Could not save offline trash to device storage: ${lastQueueWriteError || "storage unavailable"}`,
          );
        }
        return record;
      }
    }

    // Coalesce edits to an unsynced offline-created temp node directly into its queued createPage payload.
    if (input.type === "updateNode" && input.nodeId !== undefined && input.nodeId < 0) {
      const createIdx = queue.findIndex(
        (m) => sameScope(m) && m.type === "createPage" && m.nodeId === input.nodeId,
      );
      if (createIdx >= 0) {
        const existing = queue[createIdx];
        if (existing.type === "createPage") {
          const nextPayload: NewPageInput = { ...existing.payload };
          const patch = input.payload;
          if (patch.title !== undefined) nextPayload.title = patch.title;
          if (patch.body_md !== undefined) nextPayload.body_md = patch.body_md;
          if (patch.view_mode !== undefined) nextPayload.view_mode = patch.view_mode;
          if (patch.parent_id !== undefined) nextPayload.parent_id = patch.parent_id;
          if (patch.models !== undefined) nextPayload.models = patch.models;
          if (patch.props && typeof patch.props === "object") {
            const mergedProps: Record<string, PropValue | null> = {
              ...(existing.payload.props && typeof existing.payload.props === "object"
                ? existing.payload.props
                : {}),
            };
            for (const [k, v] of Object.entries(patch.props)) {
              if (v === null) delete mergedProps[k];
              else mergedProps[k] = v;
            }
            nextPayload.props = mergedProps;
          }
          const updated: CreatePageMutation = {
            ...existing,
            ts: now,
            rev: (existing.rev ?? 1) + 1,
            status: "pending",
            payload: nextPayload,
          };
          queue[createIdx] = updated;
          const ok = await persistQueue(queue);
          if (!ok) {
            throw new QueuePersistenceError(
              `Could not save offline edit to device storage: ${lastQueueWriteError || "storage unavailable"}`,
            );
          }
          return updated;
        }
      }
    }

    // Coalesce consecutive updateNode mutations for the same page while preserving baseUpdatedAt
    // and incrementing monotonic rev so in-flight flushes never drop newer edits.
    if (input.type === "updateNode" && input.nodeId !== undefined) {
      const existingIdx = queue.findIndex(
        (m) => sameScope(m) && m.type === "updateNode" && m.nodeId === input.nodeId,
      );
      if (existingIdx >= 0) {
        const existing = queue[existingIdx];
        if (existing.type === "updateNode") {
          const isExistingConflict = existing.status === "conflict";
          const isExplicitResolution = Boolean(input.resolveConflict && input.baseUpdatedAt);

          let nextPayload: NodePatchPayload;
          if (isExistingConflict && isExplicitResolution) {
            // Explicit conflict resolution (Keep mine / Merge) replaces the conflicted patch cleanly
            nextPayload = { ...input.payload };
          } else {
            const existingProps =
              existing.payload.props && typeof existing.payload.props === "object"
                ? existing.payload.props
                : undefined;
            const incomingProps =
              input.payload.props && typeof input.payload.props === "object"
                ? input.payload.props
                : undefined;
            nextPayload = {
              ...existing.payload,
              ...input.payload,
            };
            if (existingProps || incomingProps) {
              nextPayload.props = { ...(existingProps ?? {}), ...(incomingProps ?? {}) };
            }
          }

          const updated: UpdateNodeMutation = {
            ...existing,
            ts: now,
            rev: (existing.rev ?? 1) + 1,
            // Never reset a conflicted mutation back to "pending" with a stale baseUpdatedAt;
            // only transition to "pending" when an explicit conflict resolution updates baseUpdatedAt.
            status: isExistingConflict && !isExplicitResolution ? "conflict" : "pending",
            baseUpdatedAt: isExplicitResolution
              ? input.baseUpdatedAt
              : existing.baseUpdatedAt || input.baseUpdatedAt,
            baseBody: isExplicitResolution
              ? input.baseBody
              : (existing.baseBody !== undefined ? existing.baseBody : input.baseBody),
            baseProps: isExplicitResolution
              ? (input.baseProps ? { ...input.baseProps } : undefined)
              : (existing.baseProps ?? (input.baseProps ? { ...input.baseProps } : undefined)),
            payload: nextPayload,
          };
          queue[existingIdx] = updated;
          const ok = await persistQueue(queue);
          if (!ok) {
            throw new QueuePersistenceError(
              `Could not save offline edit to device storage: ${lastQueueWriteError || "storage unavailable"}`,
            );
          }
          return updated;
        }
      }
    }

    // Coalesce consecutive upsertBlock mutations for the same block so rapid auto-save view edits
    // collapse into one latest block payload while incrementing monotonic rev.
    if (input.type === "upsertBlock" && typeof input.payload.id === "number" && input.payload.id > 0) {
      const targetBlockId = input.payload.id;
      const existingIdx = queue.findIndex(
        (m) => sameScope(m) && m.type === "upsertBlock" && m.payload.id === targetBlockId,
      );
      if (existingIdx >= 0) {
        const existing = queue[existingIdx];
        if (existing.type === "upsertBlock") {
          const updated: UpsertBlockMutation = {
            ...existing,
            ts: now,
            rev: (existing.rev ?? 1) + 1,
            status: "pending",
            payload: { ...existing.payload, ...input.payload },
          };
          queue[existingIdx] = updated;
          const ok = await persistQueue(queue);
          if (!ok) {
            throw new QueuePersistenceError(
              `Could not save offline block edit to device storage: ${lastQueueWriteError || "storage unavailable"}`,
            );
          }
          return updated;
        }
      }
    }

    const base: QueuedMutationBase = {
      id: input.id ?? generateMutationId(),
      ts: now,
      rev: 1,
      status: "pending",
      serverId: input.serverId,
      vault: normalizedVault,
      wsId: input.wsId,
      nodeId: input.nodeId,
      baseUpdatedAt: input.baseUpdatedAt,
      baseBody: input.baseBody,
      baseProps: input.baseProps ? { ...input.baseProps } : undefined,
    };
    const record: QueuedMutation =
      input.type === "updateNode"
        ? { ...base, type: "updateNode", payload: input.payload }
        : input.type === "createPage"
          ? { ...base, type: "createPage", payload: input.payload }
          : input.type === "trashNode"
            ? { ...base, type: "trashNode", payload: input.payload }
            : { ...base, type: "upsertBlock", payload: input.payload };
    queue.push(record);
    const ok = await persistQueue(queue);
    if (!ok) {
      throw new QueuePersistenceError(
        `Could not save offline change to device storage: ${lastQueueWriteError || "storage unavailable"}`,
      );
    }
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
        await persistQueue(queue);
      }
      return queue;
    }
    const next = queue.filter((m) => m.id !== id);
    await persistQueue(next);
    return next;
  });
}

export async function markMutationConflict(id: string, expectedRev?: number): Promise<boolean> {
  return withQueueLock(async () => {
    const queue = await readQueueUnlocked();
    const idx = queue.findIndex((m) => m.id === id);
    if (idx < 0) return false;
    if (expectedRev !== undefined && queue[idx].rev !== expectedRev) return false;
    queue[idx] = { ...queue[idx], status: "conflict" };
    return persistQueue(queue);
  });
}

async function findLiveMutation(id: string): Promise<QueuedMutation | null> {
  return withQueueLock(async () => {
    const queue = await readQueueUnlocked();
    return queue.find((m) => m.id === id) ?? null;
  });
}

export async function migrateMutationQueueServerId(
  oldServerId: string,
  newServerId: string,
): Promise<number> {
  if (!oldServerId || !newServerId || oldServerId === newServerId) return 0;
  return withQueueLock(async () => {
    const queue = await readQueueUnlocked();
    let migrated = 0;
    for (let i = 0; i < queue.length; i++) {
      if (queue[i].serverId === oldServerId) {
        queue[i] = { ...queue[i], serverId: newServerId };
        migrated += 1;
      }
    }
    if (migrated > 0) await persistQueue(queue);
    return migrated;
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
    if (changed > 0) await persistQueue(queue);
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
      await persistQueue([]);
      try {
        const legacy = legacyCacheQueueDir();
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
    await persistQueue(remaining);
    return queue.length - remaining.length;
  });
}

/**
 * Aggregates pending + conflicted offline mutation counts per vault for a given server.
 */
export async function getPendingCountByVault(serverId: string): Promise<Record<string, number>> {
  const queue = await loadMutationQueue();
  const counts: Record<string, number> = {};
  for (const m of queue) {
    if (m.serverId !== serverId) continue;
    const v = normalizeVault(m.vault);
    counts[v] = (counts[v] ?? 0) + 1;
  }
  return counts;
}

export async function getPendingSummaryForServer(serverId: string): Promise<{
  total: number;
  byVault: Record<string, number>;
  conflictsByVault: Record<string, number>;
}> {
  const queue = await loadMutationQueue();
  const byVault: Record<string, number> = {};
  const conflictsByVault: Record<string, number> = {};
  let total = 0;
  for (const m of queue) {
    if (m.serverId !== serverId) continue;
    const v = normalizeVault(m.vault);
    total += 1;
    byVault[v] = (byVault[v] ?? 0) + 1;
    if (m.status === "conflict") {
      conflictsByVault[v] = (conflictsByVault[v] ?? 0) + 1;
    }
  }
  return { total, byVault, conflictsByVault };
}

/**
 * Filters remote delta nodes/deletes against pending or conflicted local mutations
 * so remote pulls never clobber unsynced local edits or local trashes in memory or disk cache.
 */
export function filterDeltaForProtectedNodes(
  changedNodes: TrackrNode[],
  deletedIds: number[],
  queue: QueuedMutation[],
  scope: { serverId: string; vault: string; wsId: number },
): {
  safeChangedNodes: TrackrNode[];
  safeDeletedIds: number[];
  protectedNodeIds: Set<number>;
} {
  const targetVault = normalizeVault(scope.vault);
  const editedIds = new Set<number>();
  const trashedIds = new Set<number>();

  for (const m of queue) {
    if (
      m.serverId !== scope.serverId ||
      normalizeVault(m.vault) !== targetVault ||
      m.wsId !== scope.wsId
    ) {
      continue;
    }
    if (m.type === "updateNode" && typeof m.nodeId === "number") {
      editedIds.add(m.nodeId);
    } else if (m.type === "trashNode" && typeof m.nodeId === "number") {
      trashedIds.add(m.nodeId);
    }
  }

  const protectedNodeIds = new Set<number>([...editedIds, ...trashedIds]);
  if (protectedNodeIds.size === 0) {
    return { safeChangedNodes: changedNodes, safeDeletedIds: deletedIds, protectedNodeIds };
  }

  const safeChangedNodes = changedNodes.filter((n) => !protectedNodeIds.has(n.id));
  // Protect edited nodes from remote deletion until flushMutationQueue explicitly resolves 404/conflict
  const safeDeletedIds = deletedIds.filter((id) => !editedIds.has(id));
  return { safeChangedNodes, safeDeletedIds, protectedNodeIds };
}

/**
 * Overlays queued offline mutations (createPage, updateNode, trashNode, upsertBlock)
 * onto hydrated workspace nodes, blocks, and bodiesById.
 */
export function applyQueuedMutationsToWorkspace(
  nodes: TrackrNode[],
  blocks: PageBlock[],
  bodiesById: Record<string, string>,
  queue: QueuedMutation[],
  scope: { serverId: string; vault: string; wsId: number },
): {
  nodes: TrackrNode[];
  blocks: PageBlock[];
  bodiesById: Record<string, string>;
} {
  const targetVault = normalizeVault(scope.vault);
  const scoped = queue
    .filter(
      (m) =>
        m.serverId === scope.serverId &&
        normalizeVault(m.vault) === targetVault &&
        m.wsId === scope.wsId,
    )
    .sort((a, b) => a.ts - b.ts);

  if (scoped.length === 0) {
    return { nodes, blocks, bodiesById };
  }

  const nextBodies: Record<string, string> = { ...bodiesById };
  const nodeList: TrackrNode[] = [...nodes];
  const nodeIndexById = new Map<number, number>();
  for (let i = 0; i < nodeList.length; i++) {
    nodeIndexById.set(nodeList[i].id, i);
  }
  const nextBlocks: PageBlock[] = [...blocks];

  for (const mut of scoped) {
    if (mut.type === "createPage" && typeof mut.nodeId === "number" && mut.nodeId < 0) {
      const p = mut.payload;
      const iso = new Date(mut.ts).toISOString();
      const bodyMd = typeof p.body_md === "string" ? p.body_md : "";
      const optimistic: TrackrNode = {
        id: mut.nodeId,
        workspace_id: scope.wsId,
        parent_id: p.parent_id ?? null,
        kind: "page",
        title: (p.title || "").trim() || "Untitled",
        body_md: bodyMd,
        body_omitted: false,
        view_mode: (p.view_mode as PageView) || "document",
        models: Array.isArray(p.models) ? p.models : [],
        props: (p.props && typeof p.props === "object" ? p.props : {}) as Record<string, PropValue>,
        updated_at: iso,
      };
      const existingIdx = nodeIndexById.get(mut.nodeId);
      if (existingIdx !== undefined) {
        nodeList[existingIdx] = optimistic;
      } else {
        nodeIndexById.set(mut.nodeId, nodeList.length);
        nodeList.push(optimistic);
      }
      nextBodies[String(mut.nodeId)] = bodyMd;
    } else if (mut.type === "trashNode" && typeof mut.nodeId === "number") {
      const idx = nodeIndexById.get(mut.nodeId);
      if (idx !== undefined) {
        const cur = nodeList[idx];
        nodeList[idx] = { ...cur, props: { ...cur.props, _trashed: true } };
      }
    } else if (mut.type === "updateNode" && typeof mut.nodeId === "number") {
      const idx = nodeIndexById.get(mut.nodeId);
      if (idx === undefined) continue;
      const cur = nodeList[idx];
      const p = mut.payload;
      const nextProps = { ...cur.props };
      if (p.props) {
        for (const [k, v] of Object.entries(p.props)) {
          if (v === null) delete nextProps[k];
          else nextProps[k] = v;
        }
      }
      nodeList[idx] = {
        ...cur,
        title: p.title !== undefined ? p.title : cur.title,
        body_md: p.body_md !== undefined ? p.body_md : cur.body_md,
        view_mode: p.view_mode !== undefined ? p.view_mode : cur.view_mode,
        parent_id: p.parent_id !== undefined ? p.parent_id : cur.parent_id,
        models: p.models !== undefined ? p.models : cur.models,
        props: nextProps,
        body_omitted: p.body_md !== undefined ? false : cur.body_omitted,
      };
      if (p.body_md !== undefined) {
        nextBodies[String(cur.id)] = p.body_md;
      }
    } else if (mut.type === "upsertBlock") {
      const p = mut.payload;
      if (typeof p.container_id !== "number" || typeof p.kind !== "string") continue;
      const blkId = typeof p.id === "number" ? p.id : undefined;
      const existingIdx = blkId !== undefined ? nextBlocks.findIndex((b) => b.id === blkId) : -1;
      if (existingIdx >= 0) {
        nextBlocks[existingIdx] = {
          ...nextBlocks[existingIdx],
          container_id: p.container_id,
          kind: p.kind,
          config_dcf: typeof p.config_dcf === "string" ? p.config_dcf : nextBlocks[existingIdx].config_dcf,
        };
      } else if (blkId !== undefined) {
        nextBlocks.push({
          id: blkId,
          workspace_id: scope.wsId,
          container_id: p.container_id,
          kind: p.kind,
          config_dcf: typeof p.config_dcf === "string" ? p.config_dcf : "",
        });
      }
    }
  }

  return { nodes: nodeList, blocks: nextBlocks, bodiesById: nextBodies };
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

async function completeCreatePageAndRemapTempId(
  mutId: string,
  snapshotRev: number,
  tempId: number | undefined,
  realNode: TrackrNode,
  serverId: string,
  vault: string,
  wsId: number,
): Promise<{ hasFollowUpEdit: boolean }> {
  return withQueueLock(async () => {
    const queue = await readQueueUnlocked();
    const targetVault = normalizeVault(vault);
    const liveIdx = queue.findIndex((m) => m.id === mutId);
    const liveMut = liveIdx >= 0 ? queue[liveIdx] : null;
    const hadInFlightEdit = Boolean(liveMut && liveMut.rev !== snapshotRev);

    const next: QueuedMutation[] = [];
    for (const m of queue) {
      if (m.id === mutId) continue;
      if (
        tempId !== undefined &&
        tempId < 0 &&
        m.serverId === serverId &&
        normalizeVault(m.vault) === targetVault &&
        m.wsId === wsId
      ) {
        if (m.type === "updateNode") {
          let changed = false;
          let nextNodeId = m.nodeId;
          const nextPayload: NodePatchPayload = { ...m.payload };
          if (nextNodeId === tempId) {
            nextNodeId = realNode.id;
            changed = true;
          }
          if (nextPayload.nodeId === tempId) {
            nextPayload.nodeId = realNode.id;
            changed = true;
          }
          if (nextPayload.parent_id === tempId) {
            nextPayload.parent_id = realNode.id;
            changed = true;
          }
          next.push(changed ? { ...m, nodeId: nextNodeId, payload: nextPayload } : m);
        } else if (m.type === "createPage") {
          let changed = false;
          let nextNodeId = m.nodeId;
          const nextPayload: NewPageInput = { ...m.payload };
          if (nextNodeId === tempId) {
            nextNodeId = realNode.id;
            changed = true;
          }
          if (nextPayload.parent_id === tempId) {
            nextPayload.parent_id = realNode.id;
            changed = true;
          }
          next.push(changed ? { ...m, nodeId: nextNodeId, payload: nextPayload } : m);
        } else if (m.type === "trashNode") {
          let changed = false;
          let nextNodeId = m.nodeId;
          const nextPayload: TrashNodePayload = { ...m.payload };
          if (nextNodeId === tempId) {
            nextNodeId = realNode.id;
            changed = true;
          }
          if (nextPayload.nodeId === tempId) {
            nextPayload.nodeId = realNode.id;
            changed = true;
          }
          next.push(changed ? { ...m, nodeId: nextNodeId, payload: nextPayload } : m);
        } else if (m.type === "upsertBlock") {
          let changed = false;
          let nextNodeId = m.nodeId;
          const nextPayload: UpsertBlockPayload = { ...m.payload };
          if (nextNodeId === tempId) {
            nextNodeId = realNode.id;
            changed = true;
          }
          if (nextPayload.container_id === tempId) {
            nextPayload.container_id = realNode.id;
            changed = true;
          }
          next.push(changed ? { ...m, nodeId: nextNodeId, payload: nextPayload } : m);
        }
      } else {
        next.push(m);
      }
    }

    if (hadInFlightEdit && liveMut && liveMut.type === "createPage") {
      const p = liveMut.payload;
      const followUpPatch: NodePatchPayload = {};
      if (p.title !== undefined) followUpPatch.title = p.title;
      if (p.body_md !== undefined) followUpPatch.body_md = p.body_md;
      if (p.view_mode !== undefined) followUpPatch.view_mode = p.view_mode;
      if (p.parent_id !== undefined) followUpPatch.parent_id = p.parent_id;
      if (p.models !== undefined) followUpPatch.models = p.models;
      if (p.props !== undefined) followUpPatch.props = p.props;
      next.push({
        id: generateMutationId(),
        ts: Date.now(),
        rev: 1,
        status: "pending",
        type: "updateNode",
        serverId,
        vault: targetVault,
        wsId,
        nodeId: realNode.id,
        baseUpdatedAt: realNode.updated_at,
        payload: followUpPatch,
      });
    }

    await persistQueue(next);
    return { hasFollowUpEdit: hadInFlightEdit };
  });
}

export interface QueuedOfflineAttachment {
  attId: string;
  serverId: string;
  vault: string;
  wsId: number;
  nodeId: number;
  filename: string;
  mimeType: string;
  localUri: string;
  offlineUrl: string;
  createdAt: string;
}

function withAttQueueLock<T>(fn: () => Promise<T>): Promise<T> {
  const next = attQueueLockChain.then(fn, fn);
  attQueueLockChain = next.catch(() => {});
  return next;
}

function attQueueFile(): File {
  const dir = queueDir();
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return new File(dir, OFFLINE_ATT_QUEUE_FILE);
}

function parseRawAttQueue(raw: string): QueuedOfflineAttachment[] {
  if (!raw) return [];
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (item): item is QueuedOfflineAttachment =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as QueuedOfflineAttachment).attId === "string" &&
      typeof (item as QueuedOfflineAttachment).serverId === "string" &&
      typeof (item as QueuedOfflineAttachment).wsId === "number" &&
      typeof (item as QueuedOfflineAttachment).nodeId === "number" &&
      typeof (item as QueuedOfflineAttachment).offlineUrl === "string",
  );
}

async function readAttQueueUnlocked(): Promise<QueuedOfflineAttachment[]> {
  if (attQueueMemoryCache !== null) {
    return attQueueMemoryCache.map((item) => ({ ...item }));
  }
  try {
    const file = attQueueFile();
    if (!file.exists) {
      attQueueMemoryCache = [];
      return [];
    }
    const raw = await file.text();
    const items = parseRawAttQueue(raw);
    attQueueMemoryCache = items;
    return items.map((item) => ({ ...item }));
  } catch {
    attQueueMemoryCache = [];
    return [];
  }
}

async function persistAttQueue(items: QueuedOfflineAttachment[]): Promise<boolean> {
  const json = JSON.stringify(items);
  const dir = queueDir();
  if (!dir.exists) {
    try {
      dir.create({ intermediates: true, idempotent: true });
    } catch {
      // handled below
    }
  }
  const target = new File(dir, OFFLINE_ATT_QUEUE_FILE);
  const tmp = new File(
    dir,
    `${OFFLINE_ATT_QUEUE_FILE}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`,
  );
  if (
    typeof (tmp as { write?: unknown }).write === "function" &&
    typeof (tmp as { move?: unknown }).move === "function"
  ) {
    try {
      await Promise.resolve(tmp.write(json));
      await Promise.resolve(tmp.move(target, { overwrite: true }));
      attQueueMemoryCache = items;
      return true;
    } catch {
      try {
        if (tmp.exists) tmp.delete();
      } catch {
        // ignore
      }
    }
  }
  if (typeof (target as { write?: unknown }).write === "function") {
    try {
      await Promise.resolve(target.write(json));
      attQueueMemoryCache = items;
      return true;
    } catch {
      return false;
    }
  }
  try {
    tmp.writeSync(json);
    tmp.moveSync(target, { overwrite: true });
    attQueueMemoryCache = items;
    return true;
  } catch {
    try {
      if (tmp.exists) tmp.delete();
    } catch {
      // ignore
    }
  }
  try {
    target.writeSync(json);
    attQueueMemoryCache = items;
    return true;
  } catch {
    return false;
  }
}

export async function enqueueOfflineAttachment(
  item: Omit<QueuedOfflineAttachment, "createdAt">,
): Promise<void> {
  await withAttQueueLock(async () => {
    const list = await readAttQueueUnlocked();
    const normalizedVault = normalizeVault(item.vault);
    const record: QueuedOfflineAttachment = {
      ...item,
      vault: normalizedVault,
      mimeType: item.mimeType || "application/octet-stream",
      createdAt: new Date().toISOString(),
    };
    const idx = list.findIndex((x) => x.attId === item.attId);
    if (idx >= 0) {
      list[idx] = record;
    } else {
      list.push(record);
    }
    await persistAttQueue(list);
  });
}

export async function getOfflineAttachmentsForScope(
  serverId: string,
  vault: string,
  wsId: number,
): Promise<QueuedOfflineAttachment[]> {
  return withAttQueueLock(async () => {
    const list = await readAttQueueUnlocked();
    const targetVault = normalizeVault(vault);
    return list.filter(
      (item) =>
        item.serverId === serverId &&
        normalizeVault(item.vault) === targetVault &&
        item.wsId === wsId,
    );
  });
}

export async function migrateOfflineAttachmentsServerId(
  oldServerId: string,
  newServerId: string,
): Promise<number> {
  if (!oldServerId || !newServerId || oldServerId === newServerId) return 0;
  return withAttQueueLock(async () => {
    const list = await readAttQueueUnlocked();
    let migrated = 0;
    for (let i = 0; i < list.length; i++) {
      if (list[i].serverId === oldServerId) {
        list[i] = { ...list[i], serverId: newServerId };
        migrated += 1;
      }
    }
    if (migrated > 0) await persistAttQueue(list);
    return migrated;
  });
}

export async function clearOfflineAttachments(filter?: {
  serverId?: string;
  vault?: string;
  wsId?: number;
}): Promise<number> {
  return withAttQueueLock(async () => {
    const list = await readAttQueueUnlocked();
    if (!filter) {
      for (const item of list) removeOfflineAttachmentFile(item.attId);
      await persistAttQueue([]);
      return list.length;
    }
    const targetVault = filter.vault !== undefined ? normalizeVault(filter.vault) : undefined;
    const remaining: QueuedOfflineAttachment[] = [];
    let removed = 0;
    for (const item of list) {
      const matches =
        (filter.serverId === undefined || item.serverId === filter.serverId) &&
        (targetVault === undefined || normalizeVault(item.vault) === targetVault) &&
        (filter.wsId === undefined || item.wsId === filter.wsId);
      if (matches) {
        removeOfflineAttachmentFile(item.attId);
        removed += 1;
      } else {
        remaining.push(item);
      }
    }
    if (removed > 0) await persistAttQueue(remaining);
    return removed;
  });
}

async function remapOfflineAttachmentTempIds(
  serverId: string,
  vault: string,
  wsId: number,
  tempIdMap: Map<number, number>,
): Promise<void> {
  if (tempIdMap.size === 0) return;
  await withAttQueueLock(async () => {
    const list = await readAttQueueUnlocked();
    const targetVault = normalizeVault(vault);
    let changed = false;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (
        item.serverId === serverId &&
        normalizeVault(item.vault) === targetVault &&
        item.wsId === wsId &&
        item.nodeId < 0
      ) {
        const mapped = tempIdMap.get(item.nodeId);
        if (mapped !== undefined && mapped > 0) {
          list[i] = { ...item, nodeId: mapped };
          changed = true;
        }
      }
    }
    if (changed) await persistAttQueue(list);
  });
}

async function removeOfflineAttachmentEntry(attId: string): Promise<void> {
  await withAttQueueLock(async () => {
    const list = await readAttQueueUnlocked();
    const next = list.filter((item) => item.attId !== attId);
    if (next.length !== list.length) {
      await persistAttQueue(next);
    }
  });
}

export async function flushOfflineAttachments(
  server: SavedServer,
  wsId: number,
  tempIdMap?: Map<number, number>,
): Promise<{ uploaded: number; failed: number; updatedNodes: TrackrNode[] }> {
  const targetVault = normalizeVault(server.activeVault);
  if (tempIdMap && tempIdMap.size > 0) {
    await remapOfflineAttachmentTempIds(server.id, targetVault, wsId, tempIdMap);
  }

  const scoped = await getOfflineAttachmentsForScope(server.id, targetVault, wsId);
  if (scoped.length === 0) {
    return { uploaded: 0, failed: 0, updatedNodes: [] };
  }

  let uploaded = 0;
  let failed = 0;
  const updatedNodes: TrackrNode[] = [];

  for (const item of scoped) {
    const realNodeId =
      item.nodeId < 0 && tempIdMap?.has(item.nodeId)
        ? tempIdMap.get(item.nodeId)!
        : item.nodeId;
    if (!Number.isFinite(realNodeId) || realNodeId < 0) {
      continue;
    }

    const fileUri = getOfflineAttachmentLocalUri(item.attId) || item.localUri;
    try {
      const res = await trackrApi.uploadBlob(
        server,
        wsId,
        fileUri,
        item.filename,
        item.mimeType || "application/octet-stream",
        realNodeId,
      );
      const uploadedUrl = res?.attachment?.url;
      if (uploadedUrl && item.offlineUrl) {
        try {
          const latest = await trackrApi.getNode(server, wsId, realNodeId);
          const bodyMd = latest.body_md ?? "";
          if (bodyMd.includes(item.offlineUrl)) {
            const nextBody = bodyMd.split(item.offlineUrl).join(uploadedUrl);
            const updated = await trackrApi.updateNode(server, wsId, realNodeId, {
              body_md: nextBody,
            });
            updatedNodes.push(updated);
          }
        } catch (rewriteErr) {
          if (rewriteErr instanceof TrackrHttpError && rewriteErr.status === 404) {
            // Node was deleted after upload; still clean up staged entry below
          } else {
            throw rewriteErr;
          }
        }
      }
      removeOfflineAttachmentFile(item.attId);
      await removeOfflineAttachmentEntry(item.attId);
      uploaded += 1;
    } catch (err) {
      failed += 1;
      if (err instanceof TrackrHttpError && err.status === 404) {
        removeOfflineAttachmentFile(item.attId);
        await removeOfflineAttachmentEntry(item.attId);
        continue;
      }
      if (
        (err instanceof TrackrHttpError && err.status === 401) ||
        isNetworkOrTransientError(err)
      ) {
        break;
      }
    }
  }

  return { uploaded, failed, updatedNodes };
}

export async function flushMutationQueue(
  server: SavedServer,
  wsId: number,
  onNodeSynced?: (node: TrackrNode) => void,
  onConflict?: (conflict: SyncConflict, mutation: QueuedMutation) => void,
  onBlockSynced?: (block: PageBlock) => void,
  onMutationDropped?: (mutation: QueuedMutation, error: TrackrHttpError) => void,
  onAuthExpired?: () => void,
  onTempNodeIdMapped?: (tempId: number, realNode: TrackrNode) => void,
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

  const tempIdMap = new Map<number, number>();

  if (matching.length === 0) {
    let attUploaded = 0;
    const pendingAtts = await getOfflineAttachmentsForScope(server.id, targetVault, wsId);
    if (pendingAtts.length > 0) {
      const attRes = await flushOfflineAttachments(server, wsId, tempIdMap);
      attUploaded = attRes.uploaded;
      for (const updatedNode of attRes.updatedNodes) {
        onNodeSynced?.(updatedNode);
      }
    }
    const remainingCount = all.filter(
      (m) =>
        m.serverId === server.id &&
        normalizeVault(m.vault) === targetVault &&
        m.wsId === wsId,
    ).length;
    return {
      synced: attUploaded,
      conflicts: 0,
      remaining: remainingCount,
      failed: false,
      authExpired: false,
    };
  }

  let synced = 0;
  let conflicts = 0;
  let failed = false;
  let authExpired = false;

  for (const snapMut of matching) {
    // Re-verify live queue membership before sending each HTTP request so discarded
    // or superseded mutations (e.g. "Discard Unsynced Edits" or sign-out mid-flush) are skipped.
    const mut = await findLiveMutation(snapMut.id);
    if (
      !mut ||
      mut.status === "conflict" ||
      mut.serverId !== server.id ||
      normalizeVault(mut.vault) !== targetVault ||
      mut.wsId !== wsId
    ) {
      continue;
    }
    const mutId = mut.id;
    const snapshotRev = mut.rev;
    try {
      if (mut.type === "updateNode") {
        const nodeId = mut.nodeId ?? Number(mut.payload.nodeId || 0);
        if (!nodeId || !Number.isFinite(nodeId)) {
          await removeMutation(mut.id, snapshotRev);
          continue;
        }
        // Skip unresolved temp node edits if the createPage hasn't been mapped yet
        if (nodeId < 0) {
          continue;
        }

        // Work on a shallow clone so partial merges never strip conflicting edits from `mut.payload`.
        const workingPatch: NodePatchPayload = {
          ...mut.payload,
          ...(mut.payload.props ? { props: { ...mut.payload.props } } : {}),
        };

        // Conflict detection: compare remote updated_at against baseUpdatedAt before overwriting
        if (mut.baseUpdatedAt) {
          let remoteNode: TrackrNode | null = null;
          try {
            remoteNode = await trackrApi.getNode(server, wsId, nodeId);
          } catch (err) {
            if (err instanceof TrackrHttpError && err.status === 404) {
              const liveBeforeDrop = await findLiveMutation(mut.id);
              if (!liveBeforeDrop || liveBeforeDrop.rev !== snapshotRev) continue;
              await removeMutation(mut.id, snapshotRev);
              onMutationDropped?.(mut, err);
              continue;
            }
            throw err;
          }

          // Re-check queue entry after getNode round-trip in case it was discarded or coalesced
          const stillLive = await findLiveMutation(mut.id);
          if (!stillLive || stillLive.status === "conflict" || stillLive.rev !== snapshotRev) {
            continue;
          }

          if (
            remoteNode &&
            remoteNode.updated_at &&
            remoteNode.updated_at !== mut.baseUpdatedAt
          ) {
            let conflictFields = detectNodePatchConflicts(remoteNode, workingPatch);

            // Attempt automatic 3-way line merge for body_md and field-level merge for props
            // before surfacing a conflict to the user.
            if (conflictFields.length > 0) {
              if (
                conflictFields.includes("body_md") &&
                typeof workingPatch.body_md === "string" &&
                typeof mut.baseBody === "string"
              ) {
                const bodyMerged = mergeText3(
                  mut.baseBody,
                  workingPatch.body_md,
                  remoteNode.body_md ?? "",
                  { ours: "Mobile", theirs: "Server" },
                );
                if (bodyMerged.clean) {
                  workingPatch.body_md = bodyMerged.text;
                  conflictFields = conflictFields.filter((f) => f !== "body_md");
                }
              }

              if (workingPatch.props && mut.baseProps) {
                const { mergedPatch, conflictKeys } = mergePatchedProps(
                  mut.baseProps,
                  workingPatch.props,
                  remoteNode.props,
                );
                workingPatch.props = { ...mergedPatch };
                const conflictPropSet = new Set(conflictKeys.map((k) => `prop:${k}`));
                conflictFields = conflictFields.filter(
                  (f) => !f.startsWith("prop:") || conflictPropSet.has(f),
                );
              }
            }

            if (conflictFields.length > 0) {
              const hasBodyPatch = typeof mut.payload.body_md === "string";
              const remoteBody = remoteNode.body_md ?? "";
              const localBody = hasBodyPatch ? mut.payload.body_md! : remoteBody;
              const conflict: SyncConflict = {
                nodeId: remoteNode.id,
                title: mut.payload.title || remoteNode.title || "Untitled",
                localBody,
                remoteBody,
                remoteUpdatedAt: remoteNode.updated_at,
                mutationId: mut.id,
                conflictFields,
                localPatch: mut.payload,
                remoteNode,
              };
              // Mark as conflict (do NOT delete until the user resolves it!)
              const marked = await markMutationConflict(mut.id, snapshotRev);
              if (marked) {
                conflicts += 1;
                onConflict?.(conflict, mut);
              }
              continue;
            }
          }
        }

        const updated = await trackrApi.updateNode(server, wsId, nodeId, workingPatch);
        const afterRemove = await removeMutation(mut.id, snapshotRev, updated.updated_at);
        const wasCoalesced = afterRemove.some((m) => m.id === mut.id);
        synced += 1;
        // Only emit onNodeSynced when this flushed revision is still the latest (not superseded by a newer coalesced edit)
        if (!wasCoalesced) {
          onNodeSynced?.(updated);
        }
      } else if (mut.type === "createPage") {
        const input = mut.payload;
        // Do not attempt to create a child page whose parent is still an unmapped negative temp ID
        if (typeof input.parent_id === "number" && input.parent_id < 0) {
          continue;
        }
        const tempId = typeof mut.nodeId === "number" && mut.nodeId < 0 ? mut.nodeId : undefined;
        const made = await trackrApi.createPage(server, wsId, input);
        const { hasFollowUpEdit } = await completeCreatePageAndRemapTempId(
          mut.id,
          snapshotRev,
          tempId,
          made.node,
          server.id,
          targetVault,
          wsId,
        );
        synced += 1;
        if (tempId !== undefined) {
          tempIdMap.set(tempId, made.node.id);
          onTempNodeIdMapped?.(tempId, made.node);
        }
        if (!hasFollowUpEdit) {
          onNodeSynced?.(made.node);
        }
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
        const blockInput = mut.payload;
        if (blockInput.container_id < 0) {
          continue;
        }
        const res: PageBlock & { page?: TrackrNode } = await trackrApi.upsertBlock(
          server,
          wsId,
          blockInput,
        );
        const afterRemove = await removeMutation(mut.id, snapshotRev);
        const wasCoalesced = afterRemove.some((m) => m.id === mut.id);
        synced += 1;
        if (!wasCoalesced) {
          onBlockSynced?.(res);
          if (res.page) {
            onNodeSynced?.(res.page);
          }
        }
      } else {
        await removeMutation(mutId, snapshotRev);
      }
    } catch (err) {
      if (err instanceof TrackrHttpError && !isNetworkOrTransientError(err)) {
        if (err.status === 401) {
          failed = true;
          authExpired = true;
          onAuthExpired?.();
          break;
        }
        const liveOnErr = await findLiveMutation(mut.id);
        if (!liveOnErr || liveOnErr.rev !== snapshotRev) {
          continue;
        }
        if (err.status === 403) {
          const reason =
            err.message && err.message.trim() && err.message.trim() !== "HTTP 403"
              ? err.message
              : "Permission denied (view-only or locked)";
          const dropErr =
            reason === err.message
              ? err
              : new TrackrHttpError(reason, err.status, err.login, err.viewOnly);
          await removeMutation(mut.id, snapshotRev);
          onMutationDropped?.(mut, dropErr);
          continue;
        }
        await removeMutation(mut.id, snapshotRev);
        onMutationDropped?.(mut, err);
        continue;
      }
      failed = true;
      break;
    }
  }

  if (tempIdMap.size > 0) {
    await remapOfflineAttachmentTempIds(server.id, targetVault, wsId, tempIdMap);
  }
  if (!failed && !authExpired) {
    const pendingAtts = await getOfflineAttachmentsForScope(server.id, targetVault, wsId);
    if (pendingAtts.length > 0) {
      const attRes = await flushOfflineAttachments(server, wsId, tempIdMap);
      synced += attRes.uploaded;
      for (const updatedNode of attRes.updatedNodes) {
        onNodeSynced?.(updatedNode);
      }
    }
  }

  const after = await loadMutationQueue();
  const remaining = after.filter(
    (m) =>
      m.serverId === server.id &&
      normalizeVault(m.vault) === targetVault &&
      m.wsId === wsId,
  ).length;

  return { synced, conflicts, remaining, failed, authExpired };
}

/**
 * Flushes pending (non-conflict) offline mutations queued in OTHER vaults or workspaces
 * belonging to the same server, so edits made in Vault A sync cleanly even while viewing Vault B.
 */
export async function flushOtherVaultMutations(
  server: SavedServer,
  activeWsId: number,
  onAuthExpired?: () => void,
): Promise<{ synced: number; conflicts: number; failed: boolean; authExpired: boolean }> {
  const all = await loadMutationQueue();
  const activeVault = normalizeVault(server.activeVault);
  const scopes = new Map<string, { vault: string; wsId: number }>();

  for (const m of all) {
    if (m.serverId !== server.id || m.status === "conflict") continue;
    const v = normalizeVault(m.vault);
    if (v === activeVault && m.wsId === activeWsId) continue;
    const key = `${v}::${m.wsId}`;
    if (!scopes.has(key)) {
      scopes.set(key, { vault: v, wsId: m.wsId });
    }
  }

  let synced = 0;
  let conflicts = 0;
  let failed = false;
  let authExpired = false;

  for (const scope of scopes.values()) {
    const scopedServer: SavedServer = { ...server, activeVault: scope.vault };
    const res = await flushMutationQueue(
      scopedServer,
      scope.wsId,
      undefined,
      undefined,
      undefined,
      undefined,
      onAuthExpired,
    );
    synced += res.synced;
    conflicts += res.conflicts;
    if (res.authExpired) {
      authExpired = true;
      failed = true;
      break;
    }
    if (res.failed) {
      failed = true;
      break;
    }
  }

  return { synced, conflicts, failed, authExpired };
}

export interface SyncTickDeps {
  loadQueue?: () => Promise<QueuedMutation[]>;
  flushActive?: (server: SavedServer, wsId: number) => Promise<FlushQueueResult>;
  fetchDelta?: (server: SavedServer, wsId: number, sinceSeq: number) => Promise<EventsDeltaResponse>;
  flushOthers?: (
    server: SavedServer,
    activeWsId: number,
  ) => Promise<{ synced: number; conflicts: number; failed: boolean; authExpired: boolean }>;
}

export interface SyncTickOutcome {
  ok: boolean;
  authExpired: boolean;
  flushResult: FlushQueueResult | null;
  delta: EventsDeltaResponse | null;
  otherVaultsSynced: number;
}

/**
 * Core sync tick order:
 *   1. Flush pending local mutations in the active scope FIRST (before pulling remote deltas).
 *   2. Pull remote events delta for the active scope.
 *   3. Flush pending mutations in other vaults/workspaces for the same server.
 */
export async function executeSyncTick(
  server: SavedServer,
  wsId: number,
  sinceSeq: number,
  deps: SyncTickDeps = {},
): Promise<SyncTickOutcome> {
  const loadQueueFn = deps.loadQueue ?? loadMutationQueue;
  const flushActiveFn = deps.flushActive ?? ((srv, w) => flushMutationQueue(srv, w));
  const fetchDeltaFn = deps.fetchDelta ?? fetchEventsDelta;
  const flushOthersFn = deps.flushOthers ?? ((srv, w) => flushOtherVaultMutations(srv, w));

  const targetVault = normalizeVault(server.activeVault);
  const queueBefore = await loadQueueFn();
  const hasActiveMutationPending = queueBefore.some(
    (m) =>
      m.serverId === server.id &&
      normalizeVault(m.vault) === targetVault &&
      m.wsId === wsId &&
      m.status !== "conflict",
  );
  const hasActiveAttachmentPending =
    !hasActiveMutationPending &&
    (await getOfflineAttachmentsForScope(server.id, targetVault, wsId)).length > 0;
  const hasActivePending = hasActiveMutationPending || hasActiveAttachmentPending;

  let flushResult: FlushQueueResult | null = null;
  if (hasActivePending) {
    flushResult = await flushActiveFn(server, wsId);
    if (flushResult.authExpired) {
      return {
        ok: false,
        authExpired: true,
        flushResult,
        delta: null,
        otherVaultsSynced: 0,
      };
    }
    if (flushResult.failed) {
      return {
        ok: false,
        authExpired: false,
        flushResult,
        delta: null,
        otherVaultsSynced: 0,
      };
    }
  }

  const delta = await fetchDeltaFn(server, wsId, sinceSeq);

  let otherVaultsSynced = 0;
  const hasOtherPending = queueBefore.some(
    (m) =>
      m.serverId === server.id &&
      m.status !== "conflict" &&
      !(normalizeVault(m.vault) === targetVault && m.wsId === wsId),
  );
  if (hasOtherPending) {
    const otherRes = await flushOthersFn(server, wsId);
    otherVaultsSynced = otherRes.synced;
    if (otherRes.authExpired) {
      return {
        ok: false,
        authExpired: true,
        flushResult,
        delta,
        otherVaultsSynced,
      };
    }
  }

  return {
    ok: true,
    authExpired: false,
    flushResult,
    delta,
    otherVaultsSynced,
  };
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
  metaSig?: string;
  enabled?: boolean;
  isEditing?: boolean;
  onDeltaNodes: (nodes: TrackrNode[], deletedIds: number[], extra?: DeltaSyncExtra) => void;
  onFullRefresh: () => void | Promise<void>;
  onNodeSynced?: (node: TrackrNode) => void;
  onTempNodeIdMapped?: (tempId: number, realNode: TrackrNode) => void;
  onBlockSynced?: (block: PageBlock) => void;
  onConflict?: (conflict: SyncConflict, mutation: QueuedMutation) => void;
  onMutationDropped?: (mutation: QueuedMutation, error: TrackrHttpError) => void;
  onOnlineChange?: (online: boolean) => void;
  onAuthExpired?: () => void;
  onActiveUrlChanged?: (newUrl: string) => void;
  /** Fired immediately when an SSE `event: notify` frame arrives (`@mentions`, reminders). */
  onNotifyEvent?: () => void;
}

export interface UseLiveDeltaSyncState {
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  conflictCount: number;
  pendingByVault: Record<string, number>;
  conflictsByVault: Record<string, number>;
  totalServerPendingCount: number;
  authExpired: boolean;
  queuePersistenceError: string | null;
  lastSeq: number;
  lastSyncedAt: number | null;
  syncNow: () => Promise<void>;
  syncAllVaults: () => Promise<void>;
  refreshPendingCount: () => Promise<number>;
  setCursorSeq: (seq: number) => void;
}

const ACTIVE_POLL_MS = 1500;
const WARM_POLL_MS = 3000;
const IDLE_POLL_MS = 5000;
const SSE_HEARTBEAT_POLL_MS = 30_000;
const SSE_CHANGE_DEBOUNCE_MS = 150;
const ERROR_BACKOFF_MAX_MS = 12000;
const FAILOVER_COOLDOWN_MS = 15_000;

function shallowEqualCountMap(
  a: Record<string, number>,
  b: Record<string, number>,
): boolean {
  if (a === b) return true;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  for (let i = 0; i < aKeys.length; i += 1) {
    const k = aKeys[i];
    if (a[k] !== b[k]) return false;
  }
  return true;
}

const SSE_MAX_BUFFER_CHARS = 512 * 1024;

/**
 * Lightweight React Native / browser SSE client using streaming XMLHttpRequest
 * (supports `Authorization: Bearer ...` headers without third-party polyfills).
 */
function openMobileSseStream(
  server: SavedServer,
  wsId: number,
  callbacks: {
    onOpen: () => void;
    onChange: () => void;
    onNotify: () => void;
    onClose: (status?: number) => void;
  },
): () => void {
  if (typeof XMLHttpRequest === "undefined") return () => {};
  const url = `${vaultApiBase(server)}/api/v1/workspaces/${wsId}/events/stream`;
  let closed = false;
  let closeFired = false;
  let opened = false;
  let lastIdx = 0;
  let carry = "";
  let currentEvent = "message";

  const fireClose = (status = 0) => {
    if (closeFired) return;
    closeFired = true;
    closed = true;
    callbacks.onClose(status);
  };

  const xhr = new XMLHttpRequest();
  xhr.open("GET", url, true);
  xhr.setRequestHeader("Accept", "text/event-stream");
  const hdrs = authHeaders(server.token);
  for (const [k, v] of Object.entries(hdrs)) {
    if (v) xhr.setRequestHeader(k, v);
  }

  const processChunk = () => {
    if (closed) return;
    const txt = xhr.responseText || "";
    if (txt.length <= lastIdx) return;
    const chunk = carry + txt.slice(lastIdx);
    lastIdx = txt.length;
    const lines = chunk.split(/\r?\n/);
    carry = lines.pop() ?? "";
    for (const line of lines) {
      if (line === "") {
        currentEvent = "message";
        continue;
      }
      if (line.startsWith(":")) continue;
      if (line.startsWith("event:")) {
        currentEvent = line.slice(6).trim() || "message";
      } else if (line.startsWith("data:")) {
        if (currentEvent === "notify") {
          callbacks.onNotify();
        } else if (
          currentEvent === "head" ||
          currentEvent === "change" ||
          currentEvent === "message"
        ) {
          callbacks.onChange();
        }
      }
    }
    // Prevent unbounded responseText growth on long-running mobile sessions by recycling cleanly.
    if (txt.length >= SSE_MAX_BUFFER_CHARS) {
      try {
        xhr.abort();
      } catch {
        // ignore
      }
      fireClose(0);
    }
  };

  xhr.onreadystatechange = () => {
    if (closed) return;
    if (xhr.readyState === 2) {
      if (xhr.status === 401 || xhr.status === 403) {
        const st = xhr.status;
        try {
          xhr.abort();
        } catch {
          // ignore
        }
        fireClose(st);
        return;
      }
      if (xhr.status >= 200 && xhr.status < 300 && !opened) {
        opened = true;
        callbacks.onOpen();
      }
    } else if (xhr.readyState === 3) {
      if (!opened && xhr.status >= 200 && xhr.status < 300) {
        opened = true;
        callbacks.onOpen();
      }
      processChunk();
    } else if (xhr.readyState === 4) {
      processChunk();
      fireClose(xhr.status);
    }
  };
  xhr.onerror = () => {
    fireClose(0);
  };
  try {
    xhr.send();
  } catch {
    fireClose(0);
  }

  return () => {
    closed = true;
    closeFired = true;
    try {
      xhr.abort();
    } catch {
      // ignore
    }
  };
}

export function useLiveDeltaSync(options: UseLiveDeltaSyncOptions): UseLiveDeltaSyncState {
  const {
    server,
    wsId,
    initialSeq = 0,
    metaSig,
    enabled = true,
    isEditing = false,
  } = options;

  const [isOnline, setIsOnline] = useState(true);
  const [pendingCount, setPendingCount] = useState(0);
  const [conflictCount, setConflictCount] = useState(0);
  const [pendingByVault, setPendingByVault] = useState<Record<string, number>>({});
  const [conflictsByVault, setConflictsByVault] = useState<Record<string, number>>({});
  const [totalServerPendingCount, setTotalServerPendingCount] = useState(0);
  const [authExpired, setAuthExpired] = useState(false);
  const [queuePersistenceError, setQueuePersistenceError] = useState<string | null>(() =>
    getQueuePersistenceError(),
  );

  // Kept in refs so periodic poll ticks do NOT trigger root App.tsx re-renders on zero-change ticks.
  const isSyncingRef = useRef(false);
  const lastSyncedAtRef = useRef<number | null>(null);
  const seqRef = useRef(initialSeq);
  const metaSigRef = useRef<string | undefined>(metaSig);
  metaSigRef.current = metaSig;
  const scopeEpochRef = useRef(0);
  const onlineRef = useRef(true);
  const appStateRef = useRef<AppStateStatus>(
    (AppState.currentState as AppStateStatus | null | undefined) ?? "active",
  );
  const noopStreakRef = useRef(0);
  const errorStreakRef = useRef(0);
  const inFlightRef = useRef(false);
  const pendingSyncNowRef = useRef(false);
  const runTickRef = useRef<(() => Promise<boolean>) | null>(null);
  const scheduleNextRef = useRef<((delayOverride?: number) => void) | null>(null);
  const authExpiredNotifiedRef = useRef(false);
  const authPausedRef = useRef(false);
  const lastFailoverAttemptRef = useRef(0);
  const failoverInFlightRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const wasEditingRef = useRef(isEditing);

  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  useEffect(() => {
    return subscribeQueuePersistenceError((err) => {
      if (mountedRef.current) setQueuePersistenceError(err);
    });
  }, []);

  const setCursorSeq = useCallback((seq: number) => {
    if (Number.isFinite(seq) && seq >= 0) {
      seqRef.current = seq;
    }
  }, []);

  // Always reset scopeEpoch and seqRef (even when initialSeq === 0) on server/vault/ws change (MOB-BUG-04)
  useEffect(() => {
    scopeEpochRef.current += 1;
    pendingSyncNowRef.current = false;
    const safeSeq = Number.isFinite(initialSeq) && initialSeq >= 0 ? initialSeq : 0;
    seqRef.current = safeSeq;
    noopStreakRef.current = 0;
    errorStreakRef.current = 0;
    authExpiredNotifiedRef.current = false;
    authPausedRef.current = false;
    lastFailoverAttemptRef.current = 0;
    setAuthExpired(false);
  }, [server?.id, server?.activeVault, wsId]);

  // Reset auth-expired guard whenever token changes (e.g. after re-login)
  useEffect(() => {
    authExpiredNotifiedRef.current = false;
    authPausedRef.current = false;
    errorStreakRef.current = 0;
    setAuthExpired(false);
  }, [server?.token]);

  // Reset failover cooldown when activeUrl changes
  useEffect(() => {
    lastFailoverAttemptRef.current = 0;
  }, [server?.activeUrl]);

  // Also adopt updated initialSeq within the same scope when bootstrap completes
  useEffect(() => {
    if (Number.isFinite(initialSeq) && initialSeq >= 0) {
      seqRef.current = initialSeq;
      noopStreakRef.current = 0;
    }
  }, [initialSeq]);

  const refreshPendingCount = useCallback(async (): Promise<number> => {
    if (!server || !wsId) {
      if (mountedRef.current) {
        setPendingCount(0);
        setConflictCount(0);
        setPendingByVault((prev) => (Object.keys(prev).length === 0 ? prev : {}));
        setConflictsByVault((prev) => (Object.keys(prev).length === 0 ? prev : {}));
        setTotalServerPendingCount(0);
      }
      return 0;
    }
    const epoch = scopeEpochRef.current;
    const queue = await loadMutationQueue();
    const targetVault = normalizeVault(server.activeVault);
    let scopedCount = 0;
    let scopedConflicts = 0;
    let serverTotal = 0;
    const byVault: Record<string, number> = {};
    const cByVault: Record<string, number> = {};

    for (const m of queue) {
      if (m.serverId !== server.id) continue;
      const mv = normalizeVault(m.vault);
      serverTotal += 1;
      byVault[mv] = (byVault[mv] ?? 0) + 1;
      if (m.status === "conflict") {
        cByVault[mv] = (cByVault[mv] ?? 0) + 1;
      }
      if (mv === targetVault && m.wsId === wsId) {
        scopedCount += 1;
        if (m.status === "conflict") scopedConflicts += 1;
      }
    }

    if (mountedRef.current && epoch === scopeEpochRef.current) {
      setPendingCount(scopedCount);
      setConflictCount(scopedConflicts);
      setPendingByVault((prev) => (shallowEqualCountMap(prev, byVault) ? prev : byVault));
      setConflictsByVault((prev) => (shallowEqualCountMap(prev, cByVault) ? prev : cByVault));
      setTotalServerPendingCount(serverTotal);
    }
    return scopedCount;
  }, [server?.id, server?.activeVault, wsId]);

  const updateOnline = useCallback((nextOnline: boolean) => {
    if (onlineRef.current !== nextOnline) {
      onlineRef.current = nextOnline;
      if (mountedRef.current) setIsOnline(nextOnline);
      callbacksRef.current.onOnlineChange?.(nextOnline);
    }
  }, []);

  const maybeAttemptFailover = useCallback((srv: SavedServer, tickEpoch: number) => {
    if (failoverInFlightRef.current) return;
    if ((srv.urls?.length ?? 0) <= 1) return;
    const now = Date.now();
    if (now - lastFailoverAttemptRef.current < FAILOVER_COOLDOWN_MS) return;
    lastFailoverAttemptRef.current = now;
    failoverInFlightRef.current = true;
    void pickReachableServerUrl(srv.urls, srv.token || undefined, {
      currentUrl: srv.activeUrl,
      allowHttpDowngrade: srv.allowCleartextFallback,
    })
      .then((found) => {
        if (!mountedRef.current || tickEpoch !== scopeEpochRef.current) return;
        if (found && found.url && found.url !== srv.activeUrl) {
          errorStreakRef.current = 0;
          noopStreakRef.current = 0;
          callbacksRef.current.onActiveUrlChanged?.(found.url);
          scheduleNextRef.current?.(250);
        }
      })
      .catch(() => {
        // non-fatal failover probe error
      })
      .finally(() => {
        failoverInFlightRef.current = false;
      });
  }, []);

  const runTick = useCallback(async (): Promise<boolean> => {
    if (!server || !wsId || !mountedRef.current) return false;
    if (isLocalServer(server)) return true;
    if (inFlightRef.current) return onlineRef.current;

    const tickEpoch = scopeEpochRef.current;
    inFlightRef.current = true;
    isSyncingRef.current = true;

    try {
      const notifyAuthExpiredOnce = () => {
        if (tickEpoch === scopeEpochRef.current) {
          setAuthExpired(true);
          if (!authExpiredNotifiedRef.current) {
            authExpiredNotifiedRef.current = true;
            callbacksRef.current.onAuthExpired?.();
          }
        }
      };

      const outcome = await executeSyncTick(server, wsId, seqRef.current, {
        flushActive: (srv, w) =>
          flushMutationQueue(
            srv,
            w,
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
            notifyAuthExpiredOnce,
            (tempId, realNode) => {
              if (tickEpoch === scopeEpochRef.current) {
                callbacksRef.current.onTempNodeIdMapped?.(tempId, realNode);
              }
            },
          ),
        fetchDelta: fetchEventsDelta,
        flushOthers: (srv, w) => flushOtherVaultMutations(srv, w, notifyAuthExpiredOnce),
      });

      if (!mountedRef.current || tickEpoch !== scopeEpochRef.current) return true;

      await refreshPendingCount();
      if (!mountedRef.current || tickEpoch !== scopeEpochRef.current) return true;

      if (outcome.authExpired) {
        authPausedRef.current = true;
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        errorStreakRef.current = Math.max(errorStreakRef.current + 1, 4);
        updateOnline(false);
        setAuthExpired(true);
        return false;
      }

      if (!outcome.ok || !outcome.delta) {
        errorStreakRef.current += 1;
        updateOnline(false);
        maybeAttemptFailover(server, tickEpoch);
        return false;
      }

      errorStreakRef.current = 0;
      authExpiredNotifiedRef.current = false;
      authPausedRef.current = false;
      setAuthExpired(false);
      updateOnline(true);
      lastSyncedAtRef.current = Date.now();

      if ((outcome.flushResult?.synced ?? 0) > 0 || outcome.otherVaultsSynced > 0) {
        noopStreakRef.current = 0;
      }

      const delta = outcome.delta;
      let seqChanged = false;
      // Adopt server seq even if it decreased (e.g. vault switch or server restore/reset)
      if (typeof delta.seq === "number" && Number.isFinite(delta.seq) && delta.seq >= 0) {
        if (delta.seq !== seqRef.current) {
          seqRef.current = delta.seq;
          seqChanged = true;
        }
      }

      const evaluated = evaluateLiveDelta(delta, metaSigRef.current);
      if (evaluated.action === "full") {
        noopStreakRef.current = 0;
        await callbacksRef.current.onFullRefresh();
        if (!mountedRef.current || tickEpoch !== scopeEpochRef.current) return true;
      } else if (evaluated.action === "delta") {
        noopStreakRef.current = 0;
        const { nodes, deletedIds, updatedBlocks, deletedBlockIds } = evaluated;
        if (
          nodes.length > 0 ||
          deletedIds.length > 0 ||
          updatedBlocks.length > 0 ||
          deletedBlockIds.length > 0 ||
          seqChanged
        ) {
          callbacksRef.current.onDeltaNodes(nodes, deletedIds, {
            updatedBlocks,
            deletedBlockIds,
            seq: delta.seq,
            metaSig: delta.meta_sig,
          });
        }
      } else {
        noopStreakRef.current += 1;
      }

      return true;
    } catch (err) {
      if (!mountedRef.current || tickEpoch !== scopeEpochRef.current) return false;
      errorStreakRef.current += 1;
      if (err instanceof TrackrHttpError && err.status === 401) {
        authPausedRef.current = true;
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        errorStreakRef.current = Math.max(errorStreakRef.current, 4);
        updateOnline(false);
        setAuthExpired(true);
        if (!authExpiredNotifiedRef.current) {
          authExpiredNotifiedRef.current = true;
          callbacksRef.current.onAuthExpired?.();
        }
      } else if (err instanceof TrackrHttpError && err.status === 403) {
        // 403 Forbidden means server is reachable but user lacks permission:
        // do NOT misreport as offline and do NOT mark auth expired.
      } else if (isNetworkOrTransientError(err)) {
        updateOnline(false);
        maybeAttemptFailover(server, tickEpoch);
      }
      return false;
    } finally {
      inFlightRef.current = false;
      isSyncingRef.current = false;
      if (pendingSyncNowRef.current && mountedRef.current) {
        pendingSyncNowRef.current = false;
        // Always invoke the latest runTick closure via ref so a stale scope's
        // finally block can never re-run with an old server/vault/wsId.
        void runTickRef.current?.();
      }
    }
  }, [server, wsId, refreshPendingCount, updateOnline, maybeAttemptFailover]);

  runTickRef.current = runTick;

  const syncNowInternal = useCallback(async (): Promise<boolean> => {
    noopStreakRef.current = 0;
    authPausedRef.current = false;
    if (inFlightRef.current) {
      pendingSyncNowRef.current = true;
      return false;
    }
    const ok = Boolean(await runTickRef.current?.());
    if (ok && !authPausedRef.current) {
      scheduleNextRef.current?.();
    }
    return ok && !authPausedRef.current;
  }, [runTick]);

  const syncNow = useCallback(async () => {
    await syncNowInternal();
  }, [syncNowInternal]);

  const syncAllVaults = useCallback(async () => {
    if (!server || !wsId) return;
    const tickEpoch = scopeEpochRef.current;
    const ok = await syncNowInternal();
    if (!mountedRef.current || !ok || authPausedRef.current || tickEpoch !== scopeEpochRef.current) {
      return;
    }
    await flushOtherVaultMutations(server, wsId, () => {
      if (mountedRef.current) {
        authPausedRef.current = true;
        setAuthExpired(true);
        if (!authExpiredNotifiedRef.current) {
          authExpiredNotifiedRef.current = true;
          callbacksRef.current.onAuthExpired?.();
        }
      }
    });
    if (mountedRef.current) {
      await refreshPendingCount();
    }
  }, [server, wsId, syncNowInternal, refreshPendingCount]);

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

    if (!enabled || !server || !wsId || isEditing || isLocalServer(server)) {
      scheduleNextRef.current = null;
      clearTimer();
      return;
    }

    let cancelled = false;
    let sseOpen = false;
    let closeSse: (() => void) | null = null;
    let sseRetryTimer: ReturnType<typeof setTimeout> | null = null;
    let sseChangeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
    let sseAttempt = 0;

    const stopSse = () => {
      sseOpen = false;
      if (sseRetryTimer) {
        clearTimeout(sseRetryTimer);
        sseRetryTimer = null;
      }
      if (sseChangeDebounceTimer) {
        clearTimeout(sseChangeDebounceTimer);
        sseChangeDebounceTimer = null;
      }
      if (closeSse) {
        closeSse();
        closeSse = null;
      }
    };

    const startSse = () => {
      stopSse();
      if (cancelled || appStateRef.current !== "active" || authPausedRef.current) return;
      closeSse = openMobileSseStream(server, wsId, {
        onOpen: () => {
          sseOpen = true;
          sseAttempt = 0;
          // Relax background poll to a 30s heartbeat while SSE is connected.
          scheduleNext(SSE_HEARTBEAT_POLL_MS);
        },
        onChange: () => {
          if (cancelled || appStateRef.current !== "active") return;
          noopStreakRef.current = 0;
          if (sseChangeDebounceTimer) clearTimeout(sseChangeDebounceTimer);
          sseChangeDebounceTimer = setTimeout(() => {
            sseChangeDebounceTimer = null;
            if (cancelled || appStateRef.current !== "active") return;
            void runTick();
          }, SSE_CHANGE_DEBOUNCE_MS);
        },
        onNotify: () => {
          if (cancelled) return;
          callbacksRef.current.onNotifyEvent?.();
        },
        onClose: (status) => {
          sseOpen = false;
          closeSse = null;
          if (sseRetryTimer) {
            clearTimeout(sseRetryTimer);
            sseRetryTimer = null;
          }
          if (cancelled || appStateRef.current !== "active") return;
          if (status === 401) {
            authPausedRef.current = true;
            setAuthExpired(true);
            if (!authExpiredNotifiedRef.current) {
              authExpiredNotifiedRef.current = true;
              callbacksRef.current.onAuthExpired?.();
            }
            return;
          }
          if (status === 403) {
            // Forbidden on SSE stream: stay on normal polling without spinning SSE retries.
            scheduleNext(ACTIVE_POLL_MS);
            return;
          }
          if (authPausedRef.current) return;
          scheduleNext(ACTIVE_POLL_MS);
          const delay = Math.min(30_000, 2000 * Math.pow(1.6, sseAttempt++));
          sseRetryTimer = setTimeout(startSse, delay);
        },
      });
    };

    const nextDelayMs = (): number => {
      if (errorStreakRef.current > 0) {
        return Math.min(
          ERROR_BACKOFF_MAX_MS,
          IDLE_POLL_MS * Math.min(3, errorStreakRef.current),
        );
      }
      if (sseOpen) return SSE_HEARTBEAT_POLL_MS;
      if (noopStreakRef.current >= 6) return IDLE_POLL_MS;
      if (noopStreakRef.current >= 3) return WARM_POLL_MS;
      return ACTIVE_POLL_MS;
    };

    const scheduleNext = (delayOverride?: number) => {
      clearTimer();
      if (cancelled || appStateRef.current !== "active" || authPausedRef.current) return;
      const delay = delayOverride ?? nextDelayMs();
      timerRef.current = setTimeout(() => {
        if (cancelled || appStateRef.current !== "active" || authPausedRef.current) return;
        void runTick().finally(() => {
          if (!cancelled && !authPausedRef.current) scheduleNext();
        });
      }, delay);
    };

    scheduleNextRef.current = scheduleNext;

    if (appStateRef.current === "active" && !authPausedRef.current) {
      startSse();
      if (exitedEditMode) {
        noopStreakRef.current = 0;
        void runTick().finally(() => {
          if (!cancelled && !authPausedRef.current) scheduleNext();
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
        stopSse();
      } else if (prev !== "active" && !cancelled && !authPausedRef.current) {
        noopStreakRef.current = 0;
        clearTimer();
        startSse();
        void runTick().finally(() => {
          if (!cancelled && !authPausedRef.current) scheduleNext();
        });
      }
    });

    return () => {
      cancelled = true;
      scheduleNextRef.current = null;
      clearTimer();
      stopSse();
      sub.remove();
    };
  }, [enabled, server, server?.token, wsId, isEditing, runTick, refreshPendingCount]);

  return {
    isOnline,
    get isSyncing() {
      return isSyncingRef.current;
    },
    pendingCount,
    conflictCount,
    pendingByVault,
    conflictsByVault,
    totalServerPendingCount,
    authExpired,
    queuePersistenceError,
    get lastSeq() {
      return seqRef.current;
    },
    get lastSyncedAt() {
      return lastSyncedAtRef.current;
    },
    syncNow,
    syncAllVaults,
    refreshPendingCount,
    setCursorSeq,
  };
}
