// Offline Edit & Sync Queue: persists pending page creates, title/body/property
// mutations, and deletes in localStorage while the browser/PWA is offline or
// the server is unreachable, overlays them onto IndexedDB snapshots on cold open,
// and flushes them cleanly on reconnect.

import {
  HttpError,
  isAuthError,
  TrackrClient,
  type ModelForm,
  type PropValue,
  type TrackrNode,
} from "../api";
import { getMobileOfflineMeta, isMobileOfflineEnabled, normUrl, setMobileOfflineMeta } from "./localVaults";
import { mergeNodeProps, mergeText3 } from "./merge3";
import { remapOfflineAttachmentNodeId } from "./offlineAttachments";
import { writeVaultSnapshot } from "./vaultSnapshotCache";

const STORAGE_KEY = "trackr.offlineEdits.v1";
const OPS_STORAGE_KEY = "trackr.offlineOps.v1";
const REJECTED_STORAGE_KEY = "trackr.offlineRejected.v1";
const MAX_REJECTED_HISTORY = 50;

export interface OfflineRejectedOp {
  id: string;
  kind: "create" | "edit" | "delete" | "attachment";
  url: string;
  wsId: number;
  nodeId?: number;
  parentId?: number | null;
  title?: string;
  filename?: string;
  reason: string;
  status?: number;
  at: number;
}

export interface OfflineNodeEdit {
  url: string;
  wsId: number;
  nodeId: number;
  title?: string;
  icon?: string;
  body_md?: string;
  props?: Record<string, PropValue>;
  /** Server's `updated_at` timestamp when the offline edit started (for conflict detection). */
  baseUpdatedAt?: string;
  /** Original body_md before offline edits (enables clean 3-way line auto-merge). */
  baseBody?: string;
  /** Original props snapshot before offline edits (enables field-level 3-way auto-merge). */
  baseProps?: Record<string, PropValue>;
  updatedAt: number;
}

export interface OfflineEditConflict {
  url: string;
  wsId: number;
  nodeId: number;
  serverNode: TrackrNode;
  localEdit: OfflineNodeEdit;
}

export interface OfflineCreateOp {
  kind: "create";
  opId: string;
  url: string;
  wsId: number;
  tempId: number;
  parent_id: number | null;
  title: string;
  view_mode?: string;
  body_md?: string;
  props?: Record<string, PropValue>;
  models?: string[];
  createdAt: number;
}

export interface OfflineDeleteOp {
  kind: "delete";
  opId: string;
  url: string;
  wsId: number;
  nodeId: number;
  createdAt: number;
}

export type OfflineStructuralOp = OfflineCreateOp | OfflineDeleteOp;

const listeners = new Set<() => void>();
let storageErrorHandler: ((err: unknown) => void) | null = null;
let rejectionHandler: ((rejected: OfflineRejectedOp) => void) | null = null;

function notifyListeners() {
  for (const fn of listeners) fn();
}

export function setOfflineStorageErrorHandler(fn: ((err: unknown) => void) | null): void {
  storageErrorHandler = fn;
}

export function setOfflineRejectionHandler(fn: ((rejected: OfflineRejectedOp) => void) | null): void {
  rejectionHandler = fn;
}

