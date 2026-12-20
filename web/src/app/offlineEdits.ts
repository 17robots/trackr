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
import { getMobileOfflineMeta, isMobileOfflineEnabled, setMobileOfflineMeta } from "./localVaults";
import { remapOfflineAttachmentNodeId } from "./offlineAttachments";
import { writeVaultSnapshot } from "./vaultSnapshotCache";

const STORAGE_KEY = "trackr.offlineEdits.v1";
const OPS_STORAGE_KEY = "trackr.offlineOps.v1";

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
let lastStorageError = "";

function notifyListeners() {
  for (const fn of listeners) fn();
}

export function setOfflineStorageErrorHandler(fn: ((err: unknown) => void) | null): void {
  storageErrorHandler = fn;
}

export function getLastOfflineStorageError(): string {
  return lastStorageError;
}

function reportStorageError(err: unknown): void {
  lastStorageError = err instanceof Error ? err.message : String(err);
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

function normUrl(url: string | undefined): string {
  return (url ?? "").trim().replace(/\/+$/, "");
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

let cachedEditsRaw: string | null = null;
let cachedEditsList: OfflineNodeEdit[] = [];
let cachedOpsRaw: string | null = null;
let cachedOpsList: OfflineStructuralOp[] = [];

export function loadOfflineEdits(): OfflineNodeEdit[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      cachedEditsRaw = null;
      cachedEditsList = [];
      return [];
    }
    if (raw === cachedEditsRaw) {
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
    cachedEditsRaw = raw;
    cachedEditsList = list;
    return list.map((item) => ({ ...item }));
  } catch {
    return [];
  }
}

function saveOfflineEdits(list: OfflineNodeEdit[], preferredUrl?: string): boolean {
  if (list.length === 0) {
    try {
      localStorage.removeItem(STORAGE_KEY);
      cachedEditsRaw = null;
      cachedEditsList = [];
      lastStorageError = "";
      notifyListeners();
      return true;
    } catch (err) {
      reportStorageError(err);
      return false;
    }
  }

  const tryWrite = (candidate: OfflineNodeEdit[]): boolean => {
    const raw = JSON.stringify(candidate);
    localStorage.setItem(STORAGE_KEY, raw);
    cachedEditsRaw = raw;
    cachedEditsList = candidate.map((item) => ({ ...item }));
    lastStorageError = "";
    notifyListeners();
    return true;
  };

  try {
    return tryWrite(list);
  } catch (err) {
    // On quota exhaustion, attempt to evict the oldest entries from OTHER vaults first
    // so the active vault's latest unsynced edits can still be saved.
    if (preferredUrl && list.length > 1) {
      const otherVaultEntries = list
        .filter((e) => e.url !== preferredUrl)
        .sort((a, b) => (a.updatedAt ?? 0) - (b.updatedAt ?? 0));
      let pruned = list.slice();
      for (const stale of otherVaultEntries) {
        pruned = pruned.filter((e) => e !== stale);
        try {
          const ok = tryWrite(pruned);
          reportStorageError(err);
          return ok;
        } catch {
          // keep evicting stale other-vault entries
        }
      }
    }
    // Do NOT mutate cachedEditsRaw/cachedEditsList or notify listeners when persistence failed.
    reportStorageError(err);
    return false;
  }
}

export function loadOfflineOps(): OfflineStructuralOp[] {
  try {
    const raw = localStorage.getItem(OPS_STORAGE_KEY);
    if (!raw) {
      cachedOpsRaw = null;
      cachedOpsList = [];
      return [];
    }
    if (raw === cachedOpsRaw) {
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
    cachedOpsRaw = raw;
    cachedOpsList = list;
    return list.map((item) => ({ ...item }));
  } catch {
    return [];
  }
}

function saveOfflineOps(list: OfflineStructuralOp[], preferredUrl?: string): boolean {
  if (list.length === 0) {
    try {
      localStorage.removeItem(OPS_STORAGE_KEY);
      cachedOpsRaw = null;
      cachedOpsList = [];
      lastStorageError = "";
      notifyListeners();
      return true;
    } catch (err) {
      reportStorageError(err);
      return false;
    }
  }

  const tryWrite = (candidate: OfflineStructuralOp[]): boolean => {
    const raw = JSON.stringify(candidate);
    localStorage.setItem(OPS_STORAGE_KEY, raw);
    cachedOpsRaw = raw;
    cachedOpsList = candidate.map((item) => ({ ...item }));
    lastStorageError = "";
    notifyListeners();
    return true;
  };

  try {
    return tryWrite(list);
  } catch (err) {
    if (preferredUrl && list.length > 1) {
      const otherVaultOps = list
        .filter((o) => o.url !== preferredUrl)
        .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
      let pruned = list.slice();
      for (const stale of otherVaultOps) {
        pruned = pruned.filter((o) => o !== stale);
        try {
          const ok = tryWrite(pruned);
          reportStorageError(err);
          return ok;
        } catch {
          // keep evicting stale other-vault ops
        }
      }
    }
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
): void {
  const u = normUrl(url);
  const list = loadOfflineEdits();
  const existing = list.find((e) => e.url === u && e.wsId === wsId && e.nodeId === nodeId);
  if (existing) {
    existing.body_md = body_md;
    if (!existing.baseUpdatedAt && baseUpdatedAt) existing.baseUpdatedAt = baseUpdatedAt;
    existing.updatedAt = Date.now();
  } else {
    list.push({ url: u, wsId, nodeId, body_md, baseUpdatedAt, updatedAt: Date.now() });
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
        if (hasOther) next.push({ ...item, body_md: undefined });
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
): void {
  const u = normUrl(url);
  const list = loadOfflineEdits();
  const existing = list.find((e) => e.url === u && e.wsId === wsId && e.nodeId === nodeId);
  if (existing) {
    existing.props = { ...(existing.props ?? {}), [key]: val };
    if (!existing.baseUpdatedAt && baseUpdatedAt) existing.baseUpdatedAt = baseUpdatedAt;
    existing.updatedAt = Date.now();
  } else {
    list.push({ url: u, wsId, nodeId, props: { [key]: val }, baseUpdatedAt, updatedAt: Date.now() });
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

export async function flushOfflineEditsFor(
  url: string,
  wsId: number,
  client: TrackrClient,
  onNodeSynced: (node: TrackrNode) => void,
  onTempIdReplaced?: (tempId: number, created: TrackrNode) => void,
  onConflict?: (conflict: OfflineEditConflict) => void,
  tempIdMapOut?: Map<number, number>,
): Promise<number> {
  const u = normUrl(url);
  const flightKey = `${u}::${wsId}`;
  const existing = inFlightEditFlushes.get(flightKey);
  if (existing) return existing;

  const run = (async () => {
    let flushed = 0;
    const tempIdMap = tempIdMapOut ?? new Map<number, number>();

    // 1. Flush queued offline creates first (remapping negative temp IDs to real IDs)
    const ops = loadOfflineOps();
    const myCreates = ops.filter((o): o is OfflineCreateOp => o.kind === "create" && o.url === u && o.wsId === wsId);
    const doneOpIds = new Set<string>();
    let paused = false;
    for (const op of myCreates) {
      const mappedParent =
        op.parent_id !== null && op.parent_id < 0 ? (tempIdMap.get(op.parent_id) ?? null) : op.parent_id;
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
        doneOpIds.add(op.opId);
      }
    }

    // 2. Flush queued node edits (title, icon, body_md, props)
    const succeededEdits = new Map<number, number>();
    if (!paused) {
      const allEdits = loadOfflineEdits();
      const matchingEdits = allEdits.filter((e) => e.url === u && e.wsId === wsId);
      for (const item of matchingEdits) {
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
          // Conflict check: if the server version moved ahead while this device was offline
          // and any edited field (body, title, icon, or props) diverged, pause this edit
          // and surface it for user resolution instead of silently clobbering the server copy.
          if (onConflict && item.baseUpdatedAt && item.nodeId > 0) {
            const live = await client.getNode(wsId, targetId);
            if (live && live.updated_at && live.updated_at !== item.baseUpdatedAt) {
              const bodyDiverged = item.body_md !== undefined && (live.body_md ?? "") !== item.body_md;
              const titleDiverged = item.title !== undefined && (live.title ?? "") !== item.title;
              const propsDiverged =
                patch.props !== undefined &&
                Object.entries(patch.props).some(([k, v]) => !Object.is(live.props?.[k], v));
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