export function loadRejectedOfflineOps(url?: string): OfflineRejectedOp[] {
  try {
    const raw = localStorage.getItem(REJECTED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const list = parsed.filter(
      (item): item is OfflineRejectedOp =>
        Boolean(item) && typeof item.id === "string" && typeof item.url === "string" && typeof item.reason === "string",
    );
    if (!url) return list;
    const u = normUrl(url);
    return list.filter((item) => item.url === u);
  } catch {
    return [];
  }
}

export function clearRejectedOfflineOps(url?: string): void {
  try {
    if (!url) {
      localStorage.removeItem(REJECTED_STORAGE_KEY);
    } else {
      const u = normUrl(url);
      const next = loadRejectedOfflineOps().filter((item) => item.url !== u);
      if (next.length === 0) localStorage.removeItem(REJECTED_STORAGE_KEY);
      else localStorage.setItem(REJECTED_STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // ignore storage errors
  }
  notifyListeners();
}

function errorStatusOf(err: unknown): number | undefined {
  if (err instanceof HttpError) return err.status;
  if (err && typeof err === "object" && "status" in err && typeof (err as { status?: unknown }).status === "number") {
    return (err as { status: number }).status;
  }
  return undefined;
}

export function recordRejectedOfflineOp(
  entry: Omit<OfflineRejectedOp, "id" | "at"> & { at?: number },
): OfflineRejectedOp {
  const full: OfflineRejectedOp = {
    ...entry,
    url: normUrl(entry.url),
    id: `rej_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    at: entry.at ?? Date.now(),
  };
  try {
    const existing = loadRejectedOfflineOps();
    const next = [full, ...existing].slice(0, MAX_REJECTED_HISTORY);
    localStorage.setItem(REJECTED_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // best-effort persistence
  }
  notifyListeners();
  if (rejectionHandler) {
    try {
      rejectionHandler(full);
    } catch {
      // ignore handler errors
    }
  }
  return full;
}

function reportStorageError(err: unknown): void {
  if (storageErrorHandler) {
    try {
      storageErrorHandler(err);
    } catch {
      // ignore handler errors
    }
  } else {
    console.error("[Trackr Offline] Failed to persist offline queue:", err);
  }
}

export function subscribeOfflineEdits(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function isNetworkLikeError(err: unknown): boolean {
  if (isAuthError(err)) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (err instanceof TypeError) return true;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes("failed to fetch") ||
    msg.includes("networkerror") ||
    msg.includes("network request failed") ||
    msg.includes("load failed") ||
    msg.includes("offline") ||
    msg.includes("econnrefused") ||
    msg.includes("timeout")
  );
}

function quickStrSig(raw: string): string {
  // Compact O(1)-memory fingerprint (length + head/mid/tail hash) without retaining duplicate JSON strings.
  let h = 2166136261 ^ raw.length;
  const step = raw.length > 256 ? Math.floor(raw.length / 64) : 1;
  for (let i = 0; i < raw.length; i += step) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${raw.length}:${h >>> 0}`;
}

let cachedEditsSig: string | null = null;
let cachedEditsList: OfflineNodeEdit[] = [];
let cachedOpsSig: string | null = null;
let cachedOpsList: OfflineStructuralOp[] = [];
let offlineDirtyVaultKeys: Set<string> | null = null;
let lastStorageRef: Storage | null = null;
let storageEventBound = false;

function resetOfflineMemoryCache(): void {
  cachedEditsSig = null;
  cachedEditsList = [];
  cachedOpsSig = null;
  cachedOpsList = [];
  offlineDirtyVaultKeys = null;
}

function ensureStorageSync(): void {
  const cur = typeof localStorage !== "undefined" ? localStorage : null;
  if (cur !== lastStorageRef) {
    lastStorageRef = cur;
    resetOfflineMemoryCache();
  }
  if (!storageEventBound && typeof window !== "undefined") {
    storageEventBound = true;
    window.addEventListener("storage", (ev) => {
      if (!ev.key || ev.key === STORAGE_KEY || ev.key === OPS_STORAGE_KEY) {
        resetOfflineMemoryCache();
      }
    });
  }
}

function rebuildDirtyVaultKeys(): Set<string> {
  const keys = new Set<string>();
  const edits = loadOfflineEdits();
  for (let i = 0; i < edits.length; i++) {
    keys.add(`${edits[i].url}|${edits[i].wsId}`);
  }
  const ops = loadOfflineOps();
  for (let i = 0; i < ops.length; i++) {
    keys.add(`${ops[i].url}|${ops[i].wsId}`);
  }
  offlineDirtyVaultKeys = keys;
  return keys;
}

function syncDirtyVaultKeysFromCache(): void {
  const keys = new Set<string>();
  for (let i = 0; i < cachedEditsList.length; i++) {
    keys.add(`${cachedEditsList[i].url}|${cachedEditsList[i].wsId}`);
  }
  for (let i = 0; i < cachedOpsList.length; i++) {
    keys.add(`${cachedOpsList[i].url}|${cachedOpsList[i].wsId}`);
  }
  offlineDirtyVaultKeys = keys;
}

/** Fast O(1) check whether a vault workspace has any queued offline edits or structural ops. */
export function hasOfflineOps(url: string, wsId: number): boolean {
  ensureStorageSync();
  const u = normUrl(url);
  if (!u) return false;
  if (offlineDirtyVaultKeys !== null) {
    if (offlineDirtyVaultKeys.size === 0) return false;
    return offlineDirtyVaultKeys.has(`${u}|${wsId}`);
  }
  const keys = rebuildDirtyVaultKeys();
  return keys.size > 0 && keys.has(`${u}|${wsId}`);
}

export function loadOfflineEdits(): OfflineNodeEdit[] {
  ensureStorageSync();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      if (cachedEditsSig !== null || cachedEditsList.length > 0) {
        cachedEditsSig = null;
        cachedEditsList = [];
        syncDirtyVaultKeysFromCache();
      }
      return [];
    }
    const sig = quickStrSig(raw);
    if (sig === cachedEditsSig) {
      return cachedEditsList.map((item) => ({ ...item }));
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const list = parsed.filter(
      (item): item is OfflineNodeEdit =>
        Boolean(item) &&
        typeof item.url === "string" &&
        typeof item.wsId === "number" &&
        typeof item.nodeId === "number",
    );
    cachedEditsSig = sig;
    cachedEditsList = list;
    syncDirtyVaultKeysFromCache();
    return list.map((item) => ({ ...item }));
  } catch {
    return [];
  }
}

function saveOfflineEdits(list: OfflineNodeEdit[], _preferredUrl?: string): boolean {
  ensureStorageSync();
  if (list.length === 0) {
    try {
      localStorage.removeItem(STORAGE_KEY);
      cachedEditsSig = null;
      cachedEditsList = [];
      syncDirtyVaultKeysFromCache();
      notifyListeners();
      return true;
    } catch (err) {
      reportStorageError(err);
      return false;
    }
  }

  try {
    const raw = JSON.stringify(list);
    localStorage.setItem(STORAGE_KEY, raw);
    cachedEditsSig = quickStrSig(raw);
    cachedEditsList = list.map((item) => ({ ...item }));
    syncDirtyVaultKeysFromCache();
    notifyListeners();
    return true;
  } catch (err) {
    // Never silently evict unsynced edits from other vaults on quota exhaustion;
    // keep existing stored edits intact and surface the quota error to the user.
    reportStorageError(err);
    return false;
  }
}

export function loadOfflineOps(): OfflineStructuralOp[] {
  ensureStorageSync();
  try {
    const raw = localStorage.getItem(OPS_STORAGE_KEY);
    if (!raw) {
      if (cachedOpsSig !== null || cachedOpsList.length > 0) {
        cachedOpsSig = null;
        cachedOpsList = [];
        syncDirtyVaultKeysFromCache();
      }
      return [];
    }
    const sig = quickStrSig(raw);
    if (sig === cachedOpsSig) {
      return cachedOpsList.map((item) => ({ ...item }));
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const list = parsed.filter(
      (item): item is OfflineStructuralOp =>
        Boolean(item) &&
        (item.kind === "create" || item.kind === "delete") &&
        typeof item.url === "string" &&
        typeof item.wsId === "number",
    );
    cachedOpsSig = sig;
    cachedOpsList = list;
    syncDirtyVaultKeysFromCache();
    return list.map((item) => ({ ...item }));
  } catch {
    return [];
  }
}

function saveOfflineOps(list: OfflineStructuralOp[], _preferredUrl?: string): boolean {
  ensureStorageSync();
  if (list.length === 0) {
    try {
      localStorage.removeItem(OPS_STORAGE_KEY);
      cachedOpsSig = null;
      cachedOpsList = [];
      syncDirtyVaultKeysFromCache();
      notifyListeners();
      return true;
    } catch (err) {
      reportStorageError(err);
      return false;
    }
  }

  try {
    const raw = JSON.stringify(list);
    localStorage.setItem(OPS_STORAGE_KEY, raw);
    cachedOpsSig = quickStrSig(raw);
    cachedOpsList = list.map((item) => ({ ...item }));
    syncDirtyVaultKeysFromCache();
    notifyListeners();
    return true;
  } catch (err) {
    // Never silently evict unsynced ops from other vaults on quota exhaustion;
    // keep existing stored ops intact and surface the quota error to the user.
    reportStorageError(err);
    return false;
  }
}

export function queueOfflineBodyEdit(
  url: string,
  wsId: number,
  nodeId: number,
  body_md: string,
  baseUpdatedAt?: string,
  baseBody?: string,
): void {
  const u = normUrl(url);
  const list = loadOfflineEdits();
  const existing = list.find((e) => e.url === u && e.wsId === wsId && e.nodeId === nodeId);
  if (existing) {
    existing.body_md = body_md;
    if (!existing.baseUpdatedAt && baseUpdatedAt) existing.baseUpdatedAt = baseUpdatedAt;
    if (existing.baseBody === undefined && baseBody !== undefined) existing.baseBody = baseBody;
    existing.updatedAt = Date.now();
  } else {
    list.push({ url: u, wsId, nodeId, body_md, baseUpdatedAt, baseBody, updatedAt: Date.now() });
  }
  saveOfflineEdits(list, u);
}

export function queueOfflineTitleEdit(
  url: string,
  wsId: number,
  nodeId: number,
  patch: { title?: string; icon?: string },
  baseUpdatedAt?: string,
): void {
  const u = normUrl(url);
  const list = loadOfflineEdits();
  const existing = list.find((e) => e.url === u && e.wsId === wsId && e.nodeId === nodeId);
  if (existing) {
    if (patch.title !== undefined) existing.title = patch.title;
    if (patch.icon !== undefined) {
      existing.icon = patch.icon;
      existing.props = { ...(existing.props ?? {}), _icon: patch.icon };
    }
    if (!existing.baseUpdatedAt && baseUpdatedAt) existing.baseUpdatedAt = baseUpdatedAt;
    existing.updatedAt = Date.now();
  } else {
    const props = patch.icon !== undefined ? { _icon: patch.icon } : undefined;
    list.push({ url: u, wsId, nodeId, ...patch, ...(props ? { props } : {}), baseUpdatedAt, updatedAt: Date.now() });
  }
  saveOfflineEdits(list, u);
}

export function clearOfflineBodyEdit(url: string, wsId: number, nodeId: number): void {
  const u = normUrl(url);
  const list = loadOfflineEdits();
  let changed = false;
  const next: OfflineNodeEdit[] = [];
  for (const item of list) {
    if (item.url === u && item.wsId === wsId && item.nodeId === nodeId) {
      if (item.body_md !== undefined) {
        changed = true;
        const hasOther =
          item.title !== undefined ||
          item.icon !== undefined ||
          (item.props && Object.keys(item.props).length > 0);
        if (hasOther) next.push({ ...item, body_md: undefined, baseBody: undefined });
        continue;
      }
    }
    next.push(item);
  }
  if (changed) saveOfflineEdits(next);
}

export function queueOfflinePropEdit(
  url: string,
  wsId: number,
  nodeId: number,
  key: string,
  val: PropValue,
  baseUpdatedAt?: string,
  baseProps?: Record<string, PropValue>,
): void {
  const u = normUrl(url);
  const list = loadOfflineEdits();
  const existing = list.find((e) => e.url === u && e.wsId === wsId && e.nodeId === nodeId);
  if (existing) {
    existing.props = { ...(existing.props ?? {}), [key]: val };
    if (!existing.baseUpdatedAt && baseUpdatedAt) existing.baseUpdatedAt = baseUpdatedAt;
    if (!existing.baseProps && baseProps) existing.baseProps = { ...baseProps };
    existing.updatedAt = Date.now();
  } else {
    list.push({
      url: u,
      wsId,
      nodeId,
      props: { [key]: val },
      baseUpdatedAt,
      baseProps: baseProps ? { ...baseProps } : undefined,
      updatedAt: Date.now(),
    });
  }
  saveOfflineEdits(list, u);
}

export function dropOfflineEdit(url: string, wsId: number, nodeId: number): void {
  const u = normUrl(url);
  saveOfflineEdits(loadOfflineEdits().filter((e) => !(e.url === u && e.wsId === wsId && e.nodeId === nodeId)));
}

export function queueOfflineCreate(
  url: string,
  wsId: number,
  tempId: number,
  input: {
    parent_id: number | null;
    title: string;
    view_mode?: string;
    body_md?: string;
    props?: Record<string, PropValue>;
    models?: string[];
  },
): TrackrNode {
  const u = normUrl(url);
  const now = new Date().toISOString();
  const op: OfflineCreateOp = {
    kind: "create",
    opId: `c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    url: u,
    wsId,
    tempId,
    parent_id: input.parent_id,
    title: input.title,
    view_mode: input.view_mode ?? "text",
    body_md: input.body_md ?? "",
    props: input.props,
    models: input.models,
    createdAt: Date.now(),
  };
  saveOfflineOps([...loadOfflineOps(), op], u);
  return {
    id: tempId,
    workspace_id: wsId,
    parent_id: input.parent_id,
    kind: "page",
    title: input.title,
    view_mode: input.view_mode ?? "text",
    body_md: input.body_md ?? "",
    models: input.models ?? [],
    props: input.props ?? {},
    updated_at: now,
  };
}

export function queueOfflineDelete(url: string, wsId: number, nodeId: number): void {
  const u = normUrl(url);
  const ops = loadOfflineOps();
  // Always drop pending queued edits for the deleted node (whether temp negative ID or real positive ID).
  const currentEdits = loadOfflineEdits();
  const remainingEdits = currentEdits.filter((e) => !(e.url === u && e.wsId === wsId && e.nodeId === nodeId));
  if (remainingEdits.length !== currentEdits.length) {
    saveOfflineEdits(remainingEdits, u);
  }
  // If deleting a page created offline that never reached the server, just cancel its create + edits!
  if (nodeId < 0) {
    saveOfflineOps(ops.filter((o) => !(o.url === u && o.wsId === wsId && o.kind === "create" && o.tempId === nodeId)), u);
    return;
  }
  const already = ops.some((o) => o.kind === "delete" && o.url === u && o.wsId === wsId && o.nodeId === nodeId);
  if (!already) {
    saveOfflineOps(
      [
        ...ops,
        {
          kind: "delete",
          opId: `d_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          url: u,
          wsId,
          nodeId,
          createdAt: Date.now(),
        },
      ],
      u,
    );
  }
}

export function countOfflineEditsFor(url: string, wsId?: number | null): number {
  const u = normUrl(url);
  if (!u) return 0;
  const edits = loadOfflineEdits().filter((e) => e.url === u && (wsId == null || e.wsId === wsId)).length;
  const ops = loadOfflineOps().filter((o) => o.url === u && (wsId == null || o.wsId === wsId)).length;
  return edits + ops;
}

/** Overlays queued offline creates, edits, and deletes onto a cached node list. */
export function applyOfflineOpsToNodes(url: string, wsId: number, nodes: TrackrNode[]): TrackrNode[] {
  if (!hasOfflineOps(url, wsId)) return nodes;
  const u = normUrl(url);
  const ops = loadOfflineOps().filter((o) => o.url === u && o.wsId === wsId);
  const edits = loadOfflineEdits().filter((e) => e.url === u && e.wsId === wsId);
  if (ops.length === 0 && edits.length === 0) return nodes;

  const deletedIds = new Set<number>();
  const out = [...nodes];
  for (const op of ops) {
    if (op.kind === "delete") {
      deletedIds.add(op.nodeId);
    } else if (op.kind === "create" && !out.some((n) => n.id === op.tempId)) {
      const iso = new Date(op.createdAt).toISOString();
      out.push({
        id: op.tempId,
        workspace_id: wsId,
        parent_id: op.parent_id,
        kind: "page",
        title: op.title,
        view_mode: op.view_mode ?? "text",
        body_md: op.body_md ?? "",
        models: op.models ?? [],
        props: op.props ?? {},
        updated_at: iso,
      });
    }
  }
  const editById = new Map<number, OfflineNodeEdit>();
  for (const e of edits) editById.set(e.nodeId, e);
  return out
    .filter((n) => !deletedIds.has(n.id))
    .map((n) => {
      const e = editById.get(n.id);
      if (!e) return n;
      const mergedProps =
        e.props || e.icon !== undefined
          ? { ...n.props, ...(e.props ?? {}), ...(e.icon !== undefined ? { _icon: e.icon } : {}) }
          : n.props;
      return {
        ...n,
        title: e.title !== undefined ? e.title : n.title,
        body_md: e.body_md !== undefined ? e.body_md : n.body_md,
        body_omitted: e.body_md !== undefined ? false : n.body_omitted,
        props: mergedProps,
      };
    });
}

export function isPermanentClientRejectError(err: unknown): boolean {
  if (isNetworkLikeError(err) || isAuthError(err)) return false;
  const status =
    err instanceof HttpError
      ? err.status
      : err && typeof err === "object" && "status" in err && typeof (err as { status?: unknown }).status === "number"
        ? (err as { status: number }).status
        : null;
  if (status === null) return false;
  // Never discard queued offline work on 401, 403, 408, 429, or 5xx.
  return (
    status === 400 ||
    status === 404 ||
    status === 405 ||
    status === 410 ||
    status === 413 ||
    status === 415 ||
    status === 422
  );
}

/** Rewrites an offline attachment placeholder URL inside queued edits while keeping the in-memory cache coherent. */
export function rewriteOfflineEditUrls(
  url: string,
  wsId: number,
  placeholder: string,
  realUrl: string,
): boolean {
  const u = normUrl(url);
  if (!u || !placeholder) return false;
  const edits = loadOfflineEdits();
  let changed = false;
  for (const e of edits) {
    if (e.url === u && e.wsId === wsId && e.body_md && e.body_md.includes(placeholder)) {
      e.body_md = e.body_md.split(placeholder).join(realUrl);
      changed = true;
    }
  }
  if (changed) saveOfflineEdits(edits);
  return changed;
}

export function clearAllOfflineEdits(): void {
  saveOfflineEdits([]);
  saveOfflineOps([]);
}

export function clearOfflineEditsForOrigin(origin: string): void {
  const clean = normUrl(origin);
  if (!clean) return;
  const matches = (itemUrl: string) => itemUrl === clean || itemUrl.startsWith(`${clean}/`);
  const edits = loadOfflineEdits();
  const nextEdits = edits.filter((e) => !matches(e.url));
  if (nextEdits.length !== edits.length) saveOfflineEdits(nextEdits);
  const ops = loadOfflineOps();
  const nextOps = ops.filter((o) => !matches(o.url));
  if (nextOps.length !== ops.length) saveOfflineOps(nextOps);
}

const inFlightEditFlushes = new Map<string, Promise<number>>();

function orderCreatesTopologically(creates: OfflineCreateOp[]): OfflineCreateOp[] {
  const byTempId = new Map<number, OfflineCreateOp>();
  for (const op of creates) byTempId.set(op.tempId, op);
  const visited = new Set<number>();
  const ordered: OfflineCreateOp[] = [];
  const visit = (op: OfflineCreateOp) => {
    if (visited.has(op.tempId)) return;
    visited.add(op.tempId);
    if (op.parent_id !== null && op.parent_id < 0) {
      const parent = byTempId.get(op.parent_id);
      if (parent) visit(parent);
    }
    ordered.push(op);
  };
  for (const op of creates) visit(op);
  return ordered;
}

export async function flushOfflineEditsFor(
  url: string,
  wsId: number,
  client: TrackrClient,
  onNodeSynced: (node: TrackrNode) => void,
  onTempIdReplaced?: (tempId: number, created: TrackrNode) => void,
  onConflict?: (conflict: OfflineEditConflict) => void,
  tempIdMapOut?: Map<number, number>,
  onRejected?: (rejected: OfflineRejectedOp) => void,
): Promise<number> {
  const u = normUrl(url);
  const flightKey = `${u}::${wsId}`;
  const existing = inFlightEditFlushes.get(flightKey);
  if (existing) return existing;

  const run = (async () => {
    let flushed = 0;
    const tempIdMap = tempIdMapOut ?? new Map<number, number>();
    const emitRejection = (entry: Omit<OfflineRejectedOp, "id" | "at">) => {
      const rec = recordRejectedOfflineOp(entry);
      onRejected?.(rec);
    };

    // 1. Flush queued offline creates first (in parent-first order, remapping negative temp IDs)
    const ops = loadOfflineOps();
    const myCreates = orderCreatesTopologically(
      ops.filter((o): o is OfflineCreateOp => o.kind === "create" && o.url === u && o.wsId === wsId),
    );
    const doneOpIds = new Set<string>();
    const failedTempIds = new Set<number>();
    let paused = false;
    for (const op of myCreates) {
      let mappedParent: number | null = op.parent_id;
      if (op.parent_id !== null && op.parent_id < 0) {
        if (failedTempIds.has(op.parent_id)) {
          // Parent create permanently failed: do NOT silently reparent child page to root!
          failedTempIds.add(op.tempId);
          doneOpIds.add(op.opId);
          emitRejection({
            kind: "create",
            url: u,
            wsId,
            nodeId: op.tempId,
            parentId: op.parent_id,
            title: op.title,
            reason: "Parent page creation failed — child page was not moved to root.",
          });
          continue;
        }
        const resolvedParent = tempIdMap.get(op.parent_id);
        if (resolvedParent === undefined) {
          // Parent create has not succeeded yet: skip child without reparenting to null.
          continue;
        }
        mappedParent = resolvedParent;
      }
      // Merge any queued edits targeting this tempId directly into the create call
      const tempEdit = loadOfflineEdits().find((e) => e.url === u && e.wsId === wsId && e.nodeId === op.tempId);
      try {
        const mergedCreateProps =
          tempEdit?.props || tempEdit?.icon !== undefined
            ? {
                ...(op.props ?? {}),
                ...(tempEdit?.props ?? {}),
                ...(tempEdit?.icon !== undefined ? { _icon: tempEdit.icon } : {}),
              }
            : op.props;
        const created = await client.createNode(wsId, {
          title: tempEdit?.title ?? op.title,
          parent_id: mappedParent,
          view_mode: op.view_mode,
          body_md: tempEdit?.body_md ?? op.body_md,
          props: mergedCreateProps,
          models: op.models,
        });
        tempIdMap.set(op.tempId, created.id);
        remapOfflineAttachmentNodeId(u, op.tempId, created.id);
        doneOpIds.add(op.opId);
        onTempIdReplaced?.(op.tempId, created);
        onNodeSynced(created);
        flushed += 1;
        if (tempEdit) {
          const latestEdits = loadOfflineEdits();
          const nextEdits: OfflineNodeEdit[] = [];
          for (const e of latestEdits) {
            if (e.url === u && e.wsId === wsId && e.nodeId === op.tempId) {
              // Drop only if no newer edit arrived while createNode was in flight; otherwise remap to created.id.
              if (e.updatedAt !== tempEdit.updatedAt) {
                nextEdits.push({ ...e, nodeId: created.id });
              }
            } else {
              nextEdits.push(e);
            }
          }
          saveOfflineEdits(nextEdits);
        }
      } catch (err) {
        if (!isPermanentClientRejectError(err)) {
          paused = true;
          break;
        }
        failedTempIds.add(op.tempId);
        doneOpIds.add(op.opId);
        emitRejection({
          kind: "create",
          url: u,
          wsId,
          nodeId: op.tempId,
          parentId: op.parent_id,
          title: tempEdit?.title ?? op.title,
          reason: err instanceof Error ? err.message : String(err),
          status: errorStatusOf(err),
        });
      }
    }

    // 2. Flush queued node edits (title, icon, body_md, props)
    const succeededEdits = new Map<number, number>();
    if (!paused) {
      const allEdits = loadOfflineEdits();
      const matchingEdits = allEdits.filter((e) => e.url === u && e.wsId === wsId);
      for (const item of matchingEdits) {
        if (item.nodeId < 0 && failedTempIds.has(item.nodeId)) {
          succeededEdits.set(item.nodeId, item.updatedAt);
          continue;
        }
        const targetId = item.nodeId < 0 ? (tempIdMap.get(item.nodeId) ?? 0) : item.nodeId;
        if (targetId <= 0) continue;
        const patch: { title?: string; body_md?: string; props?: Record<string, PropValue> } = {};
        if (item.title !== undefined) patch.title = item.title;
        if (item.body_md !== undefined) patch.body_md = item.body_md;
        const mergedProps: Record<string, PropValue> = {
          ...(item.props ?? {}),
          ...(item.icon !== undefined ? { _icon: item.icon } : {}),
        };
        if (Object.keys(mergedProps).length > 0) patch.props = mergedProps;
        if (Object.keys(patch).length === 0) {
          succeededEdits.set(item.nodeId, item.updatedAt);
          continue;
        }
        try {
          // Conflict check with automatic 3-way line + field-level property merge:
          // if the server moved ahead while offline, try merging non-overlapping line
          // and property edits first, and only pause for user resolution on real conflicts.
          if (onConflict && item.baseUpdatedAt && item.nodeId > 0) {
            const live = await client.getNode(wsId, targetId);
            if (live && live.updated_at && live.updated_at !== item.baseUpdatedAt) {
              let bodyDiverged = item.body_md !== undefined && (live.body_md ?? "") !== item.body_md;
              if (bodyDiverged && item.baseBody !== undefined && item.body_md !== undefined) {
                const m = mergeText3(item.baseBody, item.body_md, live.body_md ?? "", {
                  ours: "This device",
                  theirs: "Server",
                });
                if (m.clean) {
                  patch.body_md = m.text;
                  bodyDiverged = false;
                }
              }

              const titleDiverged = item.title !== undefined && (live.title ?? "") !== item.title;

              let propsDiverged =
                patch.props !== undefined &&
                Object.entries(patch.props).some(([k, v]) => !Object.is(live.props?.[k], v));
              if (propsDiverged && patch.props && item.baseProps) {
                const propRes = mergeNodeProps(
                  item.baseProps,
                  { ...item.baseProps, ...patch.props },
                  live.props,
                );
                if (propRes.clean) {
                  patch.props = propRes.merged;
                  propsDiverged = false;
                }
              }

              if (bodyDiverged || titleDiverged || propsDiverged) {
                onConflict({ url: u, wsId, nodeId: targetId, serverNode: live, localEdit: item });
                continue;
              }
            }
          }
          const updated = await client.updateNode(wsId, targetId, patch);
          onNodeSynced(updated);
          succeededEdits.set(item.nodeId, item.updatedAt);
          flushed += 1;
        } catch (err) {
          if (!isPermanentClientRejectError(err)) {
            paused = true;
            break;
          }
          succeededEdits.set(item.nodeId, item.updatedAt);
          emitRejection({
            kind: "edit",
            url: u,
            wsId,
            nodeId: targetId,
            title: item.title,
            reason: err instanceof Error ? err.message : String(err),
            status: errorStatusOf(err),
          });
        }
      }
    }
    if (succeededEdits.size > 0) {
      saveOfflineEdits(
        loadOfflineEdits().filter((e) => {
          if (e.url !== u || e.wsId !== wsId) return true;
          const flushedAt = succeededEdits.get(e.nodeId);
          return flushedAt === undefined || e.updatedAt !== flushedAt;
        }),
      );
    }

    // 3. Flush queued deletes
    if (!paused) {
      const myDeletes = ops.filter((o): o is OfflineDeleteOp => o.kind === "delete" && o.url === u && o.wsId === wsId);
      for (const op of myDeletes) {
        try {
          await client.trashItems(wsId, { nodeIds: [op.nodeId] });
          doneOpIds.add(op.opId);
          flushed += 1;
        } catch (err) {
          if (!isPermanentClientRejectError(err)) {
            break;
          }
          doneOpIds.add(op.opId);
          emitRejection({
            kind: "delete",
            url: u,
            wsId,
            nodeId: op.nodeId,
            reason: err instanceof Error ? err.message : String(err),
            status: errorStatusOf(err),
          });
        }
      }
    }
    if (doneOpIds.size > 0) {
      saveOfflineOps(loadOfflineOps().filter((o) => !doneOpIds.has(o.opId)));
    }

    if (flushed > 0 && isMobileOfflineEnabled(u)) {
      const meta = getMobileOfflineMeta(u);
      if (meta) {
        setMobileOfflineMeta(u, { ...meta, lastSyncedAt: Date.now() });
      }
    }
    return flushed;
  })();

  inFlightEditFlushes.set(flightKey, run);
  try {
    return await run;
  } finally {
    if (inFlightEditFlushes.get(flightKey) === run) {
      inFlightEditFlushes.delete(flightKey);
    }
  }
}

/**
 * Spotify-style "Available Offline" download for a `trackr serve` vault on
 * mobile/web: fetches the entire vault (including ALL page bodies) in a single
 * gzipped bootstrap call and stores it in IndexedDB for instant offline access.
 */
export async function downloadVaultForOffline(
  vaultUrl: string,
  title: string,
  wsId?: number,
): Promise<{ nodeCount: number }> {
  const u = normUrl(vaultUrl);
  const c = new TrackrClient(u);
  const boot = await c.bootstrap(wsId, { includeBodies: "1" });
  const ws =
    (wsId !== undefined ? boot.workspaces?.find((w) => w.id === wsId) : undefined) ??
    boot.workspaces?.find((w) => w.id === boot.workspace_id) ??
    boot.workspaces?.[0];
  if (!ws) throw new Error("Vault has no workspace to cache offline.");
  const formsByModelId: Record<number, ModelForm> = {};
  for (const [k, v] of Object.entries(boot.forms_by_model_id ?? {})) {
    const id = Number(k);
    if (Number.isFinite(id) && v) formsByModelId[id] = v;
  }
  await writeVaultSnapshot({
    url: u,
    workspaceId: ws.id,
    version: boot.version ?? "",
    workspace: ws,
    serverWorkspaces: boot.workspaces ?? [ws],
    models: boot.models ?? [],
    nodes: boot.nodes ?? [],
    blocks: boot.blocks ?? [],
    formsByModelId,
  });
  const nodeCount = (boot.nodes ?? []).length;
  const prev = getMobileOfflineMeta(u);
  setMobileOfflineMeta(u, {
    url: u,
    title: title.trim() || ws.name || "Vault",
    enabledAt: prev?.enabledAt ?? Date.now(),
    lastSyncedAt: Date.now(),
    nodeCount,
  });
  return { nodeCount };
}
